// The e2e run's own packs checkout (issue #997): a temp folder holding copies of `packs/fixture`
// (the base pack and the `test` story), the compile output folder, an empty home folder and a stub
// `PACK_STUDIO_RENDERER`. The server is started on it with every config variable set, so nothing
// reads a real pack repo or the home folder.
import { chmodSync, cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export const REPO_ROOT = resolve(import.meta.dirname, "../../../..");

/** Set by playwright.config.ts in the runner; the workers inherit it. */
export const ROOT_ENV = "GF_E2E_ROOT";

export const BASE_ID = "base";
export const STORY_ID = "test";

export type Workspace = {
  root: string;
  /** ARTDESIGN_PACKS_ROOT: holds `bloodtower-pack-base` and `bloodtower-pack-test`. */
  packsRoot: string;
  baseDir: string;
  storyDir: string;
  /** PACKS_DIR: where compile on save writes the runtime packs. */
  packsDir: string;
  /** HOME for the server, empty. */
  home: string;
  /** PACK_STUDIO_RENDERER: writes a small PNG (or WAV) for each asset it is asked for. */
  renderer: string;
};

export function workspaceAt(root: string): Workspace {
  const packsRoot = join(root, "src");
  return {
    root,
    packsRoot,
    baseDir: join(packsRoot, "bloodtower-pack-base"),
    storyDir: join(packsRoot, "bloodtower-pack-test"),
    packsDir: join(root, "out"),
    home: join(root, "home"),
    renderer: join(root, "bin", "render-stub.mjs"),
  };
}

/** The workspace for this run, from GF_E2E_ROOT. */
export function workspace(): Workspace {
  const root = process.env[ROOT_ENV];
  if (root === undefined || root === "") {
    throw new Error(
      `${ROOT_ENV} is not set: run the suite with \`pnpm e2e\` (playwright.config.ts).`,
    );
  }
  return workspaceAt(root);
}

// A renderer is run as `<program> <request.json>` (commandRenderer). The request names `out`
// (the new file without its extension) and the extensions the kind may use.
const RENDER_STUB = `#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
const request = JSON.parse(readFileSync(process.argv[2], "utf8"));
// A decodable 64 x 64 PNG for the approval preview.
const png = () => Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAe0lEQVR4nO3PUQkAIBTAwJfFCmaxfxVD+HEIgwW4zdrn64YLGtCCBrSgAS1oQAsa0IIGtKABLWhACxrQgga0oAEtaEALGtCCBrSgAS1oQAsa0IIGtKABLWhACxrQgga0oAEtaEALGtCCBrSgAS1oQAsa0IIGtKABLXjsAgXgoJdWVvr/AAAAAElFTkSuQmCC","base64");
// Two seconds of silence (8 kHz, 16-bit mono): long enough to watch it lip-sync.
const wav = () => {
  const buf = Buffer.alloc(44 + 32000);
  buf.write("RIFF", 0, "latin1");
  buf.writeUInt32LE(36 + 32000, 4);
  buf.write("WAVEfmt ", 8, "latin1");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(8000, 24);
  buf.writeUInt32LE(16000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36, "latin1");
  buf.writeUInt32LE(32000, 40);
  return buf;
};
// The lip-sync timing a voice render writes where the request asks: one held "AH".
const timing = () =>
  JSON.stringify({
    lineId: request.item.id,
    text: "Fall.",
    audio: request.item.id + ".wav",
    cues: [{ time: 0, shape: "AH" }],
    words: [],
    captionTiming: "fallback",
  });
if (request.extensions.includes(".png")) writeFileSync(request.out + ".png", png());
else if (request.extensions.includes(".wav")) {
  writeFileSync(request.out + ".wav", wav());
  if (request.timing) writeFileSync(request.timing, timing());
} else {
  console.error("render-stub: no .png or .wav allowed for " + request.item.id);
  process.exit(1);
}
`;

/** Make a fresh workspace from `packs/fixture` in `repoRoot`. */
export function makeWorkspace(repoRoot: string): Workspace {
  const ws = workspaceAt(mkdtempSync(join(tmpdir(), "artdesign-e2e-")));
  const fixture = join(repoRoot, "packs", "fixture");
  cpSync(join(fixture, "base"), ws.baseDir, { recursive: true });
  cpSync(join(fixture, "story"), ws.storyDir, { recursive: true });
  mkdirSync(ws.packsDir, { recursive: true });
  mkdirSync(ws.home, { recursive: true });
  mkdirSync(join(ws.root, "bin"), { recursive: true });
  writeFileSync(ws.renderer, RENDER_STUB);
  chmodSync(ws.renderer, 0o755);
  return ws;
}
