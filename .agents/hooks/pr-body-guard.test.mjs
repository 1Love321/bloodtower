// pr-body-guard cases from issue #976: `gh pr new`, and backticks inside single quotes.
// The guard's earlier cases live in guards.test.mjs.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

// The pre-commit hook runs these tests with GIT_DIR set; the guard's git calls must not follow it.
for (const name of Object.keys(process.env)) {
  if (name.startsWith("GIT_")) delete process.env[name];
}

const HOOKS = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HOOKS, "../..");
const BLOCKED = 2;
const ALLOWED = 0;

const guard = (command) =>
  spawnSync("node", [join(HOOKS, "pr-body-guard.mjs")], {
    input: JSON.stringify({ tool_name: "Bash", cwd: REPO, tool_input: { command } }),
    encoding: "utf8",
  });
const status = (command) => guard(command).status;

const FILLED_FOR_BOB = [
  "## For Bob",
  "Decision asked: merge",
  "Time needed: ~5 min",
  "Already proven by CI (skip these): unit tests",
  "Try it: run `pnpm check`",
  "Look closely at: the quoting in `pr-body-guard.mjs`",
  "Screenshots: none (no UI)",
].join("\n");
const body = (forBob = FILLED_FOR_BOB) =>
  `Closes #1\n\n## Summary\nx\n\n${forBob}\n\n## Risks\nnone\n`;
const NO_SECTION = "Closes #1\n\n## Summary\nx\n";
// Single-quotes text the way a shell command would carry it: a `'` becomes `'\''`.
const sq = (text) => `'${text.replaceAll("'", "'\\''")}'`;

describe("pr-body-guard: gh pr new", () => {
  it("blocks gh pr new whose body has no For Bob section", () => {
    assert.equal(status(`gh pr new --title x --body ${sq(NO_SECTION)}`), BLOCKED);
    assert.equal(status("gh pr new --fill"), BLOCKED);
    assert.equal(status("gh pr new"), BLOCKED);
  });

  it("allows gh pr new whose body has a filled For Bob section", () => {
    assert.equal(status(`gh pr new --title x --body ${sq(body())}`), ALLOWED);
  });

  it("names gh pr new in what it tells the agent", () => {
    const res = guard(`gh pr new --title x --body ${sq(NO_SECTION)}`);
    assert.equal(res.status, BLOCKED);
    assert.match(res.stderr, /gh pr new/);
    assert.match(res.stderr, /For Bob/);
  });

  it("finds gh pr create and gh pr new after gh -R <repo>", () => {
    assert.equal(status("gh -R bpaksi/bloodtower pr create --fill"), BLOCKED);
    assert.equal(status("gh --repo bpaksi/bloodtower pr new --fill"), BLOCKED);
    assert.equal(status("gh --repo=bpaksi/bloodtower pr create --fill"), BLOCKED);
    assert.equal(
      status(`gh -R bpaksi/bloodtower pr create --title x --body ${sq(body())}`),
      ALLOWED,
    );
  });

  it("finds gh pr new inside bash -c", () => {
    assert.equal(status(`bash -c "gh pr new --title x --fill"`), BLOCKED);
  });
});

describe("pr-body-guard: backticks and $ in the body", () => {
  it("allows backticks and $ inside single quotes", () => {
    assert.equal(status(`gh pr create --title x --body ${sq(body())}`), ALLOWED);
    assert.equal(
      status(`gh pr create --title x -b ${sq(`${body()}Costs $5, see $(nothing)\n`)}`),
      ALLOWED,
    );
    assert.equal(status(`gh pr create --title x --body=${sq(body())}`), ALLOWED);
  });

  it("still checks the For Bob section of a single-quoted body with backticks", () => {
    const res = guard(`gh pr create --title x --body ${sq(`${NO_SECTION}Run \`pnpm check\`\n`)}`);
    assert.equal(res.status, BLOCKED);
    assert.match(res.stderr, /For Bob/);
  });

  it("blocks a backtick outside single quotes, naming the substitution", () => {
    for (const command of [
      `gh pr create --title x --body "${body().replaceAll("`", "")}\`date\`"`,
      "gh pr create --title x --body `cat body.md`",
    ]) {
      const res = guard(command);
      assert.equal(res.status, BLOCKED, command);
      assert.match(res.stderr, /substitution/, command);
      assert.match(res.stderr, /single quotes|--body-file/, command);
    }
  });

  it("blocks $(...) and $VAR outside single quotes", () => {
    for (const command of [
      `gh pr create --title x --body "$(./make-body.sh)"`,
      `gh pr create --title x --body "$BODY"`,
      `gh pr create --title x --body ${sq("Closes #1\n")}"$(./rest.sh)"`,
    ]) {
      const res = guard(command);
      assert.equal(res.status, BLOCKED, command);
      assert.match(res.stderr, /substitution/, command);
    }
  });

  it("blocks $'...' quoting, which it does not read, naming it", () => {
    // bash reads $'.\'' as `.'`, so the backtick after it is unquoted and runs.
    for (const command of [
      `gh pr create --title t --body ${sq(body())}$'.\\''\`id\``,
      `gh pr create --title t --body $'${body().replaceAll("`", "").replaceAll("\n", "\\n")}'`,
      `bash -c "gh pr create --title t --body ${sq(body())}$'.\\''\\\`id\\\`"`,
    ]) {
      const res = guard(command);
      assert.equal(res.status, BLOCKED, command);
      assert.match(res.stderr, /\$'/, command);
    }
  });

  it("checks an unquoted heredoc body for substitutions, and allows a quoted one", () => {
    const heredoc = (delimiter, text) =>
      `gh pr create --title x --body "$(cat <<${delimiter}\n${text}\nEOF\n)"`;
    const res = guard(heredoc("EOF", `${body()}Built at \`date\`\n`));
    assert.equal(res.status, BLOCKED);
    assert.match(res.stderr, /substitution/);
    assert.equal(status(heredoc("EOF", body().replaceAll("`", ""))), ALLOWED);
    assert.equal(status(heredoc("'EOF'", `${body()}Built at \`date\`\n`)), ALLOWED);
  });

  it("blocks a gh pr call after $'...' that the guard's reading would lose", () => {
    // bash reads $'\'' as one quote character, so the gh call after `;` runs.
    for (const gh of ["gh pr create", "gh pr new", "gh -R bpaksi/bloodtower pr create"]) {
      const command = `echo $'\\'' ; ${gh} --title t --body "$(id)"`;
      const res = guard(command);
      assert.equal(res.status, BLOCKED, command);
      assert.match(res.stderr, /\$'/, command);
    }
  });

  it("blocks a gh pr call that quoting it cannot be sure of could hide", () => {
    const hidden = `gh pr create --title t --body "$(id)"`;
    for (const command of [
      // A quote inside a comment is not a quote.
      `echo hi # it's\n${hidden}`,
      // Nor is one inside a heredoc body.
      `cat > /tmp/x <<EOF\nit's\nEOF\n${hidden}`,
      // Quotes nested inside $(...) and \${...} start afresh.
      `echo "$(echo "'")" ; ${hidden}`,
      `echo "\${x:-"'"}" ; ${hidden}`,
      // A backslash-newline joins the lines: gh pr cre\\<newline>ate is gh pr create.
      `gh pr cre\\\nate --title t --body "$(id)"`,
    ]) {
      assert.equal(status(command), BLOCKED, command);
    }
  });

  it("reads a quoted heredoc body only up to the first delimiter line, as bash does", () => {
    // bash ends the heredoc at the first EOF line and runs `id`.
    const command = `gh pr create --title x --body "$(cat <<'EOF'\n${body()}\nEOF\nid\nEOF\n)"`;
    assert.equal(status(command), BLOCKED);
  });

  it("allows a quoted heredoc body with double quotes, and other gh calls", () => {
    const quoted = `${body()}Say "hi" and C:\\path\n`;
    assert.equal(
      status(`gh pr create --title x --body "$(cat <<'EOF'\n${quoted}\nEOF\n)"`),
      ALLOWED,
    );
    assert.equal(status("gh pr view 12 # it's fine"), ALLOWED);
    assert.equal(status('cd "$(git rev-parse --show-toplevel)" && gh pr view 12'), ALLOWED);
    assert.equal(status("printf $'\\t' ; ls"), ALLOWED);
  });

  it("reads a heredoc body as the PR body even where the shell reader also reads it line by line", () => {
    // `bash scripts/check.sh` runs a file next to a here-document, so the other guards read every
    // line as a command too. This guard reads the body as text: its `gh pr create` line is no call.
    const text = `${body()}gh pr create --fill was the old way\n`;
    const create = `gh pr create --title x --body "$(cat <<'EOF'\n${text}EOF\n)"`;
    assert.equal(status(`${create} && bash scripts/check.sh`), ALLOWED);
  });

  it("reads the quoting of the script inside bash -c on its own", () => {
    // The outer single quotes hide nothing: inside the script the backtick is unquoted.
    const script = `gh pr create --title x --body "${body().replaceAll("`", "")}\`date\`"`;
    assert.equal(status(`bash -c ${sq(script)}`), BLOCKED);
    // A single-quoted body inside the script stays literal.
    assert.equal(status(`bash -c ${sq(`gh pr create --title x --body ${sq(body())}`)}`), ALLOWED);
  });
});
