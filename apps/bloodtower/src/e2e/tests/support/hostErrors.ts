import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TestInfo } from "@playwright/test";
import type { SessionHost } from "../../../server/hub/host.ts";
import type { ErrorReport } from "../../../server/log/errorReport.ts";

/**
 * Pulls `GET /errors` from a host before it closes, writes the triage list next to the
 * Playwright output, and keeps a run-level JSONL so the reporter can print every error
 * the suite saw.
 */

export const errorReportsDir = (): string =>
  join(import.meta.dirname, "../../test-results/error-reports");

const runLogPath = (): string => join(errorReportsDir(), "run.jsonl");

export const fetchHostErrorReport = async (port: number): Promise<ErrorReport> => {
  const response = await fetch(`http://127.0.0.1:${port}/errors`);
  if (!response.ok) {
    throw new Error(`GET /errors answered ${response.status} on port ${port}.`);
  }
  return (await response.json()) as ErrorReport;
};

const safeName = (text: string): string =>
  text.replace(/\W+/g, "-").replace(/^-|-$/g, "").slice(0, 80);

export const recordHostErrorReport = (
  report: ErrorReport,
  label: string,
  testInfo?: TestInfo,
): void => {
  const dir = errorReportsDir();
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${safeName(label) || "host"}.json`);
  appendFileSync(
    runLogPath(),
    `${JSON.stringify({ label, test: testInfo?.title ?? null, project: testInfo?.project.name ?? null, report })}\n`,
    "utf8",
  );
  writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  if (testInfo) {
    void testInfo.attach(`host-errors-${safeName(label) || "host"}`, {
      body: report.triage,
      contentType: "text/plain",
    });
  }
};

export const collectHostErrors = async (
  host: Pick<SessionHost, "port">,
  label: string,
  testInfo?: TestInfo,
): Promise<ErrorReport> => {
  const report = await fetchHostErrorReport(host.port);
  recordHostErrorReport(report, label, testInfo);
  return report;
};

/** Collects the host's error report, then closes it. A failed collect is thrown after close. */
export const closeHostCollectingErrors = async (
  host: SessionHost,
  label: string,
  testInfo?: TestInfo,
): Promise<ErrorReport | null> => {
  let report: ErrorReport | null = null;
  let collectError: unknown;
  try {
    report = await collectHostErrors(host, label, testInfo);
  } catch (error) {
    collectError = error;
  }
  await host.close();
  if (collectError) {
    const detail = collectError instanceof Error ? collectError.message : String(collectError);
    throw new Error(
      detail.trim() === ""
        ? `Could not read the error report from host ${label}.`
        : `Could not read the error report from host ${label}: ${detail}`,
    );
  }
  return report;
};

/** Wraps `host.close` so the triage list is taken before the port goes away. */
export const watchHostErrors = (
  host: SessionHost,
  label: string,
  testInfo?: TestInfo,
): SessionHost => {
  const close = host.close.bind(host);
  let collected: Promise<void> | undefined;
  host.close = () => {
    if (!collected) {
      collected = (async () => {
        let collectError: unknown;
        try {
          await collectHostErrors(host, label, testInfo);
        } catch (error) {
          collectError = error;
        }
        await close();
        if (collectError) {
          const detail =
            collectError instanceof Error ? collectError.message : String(collectError);
          throw new Error(
            detail.trim() === ""
              ? `Could not read the error report from host ${label}.`
              : `Could not read the error report from host ${label}: ${detail}`,
          );
        }
      })();
    }
    return collected;
  };
  return host;
};
