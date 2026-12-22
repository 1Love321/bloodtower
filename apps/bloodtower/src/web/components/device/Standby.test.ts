import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { nightSaveLine, Standby } from "./Standby.tsx";

describe("the iPad's goodbye (#1189)", () => {
  it("says what was saved, and how to come back", () => {
    const markup = renderToStaticMarkup(
      createElement(Standby, {
        kind: "farewell",
        save: { status: "saved", story: "The Ruined Keep", day: 3 },
      }),
    );
    expect(markup).toContain("The Ruined Keep is saved on day 3.");
    expect(markup).toContain("open the Story board on the TV");
    expect(markup).not.toContain("<button");
  });

  it("never calls a failed save saved", () => {
    const line = nightSaveLine({ status: "failed", story: "The Ruined Keep", day: 3 });
    expect(line).toContain("did not work");
    expect(line).not.toMatch(/is saved/);
  });

  it("claims nothing when the host said nothing", () => {
    expect(nightSaveLine(undefined)).toBeNull();
  });
});
