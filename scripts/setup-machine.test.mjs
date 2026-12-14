import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { compilePack } from "../packages/pack-core/src/compiler/index.ts";
import {
  ENV_TEMPLATE,
  PACK_REPOS,
  parseArgs,
  probePort,
  probeTool,
  REPOS,
  resolveRoot,
  setupMachine,
} from "./setup-machine.mjs";

// Git sets GIT_DIR and GIT_INDEX_FILE when it runs a hook, and the pre-commit hook runs these
// tests. Left in place they would point every fixture git call (and the command's own) at the
// real repo. A machine with BLOODTOWER_HOME set must not change what the tests see either.
for (const name of Object.keys(process.env)) {
  if (name.startsWith("GIT_")) delete process.env[name];
}
delete process.env.BLOODTOWER_HOME;

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const fixturePacks = join(repoRoot, "packs", "fixture");
const script = fileURLToPath(new URL("./setup-machine.mjs", import.meta.url));

const git = (cwd, ...args) =>
  execFileSync(
    "git",
    [
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "core.hooksPath=/dev/null",
      ...args,
    ],
    { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ).trim();

const scratch = mkdtempSync(join(tmpdir(), "setup-machine-test-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
let counter = 0;
const freshDir = (name) => {
  const dir = join(scratch, `${name}-${++counter}`);
  mkdirSync(dir, { recursive: true });
  return dir;
};

/** The fixture pack folder each pack repo is seeded from. */
const PACK_SEED = {
  "bloodtower-pack-base": "base",
  "bloodtower-pack-ruined-keep": "story",
  "bloodtower-pack-dracula": "unready",
};

/**
 * Bare fixture remotes, one per repo the command clones. `seed(name, dir)` may change a repo's
 * first commit. Returns `remote(name)`, the URL the command clones from.
 */
const makeRemotes = ({ seed } = {}) => {
  const base = freshDir("remotes");
  for (const { name } of REPOS) {
    const work = join(base, "seed", name);
    mkdirSync(work, { recursive: true });
    git(work, "init", "--quiet", "-b", "main");
    if (PACK_SEED[name]) cpSync(join(fixturePacks, PACK_SEED[name]), work, { recursive: true });
    else writeFileSync(join(work, "README.md"), `# ${name}\n`);
    seed?.(name, work);
    git(work, "add", "-A");
    git(work, "commit", "--quiet", "-m", "seed");
    git(base, "clone", "--quiet", "--bare", work, join(base, `${name}.git`));
  }
  return { base, remote: (name) => join(base, `${name}.git`) };
};

/** Pushes one new commit to a fixture remote, from a throwaway clone. */
const pushNewCommit = (remotes, name) => {
  const work = join(freshDir("push"), name);
  git(dirname(work), "clone", "--quiet", remotes.remote(name), work);
  writeFileSync(join(work, "NEW.md"), "new\n");
  git(work, "add", "-A");
  git(work, "commit", "--quiet", "-m", "new");
  git(work, "push", "--quiet", "origin", "main");
  return git(work, "rev-parse", "HEAD");
};

const okProbe = (tool) => ({ node: "v24.0.0", pnpm: "10.30.1", "git-lfs": "git-lfs/3.6.0" })[tool];

/** Runs the command into `root` with fixture remotes and recording stubs. */
const run = async (root, remotes, options = {}) => {
  const lines = [];
  const calls = [];
  const result = await setupMachine({
    root,
    remote: remotes.remote,
    exec: (command, args, cwd) => {
      calls.push({ command, args, cwd });
      options.exec?.(command, args, cwd);
    },
    probe: options.probe ?? okProbe,
    portFree: options.portFree ?? (async () => ({ free: true })),
    ...(options.compile ? { compile: options.compile } : {}),
    selfRepo: options.selfRepo ?? repoRoot,
    dryRun: options.dryRun ?? false,
    log: (line) => lines.push(line),
  });
  return { ...result, lines, text: lines.join("\n"), calls };
};

const repoDir = (root, name) => join(root, REPOS.find((repo) => repo.name === name).dir);

/** Every file under `dir`, relative, with its bytes; empty when it does not exist. */
const tree = (dir) => {
  if (!existsSync(dir)) return {};
  const out = {};
  const walk = (folder) => {
    for (const name of readdirSync(folder)) {
      const path = join(folder, name);
      if (statSync(path).isDirectory()) walk(path);
      else out[relative(dir, path)] = readFileSync(path).toString("base64");
    }
  };
  walk(dir);
  return out;
};

/** HEAD and status of every repo, `packs/` and the env template under `root`. */
const snapshot = (root) => ({
  repos: Object.fromEntries(
    REPOS.map(({ name }) => {
      const dir = repoDir(root, name);
      if (!existsSync(join(dir, ".git"))) return [name, "absent"];
      return [
        name,
        {
          head: git(dir, "rev-parse", "HEAD"),
          status: git(dir, "status", "--porcelain", "--untracked-files=all"),
        },
      ];
    }),
  ),
  packs: tree(join(root, "packs")),
  env: existsSync(join(root, ENV_TEMPLATE)) ? readFileSync(join(root, ENV_TEMPLATE), "utf8") : null,
});

describe("parseArgs", () => {
  test("reads --root and --dry-run", () => {
    assert.deepEqual(parseArgs(["--root", "/x", "--dry-run"]), { root: "/x", dryRun: true });
    assert.deepEqual(parseArgs(["--", "--dry-run"]), { root: undefined, dryRun: true });
    assert.deepEqual(parseArgs([]), { root: undefined, dryRun: false });
  });

  test("refuses an unknown flag or a --root with no value", () => {
    assert.ok(parseArgs(["--root"]).error);
    assert.ok(parseArgs(["--nope"]).error);
  });

  test("refuses a --root whose value looks like a flag", () => {
    const result = parseArgs(["--root", "--dry-run"]);
    assert.ok(result.error);
    assert.match(result.error, /--root needs a folder/);
    assert.ok(parseArgs(["--root", "-x"]).error);
  });
});

describe("probeTool", () => {
  const enoent = () => {
    throw Object.assign(new Error("spawn pnpm ENOENT"), { code: "ENOENT" });
  };

  test("returns the first line of the version", () => {
    assert.equal(
      probeTool("pnpm", () => "10.30.1\nmore\n"),
      "10.30.1",
    );
  });

  test("is undefined only when the program is not there (ENOENT)", () => {
    assert.equal(probeTool("pnpm", enoent), undefined);
  });

  test("is undefined when git has no lfs command", () => {
    const run = () => {
      throw Object.assign(new Error("Command failed: git lfs version"), {
        status: 1,
        stderr: "git: 'lfs' is not a git command. See 'git --help'.",
      });
    };
    assert.equal(probeTool("git-lfs", run), undefined);
  });

  test("throws with the real error text for any other failure", () => {
    const run = () => {
      throw Object.assign(new Error("Command failed: pnpm --version"), {
        status: 1,
        stderr: "Error: broken shim: cannot find module pnpm.cjs",
      });
    };
    assert.throws(() => probeTool("pnpm", run), /broken shim: cannot find module pnpm\.cjs/);
  });
});

describe("probePort", () => {
  /** A stand-in for `net.createServer()` that fails to listen with `code`, or listens. */
  const fakeServer = (code) => () => {
    const handlers = {};
    return {
      once: (event, handler) => {
        handlers[event] = handler;
      },
      close: (done) => done(),
      listen: () =>
        queueMicrotask(() =>
          code
            ? handlers.error(Object.assign(new Error(`listen ${code}: fake`), { code }))
            : handlers.listening(),
        ),
    };
  };

  test("free when it can listen", async () => {
    assert.deepEqual(await probePort(4787, fakeServer()), { free: true });
  });

  test("busy only on EADDRINUSE", async () => {
    assert.deepEqual(await probePort(4787, fakeServer("EADDRINUSE")), { free: false });
  });

  test("any other listen error is reported with its code and message", async () => {
    const result = await probePort(4787, fakeServer("EACCES"));
    assert.equal(result.free, undefined);
    assert.match(result.error, /EACCES/);
    assert.match(result.error, /listen EACCES: fake/);
  });

  test("a port another process holds is busy", async () => {
    const { createServer } = await import("node:net");
    const holder = createServer();
    await new Promise((done) => holder.listen({ port: 0, host: "0.0.0.0" }, done));
    try {
      assert.deepEqual(await probePort(holder.address().port), { free: false });
    } finally {
      await new Promise((done) => holder.close(done));
    }
  });
});

describe("resolveRoot", () => {
  const opts = { home: "/home/me", cwd: "/work/here" };

  test("--root wins over BLOODTOWER_HOME", () => {
    assert.equal(resolveRoot({ root: "/a", env: { BLOODTOWER_HOME: "/b" }, ...opts }), "/a");
  });

  test("falls back to BLOODTOWER_HOME", () => {
    assert.equal(resolveRoot({ env: { BLOODTOWER_HOME: "~/bt/" }, ...opts }), "/home/me/bt");
  });

  test("expands ~, reads a relative path from cwd and drops a trailing slash", () => {
    assert.equal(resolveRoot({ root: "~/x/", env: {}, ...opts }), "/home/me/x");
    assert.equal(resolveRoot({ root: "rel/dir/", env: {}, ...opts }), "/work/here/rel/dir");
    assert.equal(resolveRoot({ root: "~", env: {}, ...opts }), "/home/me");
  });

  test("is undefined with neither set, or both blank", () => {
    assert.equal(resolveRoot({ env: {}, ...opts }), undefined);
    assert.equal(resolveRoot({ root: " ", env: { BLOODTOWER_HOME: "" }, ...opts }), undefined);
  });
});

describe("the command line", () => {
  test("with no root it refuses, names --root and BLOODTOWER_HOME, and exits non-zero", () => {
    const env = { ...process.env };
    delete env.BLOODTOWER_HOME;
    const result = spawnSync(process.execPath, [script, "--dry-run"], {
      cwd: freshDir("cli"),
      env,
      encoding: "utf8",
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /--root/);
    assert.match(result.stderr, /BLOODTOWER_HOME/);
  });

  test("--root --dry-run is refused and makes no ./--dry-run folder", () => {
    const cwd = freshDir("cli-flag");
    const result = spawnSync(process.execPath, [script, "--root", "--dry-run"], {
      cwd,
      env: { ...process.env, INIT_CWD: cwd },
      encoding: "utf8",
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /--root needs a folder/);
    assert.equal(existsSync(join(cwd, "--dry-run")), false);
  });
});

describe("setupMachine", () => {
  let remotes;
  before(() => {
    remotes = makeRemotes();
  });

  test("--dry-run prints every step and changes nothing", async () => {
    const root = join(freshDir("dry"), "home");
    const result = await run(root, remotes, { dryRun: true });
    assert.equal(result.exitCode, 0);
    assert.equal(existsSync(root), false, "the root is not created");
    assert.deepEqual(result.calls, [], "no command runs");
    for (const { dir } of REPOS) assert.match(result.text, new RegExp(`clone .*${dir}`));
    for (const folder of ["work", "data", "asset-studio-work", "packs"]) {
      assert.match(result.text, new RegExp(`${folder}/`));
    }
    assert.match(result.text, /pnpm install/);
    assert.match(result.text, /pnpm run build in asset-studio/);
    assert.match(result.text, /git lfs pull/);
    assert.match(result.text, /release compile/);
    assert.match(result.text, new RegExp(ENV_TEMPLATE.replace(".", "\\.")));
    assert.match(result.text, /4787/);
  });

  test("--dry-run on an existing root changes nothing", async () => {
    const root = join(freshDir("dry2"), "home");
    await run(root, remotes);
    pushNewCommit(remotes, "asset-studio");
    rmSync(join(root, "work"), { recursive: true });
    const before = snapshot(root);
    const result = await run(root, remotes, { dryRun: true });
    assert.equal(result.exitCode, 0);
    assert.deepEqual(snapshot(root), before);
    assert.equal(existsSync(join(root, "work")), false);
    assert.deepEqual(result.calls, []);
  });

  describe("a first run into an empty root", () => {
    let root;
    let result;
    before(async () => {
      root = join(freshDir("full"), "home");
      result = await run(root, remotes);
    });

    test("exits 0", () => {
      assert.equal(result.exitCode, 0, result.text);
    });

    test("clones every repo into the layout", () => {
      for (const { name, dir } of REPOS) {
        assert.ok(existsSync(join(root, dir, ".git")), `${name} cloned`);
        assert.equal(git(join(root, dir), "remote", "get-url", "origin"), remotes.remote(name));
      }
      assert.ok(existsSync(join(root, "packs-src", "bloodtower-pack-base", "pack.json")));
    });

    test("makes work/, data/ and asset-studio-work/", () => {
      for (const folder of ["work", "data", "asset-studio-work"]) {
        assert.ok(statSync(join(root, folder)).isDirectory(), folder);
      }
    });

    test("runs git lfs pull in each pack repo and pnpm install in bloodtower and asset-studio", () => {
      const lfs = result.calls.filter((call) => call.args.join(" ") === "lfs pull");
      assert.deepEqual(
        lfs.map((call) => call.cwd).sort(),
        PACK_REPOS.map(({ dir }) => join(root, dir)).sort(),
      );
      const installs = result.calls.filter(
        (call) => call.command === "pnpm" && call.args[0] === "install",
      );
      assert.deepEqual(
        installs.map((call) => call.cwd).sort(),
        [join(root, "asset-studio"), join(root, "bloodtower")].sort(),
      );
    });

    test("builds asset-studio after its install, and nothing else", () => {
      const pnpm = result.calls
        .filter((call) => call.command === "pnpm")
        .map((call) => [call.args.join(" "), call.cwd]);
      assert.deepEqual(
        pnpm.filter(([args]) => args === "run build"),
        [["run build", join(root, "asset-studio")]],
      );
      assert.ok(
        pnpm.findIndex(([args]) => args === "run build") >
          pnpm.findIndex(([, cwd]) => cwd === join(root, "asset-studio")),
      );
    });

    test("release-compiles every pack into packs/<pack id>/", () => {
      for (const id of ["base", "test", "dracula"]) {
        assert.ok(existsSync(join(root, "packs", id, "manifest.json")), id);
      }
    });

    test("writes the env template pointing at the root", () => {
      const text = readFileSync(join(root, ENV_TEMPLATE), "utf8");
      assert.match(text, new RegExp(`^BLOODTOWER_HOME='${root}'$`, "m"));
      assert.match(text, new RegExp(`^PACKS_DIR='${join(root, "packs")}'$`, "m"));
      assert.match(text, new RegExp(`^ARTDESIGN_PACKS_ROOT='${join(root, "packs-src")}'$`, "m"));
      const renderer = "packages/pack-core/src/studio/asset-studio-renderer.ts";
      assert.match(
        text,
        new RegExp(`^PACK_STUDIO_RENDERER='${join(root, "bloodtower", renderer)}'$`, "m"),
      );
      // The path in the cloned checkout is this repo's adapter, which must be runnable as it is.
      assert.ok(statSync(join(repoRoot, renderer)).mode & 0o100, "the adapter is executable");
      assert.match(text, /^GAMEFOUNDRY_URL='http:\/\/127\.0\.0\.1:8000'$/m);
      assert.doesNotMatch(text, /GAMEFOUNDRY_PACKS_ROOT/);
    });

    test("prints how to start Bloodtower and artdesign and what the iPads and TV open", () => {
      assert.match(result.text, /pnpm --dir apps\/bloodtower start/);
      assert.match(result.text, /pnpm --dir apps\/artdesign dev/);
      assert.doesNotMatch(result.text, /apps\/gamefoundry/);
      assert.match(result.text, /iPad/);
      assert.match(result.text, /TV/);
      assert.match(result.text, /\/board/);
    });

    test("a rerun with unchanged remotes changes nothing and says so", async () => {
      const before = snapshot(root);
      const again = await run(root, remotes);
      assert.equal(again.exitCode, 0, again.text);
      assert.equal(again.changed, false);
      assert.deepEqual(snapshot(root), before);
      assert.match(again.text, /Nothing changed/);
    });
  });

  test("the env template holds no secret values and only path keys", async () => {
    const root = join(freshDir("secret"), "home");
    // The planted values sit in the very keys the template writes, plus an API key. A template
    // that copied the machine's current env (the easy way to "fill in" a value) would leak them.
    const planted = {
      PACKS_DIR: "sk-planted-packs-dir",
      ARTDESIGN_PACKS_ROOT: "sk-planted-packs-root",
      GAMEFOUNDRY_URL: "sk-planted-gamefoundry-url",
      PACK_STUDIO_RENDERER: "sk-planted-renderer",
      GEMINI_API_KEY: "sk-planted-api-key",
    };
    Object.assign(process.env, planted);
    try {
      await run(root, remotes);
    } finally {
      for (const name of Object.keys(planted)) delete process.env[name];
    }
    const text = readFileSync(join(root, ENV_TEMPLATE), "utf8");
    for (const value of Object.values(planted)) assert.ok(!text.includes(value), value);
    const lines = text.split("\n").filter((line) => /^[A-Z_]+=/.test(line));
    assert.deepEqual(lines.map((line) => line.split("=")[0]).sort(), [
      "ARTDESIGN_PACKS_ROOT",
      "BLOODTOWER_HOME",
      "GAMEFOUNDRY_URL",
      "PACKS_DIR",
      "PACK_STUDIO_RENDERER",
    ]);
    for (const line of lines.filter((item) => !item.startsWith("GAMEFOUNDRY_URL="))) {
      assert.ok(line.slice(line.indexOf("=") + 1).startsWith(`'${root}`), `${line} under the root`);
    }
  });

  test("the env template works in a shell when the root has a space and a quote", async () => {
    const root = join(freshDir("space"), "My Games", "Blood'Tower");
    const result = await run(root, remotes);
    assert.equal(result.exitCode, 0, result.text);
    const shell = spawnSync(
      "bash",
      [
        "-c",
        'set -a; . "$1"; printf "%s|%s" "$BLOODTOWER_HOME" "$PACKS_DIR"',
        "_",
        join(root, ENV_TEMPLATE),
      ],
      { encoding: "utf8" },
    );
    assert.equal(shell.status, 0, shell.stderr);
    assert.equal(shell.stdout, `${root}|${join(root, "packs")}`);
  });

  test("an existing env template and existing folders are left as they are", async () => {
    const root = join(freshDir("keep"), "home");
    mkdirSync(join(root, "work"), { recursive: true });
    writeFileSync(join(root, "work", "mine.txt"), "keep me\n");
    writeFileSync(join(root, ENV_TEMPLATE), "BLOODTOWER_HOME=/elsewhere\n");
    const result = await run(root, remotes);
    assert.equal(result.exitCode, 0, result.text);
    assert.equal(readFileSync(join(root, ENV_TEMPLATE), "utf8"), "BLOODTOWER_HOME=/elsewhere\n");
    assert.equal(readFileSync(join(root, "work", "mine.txt"), "utf8"), "keep me\n");
  });

  test("a clean repo that is behind is fast-forwarded", async () => {
    const own = makeRemotes();
    const root = join(freshDir("ff"), "home");
    await run(root, own);
    const head = pushNewCommit(own, "bloodtower");
    const result = await run(root, own);
    assert.equal(result.exitCode, 0, result.text);
    assert.equal(git(join(root, "bloodtower"), "rev-parse", "HEAD"), head);
    assert.equal(result.changed, true);
  });

  describe("skips and reports a repo it must not touch", () => {
    /** Each case changes the clone of `name` after a first run; the rerun must leave it as it is. */
    const cases = [
      {
        why: "uncommitted changes",
        name: "bloodtower",
        reason: /uncommitted/,
        make: (dir) => writeFileSync(join(dir, "README.md"), "edited\n"),
      },
      {
        why: "untracked files",
        name: "asset-studio",
        reason: /uncommitted/,
        make: (dir) => writeFileSync(join(dir, "scratch.txt"), "mine\n"),
      },
      {
        why: "unpushed commits",
        name: "bloodtower-pack-base",
        reason: /unpushed/,
        make: (dir) => {
          writeFileSync(join(dir, "LOCAL.md"), "local\n");
          git(dir, "add", "-A");
          git(dir, "commit", "--quiet", "-m", "local");
        },
      },
      {
        why: "a branch with no upstream",
        name: "bloodtower",
        reason: /no upstream/,
        make: (dir) => git(dir, "switch", "--quiet", "-c", "mine"),
      },
      {
        why: "a detached HEAD",
        name: "asset-studio",
        reason: /detached/,
        make: (dir) => git(dir, "switch", "--quiet", "--detach"),
      },
      {
        why: "a diverged branch",
        name: "bloodtower-pack-dracula",
        reason: /diverged/,
        make: (dir, remotes) => {
          pushNewCommit(remotes, "bloodtower-pack-dracula");
          writeFileSync(join(dir, "LOCAL.md"), "local\n");
          git(dir, "add", "-A");
          git(dir, "commit", "--quiet", "-m", "local");
        },
      },
      {
        why: "another repo's clone",
        name: "asset-studio",
        reason: /not the expected repo/,
        make: (dir) => git(dir, "remote", "set-url", "origin", "https://example.invalid/other.git"),
      },
      {
        why: "a folder that is not a git repo",
        name: "bloodtower",
        reason: /not the expected repo/,
        make: (dir) => {
          rmSync(dir, { recursive: true });
          mkdirSync(dir);
          writeFileSync(join(dir, "notes.txt"), "mine\n");
        },
      },
    ];

    for (const { why, name, reason, make } of cases) {
      test(why, async () => {
        const own = makeRemotes();
        const root = join(freshDir("skip"), "home");
        await run(root, own);
        const dir = repoDir(root, name);
        make(dir, own);
        const before = tree(join(dir));
        const head = existsSync(join(dir, ".git")) ? git(dir, "rev-parse", "HEAD") : null;
        // A fetch may move origin/main (that is how a diverged branch is seen); the branch, HEAD
        // and working tree must not move.
        const where = (folder) => [
          git(folder, "rev-parse", "HEAD"),
          git(folder, "rev-parse", "--abbrev-ref", "HEAD"),
          git(folder, "status", "--porcelain", "--untracked-files=all"),
        ];
        const state = head ? where(dir) : null;
        const result = await run(root, own);
        assert.equal(result.exitCode, 0, result.text);
        assert.match(result.text, new RegExp(`skip.*${REPOS.find((r) => r.name === name).dir}`));
        assert.match(result.text, reason);
        if (head) assert.deepEqual(where(dir), state);
        const afterTree = tree(dir);
        for (const [file, bytes] of Object.entries(before)) {
          if (file.startsWith(".git/")) continue;
          assert.equal(afterTree[file], bytes, `${file} unchanged`);
        }
        assert.equal(
          result.calls.some((call) => call.cwd === dir),
          false,
          "nothing runs in a skipped repo",
        );
        // The end of the output lists the skip again, with its reason, and never says nothing changed.
        const summary = result.text.slice(result.text.lastIndexOf("Skipped"));
        assert.match(summary, new RegExp(`${REPOS.find((r) => r.name === name).dir}: .*`));
        assert.match(summary, reason);
        assert.doesNotMatch(result.text, /Nothing changed/);
      });
    }

    test("the dry run applies the same skip rules", async () => {
      const own = makeRemotes();
      const root = join(freshDir("dry-skip"), "home");
      await run(root, own);
      const unpushed = repoDir(root, "bloodtower-pack-base");
      writeFileSync(join(unpushed, "LOCAL.md"), "local\n");
      git(unpushed, "add", "-A");
      git(unpushed, "commit", "--quiet", "-m", "local");
      const diverged = repoDir(root, "asset-studio");
      pushNewCommit(own, "asset-studio");
      git(diverged, "fetch", "--quiet", "origin");
      writeFileSync(join(diverged, "LOCAL.md"), "local\n");
      git(diverged, "add", "-A");
      git(diverged, "commit", "--quiet", "-m", "local");
      const result = await run(root, own, { dryRun: true });
      assert.match(result.text, /skip packs-src\/bloodtower-pack-base: .*unpushed/);
      assert.match(result.text, /skip asset-studio: .*diverged/);
      assert.doesNotMatch(result.text, /would fetch packs-src\/bloodtower-pack-base/);
      assert.doesNotMatch(result.text, /would fetch asset-studio/);
      assert.doesNotMatch(result.text, /would release compile packs-src\/bloodtower-pack-base/);
    });

    test("a skipped pack folder is not compiled over the good compiled pack", async () => {
      const own = makeRemotes();
      const root = join(freshDir("skip-compile"), "home");
      await run(root, own);
      const stray = repoDir(root, "bloodtower-pack-dracula");
      const compiledBefore = tree(join(root, "packs"));
      // A stray folder, not the dracula repo, holding a pack whose id is that of a good compiled pack.
      rmSync(stray, { recursive: true });
      cpSync(join(fixturePacks, "story"), stray, { recursive: true });
      const source = JSON.parse(readFileSync(join(stray, "pack.json"), "utf8"));
      source.id = "base";
      source.kind = "base";
      delete source.extends;
      writeFileSync(join(stray, "pack.json"), JSON.stringify(source));
      const compiled = [];
      const result = await run(root, own, {
        compile: (options) => {
          compiled.push(options.sourceDir);
          return compilePack(options);
        },
      });
      assert.equal(compiled.includes(stray), false, "the stray folder is not compiled");
      assert.match(result.text, /no release compile of packs-src\/bloodtower-pack-dracula/);
      assert.deepEqual(tree(join(root, "packs")), compiledBefore);
    });

    test("a git failure in one repo is reported, that repo is skipped and the run goes on", async () => {
      const own = makeRemotes();
      const root = join(freshDir("git-fail"), "home");
      await run(root, own);
      rmSync(join(root, ENV_TEMPLATE));
      writeFileSync(join(repoDir(root, "bloodtower"), ".git", "index"), "not an index");
      const result = await run(root, own);
      assert.equal(result.exitCode, 1);
      assert.match(result.text, /error: .*bloodtower/);
      assert.match(result.text, /asset-studio is up to date/);
      assert.ok(existsSync(join(root, ENV_TEMPLATE)), "later steps still run");
      assert.equal(
        result.calls.some((call) => call.cwd === repoDir(root, "bloodtower")),
        false,
      );
    });

    test("the checkout the command runs from", async () => {
      const own = makeRemotes();
      const root = join(freshDir("self"), "home");
      await run(root, own);
      const self = join(root, "bloodtower");
      const head = git(self, "rev-parse", "HEAD");
      pushNewCommit(own, "bloodtower");
      const result = await run(root, own, { selfRepo: self });
      assert.match(result.text, /skip.*bloodtower.*runs from/);
      assert.equal(git(self, "rev-parse", "HEAD"), head);
    });
  });

  test("a failed release compile still compiles the other packs, reports and exits non-zero", async () => {
    const own = makeRemotes({
      seed: (name, dir) => {
        if (name === "bloodtower-pack-dracula") writeFileSync(join(dir, "pack.json"), "{ broken");
      },
    });
    const root = join(freshDir("compile"), "home");
    const result = await run(root, own);
    assert.equal(result.exitCode, 1);
    assert.ok(existsSync(join(root, "packs", "base", "manifest.json")));
    assert.ok(existsSync(join(root, "packs", "test", "manifest.json")));
    assert.match(result.text, /bloodtower-pack-dracula/);
    assert.match(result.text, /error/i);
  });

  test("a failed clone exits non-zero", async () => {
    const root = join(freshDir("clonefail"), "home");
    const result = await run(root, {
      remote: (name) =>
        name === "asset-studio" ? join(scratch, "missing.git") : remotes.remote(name),
    });
    assert.equal(result.exitCode, 1);
    assert.match(result.text, /asset-studio/);
    assert.ok(existsSync(join(root, "packs", "base", "manifest.json")), "the rest still runs");
  });

  test("a failed pnpm install exits non-zero", async () => {
    const root = join(freshDir("install"), "home");
    const result = await run(root, remotes, {
      exec: (command, _args, cwd) => {
        if (command === "pnpm" && cwd.endsWith("asset-studio")) throw new Error("install broke");
      },
    });
    assert.equal(result.exitCode, 1);
    assert.match(result.text, /install broke/);
  });

  test("a failed asset-studio build exits non-zero", async () => {
    const root = join(freshDir("build"), "home");
    const result = await run(root, remotes, {
      exec: (_command, args) => {
        if (args.join(" ") === "run build") throw new Error("build broke");
      },
    });
    assert.equal(result.exitCode, 1);
    assert.match(result.text, /error: pnpm run build in asset-studio failed: build broke/);
  });

  for (const tool of ["node", "pnpm", "git-lfs"]) {
    test(`missing ${tool} exits non-zero and changes nothing`, async () => {
      const root = join(freshDir("tool"), "home");
      const result = await run(root, remotes, {
        probe: (name) => (name === tool ? undefined : okProbe(name)),
      });
      assert.equal(result.exitCode, 1);
      assert.match(result.text, new RegExp(tool));
      assert.equal(existsSync(root), false);
    });
  }

  test("a busy port, an old Node and a missing build only warn", async () => {
    const root = join(freshDir("warn"), "home");
    const result = await run(root, remotes, {
      portFree: async (port) => port !== 4799,
      probe: (name) => (name === "node" ? "v20.0.0" : okProbe(name)),
    });
    assert.equal(result.exitCode, 0, result.text);
    assert.match(result.text, /warning.*4799 \(artdesign\)/i);
    assert.doesNotMatch(result.text, /Gamefoundry/);
    assert.match(result.text, /warning.*Node/i);
    assert.match(result.text, /warning.*build/i);
  });

  test("a port that cannot be checked is reported with its error, not as busy", async () => {
    const root = join(freshDir("port-error"), "home");
    const result = await run(root, remotes, {
      portFree: async (port) =>
        port === 3000
          ? { error: "EACCES: listen EACCES: permission denied 0.0.0.0:3000" }
          : { free: true },
    });
    assert.equal(result.exitCode, 0, result.text);
    assert.match(
      result.text,
      /warning: could not check port 3000 .*EACCES: listen EACCES: permission denied/,
    );
    assert.doesNotMatch(result.text, /port 3000 .* is busy/);
  });

  test("a tool that is there but fails is reported with its real error, not as missing", async () => {
    const root = join(freshDir("tool-error"), "home");
    const result = await run(root, remotes, {
      probe: (name) => {
        if (name === "pnpm") throw new Error("pnpm --version failed: broken shim");
        return okProbe(name);
      },
    });
    assert.equal(result.exitCode, 1);
    assert.match(result.text, /error: .*pnpm.*broken shim/);
    assert.doesNotMatch(result.text, /pnpm is missing/);
    assert.equal(existsSync(root), false);
  });

  test("a clone that fails after making its folder removes that folder and says so", async () => {
    // Every file of this remote goes through a filter that is required and always fails, so git
    // makes the folder, fetches, then fails at checkout ("Clone succeeded, but checkout failed").
    const own = makeRemotes({
      seed: (name, dir) => {
        if (name === "asset-studio")
          writeFileSync(join(dir, ".gitattributes"), "*.md filter=broken\n");
      },
    });
    const root = join(freshDir("partial"), "home");
    const config = {
      GIT_CONFIG_COUNT: "2",
      GIT_CONFIG_KEY_0: "filter.broken.smudge",
      GIT_CONFIG_VALUE_0: "false",
      GIT_CONFIG_KEY_1: "filter.broken.required",
      GIT_CONFIG_VALUE_1: "true",
    };
    Object.assign(process.env, config);
    let result;
    try {
      result = await run(root, own);
    } finally {
      for (const name of Object.keys(config)) delete process.env[name];
    }
    assert.equal(result.exitCode, 1);
    assert.match(result.text, /clone of asset-studio failed/);
    assert.match(result.text, /removed the partial clone/);
    assert.equal(existsSync(join(root, "asset-studio")), false);
  });
});
