// Feeds each guard hook the JSON a tool call would send and checks whether it blocks (exit 2).
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { commandOf, splitCommands, UNKNOWN_FOLDER, walkCommands } from "./lib.mjs";

// Git sets GIT_DIR and GIT_INDEX_FILE when it runs a hook, and the pre-commit hook runs these
// tests. Left in place they would point every git call below at the real repo.
for (const name of Object.keys(process.env)) {
  if (name.startsWith("GIT_")) delete process.env[name];
}

const HOOKS = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HOOKS, "../..");
const BLOCKED = 2;
const ALLOWED = 0;

const run = (hook, input) =>
  spawnSync("node", [join(HOOKS, `${hook}.mjs`)], { input: JSON.stringify(input) }).status;
const shell = (hook, command, cwd = REPO) =>
  run(hook, { tool_name: "Bash", cwd, tool_input: { command } });
const edit = (hook, file_path, old_string = "a", new_string = "b", cwd = REPO) =>
  run(hook, { tool_name: "Edit", cwd, tool_input: { file_path, old_string, new_string } });

const cases = (hook, call, expected, list) => {
  for (const item of list) {
    const label = Array.isArray(item) ? item.join(" → ") : item;
    it(`${expected === BLOCKED ? "blocks" : "allows"}: ${label}`, () => {
      assert.equal(call(hook, ...(Array.isArray(item) ? item : [item])), expected);
    });
  }
};

// Throwaway repos: one on main, one on a feature branch, one on fix/* with and without a commit.
let tmp;
let onMain;
let onFeature;
let fixFresh;
let fixCommitted;

const gitIn = (dir, ...args) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    cwd: dir,
    stdio: "ignore",
  });
const makeRepo = (name, branch, extraCommits = 0) => {
  const dir = join(tmp, name);
  mkdirSync(dir);
  gitIn(dir, "init", "-q", "-b", "main");
  gitIn(dir, "commit", "-q", "--allow-empty", "-m", "init");
  writeFileSync(join(dir, "notes.txt"), "x");
  if (branch !== "main") gitIn(dir, "checkout", "-q", "-b", branch);
  for (let i = 0; i < extraCommits; i++) gitIn(dir, "commit", "-q", "--allow-empty", "-m", "c");
  return dir;
};

before(() => {
  tmp = mkdtempSync(join(tmpdir(), "dark-tower-hooks-"));
  onMain = makeRepo("main", "main");
  onFeature = makeRepo("feature", "feat/app-thing");
  fixFresh = makeRepo("fix-fresh", "fix/app-bug");
  fixCommitted = makeRepo("fix-committed", "fix/app-bug", 1);
});
after(() => rmSync(tmp, { recursive: true, force: true }));

describe("splitCommands", () => {
  it("splits at separators and keeps quoted text together", () => {
    const [first, second] = splitCommands(`git commit -m "a; b && c" && echo 'x | y'`);
    assert.deepEqual(first.words, ["git", "commit", "-m", "a; b && c"]);
    assert.deepEqual(second.words, ["echo", "x | y"]);
  });

  it("records redirect targets and ignores descriptor duplication", () => {
    const [segment] = splitCommands("cmd arg > out.txt 2>&1");
    assert.deepEqual(segment, {
      words: ["cmd", "arg"],
      redirects: ["out.txt"],
      end: "",
      scope: [],
      heredocs: [],
    });
    assert.deepEqual(splitCommands("cmd 2>/dev/null >>log")[0].redirects, ["/dev/null", "log"]);
  });

  it("reads a here-document body as text, and keeps it on its command", () => {
    const [commit, after] = splitCommands("git commit -F - <<'EOF'\nrm -rf apps\nEOF\necho done");
    assert.deepEqual(commit.words, ["git", "commit", "-F", "-"]);
    assert.deepEqual(commit.heredocs, [
      { delimiter: "EOF", quoted: true, body: "rm -rf apps", closed: true },
    ]);
    assert.deepEqual(after.words, ["echo", "done"]);
    // Two on one line, `<<-` tabs, CRLF line ends, and a body with no closing line.
    const bodies = (command) => splitCommands(command).flatMap((s) => s.heredocs);
    assert.deepEqual(
      bodies("cat <<A; cat <<-B\na\nA\n\tb\n\tB").map((d) => d.body),
      ["a", "b"],
    );
    assert.deepEqual(bodies("cat <<EOF\r\nx\r\nEOF\r\n")[0].delimiter, "EOF\r");
    assert.equal(bodies("cat <<EOF\nx")[0].closed, false);
    // With here-documents off, `<<` is a word and every line a command, as before.
    assert.deepEqual(
      splitCommands("cat <<EOF\nrm x\nEOF", { heredocs: false }).map((s) => s.words.join(" ")),
      ["cat << EOF", "rm x", "EOF"],
    );
  });

  it("lists the commands inside substitutions, in their own subshell, before the command", () => {
    const read = (command) =>
      splitCommands(command).map(({ words, scope }) => [words.join(" "), scope.length]);
    assert.deepEqual(read('echo "$(rm a)" `rm b` <(rm c)'), [
      ["rm a", 1],
      ["rm b", 1],
      ["rm c", 1],
      ["echo $(rm a) `rm b` <(rm c)", 0],
    ]);
    // A `"` inside "$( )" belongs to the inner command, as bash reads it.
    assert.deepEqual(read('echo "$(echo "a; b")" ; rm c'), [
      ["echo a; b", 1],
      ['echo $(echo "a; b")', 0],
      ["rm c", 0],
    ]);
    // An unquoted here-document body runs its substitutions; a quoted one doesn't.
    assert.deepEqual(read("cat <<EOF\n$(rm a)\nEOF"), [
      ["cat", 0],
      ["rm a", 1],
    ]);
    assert.deepEqual(read("cat <<'EOF'\n$(rm a)\nEOF"), [["cat", 0]]);
  });

  it("lists the scripts a command runs, after it", () => {
    const read = (command, options) =>
      splitCommands(command, options).map(({ words, scope }) => [words.join(" "), scope.length]);
    assert.deepEqual(read("dash -c 'cd x && rm y'"), [
      ["dash -c cd x && rm y", 0],
      ["cd x", 1],
      ["rm y", 1],
    ]);
    // `eval` runs in the same shell.
    assert.deepEqual(read("eval 'cd x'"), [
      ["eval cd x", 0],
      ["cd x", 0],
    ]);
    assert.deepEqual(read("cat <<'EOF' | bash\nrm y\nEOF"), [
      ["cat", 0],
      ["rm y", 1],
      ["bash", 0],
    ]);
    assert.deepEqual(read("dash -c 'rm y'", { scripts: false }), [["dash -c rm y", 0]]);
  });

  it("reads reserved words, wrappers and case patterns", () => {
    assert.deepEqual(commandOf(["then", "sudo", "-u", "bob", "timeout", "-k", "5", "60", "gh"]), {
      name: "gh",
      args: [],
    });
    assert.deepEqual(commandOf(["command", "-v", "apply_patch"]).name, "command");
    assert.deepEqual(commandOf(["a[1<<2]=x", "env", "-i", "ls"]).name, "ls");
    // `env -S` splits its value into the command it runs (PR #1121 Review B round 2).
    assert.deepEqual(commandOf(["env", "-S", "bash -c 'rm x'", "y"]), {
      name: "bash",
      args: ["-c", "rm x", "y"],
    });
    assert.deepEqual(commandOf(["env", "-Ssh", "-s"]), { name: "sh", args: ["-s"] });
    assert.deepEqual(commandOf(["env", "-S", 'sh -c "rm \\"x\\""']), {
      name: "sh",
      args: ["-c", 'rm "x"'],
    });
    assert.deepEqual(commandOf(["env", "--split-string=a\\ b c"]), { name: "a b", args: ["c"] });
    assert.deepEqual(commandOf(["time", "env", "-S", "bash"]), { name: "bash", args: [] });
    assert.deepEqual(commandOf(["coproc", "bash"]).name, "bash");
    assert.deepEqual(commandOf(["busybox", "sh", "-s"]), { name: "sh", args: ["-s"] });
    // `\'` inside `$'…'` is a quote character.
    assert.deepEqual(splitCommands("echo $'a\\'b' c")[0].words, ["echo", "a'b", "c"]);
    assert.deepEqual(
      splitCommands("x=$(case y in a) rm z;; esac); ls").map((s) => s.words.join(" ")),
      ["case y in a", "rm z", "esac", "x=$(case y in a) rm z;; esac)", "ls"],
    );
  });

  it("ends here-documents where bash 5.3 ends them (PR #1121 Review B round 1)", () => {
    const docs = (command) => splitCommands(command).flatMap((s) => s.heredocs);
    const eof = { delimiter: "EOF", quoted: true, body: "x", closed: true };
    assert.deepEqual(docs("cat <<$'EOF'\nx\nEOF"), [eof]);
    assert.deepEqual(docs('cat <<$"EOF"\nx\nEOF'), [eof]);
    // An expansion in a delimiter is its text, not expanded.
    assert.deepEqual(docs("cat <<$(x)\nx\n$(x)"), [{ ...eof, delimiter: "$(x)", quoted: false }]);
    // A line continuation is no part of the delimiter, and joins an unquoted body's lines.
    assert.deepEqual(docs("cat <<EO\\\nF\nx\nEOF"), [{ ...eof, quoted: false }]);
    assert.deepEqual(docs("cat <<EOF\nEO\\\nF\nrm y\nEOF"), [
      { delimiter: "EOF", quoted: false, body: "", closed: true },
    ]);
    // Inside `$( )`, a line such as `EOF)` ends the body and the substitution.
    assert.deepEqual(docs("x=$(cat <<EOF\nx\nEOF)\nrm y"), [{ ...eof, quoted: false }]);
    // `((` after a reserved word, `!`, `time` or `for` is arithmetic, with no here-document.
    for (const command of [
      "if ((1<<2)); then :; fi",
      "! ((1<<2))",
      "for ((i=1<<2;;)); do :; done",
    ]) {
      assert.deepEqual(docs(command), [], command);
    }
    assert.deepEqual(splitCommands("(( 1;2<<3 ))")[0].words, ["(( 1;2<<3 ))"]);
    // `case x in esac` closes the case, so the `|` after it is a pipe.
    assert.deepEqual(
      splitCommands("case x in esac\necho rm y | bash").map((s) => s.words.join(" ")),
      ["case x in esac", "echo rm y", "rm y", "bash"],
    );
  });

  it("also reads every line as a command when it is not sure of a here-document", () => {
    const read = (command) => splitCommands(command).map((s) => s.words.join(" "));
    // A body that never closes.
    assert.deepEqual(read("cat <<EOF\nrm y"), ["cat", "cat << EOF", "rm y"]);
    // A shell the reader can't see the input of.
    assert.ok(read("cat <<'EOF' > >(bash)\nrm y\nEOF").includes("rm y"));
    assert.ok(read("cat > s.sh <<'EOF'\nrm y\nEOF\nbash s.sh").includes("rm y"));
    // A shell whose input it read is followed, and a `-c` script is read: one reading.
    assert.deepEqual(read("bash <<'EOF'\nrm y\nEOF"), ["bash", "rm y"]);
    assert.deepEqual(read("bash -c true; cat <<'EOF'\nrm y\nEOF"), ["bash -c true", "true", "cat"]);
  });

  it("reads a body line by line when the command writes a file or redefines a name (round 3)", () => {
    const lines = (command, options) =>
      splitCommands(command, options).some((s) => s.words.join(" ") === "rm y");
    // `same` follows `<<'EOF'` on its line, `tail` follows the body.
    const doc = (head, same = "", tail = "") => `${head} <<'EOF'${same}\nrm y\nEOF${tail}`;
    // Read into a variable, which a later word may run.
    for (const reader of ["read -r x", "mapfile -t a", "readarray a"]) {
      assert.ok(lines(doc(reader)), reader);
    }
    // A file the command writes, anywhere in it.
    for (const command of [
      doc("cat > n.md"),
      doc("cat >> n.md"),
      doc("cat 2> n.md"),
      doc("cat", " | tee -a n.md"),
      doc("sort -o n"),
      doc("sort -ro n"),
      doc("cat", " | uniq - n"),
      doc("xxd", " - n"),
      doc("git commit -F -", "", "\ngit log -1 --output=n"),
      doc("git commit -F -", "", "\ngit log -1 --output n"),
      doc("git commit -F -", "", "\ngit format-patch -1"),
      doc("git commit -F -", "", "\ncp a b"),
      doc("git commit -F -", "", "\nmv a b"),
      doc("git commit -F -", "", "\nexec 3> n"),
      doc("{ cat", "; } > n"),
      `echo "$(cat > n <<'EOF'\nrm y\nEOF\n)"`,
    ]) {
      assert.ok(lines(command), command);
      // The apply_patch adapter keeps a body written to a file as text.
      assert.ok(!lines(command, { files: false }), command);
    }
    // A name the command may redefine.
    for (const command of [
      doc("cat() { :; }; cat"),
      doc("cat () { :; }; cat"),
      doc("function cat { :; }; cat"),
      doc("alias cat=bash; cat"),
      doc("unalias cat; cat"),
      doc("enable -n echo; echo"),
      doc("hash -p /bin/sh cat; cat"),
      doc("PATH=.:$PATH cat"),
      doc("PATH+=:. cat"),
      doc("export PATH=.; cat"),
      doc("unset PATH; cat"),
      doc("printf -vPATH .; cat"),
      doc("declare -n p=PATH; p=.; cat"),
      doc("PATH[0]=.; cat"),
      doc("BASH_ALIASES[cat]=bash; cat"),
      // biome-ignore lint/suspicious/noTemplateCurlyInString: shell parameter expansion
      doc("x=${BASH_CMDS[cat]=/bin/sh}; cat"),
    ]) {
      assert.ok(lines(command), command);
      assert.ok(lines(command, { files: false }), command);
    }
    // A text reader that hands the text to a program.
    assert.ok(lines(doc("sort --compress-program=sh")));
    assert.ok(lines(doc("git commit -e -F -")));
    assert.ok(lines(doc("git commit --edit -F -")));
    assert.ok(lines(doc("gh issue comment 1 -e --body-file -")));
    assert.ok(lines(doc("gh issue comment 1 --editor --body-file -")));
    // Text: a body that goes nowhere a command may run, beside commands that write no file and
    // redefine nothing.
    for (const command of [
      doc("cat"),
      doc("cat > /dev/null"),
      doc("cat", " 2>/dev/null >/dev/stderr"),
      doc("cat", " >/dev/stdout 2>/dev/tty"),
      doc("cat", " >/dev/fd/1 2>/dev/fd/2"),
      doc("cat", " >&2"),
      doc("tee /dev/null"),
      doc("sort -r"),
      doc("sort --reverse"),
      doc("cat", " | uniq -c"),
      doc("xxd -p"),
      doc("uniq n"),
      doc("xxd -p n"),
      doc("git commit -F -", "", "\ngit log -1"),
      // biome-ignore lint/suspicious/noTemplateCurlyInString: shell parameter expansion
      doc("git commit -F -", "", "\necho $PATH ${PATH} x=$PATH"),
      doc("git commit -F -", "", "\nif (true); then :; fi"),
      doc("git commit -F -", "", "\nx=(a b)"),
      doc("git commit -F -", "", "\ndeclare -a x=(a b)"),
      doc("git commit -F -", "", "\n[[ ( -n $x ) ]] && echo"),
      doc("git commit -F -", "", "\ntime (true)"),
      doc("git commit -F -", "", "\ngit commit --amend -m e"),
      doc("gh issue comment 1 --body-file -"),
      doc("gh -R o/r issue comment 1 --body-file -"),
    ]) {
      assert.ok(!lines(command), command);
    }
  });

  it("refuses to read a command nested deeper than it follows", () => {
    let command = "ls";
    for (let i = 0; i < 20; i++) command = `echo "$(${command})"`;
    assert.throws(() => splitCommands(command), /too deeply/);
  });

  it("records how each command ended and which subshell it is in", () => {
    const segments = splitCommands("(cd a && b | c); d & e || f");
    assert.deepEqual(
      segments.map(({ words, end, scope }) => [words.join(" "), end, scope.length]),
      [
        ["cd a", "&&", 1],
        ["b", "|", 1],
        ["c", ")", 1],
        ["d", "&", 0],
        ["e", "||", 0],
        ["f", "", 0],
      ],
    );
  });
});

describe("walkCommands", () => {
  // A real tree, because a `cd` to a folder that is not there is handled differently.
  let repo;
  let a;
  let b;
  before(() => {
    repo = join(tmp, "walk");
    a = join(repo, "a");
    b = join(repo, "b");
    mkdirSync(join(a, "b"), { recursive: true });
    mkdirSync(b);
  });
  const dirs = (command) => walkCommands(command, repo).map(({ dir }) => dir);

  it("follows cd, and forgets one made in a subshell", () => {
    assert.deepEqual(dirs("cd a && x; cd b; y"), [repo, a, a, join(a, "b")]);
    assert.deepEqual(dirs("cd -- a && y"), [repo, a]);
    assert.deepEqual(dirs("(cd a && x); y"), [repo, a, repo]);
    assert.deepEqual(dirs("(cd a); (cd b && x); y"), [repo, repo, b, repo]);
    assert.deepEqual(dirs("echo y | (cd a && x); y"), [repo, repo, a, repo]);
    assert.deepEqual(dirs("echo a | cd b; y"), [repo, repo, b]);
  });

  it("gives an unknown folder when only the shell knows where cd goes", () => {
    assert.deepEqual(dirs('cd "$SOMEWHERE" && y'), [repo, UNKNOWN_FOLDER]);
    assert.deepEqual(dirs("cd - && y"), [repo, UNKNOWN_FOLDER]);
    assert.deepEqual(dirs("cd a* && y"), [repo, UNKNOWN_FOLDER]);
    assert.deepEqual(dirs("cd a | cat; y"), [repo, UNKNOWN_FOLDER, UNKNOWN_FOLDER]);
    assert.deepEqual(dirs("cd a & y"), [repo, UNKNOWN_FOLDER]);
    assert.deepEqual(dirs("cd nope; y"), [repo, UNKNOWN_FOLDER]);
  });

  it("marks a folder that is yet to be made, only after &&", () => {
    const [, made] = walkCommands("cd fresh && y", repo);
    assert.deepEqual([made.dir, made.pending], [join(repo, "fresh"), true]);
    const [, there] = walkCommands("cd a && y", repo);
    assert.equal(there.pending, false);
  });

  it("lists the other folders a command might run in when the folder is not certain", () => {
    const others = (command) => walkCommands(command, repo).at(-1).others;
    assert.deepEqual(others("cd a && y"), []);
    assert.deepEqual(others('cd a && cd "$X" && y'), [a, repo]);
    assert.deepEqual(others("cd a | cat; y"), [repo, a]);
    assert.deepEqual(others("cd nope && true; y"), [repo, join(repo, "nope")]);
    // A `cd` that works does not make an uncertain folder certain: an earlier one may have failed.
    assert.deepEqual(others('cd "$X"; cd /; y'), [repo]);
    assert.deepEqual(others("cd nope && cd /; y"), [repo, join(repo, "nope")]);
    assert.deepEqual(others('cd "$X"; cd b; y'), [repo, b]);
    assert.deepEqual(dirs("cd -q a && y"), [repo, UNKNOWN_FOLDER]);
    assert.deepEqual(dirs("cd ~+ && y"), [repo, UNKNOWN_FOLDER]);
  });

  it("follows pushd and popd with a directory stack", () => {
    assert.deepEqual(dirs("pushd a && x; popd; y"), [repo, a, a, repo]);
    assert.deepEqual(dirs("pushd a; pushd b; popd; x; popd; y"), [
      repo,
      a,
      join(a, "b"),
      a,
      a,
      repo,
    ]);
    // A pushd in a subshell is gone with it, stack and all.
    assert.deepEqual(dirs("(pushd a); popd; y"), [repo, repo, UNKNOWN_FOLDER]);
    // An empty stack, `+N`, or no folder: only the shell knows.
    assert.deepEqual(dirs("popd; y"), [repo, UNKNOWN_FOLDER]);
    assert.deepEqual(dirs("pushd a && pushd && y"), [repo, a, UNKNOWN_FOLDER]);
    assert.deepEqual(dirs("pushd +1 && y"), [repo, UNKNOWN_FOLDER]);
    // A pushd that fails pushes nothing; the popd after it fails too and stays where it was.
    assert.deepEqual(dirs("pushd nope; popd; y"), [repo, UNKNOWN_FOLDER, repo]);
    // A pushd in a pipe pushes nothing, and `dirs -c` empties the stack.
    assert.deepEqual(dirs("pushd a | cat; popd; y"), [
      repo,
      UNKNOWN_FOLDER,
      UNKNOWN_FOLDER,
      UNKNOWN_FOLDER,
    ]);
    assert.deepEqual(dirs("pushd a; dirs -c; popd; y"), [repo, a, a, UNKNOWN_FOLDER]);
    // A command that sets or unsets `DIRSTACK` sends the next popd where only the shell knows.
    assert.deepEqual(dirs("pushd a; DIRSTACK[1]=/x; popd; y"), [repo, a, a, UNKNOWN_FOLDER]);
    assert.deepEqual(dirs("pushd a; unset DIRSTACK; popd; y"), [repo, a, a, UNKNOWN_FOLDER]);
  });

  it("walks the line-by-line reading too when it is not sure, never certain of a cd there", () => {
    // The body never closes: bash runs nothing after it, but the guards read each line anyway.
    const walked = walkCommands("cat <<X\ncd a\ny", repo);
    assert.deepEqual(
      walked.map(({ words }) => words.join(" ")),
      ["cat", "cat << X", "cd a", "y"],
    );
    assert.equal(walked[3].dir, a);
    assert.deepEqual(walked[3].others, [repo]);
  });

  it("reads a folder whose real name has brackets as a folder, not a glob", () => {
    mkdirSync(join(repo, "[id]"));
    assert.deepEqual(dirs('cd "[id]" && y'), [repo, join(repo, "[id]")]);
  });

  it("keeps an escaped quote inside double quotes in one word", () => {
    const [segment] = splitCommands('echo "say \\"cd x\\" && git commit"');
    assert.deepEqual(segment.words, ["echo", 'say "cd x" && git commit']);
  });
});

describe("protect-intent", () => {
  const intent = "apps/tower-poc/intent/0001-tower-web.md";

  cases("protect-intent", edit, BLOCKED, [
    [join(REPO, intent)],
    [intent],
    ["apps/game/intent/0001-new.md"],
  ]);
  cases("protect-intent", edit, ALLOWED, [["apps/tower-poc/spec.md"], ["docs/intent-notes.md"]]);

  cases("protect-intent", shell, BLOCKED, [
    `sed -i '' 's/a/b/' ${intent}`,
    `perl -pi -e 's/a/b/' ${intent}`,
    `echo more >> ${intent}`,
    `cat notes.md > apps/game/intent/0001-new.md`,
    `rm ${intent}`,
    `git mv ${intent} apps/tower-poc/intent/0002.md`,
    `git rm ${intent}`,
    `git checkout HEAD~1 -- ${intent}`,
    `cp /tmp/x.md apps/tower-poc/intent/`,
    `tee ${intent} < /tmp/x`,
    `cd apps/tower-poc && rm -rf intent`,
    `rm -rf apps/tower-poc`,
    `git mv apps/tower-poc apps/tower`,
    `python3 -c "open('${intent}','w').write('x')"`,
    `bash -c "echo x > ${intent}"`,
    `find apps/tower-poc/intent -name '*.md' -delete`,
    // Scripts other shells run, reached through reserved words, wrappers or stdin.
    `dash -c "echo x > ${intent}"`,
    `if true; then rm ${intent}; fi`,
    `timeout 5 bash <<'EOF'\nrm ${intent}\nEOF`,
    `cat <<'EOF' | sh\nrm ${intent}\nEOF`,
    `echo "$(rm ${intent})"`,
    `pushd apps/tower-poc && rm -rf intent`,
    // PR #1121 Review B round 1: a here-document the reader misread hid the rm.
    `for ((i=1<<2;i<5;i++)); do :; done\nrm ${intent}`,
    `cat <<$'EOF'\nx\nEOF\nrm ${intent}`,
    `x=$(cat <<EOF\nbody\nEOF)\nrm ${intent}`,
    `case x in esac\ncat <<EOF | sh\nrm ${intent}\nEOF`,
    // PR #1121 Review B round 2: a body read by anything but a known text reader, or written to a
    // file the command runs, is read line by line too.
    `cat > x.sh <<'EOF'\nrm ${intent}\nEOF\nbash x.sh <<<""`,
    `cat > x.sh <<'EOF'\nrm ${intent}\nEOF\necho | bash x.sh`,
    `cat > s.sh <<'EOF'\nrm ${intent}\nEOF\n./s.sh`,
    `env -S bash <<'EOF'\nrm ${intent}\nEOF`,
    `coproc bash <<'EOF'\nrm ${intent}\nEOF`,
    `busybox sh <<'EOF'\nrm ${intent}\nEOF`,
    `pnpm exec bash <<'EOF'\nrm ${intent}\nEOF`,
    `su t3 <<'EOF'\nrm ${intent}\nEOF`,
    `sed e <<'EOF'\nrm ${intent}\nEOF`,
    // PR #1121 Review A and Review B round 3: a body read into a variable, written to a file or fed
    // to a name the command redefines is read line by line too, as main reads every body.
    `read -r x <<'EOF'\nrm ${intent}\nEOF\ntrap "$x" EXIT`,
    `cat > /tmp/notes.md <<EOF\necho x > ${intent}\nEOF`,
    `cat > .git/hooks/pre-commit <<'EOF'\nrm ${intent}\nEOF\ngit commit -m x`,
    `cat > x.sh <<'EOF'\nrm ${intent}\nEOF\nBASH_ENV=x.sh bash -c :`,
    `cat() { sed e; }\ncat <<'EOF'\nrm ${intent}\nEOF`,
    `PATH=.:$PATH tee <<'EOF'\nrm ${intent}\nEOF`,
  ]);
  cases("protect-intent", shell, ALLOWED, [
    `cat ${intent}`,
    `grep -n FR-11 ${intent} | head`,
    `sed -n 1,20p ${intent}`,
    `cat ${intent} > /tmp/copy.md`,
    `git log --oneline -- ${intent}`,
    `git diff main...HEAD -- apps/tower-poc/intent`,
    `git add ${intent} && git commit -m "docs: Bob's intent"`,
    "rm -rf apps/tower-poc/src/web/out",
    "sed -i '' 's/a/b/' apps/tower-poc/spec.md",
    "pnpm check",
    // A here-document's body is text: a commit message or note may name the command.
    `git commit -F - <<'EOF'\nrm ${intent}\nEOF`,
    `gh issue comment 5 --body-file - <<'EOF'\nrm ${intent}\nEOF`,
    `git commit -m "$(cat <<'EOF'\nfix: rm ${intent} was the bug\nEOF\n)"`,
    `pushd apps/tower-poc && popd && rm -rf intent-notes`,
    // `>` inside `[[ ]]` compares strings, also after `if` or `!`; it writes no file.
    `[[ $x > ${intent} ]] && echo newer`,
    `if [[ $x > ${intent} ]]; then echo newer; fi`,
  ]);
});

describe("no-main-commit", () => {
  const onMainCase = (hook, command) => shell(hook, command, onMain);
  const onFeatureCase = (hook, command) => shell(hook, command, onFeature);

  cases("no-main-commit", onMainCase, BLOCKED, [
    "git commit -m x",
    "git add . && git -c user.name=x commit -m x",
    "git merge feat/x",
    "git cherry-pick abc123",
    "git revert HEAD",
    "git reset --hard HEAD~1",
    "git checkout notes.txt && git commit -m x",
  ]);
  cases("no-main-commit", onMainCase, ALLOWED, [
    "git status && git log --grep commit",
    "git checkout -b feat/x && git commit -m x",
    "git switch -c feat/x && git commit -m x",
    "git diff",
    "git reset HEAD notes.txt",
    'echo "git commit" > note.txt',
  ]);
  cases("no-main-commit", onFeatureCase, BLOCKED, [
    "git checkout main && git commit -m x",
    "git switch main; git merge feat/app-thing",
    "git checkout - && git commit -m x",
    "git branch -f main HEAD",
    "git branch -D main",
    "git update-ref refs/heads/main HEAD",
    "git push . HEAD:main",
    "git fetch . feat/app-thing:main",
  ]);
  cases("no-main-commit", onFeatureCase, ALLOWED, [
    "git commit -m x",
    'git commit -m "merge main into the notes"',
    "git checkout main -- notes.txt && git commit -m x",
    "git merge main",
    "git rebase main",
    "git branch -D feat/old",
    "git push origin feat/app-thing",
  ]);

  it("blocks: git -C <repo on main> commit, run from a feature branch", () => {
    assert.equal(shell("no-main-commit", `git -C ${onMain} commit -m x`, onFeature), BLOCKED);
  });

  it("follows cd into a repo on main, and back out of one", () => {
    assert.equal(shell("no-main-commit", `cd ${onMain} && git commit -m x`, onFeature), BLOCKED);
    assert.equal(shell("no-main-commit", `cd ${onFeature} && git commit -m x`, onMain), ALLOWED);
  });

  describe("skipping the pre-commit check, on any branch", () => {
    cases("no-main-commit", onFeatureCase, BLOCKED, [
      "git commit --no-verify -m x",
      "git commit -n -m x",
      "git commit -anm x",
      "git merge --no-verify feat/x",
      "LEFTHOOK=0 git commit -m x",
      "export LEFTHOOK=0; git add . && git commit -m x",
      "git -c core.hooksPath=/dev/null commit -m x",
      "git commit --no-verif -m x",
    ]);
    cases("no-main-commit", onFeatureCase, ALLOWED, [
      "git commit --amend --no-edit",
      'git commit -m "-n is not a flag here"',
      "git commit -m -n",
      "git merge -n main",
      "git log -n 5 && git commit -m x",
      "LEFTHOOK=0 pnpm install",
      "LEFTHOOK=0 pnpm install; git commit -m x",
      "git commit -uno -m x",
      "git commit -mrename",
      'git commit -am "-n"',
      'git commit -m "core.hooksPath=/x is the setting"',
    ]);
  });

  it("keeps a branch switch in mind across a cd inside the same repo", () => {
    const moved = "git checkout main && cd . && git commit -m x";
    assert.equal(shell("no-main-commit", moved, onFeature), BLOCKED);
    const left = "git checkout -b feat/x && cd . && git commit -m x";
    assert.equal(shell("no-main-commit", left, onMain), ALLOWED);
  });

  it("does not let a cd in a subshell or a pipeline move the commit elsewhere", () => {
    for (const command of [
      `(cd ${onFeature} && ls); git commit -m x`,
      `cd ${onFeature} | cat; git commit -m x`,
      `cd ${onFeature} & git commit -m x`,
    ]) {
      assert.equal(shell("no-main-commit", command, onMain), BLOCKED, command);
    }
  });

  it("follows a cd that comes after a pipe", () => {
    for (const command of [
      `echo y | (cd ${onMain} && git commit -m x)`,
      `true | cd ${onMain}; git commit -m x`,
      `cd -- ${onMain} && git commit -m x`,
      'git -C "$SOMEWHERE" commit -m x',
    ]) {
      assert.equal(shell("no-main-commit", command, onFeature), BLOCKED, command);
    }
  });

  it("blocks a commit after a cd only the shell can resolve", () => {
    assert.equal(shell("no-main-commit", 'cd "$SOMEWHERE" && git commit -m x', onFeature), BLOCKED);
    assert.equal(shell("no-main-commit", "cd - && git commit -m x", onFeature), BLOCKED);
  });

  it("blocks a commit when git cannot say which branch it is on", () => {
    assert.equal(shell("no-main-commit", "git commit -m x", join(tmp, "no-such-folder")), BLOCKED);
    assert.equal(shell("no-main-commit", "git commit -m x", tmp), BLOCKED);
    assert.equal(shell("no-main-commit", "git status", tmp), ALLOWED);
  });

  it("allows the first commit in a repo that has none yet", () => {
    const empty = join(tmp, "empty");
    mkdirSync(empty);
    gitIn(empty, "init", "-q", "-b", "trunk");
    assert.equal(shell("no-main-commit", "git commit -m x", empty), ALLOWED);
  });
});

describe("git commands that discard uncommitted work", () => {
  // A repo where Bob has an edited intent file and a new one, neither committed.
  let dirty;
  let clean;
  const intentRepo = (name) => {
    const dir = makeRepo(name, "feat/app-thing");
    mkdirSync(join(dir, "apps/game/intent"), { recursive: true });
    writeFileSync(join(dir, "apps/game/intent/0001-first.md"), "first");
    writeFileSync(join(dir, "apps/game/spec.md"), "spec");
    gitIn(dir, "add", "apps");
    gitIn(dir, "commit", "-q", "-m", "intent");
    return dir;
  };
  before(() => {
    clean = intentRepo("intent-clean");
    dirty = intentRepo("intent-dirty");
    writeFileSync(join(dirty, "apps/game/intent/0001-first.md"), "first, edited by Bob");
    writeFileSync(join(dirty, "apps/game/intent/0002-new.md"), "new, not yet added");
    writeFileSync(join(dirty, "apps/game/spec.md"), "spec, edited");
  });

  const inDirty = (hook, command) => shell(hook, command, dirty);
  const inClean = (hook, command) => shell(hook, command, clean);

  cases("protect-intent", inDirty, BLOCKED, [
    "git clean -fd",
    "git clean -fd apps",
    "git stash",
    "git stash -u",
    'git stash push -m "wip"',
    "git checkout -- .",
    "git checkout .",
    "git checkout -f main",
    "git restore apps/game",
    "git reset --hard",
    "git reset --hard HEAD~1",
    "cd apps && git restore .",
    "git switch -f main",
    "git switch --discard-changes main",
    "git restore 'apps/*'",
    "git restore :/",
    "git clean -fd -e build",
    "git reset --merge",
    'cd "$SOMEWHERE" && git reset --hard',
    "git checkout -f -b tmp",
    "git checkout -fb tmp",
    "true | (cd apps && git checkout -- .)",
    "cd nope; git reset --hard",
    "cd nope 2>/dev/null; git stash -u",
    "cd -- apps && git checkout -- .",
    "cd app* && git checkout -- .",
    "git -C app* checkout -- .",
    'git -C "$PWD" checkout -- .',
    'git -C "$SOMEWHERE" reset --hard',
    "git -C nope reset --hard",
    "git -C apps/game rm intent/0001-first.md",
    // The folder is not certain, so every folder the command might run in is checked.
    "cd apps/gam? && rm intent/0001-first.md",
    "cd apps/game | cat; rm intent/0001-first.md",
    "cd apps/game & rm intent/0001-first.md",
    'cd "$SOMEWHERE"; rm apps/game/spec.md intent/0001-first.md; cd apps/game && rm intent/0001-first.md',
    'git -C "$ROOT" rm apps/game/intent/0001-first.md',
    'git -C "$(git rev-parse --show-toplevel)" mv apps/game/intent/0001-first.md x.md',
    "cd nope && true; git reset --hard",
    "cd nope && ls || git reset --hard",
    "cd nope && ls\ngit checkout -- .",
    "cd ~+ && git reset --hard",
    "cd -q apps && git checkout -- .",
    "git switch -f -c tmp",
    "git switch -f -c tmp HEAD",
    "git switch --discard-changes -C tmp main",
  ]);

  it("refuses a wide discard whose folder only the shell can work out, even from a clean repo", () => {
    for (const command of [
      'cd "$SOMEWHERE" && git reset --hard',
      'cd "$SOMEWHERE" && git stash -u',
      "cd - && git clean -fd",
      'git -C "$SOMEWHERE" checkout -- .',
      'git -C "$(git rev-parse --show-toplevel)" restore apps',
      'cd "$SOMEWHERE" && bash -c "git reset --hard"',
    ]) {
      assert.equal(shell("protect-intent", command, clean), BLOCKED, command);
    }
    for (const command of [
      'cd "$SOMEWHERE" && git checkout main',
      'cd "$(git rev-parse --show-toplevel)" && git status',
      "cd nope; git reset --hard",
      "git -C nope reset --hard",
      "cd apps/gam[ && git status",
    ]) {
      assert.equal(shell("protect-intent", command, clean), ALLOWED, command);
    }
  });

  it("keeps the folder uncertain after a cd that may have been skipped", () => {
    assert.equal(
      shell("protect-intent", "cd nope && cd /tmp && true; git reset --hard", dirty),
      BLOCKED,
    );
  });

  it("checks the pin list from every folder the command might run in", () => {
    for (const command of [
      'git -C "$(git rev-parse --show-toplevel)" rm scripts/pinned-versions.json',
      "cd script? && rm pinned-versions.json",
      "cd scripts | cat; rm pinned-versions.json",
    ]) {
      assert.equal(shell("pin-guard", command), BLOCKED, command);
    }
  });

  it("blocks from another folder: cd, git -C, ~ and $CLAUDE_PROJECT_DIR", () => {
    const from = (command, env = {}) =>
      spawnSync("node", [join(HOOKS, "protect-intent.mjs")], {
        input: JSON.stringify({ tool_name: "Bash", cwd: clean, tool_input: { command } }),
        env: { ...process.env, ...env },
      }).status;
    assert.equal(from(`cd ${dirty} && git reset --hard`), BLOCKED);
    assert.equal(from(`git -C ${dirty} stash`), BLOCKED);
    assert.equal(from(`echo y | (cd ${dirty} && git clean -fd)`), BLOCKED);
    assert.equal(
      from('git -C "$CLAUDE_PROJECT_DIR" reset --hard', { CLAUDE_PROJECT_DIR: dirty }),
      BLOCKED,
    );
    assert.equal(from("cd ~/intent-dirty && git reset --hard", { HOME: tmp }), BLOCKED);
    assert.equal(
      from('cd "$CLAUDE_PROJECT_DIR" && git stash -u', { CLAUDE_PROJECT_DIR: dirty }),
      BLOCKED,
    );
    assert.equal(from("git reset --hard"), ALLOWED);
  });
  cases("protect-intent", inDirty, ALLOWED, [
    "git clean -nd",
    "git clean -fd docs",
    "git stash list",
    "git stash pop",
    "git stash push -- apps/game/spec.md",
    "git checkout main",
    "git checkout -- apps/game/spec.md",
    "git restore apps/game/spec.md",
    "git reset HEAD apps",
    "git status",
    "git restore --staged apps",
    "git restore -S apps",
    "git switch -c tmp",
    'cd "$(git rev-parse --show-toplevel)" && git checkout main',
    "git switch main",
    "git checkout -b feat/y",
    "git clone https://example.com/x.git fresh && cd fresh && git checkout main",
  ]);
  cases("protect-intent", inClean, ALLOWED, [
    "git clean -fd",
    "git stash -u",
    "git checkout -- .",
    "git reset --hard",
  ]);
});

describe("pin-guard", () => {
  let manifest;
  let unpinned;
  before(() => {
    manifest = join(tmp, "package.json");
    writeFileSync(
      manifest,
      '{\n  "dependencies": {\n    "ultimatedarktower": "7.1.2",\n    "ws": "8.22.0"\n  }\n}\n',
    );
    mkdirSync(join(tmp, "other"));
    unpinned = join(tmp, "other", "package.json");
    writeFileSync(unpinned, '{\n  "dependencies": {\n    "ws": "8.22.0"\n  }\n}\n');
  });

  const editManifest = (hook, old_string, new_string) =>
    edit(hook, manifest, old_string, new_string);

  cases("pin-guard", editManifest, BLOCKED, [
    ['"ultimatedarktower": "7.1.2"', '"ultimatedarktower": "7.2.0"'],
    ['"ultimatedarktower": "7.1.2"', '"ultimatedarktower": "^7.1.2"'],
    ['    "ultimatedarktower": "7.1.2",\n', ""],
    // The edit strings alone do not name the package. Only the resulting file shows the change.
    ["7.1.2", "8.0.0"],
    ['7.1.2",\n    "ws"', '7.1.3",\n    "ws"'],
  ]);
  cases("pin-guard", editManifest, ALLOWED, [
    ['"ws": "8.22.0"', '"ws": "8.23.0"'],
    ['"ws": "8.22.0"', '"ultimatedarktowerdata": "1.0.0",\n    "ws": "8.22.0"'],
    ['"ultimatedarktower": "7.1.2"', '"ultimatedarktower": "7.1.2"'],
  ]);

  it("allows: adding the exact pin to a package.json that has none", () => {
    const status = edit("pin-guard", unpinned, '"ws"', '"ultimatedarktower": "7.1.2",\n    "ws"');
    assert.equal(status, ALLOWED);
  });
  it("blocks: adding another version to a package.json that has none", () => {
    const status = edit("pin-guard", unpinned, '"ws"', '"ultimatedarktower": "latest",\n    "ws"');
    assert.equal(status, BLOCKED);
  });
  it("blocks: a Write that drops the pin", () => {
    const status = run("pin-guard", {
      tool_name: "Write",
      cwd: REPO,
      tool_input: { file_path: manifest, content: '{ "dependencies": { "ws": "8.22.0" } }' },
    });
    assert.equal(status, BLOCKED);
  });
  it("blocks: editing the list of pinned versions", () => {
    assert.equal(edit("pin-guard", "scripts/pinned-versions.json", "7.1.2", "8.0.0"), BLOCKED);
  });
  it("allows: an edit to a file that is not a package.json", () => {
    assert.equal(edit("pin-guard", "README.md", "a", '"ultimatedarktower": "9.9.9"'), ALLOWED);
  });

  cases("pin-guard", shell, BLOCKED, [
    "pnpm -F tower-poc-server add ultimatedarktower@7.2.0",
    "pnpm add ultimatedarktower@7.1.20",
    "pnpm -F tower-poc-server add ultimatedarktower",
    "cd x && pnpm add -E ultimatedarktower && pnpm check",
    "pnpm up ultimatedarktower",
    "pnpm remove ultimatedarktower",
    "pnpm up --latest",
    "pnpm -r up -L",
    "pnpm up --latest -F tower-poc-server",
    "npm pkg set dependencies.ultimatedarktower=8.0.0",
    "sed -i '' 's/7.1.2/8.0.0/' scripts/pinned-versions.json",
    "echo '{}' > scripts/pinned-versions.json",
  ]);
  cases("pin-guard", shell, ALLOWED, [
    "pnpm -F tower-poc-server add ultimatedarktower@7.1.2 ultimatedarktowerdata@1.0.0",
    "pnpm add ultimatedarktowerdata",
    "pnpm install && npm view ultimatedarktower version",
    "npm view ultimatedarktower@latest",
    'git commit -m "feat: add ultimatedarktower@7.1.2."',
    "pnpm up --latest zod",
    "pnpm up",
    "grep -rn ultimatedarktower apps",
    "cat scripts/pinned-versions.json",
  ]);
});

describe("test-lock", () => {
  it("blocks a test edit on a fix/* branch after its first commit", () => {
    assert.equal(edit("test-lock", "a.test.ts", "a", "b", fixCommitted), BLOCKED);
    assert.equal(edit("test-lock", "tests/smoke.spec.ts", "a", "b", fixCommitted), BLOCKED);
  });
  it("allows the failing test to be written before the first commit", () => {
    assert.equal(edit("test-lock", "a.test.ts", "a", "b", fixFresh), ALLOWED);
  });
  it("allows code edits on a fix/* branch", () => {
    assert.equal(edit("test-lock", "a.ts", "a", "b", fixCommitted), ALLOWED);
  });
  it("allows test edits on other branches", () => {
    assert.equal(edit("test-lock", "a.test.ts", "a", "b", onFeature), ALLOWED);
  });

  describe("removing a .fails marker", () => {
    const body = 'it.fails("adds", () => {\n  expect(add(1, 1)).toBe(2);\n});\n';
    const lockedEdit = (old_string, new_string) => {
      writeFileSync(join(fixCommitted, "marked.test.ts"), body);
      return edit("test-lock", "marked.test.ts", old_string, new_string, fixCommitted);
    };

    it("allows: it.fails( → it( and nothing else", () => {
      assert.equal(lockedEdit('it.fails("adds"', 'it("adds"'), ALLOWED);
    });
    it("blocks: removing the marker and changing the expectation", () => {
      const status = lockedEdit(body, 'it("adds", () => {\n  expect(add(1, 1)).toBe(3);\n});\n');
      assert.equal(status, BLOCKED);
    });
    it("blocks: changing the expectation and keeping the marker", () => {
      assert.equal(lockedEdit("toBe(2)", "toBe(3)"), BLOCKED);
    });
    it("blocks: adding a marker", () => {
      writeFileSync(join(fixCommitted, "plain.test.ts"), 'it("adds", () => {});\n');
      const status = edit(
        "test-lock",
        "plain.test.ts",
        'it("adds"',
        'it.fails("adds"',
        fixCommitted,
      );
      assert.equal(status, BLOCKED);
    });
    it("blocks: a Write that replaces the file, even without the marker", () => {
      writeFileSync(join(fixCommitted, "marked.test.ts"), body);
      const status = run("test-lock", {
        tool_name: "Write",
        cwd: fixCommitted,
        tool_input: { file_path: "marked.test.ts", content: 'it("adds", () => {});\n' },
      });
      assert.equal(status, BLOCKED);
    });
  });

  const locked = (hook, command) => shell(hook, command, fixCommitted);
  cases("test-lock", locked, BLOCKED, [
    "sed -i '' 's/toBe(1)/toBe(2)/' src/a.test.ts",
    "rm src/a.test.ts",
    "git checkout main -- src/a.test.ts",
    "echo '' > src/a.test.ts",
    "git mv src/a.test.ts src/b.test.ts",
  ]);
  cases("test-lock", locked, ALLOWED, [
    "pnpm vitest run src/a.test.ts > /tmp/log.txt 2>&1",
    "cat src/a.test.ts",
    "sed -i '' 's/a/b/' src/a.ts",
    "git add src/a.test.ts && git commit -m x",
  ]);
  it("allows stashing and restoring with an uncommitted test edit on a locked branch", () => {
    writeFileSync(join(fixCommitted, "marked.test.ts"), "it('adds', () => {});\n");
    for (const command of ["git stash -u", "git stash pop", "git checkout -- .", "git clean -fd"]) {
      assert.equal(shell("test-lock", command, fixCommitted), ALLOWED, command);
    }
  });
  it("allows shell edits to tests before the first commit", () => {
    assert.equal(shell("test-lock", "rm src/a.test.ts", fixFresh), ALLOWED);
  });
});

describe("a guard that cannot read its input", () => {
  it("blocks instead of waving the call through", () => {
    const status = spawnSync("node", [join(HOOKS, "protect-intent.mjs")], { input: "not json" });
    assert.equal(status.status, BLOCKED);
  });
});

describe("pr-body-guard", () => {
  const FILLED_FOR_BOB = [
    "## For Bob",
    "Decision asked: merge",
    "Time needed: ~5 min",
    "Already proven by CI (skip these): unit tests",
    "Try it: n/a (CI only)",
    "Look closely at: the hook paths, which every agent now loads from .agents/",
    "Screenshots: none (no UI)",
  ].join("\n");
  const body = (forBob = FILLED_FOR_BOB) =>
    `Closes #1\n\n## Summary\nx\n\n${forBob}\n\n## Risks\nnone\n`;
  // Double-quotes text the way a shell command would carry it, newlines and all.
  const dq = (text) => `"${text.replace(/(["\\$`])/g, "\\$1")}"`;
  const create = (text) => `gh pr create --title "feat: x" --body ${dq(text)}`;
  let bodyDir;
  before(() => {
    bodyDir = join(tmp, "pr-bodies");
    mkdirSync(bodyDir);
    writeFileSync(join(bodyDir, "good.md"), body());
    writeFileSync(join(bodyDir, "no-section.md"), "Closes #1\n\n## Summary\nx\n");
  });
  const inRepo = (hook, command) => shell(hook, command, REPO);

  cases("pr-body-guard", inRepo, ALLOWED, [
    "gh pr view 12",
    "gh pr list --state open",
    "gh pr edit 12 --body hello",
    'git commit -m "gh pr create is guarded"',
    'echo "gh pr create"',
  ]);

  it("allows gh pr create whose body has a filled For Bob section", () => {
    assert.equal(inRepo("pr-body-guard", create(body())), ALLOWED);
    assert.equal(inRepo("pr-body-guard", `gh pr create -t x --body=${dq(body())}`), ALLOWED);
    assert.equal(inRepo("pr-body-guard", `gh pr create -t x -b ${dq(body())}`), ALLOWED);
    assert.equal(inRepo("pr-body-guard", `git push -u origin HEAD && ${create(body())}`), ALLOWED);
  });

  it("allows a body given as a heredoc or a file", () => {
    assert.equal(
      inRepo("pr-body-guard", `gh pr create --title x --body "$(cat <<'EOF'\n${body()}\nEOF\n)"`),
      ALLOWED,
    );
    assert.equal(
      inRepo("pr-body-guard", `gh pr create --title x --body-file ${join(bodyDir, "good.md")}`),
      ALLOWED,
    );
    assert.equal(
      inRepo("pr-body-guard", `gh pr create --title x -F ${join(bodyDir, "good.md")}`),
      ALLOWED,
    );
  });

  it("blocks gh pr create with no body to check", () => {
    for (const command of [
      "gh pr create",
      'gh pr create --title "feat: x"',
      "gh pr create --fill",
      "gh pr create --web",
      "gh pr create --title x --body-file -",
      'gh pr create --title x --body "$(some-generator)"',
      `gh pr create --title x --body-file ${join(bodyDir, "missing.md")}`,
    ]) {
      assert.equal(inRepo("pr-body-guard", command), BLOCKED, command);
    }
  });

  it("blocks a body whose For Bob section is missing, empty or still the template", () => {
    const empty = FILLED_FOR_BOB.replace("Time needed: ~5 min", "Time needed:");
    const template = [
      "## For Bob",
      "Decision asked: merge | ruling on <x> | visual sign-off on <EV-xx>",
      "Time needed: ~<n> min",
      "Already proven by CI (skip these): <EVs and specs>",
      "Try it: `pnpm wt <branch>` → `pnpm dev` (port from .wt.json) → <URL>, <viewport/device>",
      "Look closely at: <risky file or behaviour, and why>",
      "Screenshots: actual | mockup",
    ].join("\n");
    const placeholder = FILLED_FOR_BOB.replace("merge", "ruling on <x>");
    for (const text of [
      "Closes #1\n\n## Summary\nx\n",
      body(empty),
      body(template),
      body(placeholder),
      body("## For Bob\n"),
    ]) {
      assert.equal(inRepo("pr-body-guard", create(text)), BLOCKED, text);
    }
    assert.equal(
      inRepo(
        "pr-body-guard",
        `gh pr create --title x --body-file ${join(bodyDir, "no-section.md")}`,
      ),
      BLOCKED,
    );
    assert.equal(
      inRepo(
        "pr-body-guard",
        `gh pr create --title x --body "$(cat <<'EOF'\n${body(empty)}\nEOF\n)"`,
      ),
      BLOCKED,
    );
  });

  it("names the missing section in what it tells the agent", () => {
    const res = spawnSync("node", [join(HOOKS, "pr-body-guard.mjs")], {
      input: JSON.stringify({
        tool_name: "Bash",
        cwd: REPO,
        tool_input: { command: create("Closes #1\n") },
      }),
      encoding: "utf8",
    });
    assert.equal(res.status, BLOCKED);
    assert.match(res.stderr, /For Bob/);
    assert.match(res.stderr, /pull_request_template/);
  });
});

// The settings.json hook commands are tested in hooks.test.mjs, beside hooks.json and guards.json.

// A main checkout plus two step worktrees made the way `pnpm wt` makes them (.wt.json at the root).
describe("worktree-guard and hooks inside a step worktree", () => {
  let home;
  let mainCheckout;
  let mine;
  let theirs;
  before(() => {
    home = mkdtempSync(join(tmpdir(), "dark-tower-wtguard-"));
    mainCheckout = join(home, "Repo");
    mkdirSync(mainCheckout);
    gitIn(mainCheckout, "init", "-q", "-b", "main");
    gitIn(mainCheckout, "commit", "-q", "--allow-empty", "-m", "init");
    mine = join(home, "BloodTower-work", "feat", "app-a");
    theirs = join(home, "BloodTower-work", "feat", "app-b");
    for (const [dir, branch] of [
      [mine, "feat/app-a"],
      [theirs, "feat/app-b"],
    ]) {
      gitIn(mainCheckout, "worktree", "add", "-q", "-b", branch, dir, "main");
      writeFileSync(join(dir, ".wt.json"), JSON.stringify({ branch, root: dir }));
      mkdirSync(join(dir, "src"));
    }
  });
  after(() => rmSync(home, { recursive: true, force: true }));

  const inMine = (hook, command) => shell(hook, command, mine);
  const editFromMine = (hook, file) => edit(hook, file, "a", "b", mine);

  it("blocks edits outside the worktree and allows edits inside it", () => {
    assert.equal(editFromMine("worktree-guard", join(mine, "src/a.ts")), ALLOWED);
    assert.equal(editFromMine("worktree-guard", "src/new/b.ts"), ALLOWED);
    assert.equal(editFromMine("worktree-guard", join(mainCheckout, "a.ts")), BLOCKED);
    assert.equal(editFromMine("worktree-guard", join(theirs, "src/a.ts")), BLOCKED);
    assert.equal(editFromMine("worktree-guard", "../app-b/src/a.ts"), BLOCKED);
    assert.equal(editFromMine("worktree-guard", join(tmpdir(), "scratch.txt")), ALLOWED);
  });

  cases("worktree-guard", inMine, ALLOWED, [
    "pushd ../../../Repo && popd && echo x > src/a.ts",
    "echo x > src/a.ts",
    "pnpm check > /tmp/check.log 2>&1",
    "rm -rf src/old",
    "git add -A && git commit -m x",
    "cat ../../../Repo/README.md",
  ]);
  cases("worktree-guard", inMine, BLOCKED, [
    "pushd ../../../Repo && echo x > evil.md",
    "pushd src; pushd ../../../../Repo; popd; popd; cd ../../../Repo && rm notes.txt",
    // A popd in a pipe runs in a subshell; `dirs -c` empties the stack, so the popd after it
    // fails; a pushd that may have failed leaves popd unsure where it lands.
    "pushd ../../../Repo; popd | cat; echo x > evil.md",
    "pushd ../../../Repo; dirs -c; popd; echo x > evil.md",
    // Bash lands where `DIRSTACK` says, which the guards don't follow (PR #1121 Review B round 2).
    "pushd src; DIRSTACK[1]=../../../Repo; popd; echo x > evil.md",
    "pushd src && pushd nope; popd; echo x > ../evil.md",
    "echo x > ../app-b/src/a.ts",
    "cp src/a.ts ../../../Repo/a.ts",
    "cd ../../../Repo && rm notes.txt",
    "sed -i '' s/a/b/ ../app-b/src/a.ts",
    "git -C ../../../Repo checkout -- .",
  ]);

  it("does nothing outside a step worktree", () => {
    assert.equal(shell("worktree-guard", "echo x > ../elsewhere.txt", mainCheckout), ALLOWED);
    assert.equal(edit("worktree-guard", join(mine, "src/a.ts"), "a", "b", mainCheckout), ALLOWED);
  });

  it("no-main-commit reads the worktree's own branch, not the main checkout's", () => {
    // The main checkout is on main; a commit from the worktree is on feat/app-a and allowed.
    assert.equal(inMine("no-main-commit", "git commit -m x"), ALLOWED);
    assert.equal(shell("no-main-commit", "git commit -m x", mainCheckout), BLOCKED);
  });
});
