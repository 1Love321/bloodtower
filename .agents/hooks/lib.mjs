// Shared helpers for the guard hooks. A hook reads the tool call as JSON on stdin and exits 2 to block it.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";

export const readInput = () => JSON.parse(readFileSync(0, "utf8") || "{}");

export const block = (message) => {
  process.stderr.write(`Blocked: ${message}\n`);
  process.exit(2);
};

/** Runs a guard. A crash blocks the call: a guard that cannot decide must not wave things through. */
export const runGuard = (name, guard) => {
  try {
    guard(readInput());
  } catch (error) {
    block(`the ${name} hook failed (${error.message}). Tell Bob; do not work around it.`);
  }
};

/** Git's output, or undefined when the call fails. */
const gitTry = (cwd, args) => {
  try {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return undefined;
  }
};
const git = (cwd, args) => (gitTry(cwd, args) ?? "").trim();

/** The top folder of the repo that holds `cwd`, or `""` when git cannot say. */
export const repoRoot = (cwd) => git(cwd || ".", ["rev-parse", "--show-toplevel"]);

/** What `currentBranch` returns when git gives no answer, so a guard can refuse instead of guessing. */
export const UNKNOWN_BRANCH = "(unknown)";

/** The branch name, `""` in a repo with no commits yet, or `UNKNOWN_BRANCH` when git cannot say. */
export const currentBranch = (cwd) => {
  const name = git(cwd || ".", ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (name) return name;
  const inRepo = git(cwd || ".", ["rev-parse", "--is-inside-work-tree"]) === "true";
  return inRepo ? "" : UNKNOWN_BRANCH;
};

export const branchExists = (cwd, name) =>
  git(cwd || ".", ["show-ref", "--verify", `refs/heads/${name}`]) !== "";

export const commitsAheadOfMain = (cwd) =>
  Number(git(cwd || ".", ["rev-list", "--count", "main..HEAD"]) || 0);

/**
 * Absolute paths of files with uncommitted work in the repo at `cwd`.
 * `tracked` are changed files git knows; `untracked` are new files it does not.
 * Returns undefined when git cannot say, so a guard can refuse instead of assuming there are none.
 */
export const uncommittedFiles = (cwd) => {
  const inside = gitTry(cwd || ".", ["rev-parse", "--is-inside-work-tree"]);
  // Outside a work tree git cannot say: `--work-tree` or `GIT_DIR` may still point at a repo.
  if (inside?.trim() !== "true") return undefined;
  // The way up to the repo root from `cwd`, so the paths keep the caller's spelling of the folder.
  const root = resolve(cwd || ".", git(cwd || ".", ["rev-parse", "--show-cdup"]));
  const status = gitTry(root, ["status", "--porcelain", "-z", "--untracked-files=all"]);
  if (status === undefined) return undefined;

  const tracked = [];
  const untracked = [];
  const entries = status.split("\0");
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (!entry) continue;
    // An entry is `XY <path>`. A rename or copy is followed by the old name as a bare path.
    const code = entry.slice(0, 2);
    const list = code === "??" ? untracked : tracked;
    list.push(resolve(root, entry.slice(3)));
    if (/[RC]/.test(code)) list.push(resolve(root, entries[++i] ?? ""));
  }
  return { tracked, untracked };
};

/** File paths an Edit, Write, MultiEdit or NotebookEdit call touches. */
export const editedPath = (input) =>
  input.tool_input?.file_path ?? input.tool_input?.notebook_path ?? "";

/** The file's text after the tool call is applied. */
export const textAfter = (input, before) => {
  const { content, old_string, new_string, replace_all, edits } = input.tool_input ?? {};
  if (typeof content === "string") return content;
  const steps = edits ?? [{ old_string, new_string, replace_all }];
  return steps.reduce(
    (text, step) =>
      step.replace_all
        ? text.split(step.old_string ?? "").join(step.new_string ?? "")
        : text.replace(step.old_string ?? "", () => step.new_string ?? ""),
    before,
  );
};

// ---------------------------------------------------------------------------------------------
// The shell reader. Every guard that reads a shell command reads it through `splitCommands` (or
// `walkCommands`, which follows `cd` on top of it), so they all agree on what the command runs.
// It reads the command the way bash parses it, as far as a guard needs: quotes (`'…'`, `"…"`,
// `$'…'`, `$"…"`), backslashes, comments, `$( )`, backticks, `<( )` and `>( )`, `${ }`, `$(( ))`,
// `(( ))`, `$[ ]`, array subscripts in assignments (`a[1<<2]=x`), `case` patterns and
// here-documents (quoted or not, `<<-`, CRLF line ends, several on one line, one opened inside a
// `$( )` and read after its line). Best effort: it reads the command, it does not run it.
//
// It fails closed. Where it is not sure it read the command as bash does, `splitCommands` and
// `walkCommands` also read the command a second way, with `<<` as a word and every line as a
// command (the way the guards read it before here-documents were understood), and return both
// readings. It is not sure when: a here-document body never closes; a delimiter has a `$`, a
// backtick, a line continuation or `$'…'` with escapes; an unquoted body has a continued line; a
// body line inside `$( )` starts with the delimiter and goes on (bash 5.3 can end the body there);
// a quote, substitution, `(( ))`, subshell or `case` is still open at the end; a `'` sits inside a
// `${ }` inside double quotes; a here-document goes to anything but a known text reader (see
// `TEXT_READERS` and `hiddenHeredoc`); or the command has a here-document and also runs a script
// whose text the reader may not see: a shell that doesn't read the stdin the reader read (`bash`
// fed nothing, `bash x.sh`, `bash x.sh <<<""`, `su`, a command name only the shell knows such as
// `$SHELL`), `eval`, `source` of a file, a command run by path (`./s.sh`), an interpreter, or a
// command named like a file the command writes. So a misread here-document, or one something runs
// in a way the reader does not follow (`cat <<EOF > >(bash)`, `cat > x.sh <<EOF … ./x.sh`,
// `env -S bash <<EOF`, an alias, `sed e <<EOF`), cannot hide a line from the guards.
//
// A command substitution, process substitution or backtick runs commands, so their commands are
// segments too, each in a subshell scope of its own. So is a script another command runs: a shell's
// `-c` script, `eval`'s arguments (in the same scope, as `eval` runs in the same shell), a
// here-document or here-string a shell reads (`bash <<EOF`, `timeout 5 bash <<EOF`,
// `{ bash; } <<EOF`, `<<EOF bash`, `cat <<EOF | bash`, `source /dev/stdin <<EOF`), `echo`/`printf`
// piped to a shell, and anything a substitution prints where a shell runs it (`bash -c "$( )"`,
// `bash <( )`, `eval "$( )"`, `$( )` as the command name). A here-document body that only feeds
// text to a command (`git commit -F - <<'EOF'`) is not a command, but `$( )` and backticks in an
// unquoted one run, so they are read as commands too. Such a body is text only while a known text
// reader reads it and nothing it pipes or prints into may run it; anything else gets the second
// reading above.
// ---------------------------------------------------------------------------------------------

/** Shells that run a script: from `-c`, from stdin, or from a here-document. */
export const SHELL_NAME = /^(ba|da|k|mk|z|rba|a)?sh$/;
const isShell = (name) => SHELL_NAME.test(name);
/** Builtins that run a script file in the current shell, such as `/dev/stdin`. */
const SOURCES = new Set(["source", "."]);
/** A command name only the shell can work out (`$SHELL`, `$(which bash)`): it may be a shell. */
const unknownName = (name) => /[$`]/.test(name);
/** Commands whose arguments are text a shell runs when their output is piped to one. */
const PRINTERS = new Set(["echo", "printf"]);

const ASSIGNMENT = /^[A-Za-z_]\w*(\[[^\]]*\])?\+?=/;
const IDENTIFIER = /^[A-Za-z_]\w*$/;
// Reserved words that come before the command they introduce.
const LEADING_KEYWORDS = new Set(["!", "{", "if", "then", "else", "elif", "do", "while", "until"]);
// Reserved words that end a compound command, and the word that opens each.
const GROUP_CLOSERS = new Map([
  ["}", "{"],
  ["fi", "if"],
  ["done", "do"],
  ["esac", "case"],
]);
const GROUP_OPENERS = new Set(GROUP_CLOSERS.values());
// Commands that run the command after them. Each maps to its options that take the next word as a
// value; `timeout` also takes a duration before the command, and `chrt` a priority.
const WRAPPERS = new Map([
  // `env -S <line>` splits <line> into words and runs them (see `commandAt`).
  ["env", new Set(["-u", "--unset", "-C", "--chdir"])],
  ["sudo", new Set(["-u", "--user", "-g", "--group", "-C", "-D", "-h", "-p", "-r", "-t", "-U"])],
  ["doas", new Set(["-u", "-C"])],
  ["timeout", new Set(["-k", "--kill-after", "-s", "--signal"])],
  [
    "xargs",
    new Set(["-a", "-d", "-E", "-e", "-I", "-i", "-L", "-l", "-n", "-P", "-s", "--arg-file"]),
  ],
  ["nice", new Set(["-n", "--adjustment"])],
  ["ionice", new Set(["-c", "-n", "-p", "-P", "-u"])],
  ["stdbuf", new Set(["-i", "-o", "-e"])],
  ["chrt", new Set()],
  ["setsid", new Set()],
  ["nohup", new Set()],
  ["time", new Set(["-f", "-o"])],
  ["command", new Set()],
  ["builtin", new Set()],
  ["exec", new Set(["-a"])],
  ["coproc", new Set()],
  ["busybox", new Set()],
]);

// Input redirects the reader keeps as words, each followed by its file, string or delimiter.
const INPUT_REDIRECTS = new Set(["<", "<<<", "<<", "<<-"]);

/**
 * The command name and its arguments, past assignments like `FOO=1`, reserved words like `then`,
 * input redirects written first (`< in.txt`, `<<<"x"`) and wrappers like `sudo -u bob` or
 * `timeout -k 5 60`. `command -v x` only looks `x` up, so its name stays `command`.
 */
export const commandOf = (words) => {
  const { at, words: all } = commandAt(words);
  return { name: (all[at] ?? "").split("/").pop(), args: all.slice(at + 1) };
};

/** `env -S`/`--split-string` and its value, glued or not: `[, "=" or "", value glued on]`. */
const SPLIT_STRING = /^(?:-S|--split-string)(=?)([\s\S]*)$/;

/**
 * The words `env -S` splits its value into: at blanks, with `'…'`, `"…"` and backslashes
 * quoting, as env does. Best effort; `${…}` stays as written, so the name is one only the shell knows.
 */
const splitString = (line) => {
  const words = [];
  let word = "";
  let has = false;
  let quote = "";
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (quote === "'") {
      if (char === "'") quote = "";
      else word += char;
    } else if (
      char === "\\" &&
      i + 1 < line.length &&
      (quote === "" || /["\\$]/.test(line[i + 1]))
    ) {
      word += line[++i];
    } else if (quote === '"') {
      if (char === '"') quote = "";
      else word += char;
    } else if (char === "'" || char === '"') {
      quote = char;
      has = true;
    } else if (/[ \t\n]/.test(char)) {
      if (has || word !== "") words.push(word);
      word = "";
      has = false;
    } else {
      word += char;
    }
  }
  if (has || word !== "") words.push(word);
  return words;
};

/**
 * Where `commandOf` finds the command: `{ at, words }`, `words[at]` being the command word as
 * written (with its path). `words` is the input with any `env -S <line>` split into its words.
 */
const commandAt = (input) => {
  let words = input;
  let i = 0;
  for (;;) {
    while (i < words.length) {
      if (INPUT_REDIRECTS.has(words[i])) i += 2;
      else if (ASSIGNMENT.test(words[i]) || LEADING_KEYWORDS.has(words[i])) i++;
      else break;
    }
    const name = (words[i] ?? "").split("/").pop();
    const valued = WRAPPERS.get(name);
    if (!valued || (name === "command" && /^-[pvV]*[vV]/.test(words[i + 1] ?? ""))) {
      return { at: i, words };
    }
    i++;
    while (i < words.length && words[i].startsWith("-") && words[i] !== "--") {
      const split = name === "env" ? SPLIT_STRING.exec(words[i]) : null;
      if (split) {
        // `env -S 'bash -x'`: the value is the command line env runs, split into words.
        const glued = split[1] !== "" || split[2] !== "";
        const line = glued ? split[2] : (words[i + 1] ?? "");
        words = [...words.slice(0, i), ...splitString(line), ...words.slice(i + (glued ? 1 : 2))];
      } else {
        i += valued.has(words[i]) ? 2 : 1;
      }
    }
    if (words[i] === "--") i++;
    if ((name === "timeout" || name === "chrt") && i < words.length) i++;
  }
};

/**
 * True when the command may run a shell that reads its stdin or a `-c` script: a shell, `su`, a
 * name only the shell knows, or `sudo -s`/`sudo -i` (and `doas -s`) with no command after them.
 */
const mayBeShell = (words) => {
  const { name } = commandOf(words);
  if (isShell(name) || name === "su" || unknownName(name)) return true;
  if (name !== "") return false;
  const at = words.findIndex((word) => /^(sudo|doas)$/.test(word.split("/").pop()));
  return (
    at !== -1 && words.slice(at + 1).some((word) => /^(-[A-Za-z]*[si]|--shell|--login)$/.test(word))
  );
};

/**
 * True when the command may run a script whose text the reader does not see: a shell with no `-c`
 * script (it reads its stdin or a file), `eval` or `source`. A `-c` script is read as commands.
 */
const runsUnseenScript = (words) => {
  const { name, args } = commandOf(words);
  if (name === "eval" || SOURCES.has(name)) return true;
  return mayBeShell(words) && !args.some((word) => /^-[A-Za-z]*c[A-Za-z]*$/.test(word));
};

/** Files a shell or `source` can name to read its script from stdin. */
const STDIN_FILES = new Set(["/dev/stdin", "/dev/fd/0", "/proc/self/fd/0"]);
/** Shell options that take the next word as their value. */
const SHELL_OPTIONS_WITH_VALUE = new Set(["-o", "+o", "-O", "+O", "--rcfile", "--init-file"]);

/**
 * True when the command is a shell (or `source`) that reads its script from its stdin: a shell with
 * no script file, with `-s` or with `/dev/stdin`, `source /dev/stdin`, or `sudo -s` with no
 * command. A shell that runs a file (`bash x.sh <<<""`) ignores its stdin, and so does `su`'s,
 * whose arguments may name a file too.
 */
const readsStdin = (words) => {
  const { name, args } = commandOf(words);
  if (SOURCES.has(name)) return STDIN_FILES.has(args[args[0] === "--" ? 1 : 0]);
  if (isShell(name)) {
    let i = 0;
    while (i < args.length && /^[-+]./.test(args[i]) && args[i] !== "--") {
      if (/^-[A-Za-z]*s/.test(args[i])) return true;
      i += SHELL_OPTIONS_WITH_VALUE.has(args[i]) ? 2 : 1;
    }
    // `--` and a lone `-` end the options.
    if (args[i] === "--" || args[i] === "-") i++;
    return i >= args.length || STDIN_FILES.has(args[i]);
  }
  return name === "" && mayBeShell(words);
};

/**
 * Commands that read a here-document (or what is piped to them) as text and never run it. Anything
 * else may run it: a script by path, an alias, a function, `sed e`, `awk`'s `system()`, `make
 * -f -`, `python3 -`, `ssh`, `su`, a tool this list has never heard of. `read`, `mapfile` and
 * `readarray` are not here: they keep the body in a variable, which a later word may run
 * (`bash -c "$x"`, `${a[0]}`).
 */
const TEXT_READERS = new Set([
  ":",
  "true",
  "false",
  "cat",
  "tee",
  "head",
  "tail",
  "wc",
  "grep",
  "egrep",
  "fgrep",
  "sort",
  "uniq",
  "tr",
  "cut",
  "paste",
  "column",
  "fold",
  "fmt",
  "nl",
  "rev",
  "tac",
  "diff",
  "cmp",
  "comm",
  "jq",
  "base64",
  "md5sum",
  "sha1sum",
  "sha256sum",
  "od",
  "xxd",
  "echo",
  "printf",
]);
/** Git's own subcommands that read a here-document as text (`git commit -F -`). No alias can take these names. */
const GIT_TEXT_SUBCOMMANDS = new Set([
  "commit",
  "tag",
  "notes",
  "hash-object",
  "interpret-trailers",
  "stripspace",
  "check-ignore",
  "check-attr",
  "cat-file",
]);
/** gh's own command groups, which read a here-document as text (`--body-file -`). No alias can take these names. */
const GH_TEXT_COMMANDS = new Set([
  "pr",
  "issue",
  "api",
  "release",
  "repo",
  "gist",
  "label",
  "run",
  "workflow",
  "search",
  "project",
  "secret",
  "variable",
]);

/** True when the command reads its stdin as text only (see `TEXT_READERS`). */
const readsText = (words) => {
  const { name, args } = commandOf(words);
  // `sort --compress-program=sh` runs what it sorts through that program.
  if (name === "sort") return !args.some((word) => /^--com/.test(word));
  if (TEXT_READERS.has(name)) return true;
  if (name === "gh") {
    // `gh -R <repo>` (or `--repo`) may come before the command group.
    const at = /^(-R|--repo)$/.test(args[0]) ? 2 : /^--repo=/.test(args[0]) ? 1 : 0;
    // `--editor` hands the body to an editor, which `GH_EDITOR` may make a shell.
    return GH_TEXT_COMMANDS.has(args[at]) && !args.some((word) => /^(-e|--editor)$/.test(word));
  }
  const git = gitCommand(words);
  if (!git || !GIT_TEXT_SUBCOMMANDS.has(git.sub)) return false;
  // `git -c alias.x=…`, `--config-env` or `--exec-path` can change what runs.
  const at = args.indexOf(git.sub);
  if (args.slice(0, at).some((word) => /^(-c|--config-env|--exec-path)/.test(word))) return false;
  // `-e` hands the message to the editor, which `GIT_EDITOR=bash` makes a shell.
  return !args.slice(at + 1).some((word) => /^(-e|--edit)$/.test(word));
};

/** Output redirect targets that name no file a later command could run. */
const NO_FILE = new Set([
  "/dev/null",
  "/dev/stdout",
  "/dev/stderr",
  "/dev/tty",
  "/dev/fd/1",
  "/dev/fd/2",
]);
// Commands that write their last operand from their other operands.
const COPIERS = new Set(["cp", "mv", "install", "ln", "dd", "rsync"]);

/**
 * True when the command writes a file: an output redirect to anything but `/dev/null` and the like
 * (also on `exec` or a compound command), a `tee` file, `sort -o`, `uniq`'s or `xxd`'s output file,
 * an `--output` option, `git format-patch`, or a copy (`cp`, `mv`, …). A here-document written to a
 * file may be run where the reader can't see it (a git hook, `BASH_ENV`, `~/.bashrc`, `find
 * -exec`, `flock`, a `PATH` lookup), and so may text a git or gh command stored and another one
 * wrote back out (`git log -1 --format=%B > .git/hooks/pre-commit`).
 */
const writesFile = ({ words, redirects }) => {
  if (redirects.some((file) => !NO_FILE.has(file))) return true;
  const { name, args } = commandOf(words);
  if (args.some((word) => /^--output(-directory)?(=|$)/.test(word))) return true;
  // A lone `-` (stdin) is an operand too.
  const operands = args.filter((word) => !/^-./.test(word));
  if (name === "tee") return operands.some((file) => !NO_FILE.has(file));
  if (name === "sort") return args.some((word) => /^-[A-Za-z]*o/.test(word));
  if (name === "uniq" || name === "xxd") return operands.length > 1;
  return COPIERS.has(name) || gitCommand(words)?.sub === "format-patch";
};

// Builtins that change what a command name runs.
const REDEFINERS = new Set(["alias", "unalias", "enable", "hash"]);

/**
 * True when the command may change what a command name runs: a function definition (`cat() …`,
 * `function cat`), `alias`, `unalias`, `enable`, `hash`, or a change to `PATH`, `BASH_ALIASES` or
 * `BASH_CMDS` (an assignment, `export`, `read`, `printf -v`, a nameref). A text reader's name may
 * then run something else (`alias cat=bash`, `cat() { sed e; }`, `PATH=.:$PATH tee`).
 */
const redefinesName = ({ words, end }) => {
  const { name, args } = commandOf(words);
  if (REDEFINERS.has(name) || name === "function") return true;
  // `name ( )`: only a function definition puts `(` after one word. (`if (`, `time (` and
  // `x=(` have no command name; `[[ (` groups a test; `declare -a x=(` has more words.)
  if (end === "(" && name !== "" && name !== "[[" && args.length === 0) return true;
  return words.some((word) => /^(PATH(\+?=|\[|$)|-vPATH$)|=PATH$|BASH_(ALIASES|CMDS)\b/.test(word));
};

/**
 * True when the command may run a file whose text a here-document earlier in the command wrote:
 * a command run by path (`./s.sh`), an interpreter, or a name a here-document wrote (`written`
 * holds those names).
 */
const runsFile = (words, written) => {
  const { at, words: all } = commandAt(words);
  const { name } = commandOf(words);
  if (name === "" || readsText(words)) return false;
  return all[at].includes("/") || INTERPRETERS.has(name) || written.has(name);
};

// Reserved words a `(( ))` or `[[ ]]` may follow and still be at the start of its command.
const COMPOUND_PREFIX = new Set([...LEADING_KEYWORDS, "time"]);
/** The words past the reserved words before a compound command (`if ! time -p`). */
const pastPrefix = (words) => {
  let i = 0;
  while (
    i < words.length &&
    (COMPOUND_PREFIX.has(words[i]) || (words[i] === "-p" && words[i - 1] === "time"))
  ) {
    i++;
  }
  return words.slice(i);
};

/** How deep substitutions and nested scripts may go before the reader gives up (and the guard denies). */
const MAX_DEPTH = 12;

const BLANK = /[ \t]/;
// Characters that end an unquoted word.
const METACHAR = /[ \t\n;&|()<>]/;

/**
 * Reads one source text (a command, a backtick's text or a here-document body). `ctx` is shared by
 * every reader of one `splitCommands` call: `ids` numbers the scopes, `depth` limits nesting, and
 * `heredocs` and `scripts` are its options.
 */
class Reader {
  constructor(src, ctx) {
    this.src = src;
    this.ctx = ctx;
  }

  /** A new subshell scope inside `scope`. */
  scopeIn(scope) {
    return [...scope, ++this.ctx.ids];
  }

  /** Runs `read` one level deeper, refusing past MAX_DEPTH so a guard denies instead of guessing. */
  deeper(read) {
    if (this.ctx.depth >= MAX_DEPTH) {
      throw new Error("the command nests substitutions or scripts too deeply to read");
    }
    this.ctx.depth++;
    try {
      return read();
    } finally {
      this.ctx.depth--;
    }
  }

  /**
   * Reads a list of commands from `start` until `stop` (`)` for `$( )` and `<( )`, else the end).
   * Returns `{ segments, end, pending }`: `end` is past the closing `)`, and `pending` holds the
   * here-documents opened on the last line, whose bodies the enclosing list reads after its line.
   * `scriptOut` is true when a shell runs what this list prints.
   */
  list(start, stop, baseScope, scriptOut) {
    const { src } = this;
    const out = [];
    const own = [];
    let scope = baseScope;
    let parens = 0;
    let seg = { words: [], redirects: [], heredocs: [] };
    let word = "";
    let hasWord = false;
    let target = false;
    let pending = [];
    let cases = 0;
    let pattern = false;
    // Right after `case <word> in`, where `esac` closes a case with no patterns.
    let caseIn = false;
    let i = start;

    const endWord = () => {
      if (!hasWord) return;
      if (target) {
        seg.redirects.push(word);
        target = false;
      } else if (pattern && (seg.words.length === 0 || caseIn) && word === "esac") {
        // `;; esac`, or `case x in esac` with no patterns, closes the case.
        cases--;
        pattern = false;
        caseIn = false;
        seg.words.push(word);
      } else {
        caseIn = false;
        if (word === "in" && !pattern) {
          // `case <word> in`: patterns follow, each ended by `)`.
          const { name, args } = commandOf(seg.words);
          if (name === "case" && args.length === 1) {
            cases++;
            pattern = true;
            caseIn = true;
          }
        }
        seg.words.push(word);
      }
      word = "";
      hasWord = false;
    };
    // A file-descriptor number glued to a redirect (`2>`, `0<<EOF`) is no word of the command.
    const dropFd = () => {
      if (hasWord && /^\d+$/.test(word)) {
        word = "";
        hasWord = false;
      }
    };
    const endSegment = (end) => {
      endWord();
      target = false;
      if (seg.words.length > 0 || seg.redirects.length > 0 || seg.heredocs.length > 0) {
        seg.end = end;
        seg.scope = scope;
        out.push(seg);
        own.push(seg);
      }
      seg = { words: [], redirects: [], heredocs: [] };
      caseIn = false;
    };
    // A substitution that starts here: does a shell run what it prints?
    const printsScript = () => {
      if (scriptOut) return true;
      const { name } = commandOf(seg.words);
      if (isShell(name) || name === "eval" || SOURCES.has(name)) return true;
      // As the command name (`$(echo x) args`), what it prints is the command that runs.
      return name === "" && !target && !ASSIGNMENT.test(word);
    };
    const add = (read) => {
      const found = read(printsScript(), scope);
      // What these commands print becomes part of this command's words (or its redirect).
      for (const inner of found.segments) inner.into ??= seg;
      out.push(...found.segments);
      word += found.text;
      hasWord = true;
      return found.end;
    };

    while (i < src.length) {
      const char = src[i];
      const next = src[i + 1];
      const test = pastPrefix(seg.words);
      const inTest = test[0] === "[[" && !test.includes("]]");
      if (char === "\\" && next === "\n") {
        i += 2;
      } else if (char === "\\") {
        word += next ?? "";
        hasWord = true;
        i += 2;
      } else if (char === "'") {
        const close = src.indexOf("'", i + 1);
        if (close === -1) this.unsure();
        const end = close === -1 ? src.length : close;
        word += src.slice(i + 1, end);
        hasWord = true;
        i = end + 1;
      } else if (char === "$" && next === "'") {
        const { text, end } = this.ansiC(i + 2);
        word += text;
        hasWord = true;
        i = end;
      } else if (char === '"' || (char === "$" && next === '"')) {
        i = add((prints, sc) => this.double(i + (char === "$" ? 2 : 1), '"', sc, prints));
      } else if (char === "$" || char === "`") {
        const end = this.expansionAt(i);
        if (end === undefined) {
          word += char;
          hasWord = true;
          i++;
        } else {
          i = add((prints, sc) => this.expansion(i, sc, prints));
        }
      } else if ((char === "<" || char === ">") && next === "(" && !inTest) {
        // A process substitution: a word whose commands run in a subshell. With `>( )`, what this
        // command writes goes to those commands.
        endWord();
        if (char === ">") seg.procOut = true;
        i = add((prints, sc) => this.substitution(i + 2, sc, prints, i));
        endWord();
      } else if (char === "#" && !hasWord) {
        const eol = src.indexOf("\n", i);
        i = eol === -1 ? src.length : eol;
      } else if (char === "[" && IDENTIFIER.test(word) && commandOf(seg.words).name === "") {
        // An array subscript in an assignment (`a[1<<2]=x`) is arithmetic, part of the word.
        const end = this.balanced(i + 1, "[", "]", scope, false);
        word += src.slice(i, end);
        hasWord = true;
        i = end;
      } else if (char === "(" && next === "(" && !hasWord && this.arithmeticStart(seg.words)) {
        // `(( … ))`: an arithmetic command, one word, also after `if`, `!`, `time` or `for`. Falls
        // back to two subshells when it is one.
        const end = this.arithmetic(i + 2, scope);
        if (end === undefined) {
          endSegment("(");
          scope = this.scopeIn(scope);
          parens++;
          i++;
        } else {
          word += src.slice(i, end);
          hasWord = true;
          i = end;
        }
      } else if (char === "<" && next === "<" && src[i + 2] === "<") {
        dropFd();
        endWord();
        seg.words.push("<<<");
        i += 3;
      } else if (char === "<" && next === "<" && !inTest) {
        dropFd();
        endWord();
        const tabs = src[i + 2] === "-";
        let j = i + (tabs ? 3 : 2);
        while (BLANK.test(src[j] ?? "")) j++;
        const delimiter = this.ctx.heredocs ? this.delimiterAt(j) : undefined;
        if (delimiter) {
          const doc = { delimiter: delimiter.word, quoted: delimiter.quoted, tabs, body: "" };
          doc.closed = false;
          seg.heredocs.push(doc);
          pending.push(doc);
          i = delimiter.end;
        } else {
          // Read as text, the way the guards read a command before here-documents were understood.
          seg.words.push(tabs ? "<<-" : "<<");
          i = j;
        }
      } else if (char === "<" && !inTest) {
        dropFd();
        endWord();
        if (next === ">") {
          // `<>` opens the file for reading and writing.
          target = true;
          i += 2;
        } else {
          seg.words.push("<");
          i += next === "&" ? 2 : 1;
        }
      } else if ((char === ">" || (char === "&" && next === ">")) && !inTest) {
        dropFd();
        endWord();
        let j = i + (char === "&" ? 2 : 1);
        if (src[j] === ">" || src[j] === "|") j++;
        if (src[j] === "&") {
          // `>&1` duplicates a descriptor. It names no file.
          j++;
          while (/[\d-]/.test(src[j] ?? "")) j++;
        } else {
          target = true;
        }
        i = j;
      } else if (char === ")" && pattern && !(seg.words.length === 0 && word === "esac")) {
        // The end of a `case` pattern.
        endSegment(")");
        pattern = false;
        i++;
      } else if (char === "(" && pattern && !hasWord && seg.words.length === 0) {
        i++;
      } else if (char === ")" && stop === ")" && parens === 0) {
        endSegment("");
        pending.push(...this.ctx.carried.splice(0));
        return { segments: this.withScripts(out, own, scriptOut), end: i + 1, pending };
      } else if (";&|\n()".includes(char) && !(pattern && char === "|")) {
        let end = char;
        if ((char === "&" || char === "|" || char === ";") && next === char) end = char + char;
        if (char === ";" && next === "&") end = ";&";
        if (end === ";;" && src[i + 2] === "&") end = ";;&";
        if (char === "|" && next === "&") end = "|";
        endSegment(end);
        i += end.length + (char === "|" && next === "&" ? 1 : 0);
        if (char === "(") {
          scope = this.scopeIn(scope);
          parens++;
        } else if (char === ")") {
          scope = scope.length > baseScope.length ? scope.slice(0, -1) : scope;
          if (parens > 0) parens--;
        } else if (end.startsWith(";;") || end === ";&") {
          if (cases > 0) pattern = true;
        } else if (char === "\n") {
          pending.push(...this.ctx.carried.splice(0));
          if (pending.length > 0) i = this.bodies(pending, i, scope, out, stop);
          pending = [];
        }
      } else if (/\s/.test(char)) {
        // A CR ends a word here, as it always has for the guards; a delimiter word keeps it.
        endWord();
        i++;
      } else if (char === "|" && pattern) {
        endWord();
        i++;
      } else {
        word += char;
        hasWord = true;
        i++;
      }
    }
    endSegment("");
    // A `$( )`, subshell or `case` still open at the end: bash would not read this as it is.
    if (stop === ")" || parens > 0 || cases > 0) this.unsure();
    pending.push(...this.ctx.carried.splice(0));
    return { segments: this.withScripts(out, own, scriptOut), end: src.length, pending };
  }

  /** Marks the reading as one the reader is not sure of, so the command is read line by line too. */
  unsure() {
    this.ctx.unsure = true;
  }

  /** True when `((` after `words` starts an arithmetic command: `((`, `if ((`, `for ((`, `! ((`… */
  arithmeticStart(words) {
    const rest = pastPrefix(words);
    return rest.length === 0 || (rest.length === 1 && rest[0] === "for");
  }

  /** Where the expansion at `i` (`$(`, `$((`, `${`, `$[` or a backtick) ends, or undefined. */
  expansionAt(i) {
    const { src } = this;
    if (src[i] === "`") return i;
    if (src[i] === "$" && "({[".includes(src[i + 1] ?? "\0")) return i;
    return undefined;
  }

  /**
   * The expansion at `i`: `{ text, segments, end }`, `text` being its source as written, which a
   * guard reads as a word only the shell can work out.
   */
  expansion(i, scope, prints, inDouble = false) {
    const { src } = this;
    if (src[i] === "`") return this.backtick(i + 1, scope, prints, inDouble);
    const kind = src[i + 1];
    if (kind === "(" && src[i + 2] === "(") {
      const segments = [];
      const end = this.arithmetic(i + 3, scope, segments);
      if (end !== undefined) return { text: src.slice(i, end), segments, end };
    }
    if (kind === "(") return this.substitution(i + 2, scope, prints, i);
    const segments = [];
    const end =
      kind === "{"
        ? this.brace(i + 2, scope, segments, inDouble)
        : this.balanced(i + 2, "[", "]", scope, false, segments);
    return { text: src.slice(i, end), segments, end };
  }

  /** `$( … )` or `<( … )` whose commands start at `start`; `from` is where its text starts. */
  substitution(start, scope, prints, from) {
    return this.deeper(() => {
      const inner = this.list(start, ")", this.scopeIn(scope), prints);
      // A here-document opened inside but not read there is read after the line, as bash does.
      this.ctx.carried.push(...inner.pending);
      return { text: this.src.slice(from, inner.end), segments: inner.segments, end: inner.end };
    });
  }

  /** A backtick's text from `start`, read as a script of its own once its escapes are removed. */
  backtick(start, scope, prints, inDouble) {
    const { src } = this;
    let text = "";
    let i = start;
    while (i < src.length && src[i] !== "`") {
      const escapable = inDouble ? '$`\\"' : "$`\\";
      if (src[i] === "\\" && escapable.includes(src[i + 1] ?? "\0")) {
        text += src[i + 1];
        i += 2;
      } else {
        text += src[i];
        i++;
      }
    }
    if (i >= src.length) this.unsure();
    const end = Math.min(i + 1, src.length);
    const segments = this.deeper(() => this.script(text, this.scopeIn(scope), prints));
    return { text: src.slice(start - 1, end), segments, end };
  }

  /** A whole script in its own reader: a backtick's text, a here-document or a `-c` argument. */
  script(text, scope, prints) {
    const saved = this.ctx.carried;
    this.ctx.carried = [];
    try {
      const read = new Reader(text, this.ctx).list(0, undefined, scope, prints);
      // A body never read within this text runs to its end: it is empty.
      for (const doc of read.pending) doc.closed = false;
      return read.segments;
    } finally {
      this.ctx.carried = saved;
    }
  }

  /** `$'…'` from `start`: its text, with `\'` kept as a quote, and where it ends. */
  ansiC(start) {
    const { src } = this;
    let text = "";
    let i = start;
    while (i < src.length && src[i] !== "'") {
      if (src[i] === "\\" && i + 1 < src.length) {
        text += src[i + 1] === "'" ? "'" : src.slice(i, i + 2);
        i += 2;
      } else {
        text += src[i];
        i++;
      }
    }
    if (i >= src.length) this.unsure();
    return { text, end: Math.min(i + 1, src.length) };
  }

  /**
   * Double-quoted text from `start` up to `closer` (`"`, or undefined for an unquoted
   * here-document body, read to the end): `{ text, segments, end }`. A backslash escapes only
   * `$`, a backtick, `"`, `\` and a newline; `$( )`, `${ }`, `$(( ))`, `$[ ]` and backticks expand.
   */
  double(start, closer, scope, prints) {
    const { src } = this;
    const segments = [];
    let text = "";
    let i = start;
    while (i < src.length && src[i] !== closer) {
      const char = src[i];
      if (char === "\\" && src[i + 1] === "\n") {
        i += 2;
      } else if (char === "\\" && '$`"\\'.includes(src[i + 1] ?? "\0")) {
        text += src[i + 1];
        i += 2;
      } else if (this.expansionAt(i) !== undefined) {
        const found = this.expansion(i, scope, prints, closer === '"');
        segments.push(...found.segments);
        text += found.text;
        i = found.end;
      } else {
        text += char;
        i++;
      }
    }
    if (closer !== undefined && i >= src.length) this.unsure();
    return { text, segments, end: Math.min(i + 1, src.length) };
  }

  /**
   * `${ … }` from `start`, to the `}` that closes it: bash counts no inner `{`, but skips quotes,
   * `$( )`, `${ }` and backticks inside. A `#` there is no comment. Bash 5 skips `'…'` there also
   * inside double quotes (`"${x:-'}'}"` is one word), but a POSIX shell may not, so the reader is
   * then unsure. Returns the index past `}`.
   */
  brace(start, scope, segments, inDouble) {
    const { src } = this;
    let i = start;
    while (i < src.length && src[i] !== "}") {
      const char = src[i];
      if (char === "\\") {
        i += 2;
      } else if (char === "'") {
        if (inDouble) this.unsure();
        const close = src.indexOf("'", i + 1);
        i = close === -1 ? src.length : close + 1;
      } else if (char === '"') {
        const found = this.double(i + 1, '"', scope, false);
        segments.push(...found.segments);
        i = found.end;
      } else if (this.expansionAt(i) !== undefined) {
        const found = this.expansion(i, scope, false, inDouble);
        segments.push(...found.segments);
        i = found.end;
      } else {
        i++;
      }
    }
    if (i >= src.length) this.unsure();
    return Math.min(i + 1, src.length);
  }

  /**
   * Text from `start` to the `close` that balances `open` (an array subscript or `$[ ]`), skipping
   * quotes and expansions. Returns the index past `close`.
   */
  balanced(start, open, close, scope, prints, segments = []) {
    const { src } = this;
    let depth = 0;
    let i = start;
    while (i < src.length) {
      const char = src[i];
      if (char === close && depth === 0) return i + 1;
      if (char === open) depth++;
      else if (char === close) depth--;
      if (char === "\\") {
        i += 2;
      } else if (char === "'") {
        const end = src.indexOf("'", i + 1);
        i = end === -1 ? src.length : end + 1;
      } else if (char === '"') {
        const found = this.double(i + 1, '"', scope, prints);
        segments.push(...found.segments);
        i = found.end;
      } else if (this.expansionAt(i) !== undefined) {
        const found = this.expansion(i, scope, prints);
        segments.push(...found.segments);
        i = found.end;
      } else {
        i++;
      }
    }
    this.unsure();
    return src.length;
  }

  /**
   * Arithmetic from `start` (past `((` or `$((`) to its `))`: the index past it, or undefined when
   * a lone `)` shows it is a subshell or a command substitution instead. A `;` does not: bash
   * reads `(( 1;2<<3 ))` as arithmetic (and fails at run time), so its `<<` is no here-document.
   */
  arithmetic(start, scope, segments = []) {
    const { src } = this;
    let depth = 0;
    let i = start;
    while (i < src.length) {
      const char = src[i];
      if (char === "(") {
        depth++;
        i++;
      } else if (char === ")") {
        if (depth > 0) {
          depth--;
          i++;
        } else {
          return src[i + 1] === ")" ? i + 2 : undefined;
        }
      } else if (char === "\\") {
        i += 2;
      } else if (char === '"') {
        const found = this.double(i + 1, '"', scope, false);
        segments.push(...found.segments);
        i = found.end;
      } else if (this.expansionAt(i) !== undefined) {
        const found = this.expansion(i, scope, false);
        segments.push(...found.segments);
        i = found.end;
      } else {
        i++;
      }
    }
    this.unsure();
    return src.length;
  }

  /**
   * The here-document delimiter word at `i`, with quotes and backslashes removed as the shell
   * removes them: `{ word, quoted, end }`, or undefined when there is none. Only a blank, a
   * newline or an operator ends it, so with CRLF line ends it ends in `\r`, as its closing line does.
   * A line continuation is removed (`EO\<newline>F` is `EOF`), `$'…'` and `$"…"` are quotes, and an
   * expansion is kept as written (`<<$(x)` ends at a `$(x)` line). Each of those, or a `$`, makes
   * the reader unsure, as bash may read them differently (`$'E\x4fF'` is `EOF`).
   */
  delimiterAt(i) {
    const { src } = this;
    let word = "";
    let quoted = false;
    let j = i;
    while (j < src.length && !METACHAR.test(src[j])) {
      const char = src[j];
      const next = src[j + 1];
      if (char === "\\" && next === "\n") {
        this.unsure();
        j += 2;
      } else if (char === "$" && next === "'") {
        const { text, end } = this.ansiC(j + 2);
        if (text.includes("\\")) this.unsure();
        word += text;
        quoted = true;
        j = end;
      } else if (char === "'" || char === '"' || (char === "$" && next === '"')) {
        const from = char === "$" ? j + 1 : j;
        const close = src.indexOf(src[from], from + 1);
        if (close === -1) {
          this.unsure();
          return undefined;
        }
        const text = src.slice(from + 1, close);
        if (src[from] === '"' && /[\\$`]/.test(text)) this.unsure();
        word += text;
        quoted = true;
        j = close + 1;
      } else if (char === "\\" && j + 1 < src.length) {
        word += next;
        quoted = true;
        j += 2;
      } else if (char === "`" || (char === "$" && "({[".includes(next ?? "\0"))) {
        this.unsure();
        const end = this.literalEnd(j);
        word += src.slice(j, end);
        j = end;
      } else {
        if (char === "$") this.unsure();
        word += char;
        j++;
      }
    }
    return word === "" ? undefined : { word, quoted, end: j };
  }

  /** Where the backtick, `$( )`, `${ }` or `$[ ]` at `j` ends, counting its brackets only. */
  literalEnd(j) {
    const { src } = this;
    if (src[j] === "`") {
      const close = src.indexOf("`", j + 1);
      return close === -1 ? src.length : close + 1;
    }
    const open = src[j + 1];
    const close = { "(": ")", "{": "}", "[": "]" }[open];
    let depth = 0;
    for (let k = j + 1; k < src.length; k++) {
      if (src[k] === open) depth++;
      else if (src[k] === close && --depth === 0) return k + 1;
    }
    return src.length;
  }

  /**
   * Reads the bodies of `docs` from `start`, each up to its delimiter line (or to the end, as in the
   * shell). In an unquoted body, a line that ends in a lone backslash goes on to the next line
   * before it is compared with the delimiter, as in bash. Inside a `$( )` (`stop` is `)`), bash 5.3
   * also ends a body at a line that starts with the delimiter and has a `)` after it (`EOF)`), and
   * reads the rest of that line as commands. Commands in an unquoted body's `$( )` and backticks
   * run, so they go into `out`. Returns where the reading goes on.
   */
  bodies(docs, start, scope, out, stop) {
    const { src } = this;
    let i = start;
    for (const doc of docs) {
      const lines = [];
      doc.closed = false;
      let midLine = false;
      while (i < src.length) {
        const from = i;
        let eol = src.indexOf("\n", i);
        let line = src.slice(i, eol === -1 ? src.length : eol);
        let joined = false;
        while (!doc.quoted && eol !== -1 && /(^|[^\\])(\\\\)*\\$/.test(line)) {
          const more = src.indexOf("\n", eol + 1);
          line = line.slice(0, -1) + src.slice(eol + 1, more === -1 ? src.length : more);
          eol = more;
          joined = true;
        }
        if (joined) this.unsure();
        i = eol === -1 ? src.length : eol + 1;
        const bare = doc.tabs ? line.replace(/^\t+/, "") : line;
        if (bare === doc.delimiter) {
          doc.closed = true;
          break;
        }
        if (stop === ")" && bare.startsWith(doc.delimiter)) {
          this.unsure();
          if (!joined && bare.slice(doc.delimiter.length).includes(")")) {
            doc.closed = true;
            midLine = true;
            i = from + (line.length - bare.length) + doc.delimiter.length;
            break;
          }
        }
        lines.push(bare);
      }
      doc.body = lines.join("\n");
      doc.read = true;
      if (doc.script) {
        // Fed to a shell, as decided before its body was read (it opened inside a `$( )`).
        const text = doc.body;
        out.push(...this.deeper(() => this.script(text, this.scopeIn(scope), false)));
      }
      if (!doc.quoted && doc.body !== "") {
        const reader = new Reader(doc.body, this.ctx);
        out.push(...this.deeper(() => reader.double(0, undefined, scope, false)).segments);
      }
      // The rest of the line is commands; a body still waiting has no closing line bash agrees on.
      if (midLine) break;
    }
    return i;
  }

  /**
   * `out` with the scripts its commands run inserted after each: what a shell reads from a
   * here-document, a here-string, a pipe or `-c`, and `eval`'s arguments. `own` is this list's own
   * commands, in order; `scriptOut` is true when a shell runs everything this list prints.
   */
  withScripts(out, own, scriptOut) {
    this.markText(own);
    if (!this.ctx.scripts) return out;
    const extra = new Map();
    for (const [k, seg] of own.entries()) {
      const scripts = this.scriptsOf(seg, k, own, scriptOut);
      if (scripts.length === 0) continue;
      const found = [];
      for (const { text, same } of scripts) {
        const scope = same ? seg.scope : this.scopeIn(seg.scope);
        found.push(...this.deeper(() => this.script(text, scope, false)));
      }
      extra.set(seg, found);
    }
    return out.flatMap((seg) => [seg, ...(extra.get(seg) ?? [])]);
  }

  /**
   * Marks each of `own` `inert` when it reads its stdin as text and so does every command it pipes
   * to, so nothing it is fed reaches anything that may run it (see `TEXT_READERS`). A pipe into a
   * compound command (`| while read l; do …`) or a subshell is not inert.
   */
  markText(own) {
    for (const [k, seg] of own.entries()) {
      let inert = true;
      for (let j = k; inert; j++) {
        const s = own[j];
        inert = readsText(s.words) && !s.procOut;
        if (s.end !== "|") break;
        const next = own[j + 1];
        inert &&=
          next !== undefined && next.scope === s.scope && !LEADING_KEYWORDS.has(next.words[0]);
      }
      seg.inert = inert;
    }
  }

  /** The scripts `own[k]` runs or feeds to a shell: `[{ text, same }]`, `same` for `eval`. */
  scriptsOf(seg, k, own, scriptOut) {
    const { name, args } = commandOf(seg.words);
    const scripts = [];
    const shells = this.feedsShell(seg, k, own);
    const fedToShell = scriptOut || shells.length > 0;
    // A shell that reads its stdin, which the reader read as its script: nothing it runs is hidden
    // from it. A shell that runs a file (`bash x.sh <<<""`, `echo | bash x.sh`) is not followed.
    if (seg.heredocs.length > 0 || seg.words.includes("<<<") || PRINTERS.has(name)) {
      for (const shell of shells) if (readsStdin(shell.words)) this.ctx.followed.add(shell);
    }
    if (fedToShell) {
      for (const doc of seg.heredocs) {
        // Read as commands, so no line of it is hidden.
        doc.seen = true;
        if (doc.read) scripts.push({ text: doc.body });
        else doc.script = true;
      }
      const at = seg.words.indexOf("<<<");
      if (at !== -1 && seg.words[at + 1] !== undefined) scripts.push({ text: seg.words[at + 1] });
      if (PRINTERS.has(name)) {
        const text = args.filter((word) => !/^-[neE]+$/.test(word)).join(" ");
        scripts.push({ text: text.replace(/\\n/g, "\n") });
      }
    }
    if (mayBeShell(seg.words)) {
      const flag = args.findIndex((word) => /^-[A-Za-z]*c[A-Za-z]*$/.test(word));
      const script = flag === -1 ? undefined : args.slice(flag + 1).find((w) => !/^[-+]/.test(w));
      if (script !== undefined) scripts.push({ text: script });
    }
    if (name === "eval") scripts.push({ text: args.join(" "), same: true });
    return scripts;
  }

  /**
   * The shells (or `source`) that read what reaches `own[k]`'s stdin (a here-document, a
   * here-string, what it prints into a pipe): none when no shell reads it.
   */
  feedsShell(seg, k, own) {
    const reads = (s) => mayBeShell(s.words) || SOURCES.has(commandOf(s.words).name);
    if (reads(seg)) return [seg];
    // Piped on to a shell, however many commands later.
    for (let j = k; own[j]?.end === "|" && j + 1 < own.length; j++) {
      if (reads(own[j + 1])) return [own[j + 1]];
    }
    // A redirect on a compound command (`{ bash; } <<EOF`, `done <<EOF`, `(bash) <<EOF`) feeds
    // every command in it.
    if (GROUP_CLOSERS.has(seg.words[0])) {
      let depth = 0;
      for (let j = k - 1; j >= 0; j--) {
        const first = own[j].words[0];
        if (reads(own[j])) return [own[j]];
        if (GROUP_CLOSERS.has(first)) depth++;
        else if (GROUP_OPENERS.has(first)) {
          if (depth === 0) break;
          depth--;
        }
      }
    }
    if (seg.words.length === 0 && own[k - 1]?.end === ")") {
      const id = own[k - 1].scope.at(-1);
      return own.filter((s) => s.scope.includes(id) && reads(s));
    }
    return [];
  }
}

/**
 * Splits a shell command into simple commands at `;`, `&`, `|`, newlines and parentheses, in the
 * order the shell runs them, with the commands of substitutions and of scripts the command runs
 * (see the reader's notes above) among them. Each has its words (quotes removed; an expansion such
 * as `$( )` kept as written), its output redirect targets, its here-documents
 * (`{ delimiter, quoted, body, closed }`), the separator that ended it (`end`) and the subshells it
 * sits in (`scope`). Best effort, not a full parser.
 *
 * `heredocs: false` reads `<<` as a word and a here-document's body lines as commands, the way the
 * guards read a command before here-documents were understood. `scripts: false` leaves out the
 * scripts other commands run (a substitution's own commands stay). When the reader is not sure of
 * its reading, the segments of that `heredocs: false` reading follow the first reading's; `lines:
 * false` leaves them out (for a guard that reads a body as the text it is, such as a PR body).
 */
export const splitCommands = (command, options = {}) => {
  const { segments, lines } = readings(command, options);
  return [...segments, ...lines];
};

/**
 * The command's segments as the reader reads it, and `lines`: when the reader is not sure of that
 * reading (see the reader's notes above), the same command read with `<<` as a word and every line
 * as a command, else empty. `lines: false` in `options` leaves that second reading out. `files:
 * false` does not count a file the command writes as a reason to doubt a text body (the
 * `apply_patch` adapter, which reads such a body as text, as it always has).
 */
const readings = (
  command,
  { heredocs = true, scripts = true, lines = true, files = true } = {},
) => {
  const ctx = {
    ids: 0,
    depth: 0,
    heredocs,
    scripts,
    carried: [],
    unsure: false,
    followed: new Set(),
  };
  const reader = new Reader(command, ctx);
  const read = reader.list(0, undefined, [], false);
  for (const doc of read.pending) doc.closed = false;
  const segments = read.segments.map(({ words, redirects, heredocs: docs, end, scope }) => ({
    words,
    redirects,
    end,
    scope,
    heredocs: docs.map(({ delimiter, quoted, body, closed }) => ({
      delimiter,
      quoted,
      body,
      closed: Boolean(closed),
    })),
  }));
  const docs = segments.flatMap((segment) => segment.heredocs);
  // The names of the files the command writes, any of which a here-document may have filled.
  const written = new Set(
    read.segments.flatMap(({ words, redirects }) => {
      const { name, args } = commandOf(words);
      const files = name === "tee" ? args.filter((word) => !word.startsWith("-")) : [];
      return [...redirects, ...files].map((file) => file.split("/").pop());
    }),
  );
  const unseen = read.segments.some(
    (segment) =>
      (!ctx.followed.has(segment) && runsUnseenScript(segment.words)) ||
      runsFile(segment.words, written),
  );
  // A file the command writes, or a command name it redefines, may run a body read as text.
  const loose = read.segments.some(redefinesName) || (files && read.segments.some(writesFile));
  const unsure =
    ctx.unsure ||
    docs.some((doc) => !doc.closed) ||
    (docs.length > 0 && (unseen || loose)) ||
    read.segments.some(hiddenHeredoc);
  if (!heredocs || !lines || !unsure) return { segments, lines: [] };
  return { segments, lines: readings(command, { heredocs: false, scripts }).segments };
};

/**
 * True when the segment has a here-document that may be run without the reader reading it as
 * commands: one no shell the reader followed reads, and whose reader is not inert (see
 * `markText`) or prints into a command that is not (`foo "$(cat <<EOF … EOF)"`, `x=$(cat <<EOF …)`).
 * `git commit -F - <<EOF`, `cat > notes.md <<EOF` and `git commit -m "$(cat <<'EOF' … )"` are text.
 */
const hiddenHeredoc = (segment) => {
  if (segment.heredocs.every((doc) => doc.seen)) return false;
  for (let at = segment; at; at = at.into) {
    if (!at.inert) return true;
  }
  return false;
};

/** Where a `cd` leads when the command does not say: a folder that cannot exist, so git fails there. */
export const UNKNOWN_FOLDER = "/dev/null/unknown-folder";

/**
 * The folder a path written in a command points at, from `dir`. Expands `~`, `$HOME`, `$PWD` and
 * `$CLAUDE_PROJECT_DIR`. Another variable, `~user`, a command substitution or a glob gives
 * `UNKNOWN_FOLDER`: only the shell knows where that goes.
 */
export const folderAt = (dir, word, cwd) => {
  const expanded = word
    .replace(/^~(?=\/|$)/, homedir())
    .replace(/\$\{?HOME\}?(?=\/|$)/, homedir())
    .replace(/\$\{?PWD\}?(?=\/|$)/, dir)
    .replace(/\$\{?CLAUDE_PROJECT_DIR\}?(?=\/|$)/, process.env.CLAUDE_PROJECT_DIR || cwd || ".");
  if (/[$`]/.test(expanded) || expanded.startsWith("~")) return UNKNOWN_FOLDER;
  const folder = resolve(dir, expanded);
  // `[`, `*` and the like are a glob, unless a folder really has that name (`app/[id]`).
  if (/[*?[\]{}]/.test(expanded) && !existsSync(folder)) return UNKNOWN_FOLDER;
  return folder;
};

/** The folders a glob such as `apps/gam?` matches from `dir`. Empty when `word` is not a plain glob. */
export const foldersMatching = (dir, word) => {
  if (!/[*?[]/.test(word) || /[$`~{}]/.test(word)) return [];
  let found = [word.startsWith("/") ? "/" : dir];
  for (const part of word.split("/").filter(Boolean)) {
    let pattern;
    try {
      pattern = new RegExp(
        `^${part
          .replace(/[.+^$()|\\]/g, "\\$&")
          .replace(/\*/g, ".*")
          .replace(/\?/g, ".")}$`,
      );
    } catch {
      // An unbalanced `[` is not a pattern the shell would expand either.
      return [];
    }
    found = found.flatMap((folder) => {
      if (!/[*?[]/.test(part)) return [resolve(folder, part)];
      try {
        return readdirSync(folder, { withFileTypes: true })
          .filter((entry) => entry.isDirectory() && pattern.test(entry.name))
          .map((entry) => resolve(folder, entry.name));
      } catch {
        return [];
      }
    });
    // Enough to be useful; a glob that matches more than this is not followed.
    if (found.length > 64) return [];
  }
  return found.filter((folder) => existsSync(folder));
};

/** The word a `cd` with these arguments names, or undefined when it names none this can read. */
const cdTarget = (args) => {
  const flags = args.filter((word) => /^-./.test(word) && word !== "--");
  if (flags.some((flag) => !/^-[LPe@]+$/.test(flag))) return undefined;
  return args.find((word) => !flags.includes(word) && word !== "--" && word !== "-");
};

/** The folder a `cd` with these arguments leads to, from `dir`. */
const folderAfterCd = (dir, args, cwd) => {
  const flags = args.filter((word) => /^-./.test(word) && word !== "--");
  // A flag this does not know may change what the next word means.
  if (flags.some((flag) => !/^-[LPe@]+$/.test(flag))) return UNKNOWN_FOLDER;
  const target = args.find((word) => !flags.includes(word) && word !== "--");
  if (target === undefined) return homedir();
  if (target === "-") return UNKNOWN_FOLDER;
  return folderAt(dir, target, cwd);
};

/**
 * The simple commands of a shell command, each with the folder it runs in once every `cd`, `pushd`
 * and `popd` before it is followed. A `cd` inside a subshell does not outlast it.
 *
 * `dir` is the best reading and is `UNKNOWN_FOLDER` when there is none. Reading a shell is a guess,
 * so whenever the folder is not certain, `others` lists every other folder the command might run
 * in: the ones it was in before, and always the folder the call started in. A guard checks them
 * all. `pending` is true when `dir` does not exist yet and was reached by `cd <folder> &&`, as in
 * `git clone x && cd x && …`. `unreadable` is true when a `cd` named a folder only the shell can
 * work out (a variable, a command substitution, `cd -`), so the real folder may be none of these.
 *
 * `pushd <folder>` moves like `cd` and keeps the folder it left on a stack; `popd` goes back to the
 * last one kept. A `pushd` or `popd` this can't follow (no folder, `+N`, `-n`, an empty stack) leads
 * where only the shell knows. `dirs -c` empties the stack, so a `popd` after it is one of those, and
 * so is a `popd` after the command sets or unsets `DIRSTACK` (also from any folder it put there).
 * `options` go to `splitCommands`.
 *
 * When the reader is not sure of its reading, the line-by-line reading follows, walked from the
 * start again. A `cd` there may be text in a here-document, so the folder the call started in
 * stays among the folders every later command might run in.
 */
export const walkCommands = (command, cwd, options) => {
  const { segments, lines } = readings(command, options);
  return [...walkSegments(segments, cwd, false), ...walkSegments(lines, cwd, true)];
};

/** `walkCommands` for one reading. With `doubt`, no `cd` is certain to have run. */
const walkSegments = (segments, cwd, doubt) => {
  const start = cwd || ".";
  let at = { dir: start, pending: false, unreadable: false, others: [] };
  // What each `pushd` left, innermost last: the state to return to and whether the push is certain.
  let stack = [];
  const real = (folders, dir) => [
    ...new Set(folders.filter((folder) => folder !== UNKNOWN_FOLDER && folder !== dir)),
  ];
  // The folder is no longer certain: keep every folder it might still be.
  const unsure = (from, dir, pending, extra = [], unreadable = from.unreadable) => ({
    dir,
    pending,
    unreadable,
    others: real([...from.others, from.dir, ...extra, start], dir),
  });
  // Only the shell knows where this leads.
  const lost = (from, extra = []) => unsure(from, UNKNOWN_FOLDER, false, extra, true);

  /** Where a `cd` (or `pushd`) with these arguments leaves the shell, from `at`. */
  const afterCd = (args, end) => {
    const dir = folderAfterCd(at.dir, args, cwd);
    // Where the same `cd` leads from each folder this might be instead.
    // A glob could match any of several folders, so each match is one more it might be.
    const target = cdTarget(args) ?? "";
    const fromOthers = [
      ...at.others.map((other) => folderAfterCd(other, args, cwd)),
      ...[at.dir, ...at.others].flatMap((from) => foldersMatching(from, target)),
    ].filter((folder) => folder !== UNKNOWN_FOLDER && existsSync(folder));
    // Only the shell knows where this `cd` goes, as opposed to a `cd` that may simply fail.
    const unreadable = at.unreadable || (dir === UNKNOWN_FOLDER && at.dir !== UNKNOWN_FOLDER);
    if (end === "|" || end === "&") {
      // Piped or sent to the background: whether the `cd` lasts depends on the shell.
      return unsure(at, UNKNOWN_FOLDER, false, [dir, ...fromOthers], unreadable);
    }
    if (dir !== UNKNOWN_FOLDER && existsSync(dir)) {
      // Certain only when the folder before it was. Otherwise an earlier `cd` may have failed
      // and skipped this one, so the earlier folders stay in play.
      return at.others.length === 0
        ? { dir, pending: false, unreadable: false, others: [] }
        : unsure(at, dir, false, fromOthers);
    }
    if (dir !== UNKNOWN_FOLDER && end === "&&") {
      // The folder is not there yet. Either an earlier step makes it, or the chain stops here.
      return unsure(at, dir, true, fromOthers);
    }
    // Only the shell knows, or the `cd` fails and `;` carries on from where the shell was.
    return unsure(at, UNKNOWN_FOLDER, false, fromOthers, unreadable);
  };

  const open = [];
  return segments.map((segment) => {
    // Leave the subshells that have closed, restoring the folder and stack each one started in.
    while (open.length > 0 && !segment.scope.includes(open.at(-1).id)) {
      ({ at, stack } = open.pop());
    }
    for (const id of segment.scope) {
      if (!open.some((entry) => entry.id === id)) open.push({ id, at, stack });
    }

    const here = at;
    const { name, args } = commandOf(segment.words);
    const lasts = segment.end !== "|" && segment.end !== "&";
    const plain = args.filter((word) => word !== "--");
    if (name === "cd") {
      at = afterCd(args, segment.end);
    } else if (name === "pushd") {
      if (plain.length !== 1 || /^[-+]/.test(plain[0])) {
        // No folder swaps the top two, `+N`/`-N` rotate and `-n` only keeps one: not followed.
        at = lost(at);
        if (lasts) stack = [...stack, { at: here, sure: false }];
      } else {
        at = afterCd(args, segment.end);
        // The push is certain when the `cd` is: the folder it left is on top.
        const sure = !at.pending && at.dir !== UNKNOWN_FOLDER && at.others.length === 0;
        if (lasts) stack = [...stack, { at: here, sure }];
      }
    } else if (name === "popd") {
      const top = stack.at(-1);
      if (plain.length > 0 || !top || top.changed) {
        // `popd +N`, `popd -n`, nothing pushed in this command, or a stack the command changed
        // through `DIRSTACK`: only the shell knows (among them, any folder put into `DIRSTACK`).
        at = lost(at, top ? [top.at.dir, ...(top.changed ?? [])] : []);
      } else if (!lasts) {
        at = unsure(at, UNKNOWN_FOLDER, false, [top.at.dir]);
      } else {
        stack = stack.slice(0, -1);
        at = top.sure ? top.at : unsure(top.at, top.at.dir, false, [at.dir, ...at.others]);
      }
    } else if (name === "dirs" && args.some((word) => /^-[a-z]*c/.test(word))) {
      // `dirs -c` clears the stack: a `popd` after it fails and stays where it is.
      stack = [];
    } else if (segment.words.some((word) => /^DIRSTACK\b/.test(word))) {
      // `DIRSTACK[1]=<folder>` or `unset DIRSTACK` changes where a `popd` goes.
      const put = segment.words
        .map((word) => /^DIRSTACK(?:\[[^\]]*\])?\+?=(.+)$/.exec(word)?.[1])
        .filter((word) => word !== undefined)
        .flatMap((word) => [here.dir, ...here.others].map((from) => folderAt(from, word, cwd)));
      stack = stack.map((entry) => ({ ...entry, changed: [...(entry.changed ?? []), ...put] }));
    } else if (here.pending && segment.end !== "&&") {
      // The `&&` chain ends here. If the `cd` failed, what follows runs in an earlier folder.
      at = unsure(at, UNKNOWN_FOLDER, false);
    }
    if (doubt && at.dir !== start && !at.others.includes(start)) {
      at = { ...at, others: real([...at.others, start], at.dir) };
    }
    return { ...segment, ...here };
  });
};

const GIT_OPTIONS_WITH_VALUE = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace"]);

/** For a `git` command: its subcommand, the subcommand's arguments, and any `-C <dir>`. */
export const gitCommand = (words) => {
  const { name, args } = commandOf(words);
  if (name !== "git") return undefined;
  let dir;
  let i = 0;
  while (i < args.length && args[i].startsWith("-")) {
    if (args[i] === "-C") dir = args[i + 1];
    i += GIT_OPTIONS_WITH_VALUE.has(args[i]) ? 2 : 1;
  }
  return { sub: args[i] ?? "", args: args.slice(i + 1), dir };
};

const WRITE_COMMANDS = new Set([
  "rm",
  "mv",
  "cp",
  "tee",
  "touch",
  "truncate",
  "dd",
  "ln",
  "chmod",
  "chown",
  "patch",
  "rsync",
  "install",
  "unlink",
  "rmdir",
  "ed",
  "ex",
  "vi",
  "vim",
  "nano",
]);
const GIT_WRITE_SUBCOMMANDS = new Set([
  "mv",
  "rm",
  "checkout",
  "restore",
  "apply",
  "stash",
  "clean",
]);
// `git stash <one of these>` leaves the working files' uncommitted changes in place.
const STASH_KEEPS_WORK = new Set([
  "list",
  "show",
  "pop",
  "apply",
  "drop",
  "branch",
  "clear",
  "create",
]);

/**
 * For a git command that throws away uncommitted work across a folder or the whole repo
 * (`clean`, `stash`, `checkout -- .`, `restore <dir>`, `switch -f`, `reset --hard`): the files it
 * would hit. Returns undefined when git cannot list the uncommitted files.
 */
const filesGitWouldDiscard = (sub, args, dir, pending) => {
  const flags = args.filter((word) => word.startsWith("-"));
  const has = (...names) => flags.some((flag) => names.includes(flag));
  const short = (letter) =>
    flags.some((flag) => /^-[A-Za-z]+$/.test(flag) && flag.includes(letter));

  let kinds;
  let everywhere = false;
  if (sub === "clean") {
    if (has("--dry-run") || short("n")) return [];
    kinds = ["untracked"];
    everywhere = true;
  } else if (sub === "stash") {
    if (STASH_KEEPS_WORK.has(args[0])) return [];
    const all = has("--include-untracked", "--all") || short("u") || short("a");
    kinds = all ? ["tracked", "untracked"] : ["tracked"];
    everywhere = true;
  } else if (sub === "reset") {
    if (!has("--hard", "--merge")) return [];
    kinds = ["tracked"];
    everywhere = true;
  } else if (sub === "checkout" || sub === "restore" || sub === "switch") {
    const force = has("--force", "--discard-changes") || short("f");
    // Making a branch keeps the work, unless it is forced: `git checkout -f -b x` and
    // `git switch -f -c x <start>` both discard it.
    const makesBranch = has("-b", "-B", "-c", "-C", "--orphan", "--create", "--force-create");
    if (makesBranch && !force) return [];
    // `restore --staged` alone only unstages.
    const staged = has("--staged") || short("S");
    if (sub === "restore" && staged && !has("--worktree") && !short("W")) return [];
    kinds = ["tracked"];
    everywhere = force;
    if (sub === "switch" && !everywhere) return [];
  } else {
    return [];
  }

  // Words that are not flags may be paths. A branch name resolves to a path that holds nothing.
  // `git stash` takes a message and a subcommand as words, so only what follows `--` counts there.
  // The value of `git clean -e <pattern>` is not a path.
  const words = (sub === "stash" ? args.slice(args.indexOf("--") + 1 || args.length) : args).filter(
    (word, i, list) => !word.startsWith("-") && !/^(-e|--exclude)$/.test(list[i - 1] ?? ""),
  );
  // A glob or a `:(magic)` pathspec can reach anything, so it does not narrow the command.
  const wide = words.some((word) => /[*?[]/.test(word) || word.startsWith(":"));
  const scopes = words.map((word) => resolve(dir, word));
  const narrowed = (sub === "clean" || sub === "stash") && scopes.length > 0;
  // A folder that is yet to be made (`git clone x && cd x && …`) holds no work to lose.
  if (pending) return [];
  // A folder only the shell can work out: a discard that reaches across it cannot be checked.
  // Changing branch (`git checkout <branch>`) keeps the work, so that stays allowed.
  if (dir === UNKNOWN_FOLDER) {
    const reaches = everywhere || sub === "restore" || args.includes("--") || args.includes(".");
    return reaches ? undefined : [];
  }
  const files = uncommittedFiles(dir);
  if (files === undefined) return undefined;
  return kinds
    .flatMap((kind) => files[kind])
    .filter(
      (file) =>
        wide ||
        (everywhere && !narrowed) ||
        scopes.some((scope) => file === scope || file.startsWith(`${scope}/`)),
    );
};

const INTERPRETERS = new Set([
  "python",
  "python3",
  "node",
  "ruby",
  "perl",
  "php",
  "deno",
  "bun",
  "tsx",
  "osascript",
  "awk",
]);
const SHELLS = new Set(["bash", "sh", "zsh", "eval"]);

/**
 * Looks for a shell command that would change a protected path.
 * `isProtected(absolutePath, { moves })` decides; `moves` is true for commands that remove or move
 * whole trees, so a guard can also protect the folders above its files.
 * `discards: false` leaves out git commands that throw away uncommitted work.
 * Returns a short reason, or undefined. Best effort: it reads the command, it does not run it.
 */
export const findShellWrite = (command, cwd, isProtected, { discards = true } = {}) => {
  // `dir` follows `cd` through the command, so relative paths resolve from the right folder.
  // When the folder is not certain, a path is checked from every folder it might be.
  for (const { words, redirects, dir, pending, unreadable, others } of walkCommands(command, cwd)) {
    const known = (folders) => [...new Set(folders.filter((folder) => folder !== UNKNOWN_FOLDER))];
    const folders = known([dir, ...others]);
    const protectedFrom = (bases, word, moves) =>
      !word.startsWith("-") && bases.some((base) => isProtected(resolve(base, word), { moves }));
    const names = (word, moves = false) => protectedFrom(folders, word, moves);

    const target = redirects.find((word) => names(word));
    if (target) return `it redirects output into ${target}`;

    const { name, args } = commandOf(words);
    const git = gitCommand(words);

    if (git) {
      // `git -C <folder>` runs there, so its paths resolve from that folder. A `-C` this cannot
      // read, or one that names no folder, falls back to the folders the command runs in.
      const gitDir = git.dir ? folderAt(dir, git.dir, cwd) : dir;
      const viaC = git.dir ? folders.map((base) => folderAt(base, git.dir, cwd)) : [];
      const sureOfC = viaC.every((folder) => folder !== UNKNOWN_FOLDER && existsSync(folder));
      const globbed = git.dir ? folders.flatMap((base) => foldersMatching(base, git.dir)) : [];
      const gitFolders = known(
        git.dir ? [...viaC, ...globbed, ...(sureOfC ? [] : folders)] : folders,
      );

      if (GIT_WRITE_SUBCOMMANDS.has(git.sub)) {
        const moves = git.sub === "mv" || git.sub === "rm";
        const hit = git.args.find((word) => protectedFrom(gitFolders, word, moves));
        if (hit) return `git ${git.sub} would change ${hit}`;
      }
      if (discards) {
        // The target is a folder only the shell can work out, so it may be none of the candidates.
        const blind = git.dir ? /[$`]/.test(git.dir) : unreadable || folders.length === 0;
        if (blind && filesGitWouldDiscard(git.sub, git.args, UNKNOWN_FOLDER, false) === undefined) {
          return `git ${git.sub} can discard uncommitted work, and the folder it runs in cannot be read from the command (run it from the repo folder or with git -C <literal path>)`;
        }
        for (const folder of gitFolders) {
          const yetToBeMade = pending && !git.dir && folder === dir;
          const atRisk = filesGitWouldDiscard(git.sub, git.args, folder, yetToBeMade);
          // Git not answering in a folder that is there is not the same as nothing to lose.
          if (atRisk === undefined && folder === gitDir && existsSync(folder)) {
            return `git ${git.sub} can discard uncommitted work, and git could not list what is at risk there (run it from the repo folder or with git -C <path>)`;
          }
          const lost = atRisk?.find((file) => isProtected(file, { moves: false }));
          if (lost) return `git ${git.sub} would discard uncommitted work in ${lost}`;
        }
      }
    } else if (WRITE_COMMANDS.has(name)) {
      const moves = name === "rm" || name === "mv" || name === "rsync";
      const hit = args.find((word) => names(word, moves));
      if (hit) return `${name} would change ${hit}`;
    } else if (name === "sed" || name === "perl") {
      const inPlace = args.some((word) => /^-[A-Za-z]*i/.test(word) || word === "--in-place");
      const hit = inPlace && args.find((word) => names(word));
      if (hit) return `${name} would edit ${hit} in place`;
    } else if (name === "find") {
      const acts = args.some((word) => word === "-delete" || word.startsWith("-exec"));
      const hit = acts && args.find((word) => names(word, true));
      if (hit) return `find would change files under ${hit}`;
    } else if (SHELLS.has(name)) {
      for (const script of args.filter((word) => !word.startsWith("-"))) {
        for (const folder of unreadable ? [...folders, UNKNOWN_FOLDER] : folders) {
          const reason = findShellWrite(script, folder, isProtected, { discards });
          if (reason) return reason;
        }
      }
    }

    // A script can write anywhere, so an interpreter plus a protected path anywhere in the command
    // is refused. Read the file in a separate command if that is all that is needed.
    if (INTERPRETERS.has(name)) {
      const mentioned = command.split(/[\s'"`=:,;()[\]{}<>]+/).find((word) => word && names(word));
      if (mentioned) return `it runs ${name} in a command that names ${mentioned}`;
    }
  }
  return undefined;
};
