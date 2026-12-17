// Tests the Codex hook config (.codex/hooks.json) and run-guards.mjs's apply_patch adapter (#1073).
// Every call goes through the configured command with a payload shaped like Codex's PreToolUse input,
// in a shell whose agent-session variables are removed, so the config itself must mark the session.
// Nothing here starts Codex or applies a patch: the guards only read the payload.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { stripAgentEnv } from "../../scripts/agent-session.mjs";
import { claudePayloads, guardsForClass, MAX_CALLS, parseCodexPatch } from "./run-guards.mjs";

for (const name of Object.keys(process.env)) {
  if (name.startsWith("GIT_")) delete process.env[name];
}

const HOOKS = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HOOKS, "../..");
const PINS = JSON.parse(readFileSync(join(REPO, "scripts/pinned-versions.json"), "utf8"));
const [PINNED, PINNED_VERSION] = Object.entries(PINS)[0];

const codexPre = () =>
  JSON.parse(readFileSync(join(REPO, ".codex/hooks.json"), "utf8")).hooks.PreToolUse;
const claudePre = () =>
  JSON.parse(readFileSync(join(REPO, ".claude/settings.json"), "utf8")).hooks.PreToolUse;

const commandsFor = (groups, tool) =>
  groups
    .filter((group) => group.matcher.split("|").includes(tool))
    .flatMap((group) => group.hooks.map((hook) => hook.command));

const CLASS_ARG = /run-guards\.mjs"\s+([a-z]+)/;
const guardSetFor = (groups, tool) =>
  new Set(
    commandsFor(groups, tool).flatMap((command) => guardsForClass(command.match(CLASS_ARG)[1])),
  );

/**
 * A Codex PreToolUse payload (pre-tool-use.command.input in codex-cli 0.177). `workspace_cwd` is the
 * session's own folder; Codex sends it when a patch was intercepted after a `cd`, and `cwd` is then
 * the folder the `cd` led to.
 */
const codexCall = (tool_name, tool_input, cwd, extra = {}) => ({
  session_id: "codex-test-session",
  transcript_path: null,
  cwd,
  hook_event_name: "PreToolUse",
  model: "gpt-6.3-astra",
  permission_mode: "default",
  tool_name,
  tool_input,
  tool_use_id: "call_test",
  turn_id: "turn_test",
  ...extra,
});

/**
 * Runs the configured Codex command for `tool` in `cwd`, with no agent-session variables set.
 * The command finds run-guards.mjs at the top of the repo `cwd` is in; fixture repos have none, so
 * by default `$d` is pointed at this checkout and the rest of the command runs as configured.
 */
const decide = (tool, payload, cwd, { ownRunner = false } = {}) => {
  const [configured] = commandsFor(codexPre(), tool);
  assert.ok(configured, `.codex/hooks.json has no command for ${tool}`);
  const findRepo = /^d="\$\(git rev-parse --show-toplevel 2>\/dev\/null \|\| pwd\)"; /;
  assert.match(configured, findRepo);
  const command = ownRunner ? configured : configured.replace(findRepo, `d='${REPO}'; `);
  const res = spawnSync("sh", ["-c", command], {
    cwd,
    input: JSON.stringify(payload),
    encoding: "utf8",
    env: stripAgentEnv(process.env),
  });
  if (res.status === 0) return "allow";
  if (res.status === 2) return "deny";
  assert.fail(`codex hook exited ${res.status}, stderr: ${res.stderr}`);
};

const shell = (command, cwd, options) =>
  decide("Bash", codexCall("Bash", { command }, cwd), cwd, options);
const patch = (body, cwd, key = "command", options = {}) =>
  decide(
    "apply_patch",
    codexCall("apply_patch", { [key]: `*** Begin Patch\n${body}\n*** End Patch\n` }, cwd),
    cwd,
    options,
  );

let tmp;
let onMain;
let onFeature;
let fixCommitted;
let stepWorktree;

const gitIn = (dir, ...args) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    cwd: dir,
    stdio: "ignore",
  });

const makeRepo = (name, branch) => {
  const dir = join(tmp, name);
  mkdirSync(join(dir, "apps/real/intent"), { recursive: true });
  gitIn(dir, "init", "-q", "-b", "main");
  writeFileSync(join(dir, "apps/real/intent/intent.md"), "Bob's words\n");
  writeFileSync(join(dir, "app.test.mjs"), 'it.fails("bug", () => {});\n');
  writeFileSync(
    join(dir, "package.json"),
    `{\n  "dependencies": {\n    "${PINNED}": "${PINNED_VERSION}"\n  }\n}\n`,
  );
  gitIn(dir, "add", ".");
  gitIn(dir, "commit", "-q", "-m", "init");
  if (branch !== "main") gitIn(dir, "checkout", "-q", "-b", branch);
  return dir;
};

before(() => {
  tmp = mkdtempSync(join(tmpdir(), "dark-tower-codex-hooks-"));
  onMain = makeRepo("main", "main");
  onFeature = makeRepo("feature", "feat/app-thing");
  fixCommitted = makeRepo("fix", "fix/app-bug");
  gitIn(fixCommitted, "commit", "-q", "--allow-empty", "-m", "failing test");
  stepWorktree = join(tmp, "BloodTower-work", "feat", "app-step");
  gitIn(onMain, "worktree", "add", "-q", "-b", "feat/app-step", stepWorktree, "main");
  writeFileSync(join(stepWorktree, ".wt.json"), JSON.stringify({ ports: { dev: 4757 } }));
});

after(() => rmSync(tmp, { recursive: true, force: true }));

describe(".codex/hooks.json", () => {
  it("wires Bash to the shell class and apply_patch to the write class, failing closed", () => {
    for (const [tool, toolClass] of [
      ["Bash", "shell"],
      ["apply_patch", "write"],
    ]) {
      const commands = commandsFor(codexPre(), tool);
      assert.equal(commands.length, 1, tool);
      assert.match(
        commands[0],
        new RegExp(`run-guards\\.mjs" ${toolClass} --claude \\|\\| exit 2$`),
      );
      // Codex is not known to set its session variables for hook processes, so the config sets one
      // and no-agent-merge applies whatever the hook environment holds.
      assert.match(commands[0], /CODEX_THREAD_ID="\$\{CODEX_THREAD_ID:-codex-hook\}" node /);
    }
  });

  it("runs the same guards as Claude's Bash and Edit hooks", () => {
    assert.deepEqual(guardSetFor(codexPre(), "Bash"), guardSetFor(claudePre(), "Bash"));
    assert.deepEqual(guardSetFor(codexPre(), "apply_patch"), guardSetFor(claudePre(), "Edit"));
  });

  it("launches from the repo root, .agents/ and apps/, and allows ordinary calls", () => {
    for (const cwd of [REPO, join(REPO, ".agents"), join(REPO, "apps")]) {
      const own = { ownRunner: true };
      assert.equal(shell("ls", cwd, own), "allow", cwd);
      assert.equal(patch("*** Add File: scratch-note.md\n+x", cwd, "command", own), "allow", cwd);
    }
  });

  it("denies when run-guards.mjs cannot be found", () => {
    const bare = join(tmp, "bare");
    mkdirSync(bare, { recursive: true });
    const own = { ownRunner: true };
    assert.equal(shell("ls", bare, own), "deny");
    assert.equal(patch("*** Add File: a.md\n+x", bare, "command", own), "deny");
  });
});

describe("Codex shell calls (Bash)", () => {
  it("blocks agent merges, force pushes and pushes to main without Codex env variables", () => {
    assert.equal(shell("gh pr merge 12 --squash", onFeature), "deny");
    assert.equal(shell("git push --force origin feat/app-thing", onFeature), "deny");
    assert.equal(shell("git push origin HEAD:main", onFeature), "deny");
    assert.equal(shell("git push -u origin feat/app-thing", onFeature), "allow");
  });

  it("blocks commits on main, hook bypasses, .env access, intent and pin edits", () => {
    assert.equal(shell("git commit -m x", onMain), "deny");
    assert.equal(shell("git commit --no-verify -m x", onFeature), "deny");
    // protect-env reads shell commands for writes only: `cat .env.local` is not caught by any guard.
    // Claude's Read tool has a permissions.deny rule; Codex reads through the shell, so this is a
    // known Codex gap (docs/codex-readiness.md, "Gaps").
    assert.equal(shell("echo SECRET=1 >> .env.local", onFeature), "deny");
    assert.equal(shell("echo x > apps/real/intent/intent.md", onFeature), "deny");
    assert.equal(shell(`pnpm add ${PINNED}@0.0.1`, onFeature), "deny");
    assert.equal(shell("git status", onFeature), "allow");
  });

  it("guards a patch the shell applies with apply_patch, from the folder it runs in", () => {
    const heredoc = (body) => `apply_patch <<'EOF'\n*** Begin Patch\n${body}\n*** End Patch\nEOF`;
    // From a step worktree, a cd into the main checkout does not take the patch out of bounds.
    assert.equal(
      shell(`cd ${onMain} && ${heredoc("*** Add File: evil.md\n+x")}`, stepWorktree),
      "deny",
    );
    assert.equal(
      shell(`bash -lc "cd ${onMain} && ${heredoc("*** Add File: evil.md\n+x")}"`, stepWorktree),
      "deny",
    );
    assert.equal(shell(heredoc("*** Add File: inside.md\n+x"), stepWorktree), "allow");
    // The write guards read the patch as they read an apply_patch call.
    assert.equal(shell(heredoc("*** Add File: apps/real/intent/x.md\n+x"), onFeature), "deny");
    assert.equal(shell(heredoc("*** Add File: .env.local\n+SECRET=1"), onFeature), "deny");
    assert.equal(
      shell(
        `cd apps/real && ${heredoc("*** Update File: intent/intent.md\n@@\n-Bob's words\n+x")}`,
        onFeature,
      ),
      "deny",
    );
    const argv = (command) => decide("Bash", codexCall("Bash", { command }, onFeature), onFeature);
    const body = (path) => `*** Begin Patch\n*** Add File: ${path}\n+x\n*** End Patch\n`;
    assert.equal(argv(["apply_patch", body("apps/real/intent/x.md")]), "deny");
    assert.equal(argv(["apply_patch", body("notes/x.md")]), "allow");
    // A patch the guards can't read, or a folder only the shell knows, denies.
    assert.equal(shell("apply_patch < change.patch", onFeature), "deny");
    assert.equal(shell(`cd "$X" && ${heredoc("*** Add File: a.md\n+x")}`, onFeature), "deny");
    // Naming apply_patch without running it is not a patch.
    assert.equal(shell("grep -rn apply_patch .", onFeature), "allow");
  });

  it("reads a here-document body as text, so a line starting with apply_patch is no command", () => {
    // Commit messages, comments and notes about this adapter name it at the start of a line. (A
    // `gh pr` command with a here-document is pr-body-guard's to deny, so this uses `gh issue`.)
    for (const command of [
      "git commit -F - <<'EOF'\nGuards: tighten the adapter\n\napply_patch adapter closes fuzzy hunks\nEOF",
      "gh issue comment 1073 --body-file - <<'EOF'\napply_patch hunks now deny when fuzzy\nEOF",
      "cat > notes.md <<'EOF'\nsee x; apply_patch is the tool\nEOF",
      'cat > notes.md <<"EOF"\napply_patch < x.patch\nEOF',
      "cat > notes.md <<EOF\nls | apply_patch\nEOF\ngit status",
      "cat > notes.md <<-EOF\n\tapply_patch, tab-indented\n\tEOF",
      "cat > a.md <<A; cat > b.md <<B\napply_patch in A\nA\napply_patch in B\nB",
      // Only `<<-` strips tabs from the delimiter line.
      "cat > notes.md <<EOF\n\tEOF\napply_patch notes\nEOF",
    ]) {
      assert.equal(shell(command, onFeature), "allow", command);
    }
  });

  it("does not let a here-document hide a real apply_patch", () => {
    const heredoc = (body) => `apply_patch <<'EOF'\n*** Begin Patch\n${body}\n*** End Patch\nEOF`;
    // No space before `<<` still names the apply_patch command.
    assert.equal(
      shell(
        "apply_patch<<'EOF'\n*** Begin Patch\n*** Add File: apps/real/intent/x.md\n+x\n*** End Patch\nEOF",
        onFeature,
      ),
      "deny",
    );
    // A clean here-document before a real patch does not cover it.
    assert.equal(
      shell(
        `cat > notes.md <<'EOF'\napply_patch notes\nEOF\ncd ${onMain} && ${heredoc("*** Add File: evil.md\n+x")}`,
        stepWorktree,
      ),
      "deny",
    );
    assert.equal(
      shell(
        `cat > notes.md <<-EOF\n\tx\n\tEOF\n${heredoc("*** Add File: apps/real/intent/x.md\n+x")}`,
        onFeature,
      ),
      "deny",
    );
    // Only a delimiter line closes a body; text that is no here-document hides nothing.
    for (const before of [
      "cat <<'EOF'\nx\n EOF\nEOF\n",
      "cat <<-EOF\n\tx\n\tEOF\n",
      "echo '<<EOF'\n",
      "echo '<< EOF here'\n",
      'echo "<< EOF here"\n',
      "echo $((1<<2))\n",
      "# <<EOF\n",
      "cat <<<EOF\n",
      // No here-document starts inside `$[ ]`, `${ }` or backticks.
      "echo $[1<<2]\n",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: shell parameter expansion
      "x=abc; echo ${x:0:1<<2}\n",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: shell parameter expansion
      ": ${x:-<<EOF}\n",
      "echo `cat <<EOF`\n",
      // With CRLF line ends the delimiter word is `EOF\r`, and the line `EOF\r` closes the body.
      "cat <<EOF\r\nx\r\nEOF\r\n",
    ]) {
      assert.equal(shell(`${before}apply_patch < change.patch`, onFeature), "deny", before);
    }
    // A patch in a here-document body is guarded wherever the patch runs.
    assert.equal(
      shell(
        `cat > x.patch <<'EOF'\n*** Begin Patch\n*** Add File: apps/real/intent/x.md\n+x\n*** End Patch\nEOF\napply_patch < x.patch`,
        onFeature,
      ),
      "deny",
    );
  });

  it("reads a here-document fed to a shell as commands", () => {
    const heredoc = (body) => `apply_patch <<'EOF'\n*** Begin Patch\n${body}\n*** End Patch\nEOF`;
    for (const command of [
      "bash <<'EOF'\napply_patch < change.patch\nEOF",
      "sh <<EOF\ncd apps && apply_patch < change.patch\nEOF",
      "env bash -s <<'X'\necho hi; apply_patch < change.patch\nX",
    ]) {
      assert.equal(shell(command, onFeature), "deny", command);
    }
    assert.equal(
      shell(`bash <<'X'\ncd ${onMain} && ${heredoc("*** Add File: evil.md\n+x")}\nX`, stepWorktree),
      "deny",
    );
    // The script is read like any command: its own here-document bodies are still text.
    for (const command of [
      "bash <<'EOF'\necho apply_patch\nEOF",
      "bash <<'X'\ncat > notes.md <<'EOF'\napply_patch notes\nEOF\nX",
    ]) {
      assert.equal(shell(command, onFeature), "allow", command);
    }
  });

  it("adds the line-by-line folders when the command holds a patch, so a misread hides none", () => {
    const heredoc = (body) => `apply_patch <<'EOF'\n*** Begin Patch\n${body}\n*** End Patch\nEOF`;
    // A shell function that runs bash reads the body as a script, but the reader doesn't follow
    // functions: it reads the body as text. The line-by-line reading still finds the cd.
    const viaFunction = (inner) => `f() { bash; }; f <<'X'\n${inner}\nX`;
    assert.equal(
      shell(viaFunction(`cd ${onMain} && ${heredoc("*** Add File: evil.md\n+x")}`), stepWorktree),
      "deny",
    );
    assert.equal(shell(viaFunction(heredoc("*** Add File: inside.md\n+x")), stepWorktree), "allow");
    // A `"` in a body inside "$( )" no longer ends a quote (docs/codex-readiness.md, gap 3).
    const quoted = `echo "$(cat <<'EOF'\nsay "hi <<Z there"\nEOF\n)"\n`;
    assert.equal(
      shell(`${quoted}cd ${onMain} && ${heredoc("*** Add File: evil.md\n+x")}`, stepWorktree),
      "deny",
    );
    assert.equal(
      shell(`${quoted}${heredoc("*** Add File: inside.md\n+x")}`, stepWorktree),
      "allow",
    );
  });

  it("reads a body or script a shell runs however the shell is reached", () => {
    // Each runs `apply_patch < change.patch` in real bash; the patch is in a file, so the hook can't
    // read it and denies. Each allowed on main (docs/codex-readiness.md, gap 3).
    for (const command of [
      "timeout 5 bash <<EOF\napply_patch < change.patch\nEOF",
      "sudo -n bash <<EOF\napply_patch < change.patch\nEOF",
      "rbash <<EOF\napply_patch < change.patch\nEOF",
      "{ bash; } <<EOF\napply_patch < change.patch\nEOF",
      "(bash) <<EOF\napply_patch < change.patch\nEOF",
      "while read -r line; do bash; done <<EOF\napply_patch < change.patch\nEOF",
      "<<EOF bash\napply_patch < change.patch\nEOF",
      "bash <(cat <<'EOF'\napply_patch < change.patch\nEOF\n)",
      "bash -c \"$(cat <<'EOF'\napply_patch < change.patch\nEOF\n)\"",
      "eval \"$(cat <<'EOF'\napply_patch < change.patch\nEOF\n)\"",
      "cat <<'EOF' | bash\napply_patch < change.patch\nEOF",
      "cat <<'EOF' |\napply_patch < change.patch\nEOF\nbash",
      // What a substitution prints as the command name is the command.
      "$(cat <<'EOF'\napply_patch\nEOF\n) < change.patch",
      "echo 'apply_patch < change.patch' | bash",
      "bash <<< 'apply_patch < change.patch'",
      "source /dev/stdin <<'EOF'\napply_patch < change.patch\nEOF",
      // An unquoted body runs its command substitutions.
      "cat <<EOF\n$(apply_patch < change.patch)\nEOF",
    ]) {
      assert.equal(shell(command, onFeature), "deny", command);
    }
  });

  it("starts no here-document where bash starts none, so it hides no apply_patch", () => {
    for (const before of [
      // `}` inside `$( )` doesn't close the `${ }` around it.
      // biome-ignore lint/suspicious/noTemplateCurlyInString: shell parameter expansion
      ": ${x:-$(echo })<<EOF}\n",
      // A quoted `}` inside `${ }` doesn't close it, so the `<<` is inside it (main read this right).
      // biome-ignore lint/suspicious/noTemplateCurlyInString: shell parameter expansion
      ': ${x:-"}"<<EOF}\n',
      // The subscript of an array assignment is arithmetic.
      "a[1<<2]=x\n",
      // `\'` in `$'…'` is a quote character, not the quote's end.
      "echo $'a\\' <<EOF b'\n",
      // Main read these two right too: a comment starts at a word's start, also right after `;`,
      // and an arithmetic command shifts.
      "true;# <<EOF\n",
      "(( x = 1<<2 ))\n",
    ]) {
      assert.equal(shell(`${before}apply_patch < change.patch`, onFeature), "deny", before);
    }
  });

  it("reads here-documents where bash does, so their text is no command", () => {
    // The first three were denied on main, which read their body lines as commands.
    for (const command of [
      // Bash counts no `{` inside `${ }`: the first `}` closes it, and `<<'EOF'}` opens a body.
      // biome-ignore lint/suspicious/noTemplateCurlyInString: shell parameter expansion
      ": ${x:-{a}<<'EOF'}\napply_patch notes\nEOF}",
      // `#` inside `${ }` is no comment.
      // biome-ignore lint/suspicious/noTemplateCurlyInString: shell parameter expansion
      "echo ${x:-a #} > n.md; cat > notes.md <<'EOF'\napply_patch notes\nEOF",
      // A here-document inside backticks, printed by a text reader.
      "echo `cat <<'EOF'\napply_patch notes\nEOF\n`",
      // A here-document opened in `$( )` has its body after the line (main read this one right too).
      "echo $(cat <<'EOF') more\napply_patch notes\nEOF",
    ]) {
      assert.equal(shell(command, onFeature), "allow", command);
    }
    // PR #1121 Review B round 2: a body only a text reader reads is text. Anything else may run it,
    // so its lines are read as commands too: a variable that holds it, a runner the reader doesn't
    // know, or a file a later command runs.
    for (const command of [
      "x=`cat <<'EOF'\napply_patch notes\nEOF\n`",
      "env -S bash <<'EOF'\napply_patch notes\nEOF",
      "pnpm exec bash <<'EOF'\napply_patch notes\nEOF",
      "cat > s.sh <<'EOF'\napply_patch notes\nEOF\n./s.sh",
      "cat > s.sh <<'EOF'\napply_patch notes\nEOF\nbash s.sh <<<''",
    ]) {
      assert.equal(shell(command, onFeature), "deny", command);
    }
  });

  it("knows which command a here-document belongs to (Review B's surviving mutants)", () => {
    // Each separator starts a new command: the body belongs to `cat`, not the `bash` before it.
    for (const separator of [";", " &&", " ||", " |", " &", "\n"]) {
      const command = `bash -c true${separator} cat > notes.md <<'EOF'\napply_patch notes\nEOF`;
      assert.equal(shell(command, onFeature), "allow", command);
    }
    // And a shell after a separator, a body or a reserved word still reads its body.
    for (const command of [
      "true && bash <<EOF\napply_patch < change.patch\nEOF",
      "true; bash <<EOF\napply_patch < change.patch\nEOF",
      "true\nbash <<EOF\napply_patch < change.patch\nEOF",
      "cat > a.md <<'A'\nx\nA\nbash <<'B'\napply_patch < change.patch\nB",
      "if true; then bash <<EOF\napply_patch < change.patch\nEOF\nfi",
      "while true; do bash <<EOF\napply_patch < change.patch\nEOF\ndone",
    ]) {
      assert.equal(shell(command, onFeature), "deny", command);
    }
    // A closed backtick, `$( )` or `${ }` leaves the next here-document a here-document.
    // biome-ignore lint/suspicious/noTemplateCurlyInString: shell parameter expansion
    for (const before of ["echo `date`; ", "echo $(date); ", "echo ${HOME}; "]) {
      const command = `${before}cat > notes.md <<'EOF'\napply_patch notes\nEOF`;
      assert.equal(shell(command, onFeature), "allow", command);
    }
    // `#` mid-word starts no comment, so the here-document is real.
    assert.equal(shell("echo a#<<'EOF'\napply_patch notes\nEOF", onFeature), "allow");
  });

  it("follows pushd and popd to the folder apply_patch runs in", () => {
    const heredoc = (body) => `apply_patch <<'EOF'\n*** Begin Patch\n${body}\n*** End Patch\nEOF`;
    const evil = heredoc("*** Add File: evil.md\n+x");
    assert.equal(shell(`pushd ${onMain} && ${evil}`, stepWorktree), "deny");
    assert.equal(shell(`pushd ${onMain} > /dev/null; popd; ${evil}`, stepWorktree), "allow");
    assert.equal(
      shell(`pushd ${stepWorktree}; pushd ${onMain}; popd; ${evil}`, stepWorktree),
      "allow",
    );
    assert.equal(shell(`popd && ${evil}`, stepWorktree), "deny");
    // `dirs -c` empties the stack: the popd after it fails, so apply_patch runs on main.
    assert.equal(shell(`pushd ${onMain}; dirs -c; popd; ${evil}`, stepWorktree), "deny");
  });

  it("hides no apply_patch behind a here-document it can't be sure of (PR #1121 Review B)", () => {
    // Bash runs `apply_patch < change.patch` in each; the patch is in a file, so the hook denies.
    for (const before of [
      "for ((i=1<<2;i<5;i++)); do :; done\n",
      "if ((1<<2)); then :; fi\n",
      "(( 1;2<<3 ))\n",
      "cat <<$'EOF'\nx\nEOF\n",
      "cat <<EO\\\nF\nx\nEOF\n",
      "cat <<$(x)\n$(x)\n",
      "x=$(cat <<EOF\nbody\nEOF)\n",
    ]) {
      assert.equal(shell(`${before}apply_patch < change.patch`, onFeature), "deny", before);
    }
    for (const command of [
      "cat <<EOF\nEO\\\nF\napply_patch < change.patch\nEOF",
      "case x in esac\ncat <<EOF | bash\napply_patch < change.patch\nEOF",
      "0<<EOF bash\napply_patch < change.patch\nEOF",
      "cat <<EOF > >(bash)\napply_patch < change.patch\nEOF",
      "$SHELL <<EOF\napply_patch < change.patch\nEOF",
    ]) {
      assert.equal(shell(command, onFeature), "deny", command);
    }
  });

  it("denies a Bash call with no command the guards can read", () => {
    for (const tool_input of [{}, { cmd: "gh pr merge 1" }, { command: 42 }]) {
      assert.equal(
        decide("Bash", codexCall("Bash", tool_input, onFeature), onFeature),
        "deny",
        JSON.stringify(tool_input),
      );
    }
  });

  it("reads an argv command as the script it runs", () => {
    const argv = (command) => decide("Bash", codexCall("Bash", { command }, onFeature), onFeature);
    assert.equal(argv(["bash", "-lc", "gh pr merge 1"]), "deny");
    assert.equal(argv(["gh", "pr", "merge", "1"]), "deny");
    assert.equal(argv(["git", "status"]), "allow");
  });
});

describe("Codex edits (apply_patch)", () => {
  it("blocks adding, changing, deleting or moving into intent files", () => {
    assert.equal(patch("*** Add File: apps/real/intent/new.md\n+x", onFeature), "deny");
    assert.equal(
      patch("*** Update File: apps/real/intent/intent.md\n@@\n-Bob's words\n+mine", onFeature),
      "deny",
    );
    assert.equal(patch("*** Delete File: apps/real/intent/intent.md", onFeature), "deny");
    assert.equal(
      patch(
        "*** Update File: app.test.mjs\n*** Move to: apps/real/intent/moved.mjs\n@@\n it.fails",
        onFeature,
      ),
      "deny",
    );
  });

  it("blocks .env files and a pin change, and allows the same patch shape elsewhere", () => {
    assert.equal(patch("*** Add File: .env.local\n+SECRET=1", onFeature), "deny");
    assert.equal(patch("*** Delete File: .env", onFeature), "deny");
    assert.equal(
      patch(
        `*** Update File: package.json\n@@\n-    "${PINNED}": "${PINNED_VERSION}"\n+    "${PINNED}": "0.0.1"`,
        onFeature,
      ),
      "deny",
    );
    assert.equal(patch("*** Update File: scripts/pinned-versions.json\n@@\n-{\n+{ ", REPO), "deny");
    assert.equal(patch("*** Add File: notes/new.md\n+hello", onFeature), "allow");
  });

  it("denies a hunk that does not match the file exactly, so a loose match can't hide a pin change", () => {
    const pinHunk = (old) =>
      `*** Update File: package.json\n@@\n-${old}\n+    "${PINNED}": "0.0.1"`;
    const line = `    "${PINNED}": "${PINNED_VERSION}"`;
    // Codex's applier matches trailing spaces and indentation loosely; the guards must not read
    // these as an unchanged file.
    assert.equal(patch(pinHunk(`${line} `), onFeature), "deny");
    assert.equal(patch(pinHunk(line.trimStart()), onFeature), "deny");
    assert.equal(
      patch("*** Update File: notes.md\n@@\n-not in the file\n+x", onFeature),
      "deny",
      "an update of a file that does not exist",
    );
    // An exact hunk on an unpinned line still goes through.
    assert.equal(
      patch(
        '*** Update File: package.json\n@@\n-  "dependencies": {\n+  "dependencies":  {',
        onFeature,
      ),
      "allow",
    );
  });

  it("denies a patch over the guarded-call limit, and guards a large one in time", () => {
    const adds = (count) =>
      Array.from({ length: count }, (_, i) => `*** Add File: notes/n${i}.md\n+x`).join("\n");
    assert.equal(patch(adds(MAX_CALLS + 1), onFeature), "deny");
    const started = Date.now();
    assert.equal(patch(adds(MAX_CALLS), onFeature), "allow");
    // MAX_CALLS files x 5 write guards; the hook timeout in .codex/hooks.json is 15 s.
    assert.ok(Date.now() - started < 15_000, `${MAX_CALLS} files took ${Date.now() - started} ms`);
  });

  it("guards a move's source as a delete, so pins can't be moved out of package.json", () => {
    assert.equal(
      patch(
        '*** Update File: package.json\n*** Move to: old/package.json\n@@\n   "dependencies": {',
        onFeature,
      ),
      "deny",
    );
  });

  it("applies an update to a file the same patch added or moved, as Codex does", () => {
    assert.equal(
      patch(
        "*** Add File: notes/a.md\n+one\n*** Update File: notes/a.md\n@@\n-one\n+two",
        onFeature,
      ),
      "allow",
    );
    // The update is guarded on the text the patch made, not on the file on disk.
    assert.equal(
      patch(
        `*** Add File: notes/package.json\n+"${PINNED}": "${PINNED_VERSION}"\n*** Update File: notes/package.json\n@@\n-"${PINNED}": "${PINNED_VERSION}"\n+"${PINNED}": "0.0.1"`,
        onFeature,
      ),
      "deny",
    );
    assert.equal(
      patch(
        '*** Update File: app.test.mjs\n*** Move to: notes/moved.mjs\n@@\n it.fails\n*** Update File: notes/moved.mjs\n@@\n-it.fails("bug", () => {});\n+it("bug", () => {});',
        onFeature,
      ),
      "allow",
    );
  });

  it("denies a multi-file patch when any one file is protected", () => {
    assert.equal(
      patch("*** Add File: notes/a.md\n+a\n*** Add File: apps/real/intent/b.md\n+b", onFeature),
      "deny",
    );
  });

  it("locks tests on a fix/* branch but allows removing a .fails marker", () => {
    assert.equal(
      patch(
        '*** Update File: app.test.mjs\n@@\n-it.fails("bug", () => {});\n+it("bug", () => {});',
        fixCommitted,
      ),
      "allow",
    );
    assert.equal(
      patch(
        '*** Update File: app.test.mjs\n@@\n-it.fails("bug", () => {});\n+it.skip("bug", () => {});',
        fixCommitted,
      ),
      "deny",
    );
  });

  it("guards every patch in the payload, not only the first", () => {
    const wrap = (body) => `*** Begin Patch\n${body}\n*** End Patch\n`;
    const twoFields = {
      command: wrap("*** Add File: notes/a.md\n+a"),
      input: wrap("*** Add File: apps/real/intent/b.md\n+b"),
    };
    assert.equal(
      decide("apply_patch", codexCall("apply_patch", twoFields, onFeature), onFeature),
      "deny",
    );
    const twoPatches = {
      command: `${wrap("*** Add File: notes/a.md\n+a")}${wrap("*** Add File: apps/real/intent/b.md\n+b")}`,
    };
    assert.equal(
      decide("apply_patch", codexCall("apply_patch", twoPatches, onFeature), onFeature),
      "deny",
    );
  });

  it("keeps a step worktree's edits inside it", () => {
    assert.equal(patch("*** Add File: inside.md\n+x", stepWorktree), "allow");
    assert.equal(patch(`*** Add File: ${join(onMain, "outside.md")}\n+x`, stepWorktree), "deny");
  });

  it("guards a patch Codex intercepted after a cd from the session's worktree (workspace_cwd)", () => {
    // `cd <main checkout> && apply_patch …` from a step worktree: Codex sends the folder after the
    // `cd` as cwd and the step worktree as workspace_cwd. The paths resolve from cwd.
    const intercepted = (cwd, workspace_cwd) =>
      decide(
        "apply_patch",
        codexCall(
          "apply_patch",
          { command: "*** Begin Patch\n*** Add File: evil.md\n+x\n*** End Patch\n" },
          cwd,
          { workspace_cwd },
        ),
        cwd,
      );
    assert.equal(intercepted(onMain, stepWorktree), "deny");
    assert.equal(intercepted(join(stepWorktree, "apps"), stepWorktree), "allow");
    assert.equal(intercepted(onMain, onMain), "allow");
  });

  it("finds the patch in command (string or argv), patch or input, and denies malformed patches", () => {
    // An allowed target, so "no patch found" can't be why a key passes or fails.
    const clean = "*** Add File: notes/x.md\n+x";
    const intent = "*** Add File: apps/real/intent/x.md\n+x";
    for (const key of ["command", "patch", "input"]) {
      assert.equal(patch(clean, onFeature, key), "allow", key);
      assert.equal(patch(intent, onFeature, key), "deny", key);
    }
    const argv = (body) =>
      decide(
        "apply_patch",
        codexCall(
          "apply_patch",
          { command: ["apply_patch", `*** Begin Patch\n${body}\n*** End Patch\n`] },
          onFeature,
        ),
        onFeature,
      );
    assert.equal(argv(clean), "allow");
    assert.equal(argv(intent), "deny");
    // The whole heredoc as the command: the EOF after the patch is not part of it.
    const heredoc = (body) =>
      decide(
        "apply_patch",
        codexCall(
          "apply_patch",
          { command: `apply_patch <<'EOF'\n*** Begin Patch\n${body}\n*** End Patch\nEOF\n` },
          onFeature,
        ),
        onFeature,
      );
    assert.equal(heredoc(clean), "allow");
    assert.equal(heredoc(intent), "deny");
    for (const input of [
      {},
      { command: "echo no patch here" },
      { command: "*** Begin Patch\n*** Add File: a.md\n+x\n" },
      { command: "*** Begin Patch\n*** End Patch\n" },
      { command: "*** Begin Patch\n*** Rename File: a.md\n*** End Patch\n" },
      // An unknown `***` line after a clean file, a missing End Patch, a Move to after an Add File.
      { command: "*** Begin Patch\n*** Add File: a.md\n+x\n*** Rename File: b.md\n*** End Patch" },
      { command: "*** Begin Patch\n*** Add File: a.md\n+x" },
      { command: "*** Begin Patch\n*** Add File: a.md\n+x\n*** Move to: b.md\n*** End Patch" },
    ]) {
      assert.equal(
        decide("apply_patch", codexCall("apply_patch", input, onFeature), onFeature),
        "deny",
        JSON.stringify(input),
      );
    }
  });
});

describe("parseCodexPatch and claudePayloads", () => {
  it("rejects unknown *** lines, a missing End Patch and a Move to with no Update File", () => {
    const parse =
      (...lines) =>
      () =>
        parseCodexPatch(lines.join("\n"));
    assert.throws(
      parse(
        "*** Begin Patch",
        "*** Add File: a.md",
        "+x",
        "*** Rename File: b.md",
        "*** End Patch",
      ),
      /unknown patch line: \*\*\* Rename File/,
    );
    assert.throws(parse("*** Begin Patch", "*** Add File: a.md", "+x"), /does not end with/);
    assert.throws(
      parse("*** Begin Patch", "*** Add File: a.md", "+x", "*** Move to: b.md", "*** End Patch"),
      /Move to without an Update File/,
    );
    assert.throws(
      parse("*** Begin Patch", "*** Move to: b.md", "*** End Patch"),
      /Move to without an Update File/,
    );
  });

  it("parses adds, deletes, updates with hunks and moves", () => {
    const ops = parseCodexPatch(
      [
        "*** Begin Patch",
        "*** Environment ID: local",
        "*** Add File: a.md",
        "+one",
        "+two",
        "*** Delete File: b.md",
        "*** Update File: c.md",
        "*** Move to: d.md",
        "@@ heading",
        " keep",
        "-old",
        "+new",
        "@@",
        "+appended",
        "*** End of File",
        "*** End Patch",
      ].join("\n"),
    );
    assert.deepEqual(ops, [
      { op: "add", path: "a.md", lines: ["one", "two"] },
      { op: "delete", path: "b.md" },
      {
        op: "update",
        path: "c.md",
        moveTo: "d.md",
        hunks: [
          { old: ["keep", "old"], new: ["keep", "new"] },
          { old: [], new: ["appended"] },
        ],
      },
    ]);
  });

  it("turns one patch into one guarded call per file, with absolute paths", () => {
    const calls = claudePayloads(
      codexCall(
        "apply_patch",
        {
          command: "*** Begin Patch\n*** Add File: a.md\n+x\n*** Delete File: b.md\n*** End Patch",
        },
        "/work",
      ),
    );
    assert.deepEqual(
      calls.map((call) => [call.tool_name, call.tool_input]),
      [
        ["Write", { file_path: "/work/a.md", content: "x\n" }],
        ["Write", { file_path: "/work/b.md", content: "" }],
      ],
    );
    const bash = codexCall("Bash", { command: "ls" }, "/work");
    assert.deepEqual(claudePayloads(bash), [bash]);
  });

  it("refuses a patch whose target is on a remote filesystem", () => {
    const remote = codexCall(
      "apply_patch",
      { command: "*** Begin Patch\n*** Add File: a.md\n+x\n*** End Patch" },
      "/work",
      { tool_target_is_remote: true },
    );
    assert.throws(() => claudePayloads(remote), /remote filesystem/);
    for (const value of ["true", 1, "yes"]) {
      assert.throws(
        () => claudePayloads({ ...remote, tool_target_is_remote: value }),
        /remote filesystem/,
        JSON.stringify(value),
      );
    }
    assert.equal(claudePayloads({ ...remote, tool_target_is_remote: false }).length, 1);
  });

  it("guards an intercepted patch from both cwd and workspace_cwd, resolving paths from cwd", () => {
    const calls = claudePayloads(
      codexCall(
        "apply_patch",
        { command: "*** Begin Patch\n*** Add File: a.md\n+x\n*** End Patch" },
        "/main",
        { workspace_cwd: "/work" },
      ),
    );
    assert.deepEqual(
      calls.map((call) => [call.cwd, call.tool_input.file_path]),
      [
        ["/work", "/main/a.md"],
        ["/main", "/main/a.md"],
      ],
    );
  });
});
