// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MediaPreview } from "./MediaPreview.tsx";

let logged: ReturnType<typeof vi.spyOn>;
const answer = (status: number, code: string) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ error: { code, message: "why" } }, { status })),
  );
beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  answer(404, "GF_MEDIA_MISSING");
});
afterEach(() => {
  cleanup();
  logged.mockRestore();
  vi.unstubAllGlobals();
});

describe("MediaPreview", () => {
  it("shows a thumbnail served by /api/media", () => {
    const { container } = render(
      <MediaPreview media={{ type: "image", pack: "base", file: "img/sage.png" }} />,
    );
    expect(container.querySelector("img")?.getAttribute("src")).toBe(
      "/api/media?pack=base&file=img%2Fsage.png",
    );
  });

  it("shows, logs and reports an image that fails to load, with its error code", async () => {
    const onError = vi.fn();
    const { container } = render(
      <MediaPreview
        media={{ type: "image", pack: "base", file: "img/gone.png" }}
        onError={onError}
      />,
    );
    const img = container.querySelector("img");
    if (!img) throw new Error("no img");
    await act(async () => {
      fireEvent.error(img);
    });

    expect(screen.getByRole("alert").textContent).toContain("GF_MEDIA_LOAD");
    expect(container.querySelector("img")).toBeNull();
    expect(onError).toHaveBeenCalledWith({
      code: "GF_MEDIA_LOAD",
      inline: true,
      message: expect.stringContaining("base/img/gone.png"),
    });
    expect(logged).toHaveBeenCalledWith(expect.stringContaining("[GF_MEDIA_LOAD]"));
  });

  it("shows, logs and reports an audio file that fails to load, with its error code", async () => {
    const onError = vi.fn();
    const { container } = render(
      <MediaPreview
        media={{ type: "audio", pack: "ruined-keep", file: "vo/gone.ogg" }}
        onError={onError}
      />,
    );
    const audio = container.querySelector("audio");
    if (!audio) throw new Error("no audio");
    await act(async () => {
      fireEvent.error(audio);
    });

    expect(screen.getByRole("alert").textContent).toContain("GF_MEDIA_LOAD");
    expect(container.querySelector("audio")).toBeNull();
    expect(onError).toHaveBeenCalledWith({
      code: "GF_MEDIA_LOAD",
      inline: true,
      message: expect.stringContaining("ruined-keep/vo/gone.ogg"),
    });
    expect(logged).toHaveBeenCalledWith(expect.stringContaining("[GF_MEDIA_LOAD]"));
  });

  const broken = async (props: { brief?: boolean } = {}) => {
    const media = { type: "image", pack: "base", file: "img/sage.png" } as const;
    const view = render(
      <>
        <MediaPreview media={media} />
        <MediaPreview media={media} {...props} />
      </>,
    );
    await act(async () => {
      for (const img of view.container.querySelectorAll("img")) fireEvent.error(img);
    });
    return view;
  };

  it("tries every copy of the file again from one click, at a fresh address", async () => {
    const { container } = await broken();
    expect(screen.getAllByRole("alert")).toHaveLength(2);
    await act(async () => {
      fireEvent.click(screen.getAllByText("Look again")[0] as HTMLElement);
    });
    const shown = [...container.querySelectorAll("img")].map((img) => img.getAttribute("src"));
    expect(shown).toEqual(Array(2).fill("/api/media?pack=base&file=img%2Fsage.png&try=1"));
  });

  it("only names the problem where it sits inside another control", async () => {
    await broken({ brief: true });
    const brief = screen.getAllByRole("alert")[1] as HTMLElement;
    expect(brief.textContent).toBe("! Missing");
    expect(brief.querySelector("button")).toBeNull();
    expect(brief.title).toContain("GF_MEDIA_MISSING");
  });

  it("downloads a file that never came, and says when that fails", async () => {
    answer(404, "GF_MEDIA_ELSEWHERE");
    const { container } = await broken();
    answer(502, "GF_MEDIA_DOWNLOAD");
    const click = () =>
      act(async () => {
        fireEvent.click(screen.getAllByText("Download it")[0] as HTMLElement);
      });
    await click();
    expect(fetch).toHaveBeenCalledWith(
      "/api/media/download",
      expect.objectContaining({ body: JSON.stringify({ pack: "base", file: "img/sage.png" }) }),
    );
    expect(screen.getAllByRole("alert")[0]?.textContent).toContain("did not download");
    expect(screen.getAllByRole("alert")[0]?.textContent).toContain("GF_MEDIA_DOWNLOAD");
    vi.stubGlobal("fetch", async () => Response.json({ ok: true }));
    await click();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(container.querySelectorAll("img")).toHaveLength(2);
  });

  it("calls a picture damaged only when it still does not open", async () => {
    vi.stubGlobal(
      "fetch",
      async () => new Response("x", { headers: { "content-type": "image/png" } }),
    );
    vi.stubGlobal("createImageBitmap", async () => ({ close: () => {} }));
    await broken();
    expect(screen.getAllByRole("alert")[0]?.textContent).toContain("did not open");
    cleanup();
    vi.stubGlobal("createImageBitmap", async () => {
      throw new Error("bad data");
    });
    await broken();
    expect(screen.getAllByRole("alert")[0]?.textContent).toContain("is damaged");
  });

  it("shows a dash when a row has no media", () => {
    const { container } = render(<MediaPreview media={undefined} />);
    expect(container.textContent).toBe("–");
  });
});
