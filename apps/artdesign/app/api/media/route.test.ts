import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { makeTestPacks, type TestPacks } from "../../../lib/server/test-packs.ts";
import { GET } from "./route.ts";

let packs: TestPacks;
beforeEach(() => {
  packs = makeTestPacks();
  vi.stubEnv("ARTDESIGN_PACKS_ROOT", packs.config.packsRoot);
  vi.stubEnv("ARTDESIGN_BASE_DIR", "");
  packs.write("src/bloodtower-pack-base/assets/voice.m4a", "abcdef");
});
afterEach(() => {
  vi.unstubAllEnvs();
  packs.cleanup();
});

for (const [range, status, contentRange, body] of [
  ["bytes=0-1", 206, "bytes 0-1/6", "ab"],
  ["bytes=3-", 206, "bytes 3-5/6", "def"],
  ["bytes=-2", 206, "bytes 4-5/6", "ef"],
  ["bytes=4-99", 206, "bytes 4-5/6", "ef"],
  ["bytes=6-", 416, "bytes */6", ""],
  ["bytes=-0", 416, "bytes */6", ""],
  ["bytes=1-2,4-5", 200, null, "abcdef"],
  ["", 200, null, "abcdef"],
] as const) {
  it.fails(`serves media for range ${range || "absent"}`, async () => {
    const response = await GET(
      new Request("http://localhost/api/media?pack=base&file=assets/voice.m4a", {
        headers: range ? { range } : {},
      }),
    );
    expect(response.status).toBe(status);
    expect(response.headers.get("content-range")).toBe(contentRange);
    expect(response.headers.get("accept-ranges")).toBe("bytes");
    expect(response.headers.get("content-length")).toBe(String(body.length));
    expect(response.headers.get("content-type")).toBe("audio/mp4");
    expect(await response.text()).toBe(body);
  });
}
