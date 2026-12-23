import { mkdtempSync, rmSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { OPENING_SKIP_ACTION, OPENING_SKIP_PROMPT } from "../../protocols/opening.ts";
import { openDatabase } from "../db/client.ts";
import { createSessionStore } from "../db/store.ts";
import { createEventStore } from "../events/store.ts";
import { createHostLogger } from "../log/hostLog.ts";
import { resolvePackId } from "../pack/aliases.ts";
import { compileEditedFixture, FIXTURE_PACKS_DIR } from "../pack/fixture.ts";
import { tryServePackMedia } from "../pack/media.ts";
import { stepClock } from "../timing/clock.ts";
import { createMockTower } from "../tower/mock.ts";
import { bloodtowerTowerFromMock } from "../tower/testAdapter.ts";
import { loadStoryCatalog } from "./loadStories.ts";
import { movesAtOnce } from "./movesKit.ts";
import { createCoreSession } from "./session.ts";
import { enterAgain } from "./tableKit.ts";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

describe("test -> ruined-keep pack-id alias (#957)", () => {
  it("resolves test to ruined-keep only when test is absent and ruined-keep is loaded", () => {
    expect(resolvePackId("test", new Set(["test", "dracula"]))).toBe("test");
    expect(resolvePackId("test", new Set(["ruined-keep", "dracula"]))).toBe("ruined-keep");
    expect(resolvePackId("dracula", new Set(["ruined-keep", "dracula"]))).toBe("dracula");
    expect(resolvePackId("unknown", new Set(["ruined-keep"]))).toBe("unknown");
  });

  it("resumes an existing test-pack save cleanly when ruined-keep is loaded", async () => {
    const dir = mkdtempSync(join(tmpdir(), "bloodtower-alias-resume-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));

    // 1. Start and save a game under the legacy `test` pack id (fixture default).
    const testCatalog = loadStoryCatalog(FIXTURE_PACKS_DIR);
    expect(testCatalog.issues).toEqual([]);
    const opened = openDatabase(join(dir, "session.sqlite"));
    cleanups.push(() => opened.close());
    createSessionStore(opened.db).saveRoster({
      sessionId: "session-1",
      packId: "test",
      packVersion: "0.1.0",
      startedWall: "2026-12-10T00:00:00.000Z",
      joinCode: "000000",
      devices: [],
      holdings: [],
    });
    const log = createHostLogger({ dataDir: dir, mirror: false });
    const store = createEventStore(opened.db);
    const first = createCoreSession({
      sessionId: "session-1",
      seed: "alias-resume-seed",
      stories: testCatalog.stories,
      playContent: testCatalog.defaultPlay as NonNullable<typeof testCatalog.defaultPlay>,
      packVersion: "0.1.0",
      store,
      tower: bloodtowerTowerFromMock(createMockTower({ log })),
      clock: stepClock(),
      log,
      onChange: () => {},
      graceMs: 1,
      waitTimer: movesAtOnce(),
    });
    await first.whenIdle();
    const joined = first.join({ joinCode: "000000", formFactor: "ipad" });
    if (!joined.ok) throw new Error("join refused");
    const act = async (
      session: ReturnType<typeof createCoreSession>,
      who: string,
      promptId: string,
      actionId: string,
      args: Record<string, unknown> = {},
    ) => {
      session.act(who, promptId, actionId, args);
      await session.whenIdle();
    };
    await act(first, joined.deviceId, "base-board-done", "board-set-up");
    await act(first, joined.deviceId, "play-without-tower", "play-without-tower");
    await act(first, joined.deviceId, "continue-pick-story-test", "continue");
    await act(first, joined.deviceId, "set-setting", "set", {
      settingId: "hints",
      optionId: "off",
    });
    await act(first, joined.deviceId, "continue-game-settings", "continue");
    for (const heroId of ["hero-a", "hero-b", "hero-c", "hero-d"]) {
      await act(first, joined.deviceId, "hero-hold", "take", { heroId });
    }
    await act(first, joined.deviceId, "continue-claim-heroes", "continue");
    for (const step of first.state().setupSteps) {
      if (step.id === "starting-purse") {
        await act(first, joined.deviceId, `spin-setup-${step.id}`, "spin");
      }
      await act(first, joined.deviceId, `continue-setup-${step.id}`, "continue");
    }
    await act(first, joined.deviceId, OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION);

    const autosave = store.getAutosave();
    expect(autosave?.packId).toBe("test");
    if (!autosave) throw new Error("Expected autosave row.");

    // 2. Compile the same story with its new pack-v3 id `ruined-keep` and resume the old save.
    const edited = await compileEditedFixture(({ test }) => {
      test.id = "ruined-keep";
    });
    cleanups.push(edited.remove);
    const v3Catalog = loadStoryCatalog(edited.packsDir);
    expect(v3Catalog.issues).toEqual([]);
    expect(v3Catalog.stories.some((story) => story.card.id === "ruined-keep")).toBe(true);
    expect(v3Catalog.stories.some((story) => story.card.id === "test")).toBe(false);

    const second = createCoreSession({
      sessionId: "session-1",
      seed: "alias-resume-seed",
      stories: v3Catalog.stories,
      playContent: v3Catalog.defaultPlay as NonNullable<typeof v3Catalog.defaultPlay>,
      packVersion: "0.1.0",
      store,
      tower: bloodtowerTowerFromMock(createMockTower({ log })),
      clock: stepClock(),
      log,
      onChange: () => {},
      graceMs: 1,
      waitTimer: movesAtOnce(),
    });
    await second.whenIdle();
    second.rememberAutosave({ gameId: autosave.gameId, packId: autosave.packId, day: 1 });
    expect(second.state().autosave?.packId).toBe("ruined-keep");
    expect(await second.resumeSession()).toBe(true);
    expect(second.state().focusStoryId).toBe("ruined-keep");

    const rejoined = second.join({ joinCode: "000000", formFactor: "ipad" });
    if (!rejoined.ok) throw new Error("rejoin refused");
    await enterAgain(second, (promptId, actionId, args = {}) =>
      act(second, rejoined.deviceId, promptId, actionId, args),
    );
    await act(second, rejoined.deviceId, "continue-saved-game", "continue");
    expect(second.state().boundStoryId).toBe("ruined-keep");
    expect(second.state().chosenStoryId).toBe("ruined-keep");
    expect(second.state().play).not.toBeNull();

    // 3. Legacy `/packs/test/...` media route resolves to `ruined-keep`.
    let status = 0;
    let body = "";
    const handled = await tryServePackMedia(
      () => v3Catalog.packs,
      { method: "GET", url: "/packs/test/manifest.json" } as IncomingMessage,
      {
        setHeader: () => {},
        writeHead: (code: number) => {
          status = code;
        },
        end: (chunk?: string) => {
          body = chunk ?? "";
        },
      } as unknown as ServerResponse,
      log,
    );
    expect(handled).toBe(true);
    expect(status).toBe(200);
    expect((JSON.parse(body) as { id: string }).id).toBe("ruined-keep");
  });
});
