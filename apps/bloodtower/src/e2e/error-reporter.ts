import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { FullConfig, FullResult, Reporter } from "@playwright/test/reporter";
import { e2eDataDir, loadConfig } from "../server/config.ts";
import {
  type ErrorReport,
  formatTriageText,
  groupErrors,
  triageEntries,
} from "../server/log/errorReport.ts";
import type { LogEntry } from "../server/log/hostLog.ts";
import { errorReportsDir } from "./tests/support/hostErrors.ts";

/**
 * After the suite, prints every warn and error the hosts stored: the shared e2e host's
 * `GET /errors`, plus each acceptance host collected at close. Writes JSON and text a
 * fixer can paste from.
 */

interface RunRow {
  label: string;
  test: string | null;
  project: string | null;
  report: ErrorReport;
}

const readRunRows = (): RunRow[] => {
  const file = join(errorReportsDir(), "run.jsonl");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line) as RunRow);
};

const readSharedLog = (): LogEntry[] => {
  const config = loadConfig({ env: {} });
  const dir = join(e2eDataDir(config.dataDir), "logs");
  if (!existsSync(dir)) return [];
  const entries: LogEntry[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".jsonl")) continue;
    const text = readFileSync(join(dir, name), "utf8");
    for (const line of text.split("\n")) {
      if (!line.startsWith("{")) continue;
      entries.push(JSON.parse(line) as LogEntry);
    }
  }
  return entries;
};

class ErrorReporter implements Reporter {
  private baseURL = "";

  onBegin(config: FullConfig): void {
    this.baseURL = config.projects[0]?.use.baseURL ?? "";
    rmSync(errorReportsDir(), { recursive: true, force: true });
    mkdirSync(errorReportsDir(), { recursive: true });
  }

  async onEnd(_result: FullResult): Promise<void> {
    const rows = readRunRows();
    let shared: ErrorReport | null = null;
    if (this.baseURL) {
      try {
        const response = await fetch(`${this.baseURL.replace(/\/$/, "")}/errors`);
        if (!response.ok) {
          throw new Error(`GET /errors answered ${response.status}.`);
        }
        shared = (await response.json()) as ErrorReport;
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        const fallback = triageEntries(readSharedLog());
        const groups = groupErrors(fallback);
        const base = {
          generatedAt: new Date().toISOString(),
          session: null,
          since: null,
          errorCount: fallback.filter((entry) => entry.level === "error").length,
          warnCount: fallback.filter((entry) => entry.level === "warn").length,
          count: fallback.length,
          groups,
          entries: fallback,
        };
        shared = { ...base, triage: formatTriageText(base) };
        process.stderr.write(
          `error-reporter: shared host report failed (${detail.trim() === "" ? "no message" : detail}); used the log files.\n`,
        );
      }
    }

    const entries: LogEntry[] = [
      ...(shared?.entries ?? []),
      ...rows.flatMap((row) => row.report.entries),
    ];
    const groups = groupErrors(entries);
    const summary = {
      generatedAt: new Date().toISOString(),
      shared,
      hosts: rows.map((row) => ({
        label: row.label,
        test: row.test,
        project: row.project,
        errorCount: row.report.errorCount,
        warnCount: row.report.warnCount,
        groups: row.report.groups,
      })),
      errorCount: entries.filter((entry) => entry.level === "error").length,
      warnCount: entries.filter((entry) => entry.level === "warn").length,
      count: entries.length,
      groups,
      entries,
    };
    const dir = errorReportsDir();
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "triage.json"), `${JSON.stringify(summary, null, 2)}\n`);
    const text = [
      "Bloodtower e2e error triage",
      `errors: ${summary.errorCount}  warnings: ${summary.warnCount}  total: ${summary.count}`,
      "",
      shared ? `Shared host\n${shared.triage}` : "Shared host: no report.",
      "",
      ...rows.map(
        (row) =>
          `Host ${row.label}${row.test ? ` (${row.project ?? "?"} · ${row.test})` : ""}\n${row.report.triage}`,
      ),
    ].join("\n");
    writeFileSync(join(dir, "triage.txt"), text.endsWith("\n") ? text : `${text}\n`);
    process.stdout.write(`\nError triage: ${join(dir, "triage.txt")}\n`);
    if (summary.count > 0) {
      process.stdout.write(
        `${summary.errorCount} error(s) and ${summary.warnCount} warning(s) during this run. See ${join(dir, "triage.txt")}.\n`,
      );
    }
  }
}

export default ErrorReporter;
