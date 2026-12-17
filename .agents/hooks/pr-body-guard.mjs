// PreToolUse (Bash): `gh pr create` (or its alias `gh pr new`) must carry the PR template's `## For Bob` section, filled in.
// Both Claude Code (.claude/settings.json) and Antigravity (.agents/hooks.json) run this guard, so
// the rule is the same in either. It reads the body from `--body`, `-b` or `--body-file`/`-F` and
// judges it with scripts/check-for-bob.mjs, the check the merge-policy workflow runs, as for a
// merge:bob PR (the strictest tier, since the PR has no label yet). A body the guard cannot read
// (`--fill`, `--web`, `--editor`, stdin, a command substitution, a file that isn't there yet) is
// blocked too: say what the body is, in plain text or a file. So is any command that mentions gh
// and pr and uses shell quoting the guard does not read, since that quoting could hide a call.
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkForBob } from "../../scripts/check-for-bob.mjs";
import { block, commandOf, repoRoot, runGuard, splitCommands } from "./lib.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const TEMPLATE = ".github/pull_request_template.md";

const SHELLS = new Set(["bash", "sh", "zsh"]);

// `$(cat <<'EOF' ... EOF)`, the usual way to pass a multi-line body inline. markLiterals has
// already checked it ends where bash ends it, and written it out in this shape.
const HEREDOC = /^\$\(\s*cat\s+<<-?\s*(['"]?)(\w+)\1[ \t]*\n([\s\S]*?)\n[ \t]*\2[ \t]*\n?\s*\)$/;
const HEREDOC_START = /^\$\(\s*cat\s+<<(-?)\s*(['"]?)(\w+)\2[ \t]*\n/;

const SUBSTITUTION = /\$\(|`|\$\{?\w/;

const WHY =
  `Every PR is opened from ${TEMPLATE} with its "## For Bob" section filled in: ` +
  "decision asked, time needed, what CI already proves, how to try it, what to look at, screenshots. " +
  "Pass the whole body with --body or --body-file.";

// `gh pr new` is an alias of `gh pr create`.
const CREATE = new Set(["create", "new"]);

// Stand-ins for a backtick and a `$` the shell keeps as they are (inside single quotes or a quoted
// heredoc). splitCommands drops the quotes, so they are swapped out before it runs and back after.
const LITERAL = { "`": "\uE000", $: "\uE001" };
const RESTORE = { "\uE000": "`", "\uE001": "$" };
const markAll = (text) => text.replace(/[`$]/g, (c) => LITERAL[c]);
const restoreLiterals = (text) => text.replace(/[\uE000\uE001]/g, (c) => RESTORE[c]);

// Inside these, quotes, escapes, nesting or a heredoc start a new reading the guard does not follow.
const RISKY_IN = {
  "$(": /['"`\\(<#]|\$['"{]/,
  "`": /['"\\(<#$]/,
  "${": /['"`\\({<$]/,
};
const CLOSER = { "$(": ")", "`": "`", "${": "}" };

// `${...}`, spelt so that it does not read as a template placeholder.
const BRACED = "$" + "{...}";

const UNREADABLE = {
  ansiC: "the command uses $'...' quoting, which the guard does not read",
  heredoc:
    "the command has a heredoc or here-string (<<) outside --body \"$(cat <<'EOF' ... EOF)\"",
  nested:
    `the command has a $(...), \`...\` or ${BRACED} with quotes, escapes, nesting or a heredoc inside, ` +
    "which the guard does not read",
  unclosed: `the command has an unclosed quote, $(...), \`...\` or ${BRACED}`,
};

/**
 * At `$(` in `command` at `i`: the `$(cat <<'EOF' ... EOF)` form, ended where bash ends it (the
 * first line that is exactly the delimiter, then only `)`). `{ quoted, delimiter, body, end }`
 * with `end` at the `)`, or undefined when it is not that form or bash might read it otherwise.
 */
const heredocAt = (command, i) => {
  const start = HEREDOC_START.exec(command.slice(i));
  if (!start) return undefined;
  const [head, dash, quote, delimiter] = start;
  const lines = [];
  let at = i + head.length;
  for (;;) {
    const nl = command.indexOf("\n", at);
    const stop = nl === -1 ? command.length : nl;
    const line = command.slice(at, stop);
    const bare = dash ? line.replace(/^\t+/, "") : line;
    if (bare === delimiter) {
      const close = /^\s*\)/.exec(command.slice(stop));
      if (!close) return undefined;
      return {
        quoted: quote !== "",
        delimiter,
        body: lines.join("\n"),
        end: stop + close[0].length - 1,
      };
    }
    // Near enough to the delimiter that a reader could disagree with bash about where it ends.
    if (bare.trim() === delimiter || nl === -1) return undefined;
    lines.push(line);
    at = nl + 1;
  }
};

/**
 * Reads the command's quoting the way bash does, as far as the guard can follow it, so that
 * splitCommands then sees the same words bash would. Returns `{ text }`: the command with comments
 * and backslash-newlines dropped, and each backtick and `$` the shell keeps literal swapped for its
 * stand-in, also in a quoted `$(cat <<'EOF' ... EOF)` body. Returns
 * `{ unsure }` with the reason when the command uses quoting the guard does not follow.
 */
const markLiterals = (command) => {
  let out = "";
  let inDouble = false;
  let wordStart = true;
  for (let i = 0; i < command.length; i++) {
    const char = command[i];
    const next = command[i + 1];
    if (char === "\\" && next === "\n") {
      // A line continuation: bash joins the lines.
      i++;
      continue;
    }
    if (char === "\\" && next !== undefined) {
      out += char + next;
      i++;
      wordStart = false;
      continue;
    }
    if (char === "#" && !inDouble && wordStart) {
      // A comment runs to the end of the line, quotes and all.
      const nl = command.indexOf("\n", i);
      if (nl === -1) break;
      i = nl - 1;
      continue;
    }
    if (char === "$" && next === "'" && !inDouble) return { unsure: UNREADABLE.ansiC };
    if (char === "<" && next === "<" && !inDouble) return { unsure: UNREADABLE.heredoc };
    wordStart = false;
    if (char === "$" && next === '"' && !inDouble) {
      // `$"..."` is a double-quoted string.
      inDouble = true;
      out += '"';
      i++;
    } else if (char === '"') {
      inDouble = !inDouble;
      out += char;
    } else if (char === "'" && !inDouble) {
      const close = command.indexOf("'", i + 1);
      if (close === -1) return { unsure: UNREADABLE.unclosed };
      out += `'${markAll(command.slice(i + 1, close))}'`;
      i = close;
    } else if ((char === "$" && (next === "(" || next === "{")) || char === "`") {
      const opener = char === "`" ? "`" : char + next;
      const doc = opener === "$(" && inDouble ? heredocAt(command, i) : undefined;
      if (doc) {
        // splitCommands reads a `$( )` inside double quotes as bash does, so the body needs no escaping.
        const body = doc.quoted ? markAll(doc.body) : doc.body;
        const quote = doc.quoted ? "'" : "";
        out += `$(cat <<${quote}${doc.delimiter}${quote}\n${body}\n${doc.delimiter}\n)`;
        i = doc.end;
        continue;
      }
      const from = i + opener.length;
      const close = command.indexOf(CLOSER[opener], from);
      if (close === -1) return { unsure: UNREADABLE.unclosed };
      if (RISKY_IN[opener].test(command.slice(from, close))) return { unsure: UNREADABLE.nested };
      out += command.slice(i, close + 1);
      i = close;
    } else {
      out += char;
      wordStart = !inDouble && /[\s;&|()]/.test(char);
    }
  }
  if (inDouble) return { unsure: UNREADABLE.unclosed };
  return { text: out };
};

/** The command with quotes and escapes taken out, to look for gh and pr however they are spelt. */
const flat = (command) => command.replace(/\\\n|['"\\]/g, "");

/** The arguments after gh's `-R <repo>` / `--repo <repo>` / `--repo=<repo>`, which may come first. */
const pastRepoFlag = (args) => {
  let i = 0;
  while (i < args.length) {
    if (args[i] === "-R" || args[i] === "--repo") i += 2;
    else if (args[i].startsWith("--repo=") || /^-R./.test(args[i])) i += 1;
    else break;
  }
  return args.slice(i);
};

/**
 * The `gh pr create` (or `gh pr new`) calls in a shell command, looking inside `bash -c "..."`:
 * `{ verb, args, unreadable }`, with literal backticks and `$` still as their stand-ins.
 * When the guard cannot follow the command's quoting and the command mentions gh and pr, it
 * returns one call with `unreadable` set, so the guard refuses the whole command.
 */
const createCalls = (command, depth = 0) => {
  const { text, unsure } = markLiterals(command);
  if (unsure) {
    const words = flat(command);
    if (!/\bgh\b/.test(words) || !/\bpr\b/.test(words)) return [];
    const verb = /\bpr\s+new\b/.test(words) ? "new" : "create";
    return [{ verb, args: [], unreadable: unsure }];
  }
  const found = [];
  // This guard reads a `bash -c` script itself (with its own quoting check), so the shell reader's
  // copy of it is left out, and it reads each here-document body as the PR body it is, never as
  // commands (the reader's line-by-line second reading is for the guards that stop writes).
  for (const { words } of splitCommands(text, { scripts: false, lines: false })) {
    const { name, args: all } = commandOf(words);
    const args = name === "gh" ? pastRepoFlag(all) : all;
    if (name === "gh" && args[0] === "pr" && CREATE.has(args[1])) {
      found.push({ verb: args[1], args: args.slice(2) });
    } else if (SHELLS.has(name) && depth < 3) {
      const at = args.indexOf("-c");
      if (at !== -1 && typeof args[at + 1] === "string") {
        // The script has its own quoting: read it afresh.
        found.push(...createCalls(restoreLiterals(args[at + 1]), depth + 1));
      }
    }
  }
  return found;
};

/**
 * Where the body comes from in one `gh pr create` argument list:
 * { text } for literal text, { file } for a path, { none: reason } when it cannot be read.
 */
const bodySource = (args) => {
  let source = { none: "it has no --body or --body-file, so gh would fill it from the commits" };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const value = (inline) => (inline !== undefined ? inline : args[++i]);
    if (arg === "--body" || arg === "-b") source = { text: value() };
    else if (arg.startsWith("--body=")) source = { text: arg.slice("--body=".length) };
    else if (arg.startsWith("-b") && arg.length > 2 && !arg.startsWith("--")) {
      source = { text: arg.slice(2) };
    } else if (arg === "--body-file" || arg === "-F") source = { file: value() };
    else if (arg.startsWith("--body-file=")) source = { file: arg.slice("--body-file=".length) };
  }
  return source;
};

/** The body's text, or `{ none }` with why not. */
const readBody = (source, cwd) => {
  if (source.none) return { none: source.none };
  if (source.file !== undefined) {
    if (source.file === "-")
      return { none: "--body-file - reads stdin, which the guard cannot see" };
    const file = restoreLiterals(source.file);
    const path = resolve(cwd || ".", file);
    if (!existsSync(path)) {
      return { none: `the body file ${file} does not exist yet; write it before this call` };
    }
    return { text: readFileSync(path, "utf8") };
  }
  const text = source.text ?? "";
  const heredoc = HEREDOC.exec(text);
  // A heredoc whose delimiter is quoted (`<<'EOF'`) keeps its text as it is; an unquoted one
  // expands it, so it is checked like any other text.
  if (heredoc?.[1]) return { text: restoreLiterals(heredoc[3]) };
  const literal = heredoc ? heredoc[3] : text;
  // Only a backtick or `$` the shell would expand is still here as itself.
  if (SUBSTITUTION.test(literal)) {
    return {
      none: heredoc
        ? "the heredoc body has a command substitution or variable (`...`, $(...) or $VAR) and an " +
          "unquoted delimiter, so the shell expands it; quote the delimiter (<<'EOF') or use --body-file"
        : "the body has a command substitution or variable (`...`, $(...) or $VAR) outside single quotes, " +
          "which only the shell can expand; put literal text in single quotes or use --body-file",
    };
  }
  return { text: restoreLiterals(literal) };
};

const templateText = (cwd) => {
  const candidates = [resolve(repoRoot(cwd) || ".", TEMPLATE), resolve(HERE, "../..", TEMPLATE)];
  const found = candidates.find((path) => existsSync(path));
  if (!found) throw new Error(`${TEMPLATE} was not found`);
  return readFileSync(found, "utf8");
};

runGuard("pr-body-guard", (input) => {
  if (input.tool_name !== "Bash") return;
  const calls = createCalls(input.tool_input?.command ?? "");
  if (calls.length === 0) return;

  for (const { verb, args, unreadable } of calls) {
    if (unreadable) {
      block(
        `gh pr ${verb} is not allowed: ${unreadable}, so it could hide a gh pr call. ` +
          `Run gh pr ${verb} as a command of its own, with the body in plain single quotes or --body-file. ${WHY}`,
      );
    }
    const body = readBody(bodySource(args), input.cwd);
    if (body.none) block(`gh pr ${verb} is not allowed: ${body.none}. ${WHY}`);
    const { ok, reasons } = checkForBob({
      body: body.text,
      labels: ["merge:bob"],
      template: templateText(input.cwd),
    });
    if (!ok) block(`gh pr ${verb} is not allowed: ${reasons.join("; ")}. ${WHY}`);
  }
});
