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
// every guard runs on each of them.
// Both fail closed: a missing guards.json or guard file, a guard that crashes or exits non-zero,
// or bad input denies the call.
//
// Launch: both configs run `node "<repo>/.agents/hooks/run-guards.mjs" <class>` with the repo root
// from `git rev-parse --show-toplevel`, because neither vendor promises which folder a hook starts
// in; hooks.test.mjs launches every configured command from the repo root, `.agents/` and `apps/`.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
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

const deny = (reason) => {
  if (claudeMode) {
    process.stderr.write(`${reason}\n`);
    process.exit(2);
  }
  process.stdout.write(`${JSON.stringify({ decision: "deny", reason })}\n`);
  process.exit(0);
};

const allow = () => {
  if (!claudeMode) process.stdout.write(`${JSON.stringify({ decision: "allow" })}\n`);
  process.exit(0);
};

const resolveGuard = (name) => {
  const local = resolve(HERE, `${name}.mjs`);
  return existsSync(local) ? local : undefined;
};

const BEGIN_PATCH = "*** Begin Patch";
const END_PATCH = "*** End Patch";

/** The patch text in an apply_patch payload: `tool_input.command` (a string or argv), `patch` or `input`. */
const patchTextOf = (toolInput) => {
  const candidates = [];
  if (typeof toolInput === "string") candidates.push(toolInput);
  for (const key of ["command", "patch", "input"]) {
    const value = toolInput?.[key];
    if (typeof value === "string") candidates.push(value);
    if (Array.isArray(value)) candidates.push(...value.filter((part) => typeof part === "string"));
  }
  for (const text of candidates) {
    const start = text.indexOf(BEGIN_PATCH);
    if (start !== -1) return text.slice(start);
  }
  return undefined;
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

/** A file's text after an update's hunks, applied in order the way lib.mjs `textAfter` does. */
const applyHunks = (before, edits) =>
  edits.reduce((text, edit) => text.replace(edit.old_string, () => edit.new_string), before);

/**
 * Translates a Codex apply_patch payload into the Claude calls the guards read: Write for an added
 * file, Write with no content for a deleted one (a delete is a write to that path), MultiEdit for an
 * update, and for a move a deleting Write on the old path plus a Write of the new text to the new one.
 */
export const codexPatchPayloads = (input) => {
  const text = patchTextOf(input.tool_input);
  if (text === undefined) throw new Error("apply_patch payload has no patch text");
  const cwd = input.cwd || REPO_ROOT;
  const call = (tool_name, tool_input) => ({ ...input, cwd, tool_name, tool_input });
  const payloads = [];
  for (const op of parseCodexPatch(text)) {
    const file_path = resolve(cwd, op.path);
    if (op.op === "add") {
      const content = op.lines.length > 0 ? `${op.lines.join("\n")}\n` : "";
      payloads.push(call("Write", { file_path, content }));
    } else if (op.op === "delete") {
      payloads.push(call("Write", { file_path, content: "" }));
    } else {
      const edits = op.hunks.map((hunk) => ({
        old_string: hunk.old.join("\n"),
        new_string: hunk.new.join("\n"),
        replace_all: false,
      }));
      const update = call("MultiEdit", { file_path, edits });
      payloads.push(update);
      if (op.moveTo) {
        const before = existsSync(file_path) ? readFileSync(file_path, "utf8") : "";
        payloads.push(call("Write", { file_path, content: "" }));
        payloads.push(
          call("Write", { file_path: resolve(cwd, op.moveTo), content: applyHunks(before, edits) }),
        );
      }
    }
  }
  return payloads;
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
    return [{ ...input, tool_input: { ...input.tool_input, command: script } }];
  }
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

/** Runs one guard on one translated call and denies when it blocks, crashes or cannot launch. */
const guardOne = (name, script, translated) => {
  const result = spawnSync(process.execPath, [script], { input: translated, encoding: "utf8" });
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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  claudeMode = args.includes("--claude");
  const names = args.filter((arg) => arg !== "--claude");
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
    const payloads = (claudeMode ? claudePayloads(input) : [translatePayload(input)]).map(
      (payload) => JSON.stringify(payload),
    );

    for (const name of guards) {
      const script = resolveGuard(name);
      if (!script) {
        deny(`guard hook "${name}" was not found. Tell Bob; do not work around it.`);
      }
      for (const translated of payloads) {
        guardOne(name, script, translated);
      }
    }
    allow();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    deny(`the run-guards hook failed (${message}). Tell Bob; do not work around it.`);
  }
}
