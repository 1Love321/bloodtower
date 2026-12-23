// Issue #1249: a piece is talked through beside its brief. GameFoundry is simulated.
import { expect, test } from "@playwright/test";
import { newGamefoundry, startGamefoundry } from "./support/gamefoundry.ts";
import { readPack } from "./support/packs.ts";
import { easel, onStory, openPiece, view } from "./support/takes.ts";
import { workspace } from "./support/workspace.ts";

const id = "place.bazaar";

test("a conversation survives a lost answer and a restart, and lands as a brief", async ({
  page,
}) => {
  const sim = newGamefoundry();
  const stop = await startGamefoundry(sim);
  try {
    await page.route("https://opengameart.org/**", (route) => route.abort());
    await onStory(async () => {
      const { storyDir } = workspace();
      const before = readPack(storyDir);
      await openPiece(page, `assets:${id}`);
      await view(page, "Develop");
      const open = page.getByRole("button", { name: "Talk it through" });
      await open.click();
      const talk = page.getByRole("region", { name: "Talk it through" });
      const first = talk.getByRole("textbox", { name: "What is this piece about?" });
      await first.fill("A market lane at dusk");
      sim.dropNext = true;
      await talk.getByRole("button", { name: "Start" }).click();
      await expect(talk.getByRole("alert")).toContainText("Your words are still here.");
      await page.reload();
      await view(page, "Develop");
      await open.click();
      await expect(first).toHaveValue("A market lane at dusk");
      await talk.getByRole("button", { name: "Send again" }).click();
      const said = talk.getByRole("list", { name: "What you said" }).getByRole("listitem");
      await expect(said).toHaveText(["A market lane at dusk"]);
      await expect(talk.getByText(/^Sorted by keyword\. No language model/)).toBeVisible();
      expect(sim.sessions.size).toBe(1);

      sim.model = true;
      sim.fails = "slow";
      await talk.getByRole("textbox", { name: "Say more" }).fill("at dusk");
      await talk.getByRole("button", { name: "Send", exact: true }).click();
      await expect(
        talk.getByText(/^Sorted by keyword\. The language model took too long/),
      ).toBeVisible();
      sim.fails = null;
      await talk.getByRole("textbox", { name: "Say more" }).fill("one lantern still lit");
      await talk.getByRole("button", { name: "Send", exact: true }).click();
      await expect(said).toHaveCount(3);
      await expect(talk.getByText(/^Sorted by keyword/)).toHaveCount(0);
      await expect(easel(page)).not.toContainText("concept-1");
      expect(readPack(storyDir)).toEqual(before);

      await talk.getByRole("button", { name: "Suggest this for the brief" }).click();
      const suggested = page.getByRole("region", { name: "Suggestion from The conversation" });
      await suggested.getByRole("button", { name: /^Change 2: taken/ }).click();
      await suggested.getByRole("button", { name: /^Put this in the brief \(/ }).click();
      expect(readPack(storyDir)).toEqual(before);
      await page.getByRole("button", { name: "Save brief" }).click();
      await expect
        .poll(() => readPack(storyDir).assets[id].prompt)
        .toBe("A market lane at dusk; at dusk; one lantern still lit.\n\nKeep out: lettering.");

      await talk.getByRole("button", { name: "Pin Open piece 1" }).click();
      await expect(talk.getByRole("button", { name: "Unpin Open piece 1" })).toBeVisible();
      await view(page, "Explore");
      await expect(page.getByRole("region", { name: "Board" }).locator("figure")).toHaveCount(1);
    });
  } finally {
    await stop();
  }
});
