#!/usr/bin/env node
// The one-asset renderer for `PACK_STUDIO_RENDERER` (#1044): `<program> <request.json> [--ai]`, the
// contract of `commandRenderer`. It writes a one-asset asset-studio job, runs asset-studio's
// `render` then `export --drafts` in a throwaway work folder, and copies the one file to the
// request's `out`. The work folder is new each time, so every call makes a new take and no
// approval or earlier draft in the author's own work folder is touched.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { imageSize } from "../compiler/image-size.ts";
import type { RenderRequest } from "./render.ts";

/** asset-studio's built CLI, under its folder. */
const CLI = "packages/cli/dist/bin/main.js";

/** The checkout this file is in, and asset-studio beside it: the `setup:machine` layout. */
const SIBLING = fileURLToPath(new URL("../../../../../asset-studio", import.meta.url));

const SOUND_KINDS = new Set(["sfx", "ambient", "music"]);

/** The size asked of a model, by kind. A master keeps its own size. */
const AI_SIZES: Record<string, { width: number; height: number }> = {
  image: { width: 1920, height: 1080 },
  portrait: { width: 720, height: 900 },
};

/** A failure with an asset-studio code, which `commandRenderer` passes on. */
class Refused extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

const isFile = async (path: string): Promise<boolean> => {
  try {
    return (await stat(path)).isFile();
  } catch (error) {
    if ((error as { code?: unknown }).code === "ENOENT") return false;
    throw error;
  }
};

/** The author's own master for an asset: `<pack>/masters/<id>.<ext>`, as glow masks are kept. */
async function findMaster(request: RenderRequest): Promise<string | undefined> {
  for (const ext of request.extensions) {
    const path = resolve(request.packDir, "masters", `${request.item.id}${ext}`);
    if (await isFile(path)) return path;
  }
  return undefined;
}

async function sizeOf(path: string): Promise<{ width: number; height: number }> {
  const size = imageSize(await readFile(path));
  if (size === undefined) throw new Refused("AS-PICTURE-1", `${path} is not a readable image.`);
  return size;
}

/** The job's parts for one asset, the id to export, and which of asset-studio's renderers to run. */
interface Plan {
  only: "voice" | "picture";
  id: string;
  parts: Record<string, unknown>;
}

function voicePlan({ item }: RenderRequest): Plan {
  // A voice with no mood is the character's base voice; prefer it over a mood's delivery.
  const speaker = item.speakers.find((one) => one.mood === undefined) ?? item.speakers[0];
  if (speaker === undefined) {
    throw new Refused("AS-VOICE-2", `${item.id}: no character speaks it, so it has no voice.`);
  }
  if (item.text === undefined) {
    throw new Refused("AS-VOICE-2", `${item.id}: it has no text to say.`);
  }
  const style = [speaker.voice.style, item.redo].filter(Boolean).join(". ");
  return {
    only: "voice",
    id: "line.take",
    parts: {
      cast: [
        {
          id: "speaker",
          name: speaker.name,
          voice: {
            provider: speaker.voice.engine ?? "gemini-tts",
            voiceId: speaker.voice.voice,
            ...(style === "" ? {} : { style }),
          },
          moods: [],
        },
      ],
      lines: [{ id: "line.take", speaker: "speaker", text: item.text }],
    },
  };
}

async function soundPlan(request: RenderRequest): Promise<Plan> {
  const { id } = request.item;
  const source = await findMaster(request);
  if (source === undefined) {
    throw new Refused(
      "AS-VOICE-8",
      `${id}: asset-studio makes no sound from a description; put the file at masters/${id}${request.extensions.join("|")}.`,
    );
  }
  return {
    only: "voice",
    id: "sound.take",
    parts: { sounds: [{ id: "sound.take", kind: "effect", source }] },
  };
}

async function picturePlan(request: RenderRequest, ai: boolean): Promise<Plan> {
  const { item } = request;
  const picture = (
    fields: Record<string, unknown>,
    size: { width: number; height: number },
  ): Plan => ({
    only: "picture",
    id: "painting.take",
    parts: {
      profiles: { take: size },
      pictures: [{ id: "painting.take", kind: item.kind, profiles: ["take"], ...fields }],
    },
  });
  if (!ai) {
    const source = await findMaster(request);
    if (source === undefined) {
      throw new Refused(
        "AS-PICTURE-1",
        `${item.id}: studio mode needs a master at masters/${item.id}${request.extensions.join("|")}; put one there, or render with --ai.`,
      );
    }
    return picture({ source }, await sizeOf(source));
  }
  const size = AI_SIZES[item.kind];
  if (size === undefined) {
    throw new Refused("AS-RENDER-3", `${item.id}: asset-studio paints no ${item.kind}.`);
  }
  const described = item.prompt ?? item.lore;
  if (described === undefined) {
    throw new Refused("AS-AI-2", `${item.id}: it has no prompt to paint from.`);
  }
  return picture({ prompt: [described, item.redo].filter(Boolean).join(". ") }, size);
}

/** A glow mask, painted by the model over the picture it lights. */
async function glowPlan(request: RenderRequest, ai: boolean): Promise<Plan> {
  const file = request.glow?.file;
  if (!ai) {
    throw new Refused("AS-GLOW-2", `${request.item.id}: studio mode takes a hand-placed mask.`);
  }
  if (file === undefined) {
    throw new Refused("AS-AI-8", `${request.item.id}: its picture has no file yet.`);
  }
  const source = resolve(request.packDir, file);
  return {
    only: "picture",
    id: "painting.take",
    parts: {
      profiles: { take: await sizeOf(source) },
      pictures: [{ id: "painting.take", kind: "painting", profiles: ["take"], source, glow: true }],
    },
  };
}

function planFor(request: RenderRequest, ai: boolean): Plan | Promise<Plan> {
  if (request.glow !== undefined) return glowPlan(request, ai);
  if (request.item.kind === "voice") return voicePlan(request);
  if (SOUND_KINDS.has(request.item.kind)) return soundPlan(request);
  return picturePlan(request, ai);
}

/** Run asset-studio's CLI, its output passed through; resolves with its exit code. */
const run = (cli: string, args: string[]): Promise<number> =>
  new Promise((done, fail) => {
    const child = spawn(process.execPath, [cli, ...args], { stdio: "inherit" });
    child.on("error", fail);
    child.on("close", (code) => done(code ?? 1));
  });

async function main(argv: string[]): Promise<number> {
  const ai = argv.includes("--ai");
  const [requestFile, ...extra] = argv.filter((arg) => arg !== "--ai");
  if (requestFile === undefined || extra.length > 0) {
    process.stderr.write("Usage: asset-studio-renderer.ts <request.json> [--ai]\n");
    return 2;
  }
  const text = await readFile(requestFile, "utf8");
  const request = JSON.parse(text) as RenderRequest;

  const studio = process.env.ASSET_STUDIO_DIR || SIBLING;
  const cli = join(studio, CLI);
  if (!(await isFile(cli))) {
    throw new Refused(
      "AS-RENDER-0",
      `asset-studio is not built (${cli} is missing). Run pnpm setup:machine, or set ASSET_STUDIO_DIR.`,
    );
  }
  const plan = await planFor(request, ai);

  const dir = await mkdtemp(join(tmpdir(), "asset-studio-renderer-"));
  try {
    const job = join(dir, "asset-job.json");
    const work = join(dir, "work");
    const out = join(dir, "export");
    await writeFile(
      job,
      JSON.stringify({
        schema: 1,
        story: "take",
        source: `sha256:${createHash("sha256").update(text).digest("hex")}`,
        profiles: {},
        cast: [],
        lines: [],
        pictures: [],
        moments: [],
        sounds: [],
        ...plan.parts,
      }),
    );
    const rendered = await run(cli, [
      "render",
      job,
      "--only",
      plan.only,
      ...(ai ? ["--ai"] : []),
      "--work-folder",
      work,
    ]);
    if (rendered !== 0) return rendered;

    let made: string;
    if (request.glow !== undefined) {
      // The mask at its picture's own size is the master; the export would be a cropped WebP.
      made = join(work, "take", "masters", "ai", "glow.take.png");
    } else {
      const exported = await run(cli, [
        "export",
        job,
        "--out",
        out,
        "--drafts",
        "--work-folder",
        work,
      ]);
      if (exported !== 0) return exported;
      const index = JSON.parse(await readFile(join(out, "export-index.json"), "utf8")) as {
        assets: Record<string, { file: string } | undefined>;
      };
      const entry = index.assets[plan.id];
      if (entry === undefined) {
        throw new Refused("AS-RENDER-1", `asset-studio made no file for ${request.item.id}.`);
      }
      made = join(out, entry.file);
    }
    const ext = extname(made);
    if (!request.extensions.includes(ext) || !(await isFile(made))) {
      throw new Refused(
        "AS-RENDER-1",
        `asset-studio made no ${request.extensions.join("/")} file for ${request.item.id}.`,
      );
    }
    await mkdir(dirname(request.out), { recursive: true });
    await copyFile(made, `${request.out}${ext}`);
    return 0;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${error instanceof Refused ? error.code : "AS-RENDER-1"}: ${message}\n`);
  process.exitCode = 1;
}
