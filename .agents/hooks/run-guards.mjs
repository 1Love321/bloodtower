// PreToolUse runner for Claude Code (.claude/settings.json), Codex (.codex/hooks.json) and
// Antigravity (.agents/hooks.json).
//
//   run-guards.mjs <class> [--claude]   runs every guard guards.json lists for the tool class
//                                       (read, write or shell), in the listed order
//   run-guards.mjs <guard…> [--claude]  runs the named guards (tests only; configs pass a class)
//
// Antigravity (default): translates its camelCase `toolCall` payload into the Claude hook schema
// the guards read and prints its JSON decision (`{"decision":"allow"}` or
// `{"decision":"deny","reason":"..."}`), always exiting 0.
// Claude (`--claude`): passes Claude's payload through unchanged; a deny writes the reason to stderr
// and exits 2, an allow exits 0 with no output.
// Codex sends the same Claude-shaped payload and reads the same exit codes, so .codex/hooks.json also
// passes `--claude`. Its shell tool arrives as `Bash`. Its edit tool, `apply_patch`, carries a patch
// instead of a file path: `codexPatchPayloads` turns it into one Write or MultiEdit call per file, and
// every guard runs on each of them. Paths resolve from `cwd`, the folder the patch applies in. Codex
// puts the folder a `cd` led to in `cwd` and the session's own folder in `workspace_cwd`, so each call
// is guarded from both: worktree-guard then still knows which worktree the session is bound to.
// A shell command that runs `apply_patch` (Codex may send `cd <dir> && apply_patch <<'EOF'` as Bash)
// is also turned into those calls, from every folder the command may run it in, and guarded with the
// shell guards; a patch there that the adapter can't read denies. A here-document body line that
// starts with `apply_patch` (a commit message, a PR comment) is text, not a command.
// Every guard runs on every call, in parallel (at most 8 at a time); the first denial in guard order
// is reported. One run takes at most MAX_CALLS calls, so a big patch stays inside the hook timeout.
// Both fail closed: a missing guards.json or guard file, a guard that crashes or exits non-zero,
// or bad input denies the call.
//
// Launch: both configs run `node "<repo>/.agents/hooks/run-guards.mjs" <class>` with the repo root
// from `git rev-parse --show-toplevel`, because neither vendor promises which folder a hook starts
// in; hooks.test.mjs launches every configured command from the repo root, `.agents/` and `apps/`.
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
// The shell reader, for `apply_patch` run from a shell command. Loaded so that a runner copied without
// lib.mjs still starts and denies only the calls that need it.
const shellReader = await import("./lib.mjs").catch(() => undefined);
const REPO_ROOT = resolve(HERE, "../..");
const GUARDS_FILE = resolve(HERE, "guards.json");

/** The tool classes guards.json may name. */
export const TOOL_CLASSES = ["read", "write", "shell"];

/** The guards guards.json lists for a tool class, in their listed order. Throws on a bad list. */
export const guardsForClass = (toolClass, file = GUARDS_FILE) => {
  if (!TOOL_CLASSES.includes(toolClass)) {
    throw new Error(`unknown tool class "${toolClass}" (expected ${TOOL_CLASSES.join(", ")})`);
  }
  const list = JSON.parse(readFileSync(file, "utf8")).guards;
  if (!list || typeof list !== "object") throw new Error("guards.json has no guards object");
  const names = [];
  for (const [name, classes] of Object.entries(list)) {
    if (!Array.isArray(classes)) throw new Error(`guards.json: ${name} has no class list`);
    if (classes.includes(toolClass)) names.push(name);
  }
  return names;
};

let claudeMode = false;
let cursorMode = false;

const deny = (reason) => {
  if (claudeMode || cursorMode) {
    process.stderr.write(`${reason}\n`);
    process.exit(2);
  }
  process.stdout.write(`${JSON.stringify({ decision: "deny", reason })}\n`);
  process.exit(0);
};

const allow = () => {
  if (cursorMode) {
    process.stdout.write(`${JSON.stringify({ permission: "allow" })}\n`);
  } else if (!claudeMode) {
    process.stdout.write(`${JSON.stringify({ decision: "allow" })}\n`);
  }
  process.exit(0);
};

const resolveGuard = (name) => {
  const local = resolve(HERE, `${name}.mjs`);
  return existsSync(local) ? local : undefined;
};

const BEGIN_PATCH = "*** Begin Patch";
const END_PATCH = "*** End Patch";

const END_PATCH_LINE = /^[ \t]*\*\*\* End Patch[ \t]*$/m;

/**
 * Every patch in `text`: each runs from `*** Begin Patch` to the end of the next `*** End Patch` line,
 * or to the end of the text when none follows (the parser then rejects it).
 */
const patchBlocks = (text) => {
  const blocks = [];
  let from = 0;
  for (;;) {
    const start = text.indexOf(BEGIN_PATCH, from);
    if (start === -1) return blocks;
    const end = END_PATCH_LINE.exec(text.slice(start));
    const stop = end ? start + end.index + end[0].length : text.length;
    blocks.push(text.slice(start, stop));
    from = stop;
  }
};

/**
 * Every patch in an apply_patch payload's `tool_input`: in `command` (a string or argv), `patch` and
 * `input`. All of them are guarded, so a clean patch in one field can't cover for another.
 */
const patchTextsOf = (toolInput) => {
  const candidates = [];
  if (typeof toolInput === "string") candidates.push(toolInput);
  for (const key of ["command", "patch", "input"]) {
    const value = toolInput?.[key];
    if (typeof value === "string") candidates.push(value);
    if (Array.isArray(value)) candidates.push(...value.filter((part) => typeof part === "string"));
  }
  return [...new Set(candidates.flatMap(patchBlocks))];
};

/**
 * Parses a Codex patch into its file operations: `{ op: "add", path, lines }`,
 * `{ op: "delete", path }` or `{ op: "update", path, moveTo, hunks: [{ old, new }] }`.
 * Throws on anything it does not understand, so the caller denies instead of guessing.
 */
export const parseCodexPatch = (text) => {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  if (lines[0]?.trim() !== BEGIN_PATCH) throw new Error(`patch does not start with ${BEGIN_PATCH}`);
  const ops = [];
  let op;
  let hunk;
  let ended = false;
  const startHunk = () => {
    hunk = { old: [], new: [] };
    op.hunks.push(hunk);
  };
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (ended) {
      if (line.trim() !== "") throw new Error(`text after ${END_PATCH}`);
      continue;
    }
    if (line.trim() === END_PATCH) {
      ended = true;
      continue;
    }
    const header = /^\*\*\* (Add File|Delete File|Update File|Move to|Environment ID): (.+)$/.exec(
      line,
    );
    if (header) {
      const [, kind, value] = header;
      const path = value.trim();
      if (kind === "Environment ID") continue;
      if (kind === "Move to") {
        if (op?.op !== "update" || op.moveTo) throw new Error("Move to without an Update File");
        op.moveTo = path;
        continue;
      }
      op = {
        op: { "Add File": "add", "Delete File": "delete", "Update File": "update" }[kind],
        path,
      };
      if (op.op === "add") op.lines = [];
      if (op.op === "update") op.hunks = [];
      hunk = undefined;
      ops.push(op);
      continue;
    }
    if (line.trim() === "*** End of File") continue;
    if (line.startsWith("***")) throw new Error(`unknown patch line: ${line.slice(0, 80)}`);
    if (!op) throw new Error("patch line before any file header");
    if (op.op === "add") {
      if (!line.startsWith("+")) throw new Error(`Add File line without +: ${line.slice(0, 80)}`);
      op.lines.push(line.slice(1));
      continue;
    }
    if (op.op === "delete") {
      if (line.trim() !== "") throw new Error("Delete File has content");
      continue;
    }
    if (line.startsWith("@@")) {
      startHunk();
      continue;
    }
    if (!hunk) startHunk();
    const mark = line[0] ?? " ";
    const body = line.slice(1);
    if (mark === " " || line === "") {
      hunk.old.push(body);
      hunk.new.push(body);
    } else if (mark === "-") {
      hunk.old.push(body);
    } else if (mark === "+") {
      hunk.new.push(body);
    } else {
      throw new Error(`Update File line without a space, - or +: ${line.slice(0, 80)}`);
    }
  }
  if (!ended) throw new Error(`patch does not end with ${END_PATCH}`);
  if (ops.length === 0) throw new Error("patch names no file");
  return ops;
};

/**
 * A file's text after an update's hunks, applied in order the way lib.mjs `textAfter` does. Throws
 * when a hunk's old text is not in the file exactly: Codex's applier also matches loosely (trailing
 * spaces, indentation), and the guards would read such a hunk as no change at all.
 */
const applyHunks = (path, before, edits) =>
  edits.reduce((text, edit) => {
    if (edit.old_string !== "" && !text.includes(edit.old_string)) {
      throw new Error(
        `a hunk for ${path} does not match the file exactly; resend the patch with the file's exact lines`,
      );
    }
    return text.replace(edit.old_string, () => edit.new_string);
  }, before);

/**
 * The guarded calls for `texts`, patches applied in the folder `from`: Write for an added file, Write
 * with no content for a deleted one (a delete is a write to that path), MultiEdit for an update, and
 * for a move a deleting Write on the old path plus a Write of the new text to the new one. Paths are
 * absolute. Each call is made once per folder in `guardCwds`, the folders the guards read as `cwd`.
 */
const patchCalls = (input, texts, from, guardCwds) => {
  const cwds = [...new Set(guardCwds.filter(Boolean))];
  const payloads = [];
  const call = (tool_name, tool_input) => {
    for (const cwd of cwds) payloads.push({ ...input, cwd, tool_name, tool_input });
  };
  // The text of each file an earlier operation of the same patch wrote (empty once deleted or moved
  // away). The guards read the file on disk, so a later update of one of these is guarded as a Write
  // of its whole new text, not as edits to what is on disk.
  const written = new Map();
  for (const text of texts) {
    for (const op of parseCodexPatch(text)) {
      const file_path = resolve(from, op.path);
      if (op.op === "add") {
        const content = op.lines.length > 0 ? `${op.lines.join("\n")}\n` : "";
        call("Write", { file_path, content });
        written.set(file_path, content);
      } else if (op.op === "delete") {
        call("Write", { file_path, content: "" });
        written.set(file_path, "");
      } else {
        const edits = op.hunks.map((hunk) => ({
          old_string: hunk.old.join("\n"),
          new_string: hunk.new.join("\n"),
          replace_all: false,
        }));
        // A .env file is never read, not even to check a hunk (protect-env denies the call anyway).
        const secret = basename(file_path).startsWith(".env");
        const onDisk = () => (existsSync(file_path) ? readFileSync(file_path, "utf8") : "");
        const before = secret ? "" : written.has(file_path) ? written.get(file_path) : onDisk();
        const after = secret ? "" : applyHunks(op.path, before, edits);
        if (written.has(file_path) && !secret) call("Write", { file_path, content: after });
        else call("MultiEdit", { file_path, edits });
        if (op.moveTo) {
          const target = resolve(from, op.moveTo);
          call("Write", { file_path, content: "" });
          call("Write", { file_path: target, content: after });
          written.set(file_path, "");
          written.set(target, after);
        } else {
          written.set(file_path, after);
        }
      }
    }
  }
  return payloads;
};

/**
 * Translates a Codex apply_patch payload into the Claude calls the guards read (`patchCalls`). Paths
 * resolve from `cwd`; the calls are guarded from `cwd` and from `workspace_cwd`, the session's folder.
 */
export const codexPatchPayloads = (input) => {
  // The guards read the target files here; a target on another filesystem can't be checked.
  // Anything but an explicit "no" counts, so a string "true" can't slip past.
  const remote = input.tool_target_is_remote;
  if (![undefined, null, false, "false"].includes(remote))
    throw new Error("apply_patch targets a remote filesystem");
  const texts = patchTextsOf(input.tool_input);
  if (texts.length === 0) throw new Error("apply_patch payload has no patch text");
  const cwd = input.cwd || REPO_ROOT;
  return patchCalls(input, texts, cwd, [input.workspace_cwd, cwd]);
};

const PATCH_COMMANDS = new Set(["apply_patch", "applypatch"]);
const SHELLS = /^(ba|da|k|z)?sh$/;

/**
 * The here-document delimiter starting at `i` (past `<<` or `<<-` and any blanks), with quotes and
 * backslashes removed as the shell removes them: `{ word, end }`, or undefined when there is none.
 */
const heredocWord = (command, i) => {
  let word = "";
  let j = i;
  while (j < command.length && !/[ \t\n;&|<>()]/.test(command[j])) {
    const char = command[j];
    if (char === "'" || char === '"') {
      const close = command.indexOf(char, j + 1);
      if (close === -1) return undefined;
      word += command.slice(j + 1, close);
      j = close + 1;
    } else if (char === "\\" && j + 1 < command.length) {
      word += command[j + 1];
      j += 2;
    } else {
      word += char;
      j++;
    }
  }
  return word === "" ? undefined : { word, end: j };
};

/**
 * `command` without its here-document bodies: each body and its closing delimiter line is dropped,
 * so a body line such as `apply_patch is the tool` in a commit message is not read as a command.
 * `<<` inside quotes, a comment, `(( ))` or `$[ ]` arithmetic, `${ }` or backticks starts no
 * here-document, and `<<<` is a here-string (its word is no delimiter). `<<-` lets the delimiter
 * line start with tabs, as in the shell. Only a blank, tab or newline ends the delimiter word, so
 * with CRLF line ends the word and its closing line both end in `\r`. A body with no closing line
 * runs to the end, as in the shell. A body fed to a shell (`bash <<EOF`) is a script, so it is
 * kept, read the same way. `apply_patch<<EOF` gets a space before the `<<`, so the command word
 * reads as `apply_patch`.
 */
export const withoutHeredocBodies = (command) => {
  let out = "";
  let pending = [];
  let arithmetic = 0;
  // Open `${`, `$[` and backticks, innermost last, by the character that closes each.
  const nested = [];
  // Where the current simple command starts in `out`, to tell whether a shell reads the body.
  let commandStart = 0;
  let i = 0;
  while (i < command.length) {
    const char = command[i];
    const wordStart = i === 0 || /[ \t\n;&|()]/.test(command[i - 1]);
    const closer = nested.at(-1);
    let next = i + 1;
    if (char === "\\") {
      next = Math.min(i + 2, command.length);
    } else if (char === "'") {
      const close = command.indexOf("'", i + 1);
      next = close === -1 ? command.length : close + 1;
    } else if (char === '"') {
      next = i + 1;
      while (next < command.length && command[next] !== '"') next += command[next] === "\\" ? 2 : 1;
      next = Math.min(next + 1, command.length);
    } else if (char === "#" && wordStart) {
      const eol = command.indexOf("\n", i);
      next = eol === -1 ? command.length : eol;
    } else if (char === "(" && command[i + 1] === "(") {
      arithmetic++;
      next = i + 2;
    } else if (char === ")" && command[i + 1] === ")" && arithmetic > 0) {
      arithmetic--;
      next = i + 2;
    } else if (char === "$" && (command[i + 1] === "{" || command[i + 1] === "[")) {
      nested.push(command[i + 1] === "{" ? "}" : "]");
      next = i + 2;
    } else if (char === "`") {
      if (closer === "`") nested.pop();
      else nested.push("`");
    } else if ((char === "{" && closer === "}") || (char === "[" && closer === "]")) {
      nested.push(closer);
    } else if (char === closer) {
      nested.pop();
    } else if (char === "<" && command[i + 1] === "<" && arithmetic === 0 && !closer) {
      const tabs = command[i + 2] === "-";
      let j = i + (tabs ? 3 : 2);
      while (command[j] === " " || command[j] === "\t") j++;
      const delimiter = heredocWord(command, j);
      if (delimiter) {
        const words = out.slice(commandStart).trim().split(/\s+/);
        while (/^([{!]|then|do|else|elif|if|while|until)$/.test(words[0] ?? "")) words.shift();
        const script = SHELLS.test(shellReader?.commandOf(words).name ?? "");
        pending.push({ word: delimiter.word, tabs, script });
        out += ` ${command.slice(i, delimiter.end)}`;
        i = delimiter.end;
        continue;
      }
      next = i + 2;
    } else if (char === "\n" && pending.length > 0) {
      out += "\n";
      i++;
      for (const doc of pending) {
        const body = [];
        while (i < command.length) {
          const eol = command.indexOf("\n", i);
          const line = command.slice(i, eol === -1 ? command.length : eol);
          i = eol === -1 ? command.length : eol + 1;
          if ((doc.tabs ? line.replace(/^\t+/, "") : line) === doc.word) break;
          body.push(line);
        }
        if (doc.script && body.length > 0) out += `${withoutHeredocBodies(body.join("\n"))}\n`;
      }
      pending = [];
      commandStart = out.length;
      continue;
    }
    if (/[;&|()\n]/.test(char)) commandStart = out.length + 1;
    out += command.slice(i, next);
    i = next;
  }
  return out;
};

/**
 * The folders a shell command may run `apply_patch` in, following `cd` and `sh -c '<script>'`.
 * With `bodies` false, here-document bodies are skipped first; with true, every line is read as a
 * command, as it was before here-documents were understood.
 */
const patchFolders = (command, cwd, bodies, depth = 0) => {
  if (!shellReader) throw new Error("lib.mjs could not be loaded to read the shell command");
  const { commandOf, UNKNOWN_FOLDER, walkCommands } = shellReader;
  const folders = [];
  const read = bodies ? command : withoutHeredocBodies(command);
  for (const { words, dir, others, unreadable } of walkCommands(read, cwd)) {
    const { name, args } = commandOf(words);
    if (PATCH_COMMANDS.has(name)) {
      if (unreadable || dir === UNKNOWN_FOLDER) {
        throw new Error("apply_patch runs in a folder only the shell knows");
      }
      folders.push(dir, ...others);
    }
    const flag = args.findIndex((word) => /^-[a-z]*c$/.test(word));
    const script = flag === -1 ? undefined : args[flag + 1];
    if (SHELLS.test(name) && typeof script === "string" && depth < 3) {
      const from = dir === UNKNOWN_FOLDER ? cwd : dir;
      folders.push(...patchFolders(script, from, bodies, depth + 1));
    }
  }
  return [...new Set(folders.map((folder) => resolve(cwd || ".", folder)))];
};

/**
 * The guarded calls for every patch a shell command applies with `apply_patch`, from every folder it
 * may run in. An `apply_patch` with no patch in the command (`apply_patch < x.patch`) throws.
 *
 * A line of a here-document body is not a command (unless a shell reads the body), so `apply_patch`
 * there names no folder. When the command does hold a patch, the folders found by reading every line
 * as a command are added too: a misread here-document can then only add folders to guard the patch
 * from, never hide one. With no patch in the command, a misread can hide `apply_patch < x.patch`
 * (docs/codex-readiness.md, gap 3).
 */
export const shellPatchPayloads = (input) => {
  const command = input.tool_input?.command ?? "";
  if (!/\bapply_?patch\b/.test(command)) return [];
  const folders = patchFolders(command, input.cwd, false);
  const texts = patchBlocks(command);
  if (texts.length === 0) {
    if (folders.length === 0) return [];
    throw new Error("apply_patch in a shell command with no patch text");
  }
  const every = [...new Set([...folders, ...patchFolders(command, input.cwd, true)])];
  return every.flatMap((from) =>
    patchCalls(input, texts, from, [input.workspace_cwd, input.cwd || REPO_ROOT, from]),
  );
};

/** Quotes argv words so the shell guards read a Codex argv command as one command line. */
const shellJoin = (argv) =>
  argv
    .map((word) => (/^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replace(/'/g, "'\\''")}'`))
    .join(" ");

/**
 * Claude's (and Codex's) payload is already in the guards' shape; check it enough to fail closed on
 * garbage. Returns the calls to guard: Codex's apply_patch becomes one call per file it touches.
 */
export const claudePayloads = (input) => {
  if (!input || typeof input.tool_name !== "string") {
    throw new Error("missing tool_name in PreToolUse payload");
  }
  if (input.tool_name === "apply_patch") return codexPatchPayloads(input);
  const command = input.tool_input?.command;
  if (input.tool_name === "Bash" && Array.isArray(command)) {
    // `bash -lc '<script>'` guards the script itself; any other argv is read as one command line.
    const script =
      command.length === 3 && /(^|\/)(ba|z)?sh$/.test(command[0]) && /^-l?c$/.test(command[1])
        ? command[2]
        : shellJoin(command.map(String));
    const call = { ...input, tool_input: { ...input.tool_input, command: script } };
    return [call, ...shellPatchPayloads(call)];
  }
  if (input.tool_name === "Bash" && typeof command === "string") {
    return [input, ...shellPatchPayloads(input)];
  }
  // Every shell guard reads `command`; a Bash call without one would pass them all unread.
  if (input.tool_name === "Bash") throw new Error("Bash payload has no command string or argv");
  return [input];
};

/** Translates an Antigravity PreToolUse payload into the Claude hook stdin shape. */
export const translatePayload = (input) => {
  const cwd = input.cwd || input.workspacePaths?.[0] || REPO_ROOT;
  const call = input.toolCall;
  if (!call || typeof call.name !== "string") {
    throw new Error("missing toolCall.name in PreToolUse payload");
  }
  const args = call.args ?? {};
  const name = call.name;

  if (name === "run_command") {
    const command = args.CommandLine ?? args.command ?? "";
    return { tool_name: "Bash", cwd, tool_input: { command } };
  }

  if (name === "read_file" || name === "view_file") {
    const file_path = args.Path ?? args.AbsolutePath ?? args.file_path ?? "";
    return { tool_name: "Read", cwd, tool_input: { file_path } };
  }

  if (name === "write_file" || name === "write_to_file") {
    const file_path = args.Path ?? args.TargetFile ?? args.file_path ?? "";
    const raw = args.Content ?? args.CodeContent ?? args.content ?? "";
    let content = raw;
    if (args.Append === true && file_path && !basename(file_path).startsWith(".env")) {
      const fullPath = resolve(cwd, file_path);
      const before = existsSync(fullPath) ? readFileSync(fullPath, "utf8") : "";
      content = `${before}${raw}`;
    }
    return { tool_name: "Write", cwd, tool_input: { file_path, content } };
  }

  if (name === "edit_file") {
    const file_path = args.Path ?? args.file_path ?? "";
    return {
      tool_name: "Edit",
      cwd,
      tool_input: {
        file_path,
        old_string: args.Target ?? "",
        new_string: args.Replacement ?? "",
        replace_all: true,
      },
    };
  }

  if (name === "replace_file_content") {
    const file_path = args.TargetFile ?? args.Path ?? args.file_path ?? "";
    return {
      tool_name: "Edit",
      cwd,
      tool_input: {
        file_path,
        old_string: args.TargetContent ?? "",
        new_string: args.ReplacementContent ?? "",
        replace_all: Boolean(args.AllowMultiple),
      },
    };
  }

  if (name === "multi_replace_file_content") {
    const file_path = args.TargetFile ?? args.Path ?? args.file_path ?? "";
    const chunks = Array.isArray(args.ReplacementChunks) ? args.ReplacementChunks : [];
    return {
      tool_name: "MultiEdit",
      cwd,
      tool_input: {
        file_path,
        edits: chunks.map((chunk) => ({
          old_string: chunk.TargetContent ?? "",
          new_string: chunk.ReplacementContent ?? "",
          replace_all: Boolean(chunk.AllowMultiple),
        })),
      },
    };
  }

  throw new Error(`unsupported toolCall.name: ${name}`);
};

/**
 * The most guarded calls one hook run takes: a patch's files times the folders it is guarded from
 * (two for an intercepted patch, three or more for one the shell applies). Each call spawns every
 * guard of the class, at most 8 at a time. Measured on Hammer: 60 calls of the write class (5 guards)
 * took 2.2 to 3.3 s on 12 cores and 9.7 s on 2; 57 calls of the shell class (8 guards, a 19-file
 * patch the shell applies) took 5.9 s on 12 cores and 12.8 s on 2, close to the 15 s hook timeout in
 * .codex/hooks.json. A larger patch is denied and has to be split.
 */
export const MAX_CALLS = 60;

/** Runs one guard on one translated call: `{ status, signal, stderr }` or `{ error }`. */
const runGuardOn = (script, translated) =>
  new Promise((done) => {
    const child = spawn(process.execPath, [script], { stdio: ["pipe", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.setEncoding("utf8").on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (error) => done({ error }));
    child.on("close", (status, signal) => done({ status, signal, stderr }));
    // A guard may exit before it reads its input; its exit status decides, not the broken pipe.
    child.stdin.on("error", () => {});
    child.stdin.end(translated);
  });

/** Runs `jobs` (functions returning promises) at most `limit` at a time; results keep job order. */
const inParallel = async (jobs, limit) => {
  const results = new Array(jobs.length);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const index = next++;
      results[index] = await jobs[index]();
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, jobs.length) }, worker));
  return results;
};

/** Denies when the guard blocked, crashed or could not launch. */
const judge = (name, result) => {
  if (result.error) {
    deny(
      `the ${name} hook failed to launch (${result.error.message}). Tell Bob; do not work around it.`,
    );
  }
  if (result.status !== 0) {
    const message = (result.stderr || "").trim();
    deny(
      message ||
        `the ${name} hook blocked the call (exit ${result.status ?? result.signal}). Tell Bob; do not work around it.`,
    );
  }
};

/**
 * Translates a Cursor (Grok Build) hook payload (`beforeShellExecution`, `beforeReadFile`, or
 * `preToolUse`) into the Claude hook stdin shape the guards read. Fails closed on unknown inputs.
 */
export const cursorPayloads = (input) => {
  if (!input || typeof input !== "object") {
    throw new Error("missing Cursor hook payload");
  }
  const cwd = input.cwd || input.workspace_roots?.[0] || REPO_ROOT;
  const event = input.hook_event_name;

  if (event === "beforeShellExecution" || (!input.tool_name && typeof input.command === "string")) {
    if (typeof input.command !== "string") {
      throw new Error("beforeShellExecution payload has no command string");
    }
    return [{ tool_name: "Bash", cwd, tool_input: { command: input.command } }];
  }

  if (event === "beforeReadFile" || (!input.tool_name && typeof input.file_path === "string")) {
    if (typeof input.file_path !== "string" || !input.file_path) {
      throw new Error("beforeReadFile payload has no file_path string");
    }
    return [{ tool_name: "Read", cwd, tool_input: { file_path: input.file_path } }];
  }

  if (typeof input.tool_name === "string") {
    const tool = input.tool_name;
    const ti = input.tool_input ?? {};
    const requirePath = () => {
      const p = ti.file_path ?? ti.path ?? ti.target_file ?? ti.filePath ?? "";
      if (typeof p !== "string" || !p) {
        throw new Error(`${tool} payload has no file path`);
      }
      return p;
    };
    if (tool === "Shell" || tool === "Bash") {
      const command = ti.command ?? "";
      if (typeof command !== "string") throw new Error(`${tool} payload has no command string`);
      return [{ tool_name: "Bash", cwd, tool_input: { command } }];
    }
    if (tool === "Read") {
      return [{ tool_name: "Read", cwd, tool_input: { file_path: requirePath() } }];
    }
    if (tool === "Write") {
      const content = ti.content ?? ti.contents ?? "";
      return [{ tool_name: "Write", cwd, tool_input: { file_path: requirePath(), content } }];
    }
    if (tool === "Delete") {
      return [{ tool_name: "Write", cwd, tool_input: { file_path: requirePath(), content: "" } }];
    }
    if (tool === "Edit" || tool === "StrReplace") {
      return [
        {
          tool_name: "Edit",
          cwd,
          tool_input: {
            file_path: requirePath(),
            old_string: ti.old_string ?? "",
            new_string: ti.new_string ?? "",
            replace_all: Boolean(ti.replace_all),
          },
        },
      ];
    }
    if (tool === "MultiEdit") {
      const edits = Array.isArray(ti.edits) ? ti.edits : [];
      return [{ tool_name: "MultiEdit", cwd, tool_input: { file_path: requirePath(), edits } }];
    }
    throw new Error(`unsupported Cursor tool_name: ${tool}`);
  }

  throw new Error("unrecognized Cursor hook payload");
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  claudeMode = args.includes("--claude");
  cursorMode = args.includes("--cursor");
  const names = args.filter((arg) => arg !== "--claude" && arg !== "--cursor");
  try {
    if (names.length === 0) {
      deny(
        "run-guards was invoked with no tool class or guard names. Tell Bob; do not work around it.",
      );
    }
    const guards =
      names.length === 1 && TOOL_CLASSES.includes(names[0]) ? guardsForClass(names[0]) : names;
    const raw = readFileSync(0, "utf8");
    const input = JSON.parse(raw || "{}");
    const resolved = claudeMode
      ? claudePayloads(input)
      : cursorMode
        ? cursorPayloads(input)
        : [translatePayload(input)];
    const payloads = resolved.map((payload) => JSON.stringify(payload));

    if (payloads.length > MAX_CALLS) {
      deny(
        `this call would need ${payloads.length} guarded file calls (each file once for every folder it is guarded from), over the limit of ${MAX_CALLS}. Split the patch into smaller ones.`,
      );
    }
    const jobs = guards.map((name) => {
      const script = resolveGuard(name);
      if (!script) {
        deny(`guard hook "${name}" was not found. Tell Bob; do not work around it.`);
      }
      return { name, script };
    });
    // Every guard on every call, in parallel. The first denial in guard order, then call order, is
    // the one reported, the same one running them one by one would report.
    const pairs = jobs.flatMap(({ name, script }) =>
      payloads.map((translated) => ({ name, run: () => runGuardOn(script, translated) })),
    );
    const results = await inParallel(
      pairs.map((pair) => pair.run),
      Math.max(1, Math.min(8, availableParallelism())),
    );
    for (const [index, pair] of pairs.entries()) judge(pair.name, results[index]);
    allow();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    deny(`the run-guards hook failed (${message}). Tell Bob; do not work around it.`);
  }
}
