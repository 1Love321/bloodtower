// Issue #1031: the talking avatar. A mood's portrait and mouth set render as draft takes from the
// character editor, a voice render writes its `line.json`, and the stage auditions the line with
// timed mouth frames in the Character, Audio and Beat editors.
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { idle, openRow, openTab, stage } from "./support/app.ts";
import { readPack } from "./support/packs.ts";
import { openPiece, view } from "./support/takes.ts";
import { BASE_ID, STORY_ID, workspace } from "./support/workspace.ts";

const ws = workspace();
const rowKey = "characters:narrator";
const line = "vo.narrator.battle-fall";
const asset = (assetId: string) => readPack(ws.baseDir).assets[assetId];

/** Accept every "this can cost money" dialog, keeping what each one said. */
function acceptRenders(page: Page): string[] {
  const messages: string[] = [];
  page.on("dialog", async (dialog) => {
    messages.push(dialog.message());
    await dialog.accept();
  });
  return messages;
}

/** The speaking character's mouth, held on the timing's "AH": the widest frame. */
async function expectTimedMouth(editor: Locator): Promise<void> {
  const mouth = editor.locator("[data-lipsync]");
  await expect(mouth).toHaveAttribute("data-lipsync", "timed");
  await editor.getByRole("button", { name: "Replay" }).click();
  await expect(mouth).toHaveAttribute("data-mouth-shape", "AH");
}

test.describe.configure({ mode: "serial" });

test("the character editor renders portrait and mouth set takes as drafts", async ({ page }) => {
  const dialogs = acceptRenders(page);
  const editor = await openRow(page, BASE_ID, rowKey, "narrator");
  await openTab(editor, "Media & Takes");
  const avatar = editor.getByRole("region", { name: "Talking avatar" });
  await avatar.getByLabel("Avatar mood").selectOption("grim");

  // A final take is not rendered over unless the author says so.
  const portrait = avatar.getByRole("button", {
    name: "Render portrait take of por.narrator~grim",
  });
  await expect(portrait).toBeDisabled();
  await avatar.getByLabel("Render over a final take").check();
  await portrait.click();
  await expect.poll(() => asset("por.narrator~grim")?.status).toBe("draft");
  await idle(page);

  await avatar.getByRole("button", { name: "Render mouth set take of mouth.narrator" }).click();
  await expect.poll(() => asset("mouth.narrator")?.status).toBe("draft");
  await idle(page);

  expect(dialogs).toHaveLength(2);
  expect(dialogs[0]).toContain("A provider render can cost money");
});

test("a voice render writes line.json and the audio editor lip-syncs it", async ({ page }) => {
  acceptRenders(page);
  await openPiece(page, `assets:${line}`, BASE_ID);
  await view(page, "Create");
  await page.getByText("Make a draft with asset-studio").click();
  await page.getByLabel("Render over a final asset").check();
  await page.getByRole("button", { name: "Render new take" }).click();
  await expect.poll(() => asset(line)?.status).toBe("draft");
  const file = asset(line).file as string;
  expect(existsSync(join(ws.baseDir, file.replace(/\.wav$/, ".line.json")))).toBe(true);
  await openRow(page, BASE_ID, `assets:${line}`, line);
  const avatar = stage(page).getByRole("region", { name: "Talking avatar" });
  await avatar.getByLabel("Speaker").selectOption("narrator");
  await expect(avatar).toContainText("Lip-sync timing: 1 cues.");
  await expectTimedMouth(stage(page));
});

test("the character editor auditions the line with its talking avatar", async ({ page }) => {
  const editor = await openRow(page, BASE_ID, rowKey, "narrator");
  await openTab(editor, "Media & Takes");
  const avatar = editor.getByRole("region", { name: "Talking avatar" });
  await avatar.getByLabel("Voice line").selectOption(line);
  await expect(avatar).toContainText("Lip-sync timing: 1 cues.");
  await expectTimedMouth(stage(page));
});

test("the beat editor auditions a bound talking line", async ({ page }) => {
  // The fixture binds the bare voice line; have the narrator speak it, as a composite does.
  const manifest = join(ws.baseDir, "pack.json");
  const pack = readPack(ws.baseDir);
  pack.assets["talk.fall"] = {
    type: "composite",
    layers: { speaker: { character: "narrator" }, voice: line },
  };
  const binding = (pack.beats as { id: string; pool: { refs: string[] } }[]).find(
    (b) => b.id === "battle-defeat",
  );
  if (binding === undefined) throw new Error("the fixture has no battle-defeat binding");
  binding.pool.refs = ["talk.fall"];
  writeFileSync(manifest, `${JSON.stringify(pack, null, 2)}\n`);

  await openRow(page, BASE_ID, "beats:battle.defeat", "battle.defeat");
  await expectTimedMouth(stage(page));
});

test("a story pack can't render over its read-only base", async ({ page }) => {
  await page.goto(`/?pack=${STORY_ID}&row=${encodeURIComponent(rowKey)}&details=1`);
  const editor = page.getByRole("complementary", { name: "Editor: narrator" });
  await openTab(editor, "Media & Takes");
  const renders = editor.getByRole("button", { name: /^Render .* take of/ });
  await expect(renders).toHaveCount(2);
  for (const button of await renders.all()) await expect(button).toBeDisabled();
  await expect(editor.getByRole("region", { name: "Talking avatar" })).toContainText(
    "read-only here",
  );
  // The route refuses it too.
  const refused = await page.request.post("/api/studio", {
    data: {
      pack: STORY_ID,
      action: "renderAsset",
      id: "por.narrator",
      mode: "studio",
      confirm: "paid",
    },
  });
  expect(refused.ok()).toBe(false);
  expect((await refused.json()).error.code).toBe("GF_BASE_READONLY");
});
