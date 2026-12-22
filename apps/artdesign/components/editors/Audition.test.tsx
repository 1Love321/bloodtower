// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { Audition } from "./AudioEditor.tsx";

it("combines a decoder failure and play rejection, retries and clears on take change", async () => {
  const notify = vi.fn();
  const play = vi
    .spyOn(HTMLMediaElement.prototype, "play")
    .mockRejectedValueOnce(new Error("unsupported"))
    .mockResolvedValue(undefined);
  const load = vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
  const take = (src: string) => <Audition src={src} label={src} onError={notify} />;
  const { container, rerender } = render(take("one.m4a"));
  const audio = container.querySelector("audio") as HTMLAudioElement;
  Object.defineProperty(audio, "error", { value: { code: 3 } });
  await act(async () => {
    fireEvent.click(screen.getByText("Audition"));
    fireEvent.error(audio);
  });
  expect(notify).toHaveBeenCalledTimes(1);
  expect(screen.getByText(/MEDIA_ERR_DECODE/)).toBeTruthy();
  await act(async () => {
    fireEvent.click(screen.getByText("Retry"));
  });
  expect(load).toHaveBeenCalledOnce();
  expect(play).toHaveBeenCalledTimes(2);
  fireEvent.playing(audio);
  expect(screen.queryByText("Retry")).toBeNull();
  fireEvent.error(audio);
  fireEvent.play(audio);
  fireEvent.error(audio);
  expect(notify).toHaveBeenCalledTimes(3);
  rerender(take("two.m4a"));
  expect(screen.queryByText("Retry")).toBeNull();
  vi.restoreAllMocks();
});
