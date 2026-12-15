// Issue #997: each focus editor saves one change to disk (pack.json or gamefoundry.json), every save
// compiles the open pack into PACKS_DIR, and Bloodtower's runtime pack discovery loads the result.
import { expect, test } from "@playwright/test";
import { idle, openRow, openTab, saveButton, stage } from "./support/app.ts";
import { readManifest, readPack, readSidecar, scanWithBloodtower } from "./support/packs.ts";
import { BASE_ID, STORY_ID, workspace } from "./support/workspace.ts";

const ws = workspace();
const asset = (dir: string, id: string) => readPack(dir).assets[id];

test.describe("focus editors in base mode", () => {
  test("character: a mood cell saves to pack.json", async ({ page }) => {
    const editor = await openRow(page, BASE_ID, "characters:narrator", "narrator");
    await openTab(editor, "Moods & Lip-Sync");
    await editor.getByRole("button", { name: "grim", exact: true }).click();
    const mouths = editor.getByTestId("cell-grim-mouths");
    await mouths.getByRole("button", { name: "mouth.narrator" }).click();
    await expect(mouths).toHaveClass(/own/);
    await saveButton(page).click();

    await expect
      .poll(() => readPack(ws.baseDir).characters.narrator.presentation.moods.grim.mouths)
      .toMatchObject({ type: "pool", refs: ["mouth.narrator"] });
    await expect
      .poll(
        () => readManifest(ws.packsDir, BASE_ID)?.characters?.narrator?.presentation?.moods?.grim,
      )
      .toMatchObject({ mouths: { refs: ["mouth.narrator"] } });
    await idle(page);
  });

  test("image: a new take and the mouth anchor save", async ({ page }) => {
    const editor = await openRow(page, BASE_ID, "assets:portrait.hero-a", "portrait.hero-a");
    await openTab(editor, "Media & Takes");
    await editor.getByLabel("New take file").fill("assets/portrait.hero-b.webp");
    await editor.getByRole("button", { name: "Add take" }).click();
    await saveButton(page).click();
    await expect
      .poll(() => asset(ws.baseDir, "portrait.hero-a"))
      .toEqual({
        type: "atomic",
        kind: "portrait",
        file: "assets/portrait.hero-b.webp",
        rejects: ["assets/portrait.hero-a.webp"],
        status: "draft",
      });
    await idle(page);

    const anchor = stage(page).getByRole("slider", { name: "Mouth anchor" });
    await expect(anchor).toHaveAttribute("aria-valuetext", "not set");
    await anchor.focus();
    await anchor.press("ArrowRight");
    await expect(anchor).toHaveAttribute("aria-valuetext", "x 0.51, y 0.5");
    await saveButton(page).click();
    await expect
      .poll(() => readSidecar(ws.baseDir).anchors?.["portrait.hero-a"])
      .toEqual({ x: 0.51, y: 0.5 });
    await idle(page);
  });

  test("voice: the spoken text saves", async ({ page }) => {
    const id = "vo.narrator.battle-victory";
    const editor = await openRow(page, BASE_ID, `assets:${id}`, id);
    await editor.getByLabel("Spoken text").fill("Victory is ours, for tonight.");
    await saveButton(page).click();
    await expect.poll(() => asset(ws.baseDir, id)?.text).toBe("Victory is ours, for tonight.");
    await expect
      .poll(() => readManifest(ws.packsDir, BASE_ID)?.assets?.[id]?.text)
      .toBe("Victory is ours, for tonight.");
    await idle(page);
  });

  test("pool: an added variant saves", async ({ page }) => {
    const editor = await openRow(page, BASE_ID, "assets:pool.listen", "pool.listen");
    await editor.getByLabel("Add variant").fill("snd.listen-trap");
    await editor.getByRole("button", { name: "Add variant" }).click();
    await saveButton(page).click();
    await expect
      .poll(() => asset(ws.baseDir, "pool.listen")?.refs)
      .toEqual(["snd.listen-nothing", "snd.listen-trap"]);
    await expect
      .poll(() => readManifest(ws.packsDir, BASE_ID)?.assets?.["pool.listen"]?.refs)
      .toEqual(["snd.listen-nothing", "snd.listen-trap"]);
    await idle(page);
  });

  test("chain: a step duration saves", async ({ page }) => {
    const editor = await openRow(page, BASE_ID, "assets:seq.dawn", "seq.dawn");
    await editor.getByLabel("Step 1 duration").fill("1500");
    await saveButton(page).click();
    await expect
      .poll(() => asset(ws.baseDir, "seq.dawn")?.steps)
      .toEqual([{ ref: "bd.dawn", transition: "fade", durationMs: 1500 }]);
    await idle(page);
  });

  test("beat: a new binding saves to pack.json", async ({ page }) => {
    const editor = await openRow(page, BASE_ID, "beats:space.arrive", "space.arrive");
    const form = editor.getByRole("form", { name: "Bind beat" });
    await form.getByLabel("Binding id").fill("arrive-e2e");
    await form.getByLabel("terrain", { exact: true }).fill("desert");
    await form.getByLabel("Assets (comma-separated)").fill("seq.dawn");
    await saveButton(page).click();
    await expect
      .poll(() =>
        (readPack(ws.baseDir).beats as { id: string }[]).find((b) => b.id === "arrive-e2e"),
      )
      .toMatchObject({
        beat: "space.arrive",
        scope: { terrain: "desert" },
        pool: { refs: ["seq.dawn"] },
      });
    await expect
      .poll(() =>
        (readManifest(ws.packsDir, BASE_ID)?.beats?.base as { id: string }[] | undefined)?.some(
          (b) => b.id === "arrive-e2e",
        ),
      )
      .toBe(true);
    await idle(page);
  });

  test("Bloodtower's pack discovery loads the compiled base pack", async () => {
    const manifest = readManifest(ws.packsDir, BASE_ID);
    expect(manifest?.assets?.["vo.narrator.battle-victory"]?.text).toBe(
      "Victory is ours, for tonight.",
    );
    const scan = scanWithBloodtower(ws.packsDir);
    expect(scan.issues).toEqual([]);
    expect(scan.packs.map((p) => p.id)).toContain(BASE_ID);
  });
});

test.describe("focus editors in story mode", () => {
  test("a story asset saves to the story's pack.json and compiles the story", async ({ page }) => {
    const id = "tie.line~vo-01";
    const baseBefore = readPack(ws.baseDir);
    const editor = await openRow(page, STORY_ID, `assets:${id}`, id);
    await editor.getByLabel("Spoken text").fill("Neither side yields.");
    await saveButton(page).click();
    await expect.poll(() => asset(ws.storyDir, id)?.text).toBe("Neither side yields.");
    await expect
      .poll(() => readManifest(ws.packsDir, STORY_ID)?.assets?.[id]?.text)
      .toBe("Neither side yields.");
    await idle(page);
    // Story mode never writes the base pack.
    expect(readPack(ws.baseDir)).toEqual(baseBefore);

    const scan = scanWithBloodtower(ws.packsDir);
    expect(scan.issues).toEqual([]);
    const story = scan.packs.find((p) => p.id === STORY_ID);
    expect(story?.kind).toBe("story");
    expect(story?.assets).toContain(id);
  });
});
