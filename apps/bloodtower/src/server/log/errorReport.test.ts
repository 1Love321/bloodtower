import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildErrorReport,
  errorCaptureStartupNote,
  formatTriageText,
  groupErrors,
  handleErrorReport,
  isLoopbackAddress,
  triageEntries,
} from "./errorReport.ts";
import { createHostLogger, type HostLogger } from "./hostLog.ts";

const dirs: string[] = [];
const servers: Array<{ close: () => Promise<void> }> = [];

afterEach(async () => {
  for (const server of servers) await server.close();
  servers.length = 0;
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  dirs.length = 0;
});

const makeLog = (): HostLogger => {
  const dir = mkdtempSync(join(tmpdir(), "bloodtower-errors-"));
  dirs.push(dir);
  return createHostLogger({
    dataDir: dir,
    mirror: false,
    now: () => new Date("2026-12-23T12:00:00.000Z"),
  });
};

const listen = async (log: HostLogger) => {
  const server = createServer((req, res) => {
    handleErrorReport(req, res, log);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("port");
  servers.push({
    close: () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  });
  return `http://127.0.0.1:${address.port}`;
};

describe("error report", () => {
  it("keeps warn and error lines and groups them by code", () => {
    const log = makeLog();
    log.info("host-start", "listening");
    log.error("tower-command-failed", "Sound failed.");
    log.error("tower-command-failed", "Sound failed.");
    log.warn("save-skipped", "old save");
    log.error("page-error", "Shown on a device.", { source: "device", device: "ipad-1" });

    const report = buildErrorReport(log, { now: () => new Date("2026-12-23T12:01:00.000Z") });
    expect(report.errorCount).toBe(3);
    expect(report.warnCount).toBe(1);
    expect(report.groups.map((group) => group.code)).toEqual([
      "tower-command-failed",
      "page-error",
      "save-skipped",
    ]);
    expect(report.groups[0]?.count).toBe(2);
    expect(report.triage).toContain("## tower-command-failed  error  ×2");
    expect(report.triage).toContain("Sound failed.");
    expect(triageEntries(log.entries()).every((entry) => entry.level !== "info")).toBe(true);
    expect(groupErrors(report.entries)).toHaveLength(3);
    expect(formatTriageText(report)).toContain("errors: 3  warnings: 1  total: 4");
  });

  it("serves JSON and text on loopback and refuses other methods", async () => {
    const log = makeLog();
    log.setSession("session-1");
    log.error("window-error", "boom");
    const base = await listen(log);

    const json = await fetch(`${base}/errors`);
    expect(json.status).toBe(200);
    const body = (await json.json()) as { count: number; session: string; triage: string };
    expect(body.count).toBe(1);
    expect(body.session).toBe("session-1");
    expect(body.triage).toContain("window-error");

    const text = await fetch(`${base}/errors?format=text`);
    expect(text.status).toBe(200);
    expect(await text.text()).toContain("Bloodtower error report");

    const post = await fetch(`${base}/errors`, { method: "POST" });
    expect(post.status).toBe(405);

    const badSince = await fetch(`${base}/errors?since=yesterday`);
    expect(badSince.status).toBe(400);
    expect(log.entries().some((entry) => entry.code === "errors-report")).toBe(true);
  });

  it("treats IPv4 and IPv6 loopback as local", () => {
    expect(isLoopbackAddress("127.0.0.1")).toBe(true);
    expect(isLoopbackAddress("::1")).toBe(true);
    expect(isLoopbackAddress("::ffff:127.0.0.1")).toBe(true);
    expect(isLoopbackAddress("10.0.0.5")).toBe(false);
    expect(isLoopbackAddress(undefined)).toBe(false);
  });

  it("prints copy-paste capture instructions for the bound port", () => {
    expect(errorCaptureStartupNote(4787, "/tmp/bloodtower-data")).toEqual([
      "Capture issues on this Mac (this list is loopback-only):",
      "  After play, open http://127.0.0.1:4787/errors?format=text",
      "  Or run: curl -s 'http://127.0.0.1:4787/errors?format=text'",
      "  JSON list: http://127.0.0.1:4787/errors",
      "  Daily JSON lines: /tmp/bloodtower-data/logs",
    ]);
  });
});
