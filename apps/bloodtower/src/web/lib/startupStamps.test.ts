import { viewScreenSchema } from "bloodtower-protocols";
import { describe, expect, it } from "vitest";
import { STARTUP_VISUAL_STATES } from "../components/board/StartupBoard.tsx";
import { DEVICE_VISUAL_STATES } from "../components/device/CoreDeviceScreen.tsx";
import { JOIN_VISUAL_STATES } from "../components/device/JoinScreen.tsx";
import { TITLE_VISUAL_STATES } from "../components/title/TitleScreen.tsx";

/**
 * #1101: playtest notes are filed by screen ID, so every screen reached before play has a stamp
 * with a readable variant. The host projects one `view.screen` per step; the TV (StartupBoard) and
 * the iPad (CoreDeviceScreen) each stamp that value as the variant. A new screen added to
 * `viewScreenSchema` without a variant fails here, instead of the TV falling back to the plain
 * line variant (the iPad would be a type error).
 */
describe("screen ID stamps on the screens reached before play", () => {
  const viewScreens: readonly string[] = viewScreenSchema.options;

  it("the iPad stamps every view screen", () => {
    const stamped: readonly string[] = DEVICE_VISUAL_STATES;
    expect(viewScreens.filter((screen) => !stamped.includes(screen))).toEqual([]);
  });

  it("the TV stamps every view screen, or hands it to the play shell", () => {
    const stamped: readonly string[] = STARTUP_VISUAL_STATES;
    // CoreStoryBoard (play and pause) and the scenes inside it stamp themselves.
    const playShell = ["play", "pause"];
    expect(
      viewScreens.filter((screen) => !playShell.includes(screen) && !stamped.includes(screen)),
    ).toEqual([]);
  });

  it("the landing page and the join page have variants", () => {
    expect(TITLE_VISUAL_STATES).toContain("landing");
    expect(JOIN_VISUAL_STATES).toContain("enter");
  });
});
