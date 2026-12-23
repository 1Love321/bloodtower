// Issue #1251: one door for takes. Files come in by drop, paste or choice and change nothing else; a
// paid picture has its own terms and its own confirmation. The provider's answers are simulated here,
// and nothing is ever sent to one.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { DOT, easel, openPiece, picture, takes, view } from "./support/takes.ts";
import { workspace } from "./support/workspace.ts";

const pack = join(workspace().storyDir, "pack.json");
const id = "place.citadel";
const row = `assets:${id}`;

/** Hand the page files the way a drop or a paste does. */
const hand = (page: Page, type: "drop" | "paste", files: { name: string; data: string }[]) =>
  page.evaluate(
    ({ type, files }) => {
      const data = new DataTransfer();
      for (const file of files) {
        const bytes = Uint8Array.from(atob(file.data), (at) => at.charCodeAt(0));
        data.items.add(new File([bytes], file.name, { type: "image/png" }));
      }
      if (files.length === 0) data.setData("text/plain", "https://example.test/picture.png");
      const target = document.querySelector(".easel-stage") ?? document.body;
      const init = { bubbles: true, cancelable: true };
      if (type === "paste")
        target.dispatchEvent(new ClipboardEvent("paste", { ...init, clipboardData: data }));
      else {
        target.dispatchEvent(new DragEvent("dragover", { ...init, dataTransfer: data }));
        target.dispatchEvent(new DragEvent("drop", { ...init, dataTransfer: data }));
      }
    },
    { type, files },
  );

test("drop, paste and choose each add a take and change nothing else", async ({ page }) => {
  const before = readFileSync(pack);
  await openPiece(page, row);
  await view(page, "Create");
  const side = page.getByRole("complementary", { name: "Beside the piece" });
  await expect(side.getByText(/^No painter is set up on this computer/)).toBeVisible();
  const start = await takes(page).count();
  const red = (await picture("#a33")).toString("base64");

  await side
    .getByLabel("Choose a picture")
    .setInputFiles({ name: "chosen.png", mimeType: "image/png", buffer: DOT });
  await expect(takes(page)).toHaveCount(start + 1);
  await hand(page, "paste", [{ name: "image.png", data: red }]);
  await expect(takes(page)).toHaveCount(start + 2);
  await hand(page, "drop", [
    { name: "one.png", data: red },
    { name: "bad.png", data: btoa("not a picture") },
    { name: "two.png", data: red },
  ]);
  await expect(takes(page)).toHaveCount(start + 4);
  await expect(side.getByText("Added 2 takes.")).toBeVisible();
  await expect(side.getByRole("alert")).toContainText("bad.png: Choose a valid PNG, JPEG or WebP");
  await expect(takes(page).last()).toHaveAttribute("aria-pressed", "true");

  await hand(page, "drop", []);
  await expect(side.getByRole("alert")).toContainText("That was a link, not a file.");
  await hand(page, "paste", []);
  await expect(side.getByRole("alert")).toContainText("There is no picture to paste.");

  // A drop while looking at something else opens Create instead of leaving the app.
  await view(page, "Develop");
  await hand(page, "drop", [{ name: "late.png", data: red }]);
  await expect(side.getByRole("heading", { name: "Add a take" })).toBeVisible();
  await expect(easel(page)).toBeVisible();
  expect(readFileSync(pack)).toEqual(before);
});

test("a paid picture is asked for once, on its own terms, and an unclear one blocks the next", async ({
  page,
}) => {
  const before = readFileSync(pack);
  const brief = "Well at dusk";
  const report = {
    tool: "Gemini",
    model: "test-model",
    note: "Model connection verified.",
    state: "verified",
    cost: "Cost unknown — charges may apply.",
  };
  const calls: Record<string, unknown>[] = [];
  let status = "ready";
  await page.route("**/api/workbench", async (route) => {
    const request = route.request();
    if (request.method() !== "POST") return route.continue();
    const body = request.postDataJSON();
    if (body.action === "tools")
      return route.fulfill({ json: [{ ...report, state: "configured", note: "Not checked" }] });
    if (body.action === "check") return route.fulfill({ json: [report] });
    if (body.action === "generation")
      return route.fulfill({
        json: {
          id: `slot-${calls.length}`,
          pictureKind: "image",
          brief,
          revision: "rev",
          available: ["Gemini"],
          status,
          previous: status === "ready" ? null : { id: "slot-0", tool: "Gemini", model: "x" },
        },
      });
    if (body.action === "generate") {
      calls.push(body);
      status = "uncertain";
      return route.fulfill({
        status: 409,
        json: {
          error: { code: "GF_AI_RESPONSE", message: "Could not confirm. Charges may apply." },
        },
      });
    }
    return route.continue();
  });
  try {
    const data = JSON.parse(before.toString());
    data.assets[id].prompt = brief;
    writeFileSync(pack, JSON.stringify(data));
    await openPiece(page, row);
    await view(page, "Create");
    const paint = page.getByRole("region", { name: "Paint one from the brief" });
    const review = paint.getByRole("button", { name: "Review a request to Gemini" });
    const go = paint.getByRole("button", { name: "Paint one picture" });
    await review.click();
    await expect(paint.getByText(report.cost)).toBeVisible();
    await expect(paint.getByText("One, landscape")).toBeVisible();
    await paint.getByText("Read the brief it gets").click();
    await expect(paint.getByText(brief, { exact: true })).toBeVisible();
    // Reading the terms, or leaving them, sends nothing.
    await paint.getByRole("button", { name: "Cancel" }).click();
    expect(calls).toHaveLength(0);
    await review.click();
    // Both clicks land before React commits the disabled state.
    await go.evaluate((button) => {
      (button as HTMLButtonElement).click();
      (button as HTMLButtonElement).click();
    });
    await expect(paint.getByRole("alert")).toContainText("Charges may apply");
    expect(calls).toMatchObject([
      {
        tool: "Gemini",
        model: "test-model",
        confirm: true,
        brief,
        id: "slot-0",
        acknowledge: null,
      },
    ]);

    await expect(paint.getByText(/has no clear answer and may have been charged/)).toBeVisible();
    await review.click();
    await expect(go).toBeDisabled();
    await paint.getByRole("checkbox").check();
    expect(calls).toHaveLength(1);
    await go.click();
    await expect.poll(() => calls.length).toBe(2);
    expect(calls[1]).toMatchObject({ acknowledge: "slot-0", id: "slot-1", confirm: true });
  } finally {
    writeFileSync(pack, before);
  }
});
