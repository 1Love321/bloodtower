// no-agent-merge (issues #977, #1070): inside an agent session (Claude, Codex, Antigravity), no
// merging a PR and no forced push or push to main. Outside one it allows all.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { AGENT_ENV_VARS, PROVIDER_ENV_VARS, stripAgentEnv } from "../../scripts/agent-session.mjs";

// The pre-commit hook runs these tests with GIT_DIR set; the guard's git calls must not follow it.
for (const name of Object.keys(process.env)) {
  if (name.startsWith("GIT_") || name === "BLOODTOWER_HOME") delete process.env[name];
}

const HOOKS = dirname(fileURLToPath(import.meta.url));
const BLOCKED = 2;
const ALLOWED = 0;

let tmp;
let onMain;
let onBranch;

const gitIn = (dir, ...args) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    cwd: dir,
    stdio: "ignore",
  });
const makeRepo = (name, branch) => {
  const dir = join(tmp, name);
  mkdirSync(dir);
  gitIn(dir, "init", "-q", "-b", "main");
  gitIn(dir, "commit", "-q", "--allow-empty", "-m", "init");
  if (branch !== "main") gitIn(dir, "checkout", "-q", "-b", branch);
  return dir;
};

before(() => {
  tmp = mkdtempSync(join(tmpdir(), "no-agent-merge-"));
  onMain = makeRepo("main", "main");
  onBranch = makeRepo("branch", "plan/12-example");
});
after(() => rmSync(tmp, { recursive: true, force: true }));

/** Runs the guard on a shell command. `agent` names the agent variable to set, or none. */
const guard = (
  command,
  { cwd = onBranch, agent = "CLAUDECODE", value = "1", extraEnv = {} } = {},
) => {
  const env = { ...stripAgentEnv(process.env), ...extraEnv };
  if (agent) env[agent] = value;
  return spawnSync(process.execPath, [join(HOOKS, "no-agent-merge.mjs")], {
    input: JSON.stringify({ tool_name: "Bash", cwd, tool_input: { command } }),
    encoding: "utf8",
    env,
  });
};
const status = (command, options) => guard(command, options).status;

const expectAll = (expected, commands, options) => {
  for (const command of commands) {
    it(`${expected === BLOCKED ? "blocks" : "allows"}: ${command.replaceAll("\n", "\\n")}`, () => {
      assert.equal(status(command, options), expected);
    });
  }
};

describe("no-agent-merge in an agent session", () => {
  describe("merging a pull request", () => {
    expectAll(BLOCKED, [
      "gh pr merge 12",
      "gh pr merge 12 --squash --auto",
      "gh -R bpaksi/bloodtower pr merge 12",
      "gh pr merge --repo bpaksi/bloodtower 12",
      "gh api -X PUT repos/bpaksi/bloodtower/pulls/12/merge",
      "gh api repos/bpaksi/bloodtower/pulls/12/merge",
      "gh api 'repos/bpaksi/bloodtower/pulls/12/merge?x=1' -X PUT",
      "gh api --method PUT /repos/bpaksi/bloodtower/pulls/12/merge -f merge_method=squash",
      "gh api repos/bpaksi/bloodtower/merges -f base=main -f head=plan/12-example",
      `gh api graphql -f query='mutation { mergePullRequest(input: {pullRequestId: "x"}) { clientMutationId } }'`,
      `gh api graphql -f query='mutation { enablePullRequestAutoMerge(input: {pullRequestId: "x"}) { clientMutationId } }'`,
      "pnpm check && gh pr merge 12",
      `bash -c "gh pr merge 12"`,
      "/usr/bin/gh pr merge 12",
      // Review round 1: flags between `pr` and `merge`, and wrappers with flags of their own.
      "gh pr --repo bpaksi/bloodtower merge 12",
      "gh pr -R bpaksi/bloodtower merge 12",
      "gh pr --repo=bpaksi/bloodtower merge 12",
      "timeout 60 gh pr merge 12",
      "timeout -k 5 60 gh pr merge 12",
      "env -i gh pr merge 12",
      "env -u HOME GH_TOKEN=x gh pr merge 12",
      "echo 12 | xargs gh pr merge",
      "xargs -n 1 gh pr merge < prs.txt",
      "nice -n 5 gh pr merge 12",
      "sudo -u bob gh pr merge 12",
      `env bash -c "gh pr merge 12"`,
      // Shells other than bash, sh and zsh, reserved words, and scripts fed to a shell.
      "dash -c 'gh pr merge 12'",
      "ksh -c 'gh pr merge 12'",
      "if true; then gh pr merge 12; fi",
      "bash <<'EOF'\ngh pr merge 12\nEOF",
      "echo 'gh pr merge 12' | sh",
      "x=$(gh pr merge 12)",
      "nohup gh api -X PUT repos/o/r/pulls/12/merge",
      // `chrt` takes a priority before the command.
      "chrt 5 gh pr merge 12",
      // An input redirect written before the command.
      "< /dev/null gh pr merge 12",
      "0<<<'gh pr merge 12' bash",
    ]);
  });

  // PR #1121 Review B round 1: each line after the first runs in bash, and each was hidden behind a
  // here-document the shell reader misread (or a shell it didn't follow).
  describe("a here-document the shell reader can't be sure of hides no command", () => {
    expectAll(BLOCKED, [
      // `((` after a reserved word, `time`, `!` or `for` is arithmetic: its `<<` is a shift.
      "for ((i=1<<2;i<5;i++)); do :; done\ngh pr merge 12",
      "if ((1<<2)); then :; fi\ngh pr merge 12",
      "while ((0<<2)); do :; done\ngh pr merge 12",
      "! ((1<<2))\ngh pr merge 12",
      "time ((1<<2))\ngh pr merge 12",
      "{ ((1<<2)); }\ngh pr merge 12",
      "if true; then ((1<<2)); fi\ngh pr merge 12",
      "true && ! ((0<<2))\ngh api -X PUT repos/o/r/pulls/12/merge",
      "for ((i=1<<EOF;i<5;i++)); do :; done\ngh api -X PUT repos/o/r/pulls/12/merge\nEOF",
      "(( 1;2<<3 ))\ngh pr merge 12",
      // Where bash ends a here-document.
      "cat <<$'EOF'\nx\nEOF\ngh pr merge 12",
      'cat <<$"EOF"\nx\nEOF\ngh pr merge 12',
      "cat <<EO\\\nF\nx\nEOF\ngh pr merge 12",
      "cat <<\\\nEOF\nx\nEOF\ngh pr merge 12",
      "cat <<$(x)\n$(x)\ngh pr merge 12",
      // Bash turns `\x4f` into `O`, so this body ends at `EOF`; the reader can't be sure.
      "cat <<$'E\\x4fF'\nx\nEOF\ngh pr merge 12\nE\\x4fF",
      "cat <<EOF\nEO\\\nF\ngh pr merge 12\nEOF",
      "x=$(cat <<EOF\nbody\nEOF)\ngh pr merge 12",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: shell parameter expansion
      'echo "${x:-\'}" <<EOF \'}"\ngh pr merge 12\nEOF',
      // A here-document a shell reads.
      "case x in esac\ncat <<EOF | bash\ngh pr merge 12\nEOF",
      "0<<EOF bash\ngh pr merge 12\nEOF",
      "cat <<EOF > >(bash)\ngh pr merge 12\nEOF",
      "$SHELL <<EOF\ngh pr merge 12\nEOF",
      "sudo -s <<EOF\ngh pr merge 12\nEOF",
      "cat > s.sh <<EOF\ngh pr merge 12\nEOF\nbash s.sh",
    ]);
  });

  // PR #1121 Review B round 2: bash runs every line after the here-document, and each was allowed.
  describe("a here-document read by anything but a known text reader hides no command", () => {
    for (const line of ["gh pr merge 12", "git push -f origin x"]) {
      const doc = (head, tail = "") => `${head} <<'EOF'${tail}\n${line}\nEOF`;
      expectAll(BLOCKED, [
        // A shell given a here-string, a here-document or a pipe but running a file reads no stdin.
        `cat > x.sh <<'EOF'\n${line}\nEOF\nbash x.sh <<<""`,
        `cat > x.sh <<'EOF'\n${line}\nEOF\necho | bash x.sh`,
        `cat > x.sh <<'EOF'\n${line}\nEOF\nbash x.sh <<X\nX`,
        `cat > x.sh <<'EOF'\n${line}\nEOF\nsource x.sh <<<""`,
        `cat > x.sh <<'EOF'\n${line}\nEOF\nbash - x.sh <<<""`,
        // A file a here-document wrote, run by path, by name or by an interpreter.
        `cat > s.sh <<'EOF'\n${line}\nEOF\nchmod +x s.sh; ./s.sh`,
        `cat > s.sh <<'EOF'\n${line}\nEOF\nPATH=.:$PATH s.sh`,
        `cat <<'EOF' | tee s.sh\n${line}\nEOF\nexec ./s.sh`,
        `f=s.sh; cat > "$f" <<'EOF'\n${line}\nEOF\nchmod +x s.sh; ./s.sh`,
        `cat > t.sh <<'EOF'\n${line}\nEOF\nnode -e 'require("child_process").execSync("sh t.sh")'`,
        // Runners the reader doesn't know, or didn't know.
        doc("env -S bash"),
        doc("env -Sbash"),
        doc("time env --split-string='bash -s'"),
        doc("cat", " | env -S bash"),
        doc("coproc bash"),
        doc("busybox sh"),
        doc("pnpm exec bash"),
        doc("su t3"),
        doc("ssh host"),
        doc("shopt -s expand_aliases\nalias b=bash\nb"),
        doc("f() { busybox sh; }; f"),
        // Commands that run the text they read.
        doc("sed e"),
        doc("make -f -"),
        doc("git -c alias.z='!sh' z"),
        doc("awk '{system($0)}'"),
        doc("xargs -L1 env"),
        doc("cat", " | while read -r l; do $l; done"),
        doc("cat", " | sort | bash"),
        doc("cat", " | sed e"),
        `cat <<'EOF' | { read -r a; sed e; }\nx\n${line}\nEOF`,
        // An alias of gh or git (`gh alias set --shell`, `alias.z = !sh` in gitconfig), and a
        // `git -c` that can change what git runs (a commit-msg hook that runs the message).
        doc("gh co"),
        doc("git z"),
        doc("git -c core.hooksPath=.h commit -F -"),
        // What a text reader prints, where something else may run it.
        `x=$(cat <<'EOF'\n${line}\nEOF\n); bash -c "$x"`,
        doc("cat", " > >(busybox sh)"),
        doc("tee >(busybox sh)"),
        doc("cat", " > >(sed e)"),
        doc("tee >(xargs -L1 env)"),
        `echo "$(cat <<'EOF'\n${line}\nEOF\n)" | bash`,
      ]);
    }
    // `su` runs a shell: its `-c` script and what is piped to it are commands.
    expectAll(BLOCKED, [
      "su -c 'git push -f origin x' t3",
      "echo 'git push -f origin x' | su t3",
      "su t3 <<'EOF'\ngit push -f origin x\nEOF",
      `env -S "bash -c 'gh pr merge 12'"`,
      "env -S 'gh pr merge 12'",
      `env -S 'bash -c "gh pr merge 12"'`,
      "busybox sh <<< 'gh pr merge 12'",
      // A command name only the shell knows may be a shell.
      "$SHELL -c 'gh pr merge 12'",
      "echo 'gh pr merge 12' | $SHELL",
      // `eval` runs the text a variable holds, here a body only `read` read.
      `read -r x <<'EOF'\nhi; gh pr merge 12\nEOF\neval "echo $x"`,
    ]);
  });

  // PR #1121 Review A and Review B round 3: bash runs each line, main denies it, and round 2 allowed
  // it. A body read into a variable, written to a file, or fed to a name the command redefines is
  // read line by line too.
  describe("a here-document a later command may run is read line by line", () => {
    for (const line of ["gh pr merge 12", "git push -f origin x"]) {
      const doc = (head, tail = "") => `${head} <<'EOF'\n${line}\nEOF${tail}`;
      const hook = ".git/hooks/pre-commit";
      expectAll(BLOCKED, [
        // `read`, `mapfile` and `readarray` keep the body in a variable, which a later word runs.
        doc("read -r x", '\ntrap "$x" EXIT'),
        doc("mapfile -t a", '\ntrap "${a[0]}" EXIT'),
        doc("readarray -t a", '\ngit config alias.z "!${a[0]}"; git z'),
        doc("shopt -s expand_aliases\nalias b='bash -c'\nread -r x", '\nb "$x"'),
        // Main denies these two as well: a body only `read` keeps, a body written to a note.
        doc("read -r -d '' msg"),
        doc("cat > /tmp/notes.md"),
        // A body written to a file, which something the reader doesn't follow then runs.
        doc(`cat > ${hook}`, `\nchmod +x ${hook}; git commit -q --allow-empty -m x`),
        `${doc(`tee ${hook}`, `\nchmod +x ${hook}`)}\ngit commit -F - <<'M'\nfix: x\nM`,
        doc("cat > notes.md", `\ncp notes.md ${hook}; chmod +x ${hook}; git commit -m x`),
        doc("cat > x.sh", "\ngit config alias.z '!sh x.sh'; git z"),
        doc("cat > x.sh", "\nfind . -name x.sh -exec bash {} \\;"),
        doc("cat > x.sh", "\nflock l bash x.sh"),
        doc("cat > x.sh", '\nscript -qc "bash x.sh" /dev/null'),
        doc("cat > x.sh", "\nBASH_ENV=x.sh bash -c :"),
        doc("cat >> ~/.bashrc", "\nbash -ic :"),
        doc("cat > a", "\ncp a b; chmod +x b; PATH=.:$PATH b"),
        doc("sort -o x", "\nchmod +x x; PATH=.:$PATH x"),
        doc("cat > Makefile", "\nmake -s"),
        `cat <<'EOF' | uniq - ${hook}\n${line}\nEOF\nchmod +x ${hook}; git commit -m x`,
        doc("exec > x.sh\ncat", "\nexec >/dev/tty; flock l bash x.sh"),
        // Text a git command stored, written back out to a hook.
        doc("git commit -F -", `\ngit log -1 --format=%B > ${hook}; git commit -m y`),
        doc("git commit -F -", `\ngit log -1 --format=%B --output=${hook}; git commit -m y`),
        // A text reader's name the command redefines.
        doc("shopt -s expand_aliases\nalias cat=bash\ncat"),
        doc("cat() { sed e; }\ncat"),
        doc("function cat { sed e; }\ncat"),
        doc("tee() { xargs -I{} sh -c {}; }; tee"),
        doc("printf '#!/bin/sh\\nexec sh\\n' > tee; chmod +x tee\nPATH=.:$PATH tee"),
        doc("enable -n echo\nPATH=.:$PATH echo"),
        doc("shopt -s expand_aliases\nBASH_ALIASES[cat]=bash\ncat"),
        doc("hash -p /bin/bash cat\ncat"),
        // A text reader that hands the text to a program: an editor, a compressor.
        doc("GIT_EDITOR=bash git commit -e -F -"),
        doc("sort --compress-program=sh -S 1k -T ."),
      ]);
    }
    // A commit message or comment body writes no file and redefines nothing: still text.
    expectAll(ALLOWED, [
      "git commit -F - <<'EOF'\nfix: git push -f origin x is denied\nEOF\ngit log -1 >/dev/null 2>&1",
      "gh issue comment 1 --body-file - <<'EOF'\ngh pr merge 12 stays Bob's\nEOF\necho $PATH",
      "cat <<'EOF' >/dev/null\ngit push -f origin x\nEOF",
    ]);
  });

  describe("gh api writes to main's git refs (issue #1020)", () => {
    expectAll(BLOCKED, [
      "gh api -X PATCH repos/o/r/git/refs/heads/main",
      "gh api -X PATCH repos/o/r/git/refs/heads/main -f sha=abc123 -F force=true",
      "gh api -X PATCH /repos/o/r/git/refs/heads/main -f sha=abc123",
      "gh api --method PATCH repos/o/r/git/refs/heads/main",
      "gh api --method=PATCH repos/o/r/git/refs/heads/main",
      "gh api -XPATCH repos/o/r/git/refs/heads/main",
      "gh api -X patch repos/o/r/git/refs/heads/main",
      "gh api repos/o/r/git/refs/heads/main -X PATCH",
      "gh api -X DELETE repos/o/r/git/refs/heads/main",
      "gh api -X PUT repos/o/r/git/refs/heads/main",
      "gh api -X POST repos/o/r/git/refs/heads/main",
      "gh api repos/o/r/git/refs/heads/main -f sha=abc123",
      "gh api repos/o/r/git/refs/heads/main -F force=true",
      "gh api repos/o/r/git/refs/heads/main --raw-field sha=abc123",
      "gh api repos/o/r/git/refs/heads/main --field=force=true",
      "gh api repos/o/r/git/refs/heads/main --input body.json",
      "gh api repos/o/r/git/refs/heads/main/ -X DELETE",
      "gh api 'repos/o/r/git/refs/heads/main?x=1' -X DELETE",
      "gh api -H 'Accept: application/json' -X PATCH repos/o/r/git/refs/heads/main",
      "gh api --hostname github.com -X PATCH repos/o/r/git/refs/heads/main",
      "gh api -X PATCH repos/o/r/git/refs/heads/main/sub -f sha=abc123",
      "gh api -X POST repos/o/r/git/refs -f ref=refs/heads/main -f sha=abc123",
      "gh api repos/o/r/git/refs -f ref=refs/heads/main -f sha=abc123",
      "gh api repos/o/r/git/refs -f ref=heads/main -f sha=abc123",
      "gh api repos/o/r/git/refs -fref=refs/heads/main -f sha=abc123",
      "gh api repos/o/r/git/refs --field ref=refs/heads/main",
      "gh api repos/o/r/git/refs --input body.json",
      "gh api -X PATCH git/refs/heads/main",
      "timeout 60 gh api -X PATCH repos/o/r/git/refs/heads/main",
      `bash -c "gh api -X PATCH repos/o/r/git/refs/heads/main"`,
    ]);

    expectAll(ALLOWED, [
      "gh api repos/o/r/git/refs/heads/main",
      "gh api -X GET repos/o/r/git/refs/heads/main",
      "gh api -X GET repos/o/r/git/refs/heads/main -f per_page=1",
      "gh api repos/o/r/git/refs/heads/main --jq .object.sha",
      "gh api repos/o/r/git/refs",
      "gh api -X PATCH repos/o/r/git/refs/heads/plan/12-example -f sha=abc123",
      "gh api -X PATCH repos/o/r/git/refs/heads/plan/12-example -F force=true",
      "gh api -X DELETE repos/o/r/git/refs/heads/plan/12-example",
      "gh api -X PATCH repos/o/r/git/refs/heads/main-menu -f sha=abc123",
      "gh api -X POST repos/o/r/git/refs -f ref=refs/heads/plan/12-example -f sha=abc123",
      "gh api -X POST repos/o/r/git/refs -f ref=refs/heads/main-menu -f sha=abc123",
      'git commit -m "fix: block gh api -X PATCH repos/o/r/git/refs/heads/main"',
      'echo "gh api -X PATCH repos/o/r/git/refs/heads/main"',
    ]);
  });

  describe("forced pushes and pushes to main", () => {
    expectAll(BLOCKED, [
      "git push --force origin plan/12-example",
      "git push -f origin plan/12-example",
      "git push -uf origin plan/12-example",
      "git push --force-with-lease origin plan/12-example",
      "git push --force-with-lease=plan/12-example:abc123 origin plan/12-example",
      "git push --force-if-includes origin plan/12-example",
      "git push --mirror origin",
      "git push --all origin",
      "git push origin +plan/12-example",
      "git push origin +HEAD:plan/12-example",
      "git push origin main",
      "git push origin HEAD:main",
      "git push origin plan/12-example:refs/heads/main",
      "git push origin :main",
      "git push origin --delete main",
      "git -C . push origin main",
      `sh -c "git push --force origin plan/12-example"`,
      // Review round 1: destinations git resolves to main, and long-option prefixes.
      "git push origin HEAD:heads/main",
      "git push origin +HEAD:heads/main",
      "git push origin heads/main",
      "git push origin :heads/main",
      "git push --force-w origin plan/12-example",
      "git push --force-with origin plan/12-example",
      "git push --force-w=plan/12-example:abc123 origin plan/12-example",
      "git push --forc origin plan/12-example",
      "git push --force-i origin plan/12-example",
      "git push --mirr origin",
      "git push --al origin",
      "timeout 60 git push --force origin plan/12-example",
      "env -i git push origin main",
    ]);

    it("blocks a bare git push from a checkout on main", () => {
      assert.equal(status("git push", { cwd: onMain }), BLOCKED);
      assert.equal(status("git push origin HEAD", { cwd: onMain }), BLOCKED);
      assert.equal(status("git push -u origin", { cwd: onMain }), BLOCKED);
    });

    it("says why, and names the rule", () => {
      const res = guard("git push --force origin plan/12-example");
      assert.equal(res.status, BLOCKED);
      assert.match(res.stderr, /force/);
      assert.match(res.stderr, /AGENTS\.md/);
    });
  });

  describe("what agents still do", () => {
    expectAll(ALLOWED, [
      // A here-document body is text, such as a commit message or a comment.
      "git commit -F - <<'EOF'\nDon't run gh pr merge 12 by hand\nEOF",
      "gh issue comment 1 --body-file - <<'EOF'\ngh pr merge 12 stays Bob's\nEOF",
      // A known text reader's body, even when what it prints goes on to another text reader or
      // becomes a commit message, or the command runs a file no here-document could have written.
      "git commit -m \"$(cat <<'EOF'\nfix: git push -f origin main is denied\nEOF\n)\"",
      "gh pr comment 5 --body \"$(cat <<'EOF'\nRun gh pr merge 12 by hand\nEOF\n)\"",
      "cat <<'EOF' | grep -c merge\ngh pr merge 12\nEOF",
      "gh -R o/r issue comment 1 --body-file - <<'EOF'\ngh pr merge 12\nEOF\nbash -c true",
      // A shell that reads its stdin (`-s`, a lone `-`) runs the body the reader read as commands,
      // so the commit message beside it stays text.
      "bash -s x <<'EOF'\necho hi\nEOF\ngit commit -F - <<'X'\ngh pr merge 12 stays Bob's\nX",
      "bash - <<'EOF'\necho hi\nEOF\ngit commit -F - <<'X'\ngh pr merge 12 stays Bob's\nX",
      "git commit -F - <<'EOF'\nfix: x\nEOF\nbash -c 'pnpm check'",
      "git push -u origin plan/12-example",
      "git push origin plan/12-example",
      "git push",
      "git push origin HEAD",
      "git push -o ci.skip origin plan/12-example",
      "git push --repo origin plan/12-example",
      "git push origin --delete plan/old",
      "plan-push",
      "gh pr create --title x --body-file /tmp/body.md",
      "gh pr view 12 --json mergeable",
      "gh pr checks 12",
      "gh pr list --search merged",
      "gh api repos/bpaksi/bloodtower/pulls/12",
      "gh api repos/bpaksi/bloodtower/pulls/12/files",
      `gh api graphql -f query='query { repository(owner: "a", name: "b") { id } }'`,
      'git commit -m "docs: agents never run gh pr merge or git push --force to main"',
      `git commit -m 'chore: block "git push -f" and +refspecs'`,
      'echo "gh pr merge 12"',
      "git log --grep merge",
      "git merge-base --is-ancestor main HEAD",
      "git fetch origin main",
      "git pull origin main",
      "grep -rn 'gh pr merge' docs",
      "git merge origin/main",
      "git push --atomic origin plan/12-example",
      "git push --follow-tags origin plan/12-example",
      "git push --dry-run origin plan/12-example",
      "git push origin plan/12-example:heads/plan/12-example",
      "git push origin HEAD:refs/heads/plan/main-menu",
      "gh pr --repo bpaksi/bloodtower view 12",
      "gh pr -R bpaksi/bloodtower checks 12",
      "timeout 60 gh pr checks 12",
      "env -i gh pr view 12",
      "timeout 120 git push -u origin plan/12-example",
    ]);
  });
});

describe("no-agent-merge outside an agent session", () => {
  for (const command of [
    "gh pr merge 12 --squash",
    "git push --force origin plan/12-example",
    "git push origin main",
  ]) {
    it(`allows: ${command}`, () => {
      assert.equal(status(command, { agent: null }), ALLOWED);
    });
  }

  it("allows human sessions even with config or credential variables set", () => {
    const extraEnv = {
      CODEX_HOME: "/Users/bob/.codex",
      OPENAI_API_KEY: "sk-test",
      CLAUDE_AGENT_SDK_VERSION: "0.2.0",
      CI: "true",
    };
    assert.equal(status("gh pr merge 12 --squash", { agent: null, extraEnv }), ALLOWED);
    assert.equal(
      status("git push --force origin plan/12-example", { agent: null, extraEnv }),
      ALLOWED,
    );
  });

  it("treats every verified Claude, Codex, and Antigravity session variable as an agent session", () => {
    for (const agent of AGENT_ENV_VARS) {
      assert.equal(status("gh pr merge 12", { agent }), BLOCKED, `gh pr merge for ${agent}`);
      assert.equal(status("git push origin main", { agent }), BLOCKED, `push main for ${agent}`);
    }
    for (const agent of PROVIDER_ENV_VARS.codex) {
      assert.equal(status("gh pr merge 12", { agent, value: "" }), BLOCKED, `empty ${agent}`);
    }
  });
});
