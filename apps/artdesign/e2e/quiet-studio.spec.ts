// Issues #1047 to #1049: the tailored editors. Each draws on the Center Stage, has its own tabs and
// saves from the one footer. GameArt is stubbed, so the run never asks a real Gamefoundry.
import { expect, type Locator, type Page, test } from "@playwright/test";
import { idle, openRow, openTab, saveButton, stage } from "./support/app.ts";
import { png, readPack, readSidecar } from "./support/packs.ts";
import { BASE_ID, STORY_ID, workspace } from "./support/workspace.ts";

const ws = workspace();
const asset = (dir: string, id: string) => readPack(dir).assets[id];

const tabs = (editor: Locator) =>
  editor.getByRole("tablist", { name: "Inspector tabs" }).getByRole("tab");

/** Answer the catalog as Gamefoundry would, or as it does when it is stopped. */
async function gameart(page: Page, available: boolean): Promise<void> {
  await page.route(/\/api\/gameart(\?.*)?$/, (route) =>
    route.fulfill({
      json: available
        ? {
            available: true,
            total: 1,
            hasMore: false,
            items: [
              {
                id: 7,
                title: "Stone Hall",
                author: "Ada",
                licenses: ["CC0"],
                tags: ["hall"],
                files: [],
              },
            ],
          }
        : { available: false, reason: "Gamefoundry is not answering" },
    }),
  );
}

test.beforeEach(async ({ page }) => {
  await gameart(page, false);
});

test("character: the live portrait, the mouth anchor, moods and dialog", async ({ page }) => {
  const editor = await openRow(page, BASE_ID, "characters:narrator", "narrator");
  await expect(tabs(editor)).toHaveText([
    "Identity & Voice",
    "Moods & Lip-Sync",
    "Dialog",
    "Media & Takes",
    "Used in Beats",
  ]);
  const center = stage(page);
  const anchor = center.getByRole("slider", { name: "Mouth anchor" });
  await expect(anchor).toBeVisible();
  const toggle = center.getByRole("button", { name: "Mouth Anchor", exact: true });
  await toggle.click();
  await expect(anchor).toHaveCount(0);
  await toggle.click();
  const controls = center.getByRole("toolbar", { name: "Portrait controls" });
  await controls.getByRole("button", { name: "Test Mood" }).click();
  await expect(controls).toContainText("grim");

  await openTab(editor, "Dialog");
  const lines = editor.getByRole("region", { name: "Dialog" });
  await expect(lines.getByRole("heading")).toContainText("Lines (");
});

test("character: a mouth anchor nudge saves from the footer only", async ({ page }) => {
  await openRow(page, BASE_ID, "characters:narrator", "narrator");
  const anchor = stage(page).getByRole("slider", { name: "Mouth anchor" });
  const before = readSidecar(ws.baseDir).anchors?.["por.narrator"];
  await anchor.focus();
  await anchor.press("ArrowLeft");
  expect(readSidecar(ws.baseDir).anchors?.["por.narrator"]).toEqual(before);
  await saveButton(page).click();
  await expect
    .poll(() => readSidecar(ws.baseDir).anchors?.["por.narrator"])
    .toEqual({ x: 0.49, y: 0.5 });
  await idle(page);
});

test("character: a spoken line is edited under Dialog and saved from the footer", async ({
  page,
}) => {
  const id = "vo.narrator.battle-round-lost";
  const editor = await openRow(page, BASE_ID, "characters:narrator", "narrator");
  await openTab(editor, "Dialog");
  await editor.getByLabel(`Spoken text of ${id}`).fill("The round is theirs.");
  await saveButton(page).click();
  await expect.poll(() => asset(ws.baseDir, id)?.text).toBe("The round is theirs.");
  await idle(page);
});

test("location: the camera canvas saves a move, with no lip-sync control", async ({ page }) => {
  const editor = await openRow(page, BASE_ID, "assets:bd.forest", "bd.forest");
  await expect(tabs(editor)).toHaveText([
    "Visual & Motion",
    "Audio Beds",
    "Media & Takes",
    "Used in Beats",
  ]);
  const center = stage(page);
  await expect(center.getByTestId("camera-frame")).toBeVisible();
  await expect(page.getByRole("slider", { name: "Mouth anchor" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Test Mood|Mouth Anchor/ })).toHaveCount(0);
  await expect(page.getByText(/Lip-Sync/i)).toHaveCount(0);

  await editor.getByRole("button", { name: "Add camera move" }).click();
  await center.getByRole("button", { name: /^End frame/ }).press("ArrowRight");
  await expect(editor.getByLabel("Keyframe 2 x")).toHaveValue("0.51");
  await center.getByRole("button", { name: "Play Motion" }).click();
  await expect(center.getByTestId("motion-player")).toBeVisible();
  await saveButton(page).click();
  await expect
    .poll(() => asset(ws.baseDir, "bd.forest")?.camera?.keyframes?.[1])
    .toEqual({ at: 1, x: 0.51, y: 0.5, zoom: 1.2 });
  await idle(page);

  await openTab(editor, "Audio Beds");
  await editor.getByLabel("Ambient bed of seq.arrive.forest").selectOption("amb.forest");
  await saveButton(page).click();
  await expect.poll(() => asset(ws.baseDir, "seq.arrive.forest")?.ambient).toBe("amb.forest");
  await idle(page);
});

test("foes and items have their own tabs, and lore saves", async ({ page }) => {
  const plain = await openRow(page, STORY_ID, "assets:foe.level-1", "foe.level-1");
  await expect(tabs(plain)).toHaveText([
    "Visual & Motion",
    "Battle & Taunt Audio",
    "Media & Takes",
    "Used in Beats",
  ]);
  const boss = await openRow(page, STORY_ID, "assets:foe.warden~phase-2", "foe.warden~phase-2");
  await expect(tabs(boss)).toContainText(["Moods & Lip-Sync"]);
  await openTab(boss, "Battle & Taunt Audio");
  await expect(boss.getByRole("button", { name: "Open snd.warden-phase" })).toBeVisible();

  const item = await openRow(page, STORY_ID, "assets:item.signet", "item.signet");
  await expect(tabs(item)).toHaveText([
    "Lore & Caption",
    "Discovery SFX",
    "Media & Takes",
    "Used in Beats",
  ]);
  await item.getByRole("textbox", { name: "Lore" }).fill("It opens one door.");
  await saveButton(page).click();
  await expect.poll(() => asset(ws.storyDir, "item.signet")?.lore).toBe("It opens one door.");
  await idle(page);
});

test("beat: the stage is pinned with its channel slots and test context", async ({ page }) => {
  const editor = await openRow(page, BASE_ID, "beats:space.arrive", "space.arrive");
  const center = stage(page);
  await expect(center.locator("[data-stage-player]")).toBeVisible();
  await center.getByLabel("ctx terrain").fill("forest");
  const visual = editor.getByRole("region", { name: "Visual slot" });
  await expect(visual).toContainText("bd.forest");
  await openTab(editor, "Context & Fallbacks");
  await expect(editor.getByRole("list", { name: "Candidates" })).toContainText("arrive-forest");
  await openTab(editor, "Timing");
  await expect(editor.getByRole("region", { name: "Timeline" })).toBeVisible();
});

test("used in beats opens a beat in place, with a way back", async ({ page }) => {
  const editor = await openRow(page, STORY_ID, "characters:warden", "warden");
  await openTab(editor, "Used in Beats");
  await editor.getByRole("button", { name: "Open beat boss.reveal" }).click();
  await expect(editor.getByRole("region", { name: "Editing boss.reveal" })).toBeVisible();
  await editor.getByRole("button", { name: "← Back to warden" }).click();
  await expect(editor.getByRole("region", { name: "Editing boss.reveal" })).toHaveCount(0);
  await expect(editor.getByRole("tab", { name: "Used in Beats" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

test("tower cue: named, and never driven", async ({ page }) => {
  const editor = await openRow(page, BASE_ID, "assets:cue.flash", "cue.flash");
  await expect(tabs(editor)).toHaveText(["Tower Cue"]);
  await expect(stage(page)).toContainText("This preview never drives the tower.");
});

test("an upload becomes a new draft asset, never a final one", async ({ page }) => {
  const editor = await openRow(page, BASE_ID, "assets:portrait.hero-d", "portrait.hero-d");
  await openTab(editor, "Media & Takes");
  await editor.getByLabel("Choose a file").setInputFiles({
    name: "hero.png",
    mimeType: "image/png",
    buffer: png(),
  });
  await editor.getByRole("button", { name: "Add upload as draft" }).click();
  await expect
    .poll(() => asset(ws.baseDir, "portrait.hero-d-upload"))
    .toMatchObject({ kind: "portrait", status: "draft" });
  await expect(editor.getByRole("link", { name: "Open portrait.hero-d-upload" })).toBeVisible();
  await idle(page);
});

test("GameArt offers retry while Gamefoundry is stopped, and browsable while it runs", async ({
  page,
}) => {
  const editor = await openRow(page, BASE_ID, "assets:bd.wild", "bd.wild");
  await openTab(editor, "Media & Takes");
  await editor.getByRole("button", { name: "Browse GameArt" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("GameArt is off");
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.unroute(/\/api\/gameart(\?.*)?$/);
  await gameart(page, true);
  await page.reload();
  await openTab(editor, "Media & Takes");
  await editor.getByRole("button", { name: "Browse GameArt" }).click();
  const modal = page.getByRole("dialog", { name: "Browse GameArt" });
  await modal.getByRole("button", { name: "Search", exact: true }).click();
  await expect(modal).toContainText("Stone Hall");
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
});
