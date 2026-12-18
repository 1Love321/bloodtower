import {
  cpSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { FIXTURE_PACKS_DIR } from "./fixture.ts";
import { readCompiledPack } from "./runtime.ts";

const tempDirs: string[] = [];
const makeTempDir = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

afterAll(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("readCompiledPack", () => {
  it("resolves a symlinked pack folder to its real path so in-pack media stays allowed", () => {
    const work = makeTempDir("runtime-symlink-");
    const targetDir = join(FIXTURE_PACKS_DIR, "base");
    const linkDir = join(work, "base-link");
    symlinkSync(targetDir, linkDir);

    const { pack, issues } = readCompiledPack(linkDir, "base");

    expect(issues).toEqual([]);
    expect(pack?.id).toBe("base");
    expect(pack?.dir).toBe(realpathSync(targetDir));
  });

  it("still refuses a media symlink that points outside the pack folder (P2-1)", () => {
    const work = makeTempDir("runtime-escape-");
    const packDir = join(work, "base");
    cpSync(join(FIXTURE_PACKS_DIR, "base"), packDir, { recursive: true });

    const outsideFile = join(work, "outside.webp");
    writeFileSync(outsideFile, "outside");

    const { pack: initial } = readCompiledPack(realpathSync(packDir), "base");
    const firstMediaRel = initial ? [...initial.media.keys()][0] : undefined;
    expect(firstMediaRel).toBeTruthy();

    const target = join(packDir, firstMediaRel as string);
    unlinkSync(target);
    symlinkSync(outsideFile, target);

    const { issues } = readCompiledPack(packDir, "base");

    expect(issues).toHaveLength(1);
    expect(issues[0]?.rule).toBe("P2-1");
    expect(issues[0]?.file).toBe(`base/${firstMediaRel}`);
  });
});
