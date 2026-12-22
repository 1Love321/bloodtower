// Tests the Cursor / Grok Build hook config (.cursor/hooks.json) and run-guards.mjs --cursor mode.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { stripAgentEnv } from "../../scripts/agent-session.mjs";
import { cursorPayloads } from "./run-guards.mjs";

const HOOKS = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HOOKS, "../..");
const CONFIG = JSON.parse(readFileSync(join(REPO, ".cursor/hooks.json"), "utf8"));

const runHook = (eventName, payload, cwd = REPO) => {
  const [entry] = CONFIG.hooks[eventName] ?? [];
  assert.ok(entry?.command, `.cursor/hooks.json has no hook for ${eventName}`);
  return spawnSync("sh", ["-c", entry.command], {
    cwd,
    input: JSON.stringify(payload),
    encoding: "utf8",
    env: stripAgentEnv(process.env),
  });
};

describe(".cursor/hooks.json", () => {
  it("wires beforeReadFile, beforeShellExecution, preToolUse, and afterFileEdit with failClosed", () => {
    assert.equal(CONFIG.version, 1);
    for (const [event, toolClass] of [
      ["beforeReadFile", "read"],
      ["beforeShellExecution", "shell"],
      ["preToolUse", "write"],
    ]) {
      const [entry] = CONFIG.hooks[event] ?? [];
      assert.ok(entry, `missing ${event}`);
      assert.equal(entry.failClosed, true, `${event} must be failClosed`);
      assert.match(entry.command, new RegExp(`run-guards\\.mjs"\\s+${toolClass}\\s+--cursor`));
      assert.match(entry.command, /CURSOR_AGENT=/);
    }
    const [fmt] = CONFIG.hooks.afterFileEdit ?? [];
    assert.ok(fmt?.command?.includes("format.mjs"), "afterFileEdit runs format.mjs");
  });

  it("blocks .env reads via beforeReadFile and allows normal files", () => {
    const blocked = runHook("beforeReadFile", {
      hook_event_name: "beforeReadFile",
      file_path: join(REPO, ".env.local"),
      workspace_roots: [REPO],
    });
    assert.equal(blocked.status, 2);

    const ok = runHook("beforeReadFile", {
      hook_event_name: "beforeReadFile",
      file_path: join(REPO, "README.md"),
      workspace_roots: [REPO],
    });
    assert.equal(ok.status, 0);
    assert.deepEqual(JSON.parse(ok.stdout), { permission: "allow" });
  });

  it("blocks agent merges and force pushes via beforeShellExecution even without CURSOR_AGENT set", () => {
    const merge = runHook("beforeShellExecution", {
      hook_event_name: "beforeShellExecution",
      command: "gh pr merge 123 --squash",
      cwd: REPO,
    });
    assert.equal(merge.status, 2);

    const ok = runHook("beforeShellExecution", {
      hook_event_name: "beforeShellExecution",
      command: "git status",
      cwd: REPO,
    });
    assert.equal(ok.status, 0);
    assert.deepEqual(JSON.parse(ok.stdout), { permission: "allow" });
  });

  it("blocks protected intent edits via preToolUse and allows ordinary writes", () => {
    const blocked = runHook("preToolUse", {
      hook_event_name: "preToolUse",
      tool_name: "Write",
      tool_input: { file_path: join(REPO, "apps/bloodtower/intent/overview.md"), content: "x" },
      cwd: REPO,
    });
    assert.equal(blocked.status, 2);

    const ok = runHook("preToolUse", {
      hook_event_name: "preToolUse",
      tool_name: "Edit",
      tool_input: {
        file_path: join(REPO, "README.md"),
        old_string: "a",
        new_string: "b",
      },
      cwd: REPO,
    });
    assert.equal(ok.status, 0);
    assert.deepEqual(JSON.parse(ok.stdout), { permission: "allow" });

    const missingPath = runHook("preToolUse", {
      hook_event_name: "preToolUse",
      tool_name: "Write",
      tool_input: { content: "x" },
      cwd: REPO,
    });
    assert.equal(missingPath.status, 2);
  });
});

describe("cursorPayloads", () => {
  it("translates StrReplace and Delete and fails closed on unknown tools", () => {
    const [edit] = cursorPayloads({
      tool_name: "StrReplace",
      tool_input: { path: "foo.ts", old_string: "a", new_string: "b" },
      workspace_roots: [REPO],
    });
    assert.equal(edit.tool_name, "Edit");
    assert.equal(edit.tool_input.file_path, "foo.ts");

    const [del] = cursorPayloads({
      tool_name: "Delete",
      tool_input: { path: "foo.ts" },
      workspace_roots: [REPO],
    });
    assert.equal(del.tool_name, "Write");
    assert.equal(del.tool_input.content, "");

    assert.throws(() => cursorPayloads({ tool_name: "UnknownTool", tool_input: {} }));
  });
});
