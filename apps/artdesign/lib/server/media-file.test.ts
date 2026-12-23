import { chmodSync, mkdirSync, readFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { downloadMedia, readMedia } from "./media-file.ts";
import { makeTestPacks, type TestPacks } from "./test-packs.ts";

const POINTER = "version https://git-lfs.github.com/spec/v1\noid sha256:0\nsize 9\n";
const dir = "src/bloodtower-pack-base";
let packs: TestPacks;
beforeEach(() => {
  packs = makeTestPacks();
});
afterEach(() => {
  vi.unstubAllEnvs();
  packs.cleanup();
});

/** A `git` that logs what it was asked, then runs `pull` in place of `git lfs pull`. */
const fakeGit = (pull: string) => {
  packs.write(
    "bin/git",
    `#!/bin/sh
echo "$@" >> "${packs.root}/asked"
case "$1" in rev-parse) echo assets/;; lfs) ${pull};; esac
`,
  );
  chmodSync(join(packs.root, "bin/git"), 0o755);
  vi.stubEnv("PATH", `${join(packs.root, "bin")}${delimiter}${process.env.PATH}`);
};
const asked = () => readFileSync(join(packs.root, "asked"), "utf8").trim().split("\n");

it("tells a missing file, one never downloaded and one it cannot read apart", async () => {
  packs.write(`${dir}/assets/far.m4a`, POINTER);
  mkdirSync(join(packs.baseDir, "assets/folder.m4a"));
  const code = (file: string) =>
    readMedia(packs.config, "base", file).catch((error: { code: string }) => error.code);
  expect(await code("assets/gone.m4a")).toBe("GF_MEDIA_MISSING");
  expect(await code("assets/far.m4a")).toBe("GF_MEDIA_ELSEWHERE");
  expect(await code("assets/folder.m4a")).toBe("GF_MEDIA_READ");
  expect(await code("../secret.m4a")).toBe("GF_MEDIA_PATH");
});

it("finds a picture or a recording that is empty or cut short, and passes a whole one", async () => {
  const fixture = join(import.meta.dirname, "../../../../packs/fixture/base/assets");
  for (const name of ["por.narrator.png", "bd.village.webp", "vo.narrator.battle-round-won.m4a"]) {
    const whole = readFileSync(join(fixture, name));
    packs.write(`${dir}/assets/${name}`, whole);
    expect(await readMedia(packs.config, "base", `assets/${name}`)).toEqual(whole);
    for (const cut of [whole.subarray(0, -12), whole.subarray(0, 20), whole.subarray(0, 0)]) {
      packs.write(`${dir}/assets/${name}`, cut);
      await expect(readMedia(packs.config, "base", `assets/${name}`)).rejects.toMatchObject({
        code: "GF_MEDIA_DAMAGED",
      });
    }
  }
});

it("downloads just the one file", async () => {
  packs.write(`${dir}/assets/a,b.m4a`, POINTER);
  fakeGit('printf sound > "a,b.m4a"');
  await downloadMedia(packs.config, "base", "assets/a,b.m4a");
  expect(asked()[1]).toBe("lfs pull --include=/assets/a?b.m4a --exclude=");
  expect(String(await readMedia(packs.config, "base", "assets/a,b.m4a"))).toBe("sound");
});

it("leaves a file that is here alone", async () => {
  packs.write(`${dir}/assets/here.m4a`, "sound");
  fakeGit("exit 1");
  await downloadMedia(packs.config, "base", "assets/here.m4a");
  expect(asked).toThrow();
});

it.each(["exit 1", "true"])("says so when the download brings nothing (%s)", async (pull) => {
  packs.write(`${dir}/assets/far.m4a`, POINTER);
  fakeGit(pull);
  await expect(downloadMedia(packs.config, "base", "assets/far.m4a")).rejects.toMatchObject({
    code: "GF_MEDIA_DOWNLOAD",
  });
});
