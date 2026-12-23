// Matching takes for loudness, so a comparison is about the performance and not the volume.

/**
 * How many decibels to turn each take down so that all of them play as loud as the quietest. Never
 * up: raising a take could clip it. One that cannot be measured is left out and plays as it is.
 */
export function levels(
  takes: readonly { id: string; lufs: number | undefined }[],
): Record<string, number> {
  const measured = takes.filter(
    (take): take is { id: string; lufs: number } =>
      take.lufs !== undefined && Number.isFinite(take.lufs),
  );
  if (measured.length < 2) return {};
  const quietest = Math.min(...measured.map(({ lufs }) => lufs));
  return Object.fromEntries(measured.map(({ id, lufs }) => [id, quietest - lufs]));
}

export const gainOf = (decibels: number): number => 10 ** (decibels / 20);

/** `1:04.2`, or `4.2 s` under a minute. */
export function clock(seconds: number): string {
  const at = Math.max(0, Math.floor(seconds * 10) / 10);
  const minutes = Math.floor(at / 60);
  return minutes > 0
    ? `${minutes}:${(at - minutes * 60).toFixed(1).padStart(4, "0")}`
    : `${at.toFixed(1)} s`;
}
