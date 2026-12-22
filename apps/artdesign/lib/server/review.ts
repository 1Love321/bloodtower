import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { compilePack } from "@dark-tower/pack-core/compiler";
import { errorText, GfError } from "../errors.ts";
import { resolveInside, type Workspace } from "./packs.ts";

export function revision(file: string, data: Buffer) {
  return createHash("sha256").update(file).update("\0").update(data).digest("hex");
}

export async function takeRevision(ws: Workspace, file: string) {
  const path = await resolveInside(ws.active, file);
  const data = await readFile(path);
  if (
    !data.length ||
    data.subarray(0, 42).toString().startsWith("version https://git-lfs.github.com/spec/")
  )
    throw new GfError("GF_MEDIA_READ", `Missing media bytes for ${file}`);
  return revision(file, data);
}

// Compare committed history only. Never fetch or run a working-tree filter on open.
export async function checkoutNote(dir: string) {
  if (!existsSync(join(dir, ".git"))) return "Published version unknown";
  try {
    const { stdout } = await promisify(execFile)(
      "git",
      ["rev-list", "--left-right", "--count", "HEAD...refs/remotes/origin/main"],
      {
        cwd: dir,
        timeout: 2500,
        env: { ...process.env, GIT_NO_LAZY_FETCH: "1", GIT_OPTIONAL_LOCKS: "0" },
      },
    );
    const [ahead, behind] = stdout.trim().split(/\s+/).map(Number);
    if (behind)
      return `${ahead ? `${ahead} ahead and ` : ""}${behind} commit${behind === 1 ? "" : "s"} behind origin/main. Update before review.`;
    if (ahead) return `${ahead} local commit${ahead === 1 ? "" : "s"} outside origin/main.`;
    return "HEAD matches last fetched origin/main";
  } catch (error) {
    console.error("[GF_PACK_READ] Pack history", errorText(error));
    return "GF_PACK_READ · Published version unknown";
  }
}

export async function releaseSnapshot(ws: Workspace) {
  const report = await compilePack({
    sourceDir: ws.active.dir,
    baseDir: ws.mode === "story" ? ws.base.dir : undefined,
    mode: "release",
    checkOnly: true,
  });
  const revisions: Record<string, string> = {};
  for (const row of ws.rows) {
    if (
      row.section !== "assets" ||
      row.status !== "draft" ||
      !row.media ||
      row.media.pack !== ws.active.id
    )
      continue;
    try {
      revisions[row.key] = await takeRevision(ws, row.media.file);
    } catch (error) {
      console.error("[GF_MEDIA_READ]", errorText(error));
      report.errors.push({
        severity: "error",
        pack: ws.active.id,
        rule: "GF_MEDIA_READ",
        code: "GF_MEDIA_READ",
        path: `assets.${row.id}`,
        message: errorText(error),
      });
    }
  }
  const sources = await Promise.all(
    (ws.mode === "story" ? [ws.base, ws.active] : [ws.active]).map(async (pack) => ({
      pack: pack.id,
      note: await checkoutNote(pack.dir),
    })),
  );
  return { sources, errors: report.errors, revisions, checked: new Date().toISOString() };
}
