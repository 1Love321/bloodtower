// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Audition } from "./AudioEditor.tsx";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("combines a decoder failure and play rejection, retries and clears on take change", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", async () => new Response("not a recording"));
  const notify = vi.fn();
  const play = vi
    .spyOn(HTMLMediaElement.prototype, "play")
    .mockRejectedValueOnce(new Error("unsupported"))
    .mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
  const take = (src: string) => <Audition src={src} label={src} onError={notify} />;
  const { container, rerender } = render(take("one.m4a"));
  const audio = container.querySelector("audio") as HTMLAudioElement;
  Object.defineProperty(audio, "error", { value: { code: 3 } });
  await act(async () => {
    fireEvent.click(screen.getByText("Audition"));
    fireEvent.error(audio);
  });
  expect(notify).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("alert").textContent).toContain("is damaged");
  expect(screen.getByText(/MEDIA_ERR_DECODE/)).toBeTruthy();
  expect(screen.queryByText("Audition")).toBeNull();
  await act(async () => {
    fireEvent.click(screen.getByText("Check again"));
  });
  expect(audio.getAttribute("src")).toBe("one.m4a&try=1");
  expect(play).toHaveBeenCalledTimes(2);
  fireEvent.playing(audio);
  expect(screen.queryByRole("alert")).toBeNull();
  await act(async () => {
    fireEvent.error(audio);
    fireEvent.play(audio);
    fireEvent.error(audio);
  });
  expect(notify).toHaveBeenCalledTimes(3);
  rerender(take("two.m4a"));
  expect(screen.queryByRole("alert")).toBeNull();
});

it("says that the browser refused to start a sound file that is fine", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "play").mockRejectedValue(new Error("NotAllowedError"));
  render(<Audition src="one.m4a" label="one.m4a" onError={vi.fn()} />);
  await act(async () => {
    fireEvent.click(screen.getByText("Audition"));
  });
  expect(screen.getByRole("alert").textContent).toContain("did not start this recording");
});
