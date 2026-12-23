import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import type { HostLogger, LogEntry, LogLevel } from "./hostLog.ts";

/**
 * Tester-facing error report (decision 0003, D50). `GET /errors` is loopback-only.
 * The body is every warn and error this host stored, grouped by code so a fix can start
 * from the list. `?format=text` is the same list as plain text. `?since=` keeps lines at
 * or after that ISO time.
 */

export const ERROR_REPORT_PATH = "/errors";

/** Printed when the host starts, so a tester does not have to remember the capture commands. */
export const errorCaptureStartupNote = (port: number, dataDir: string): string[] => [
  "Capture issues on this Mac (this list is loopback-only):",
  `  After play, open http://127.0.0.1:${port}/errors?format=text`,
  `  Or run: curl -s 'http://127.0.0.1:${port}/errors?format=text'`,
  `  JSON list: http://127.0.0.1:${port}/errors`,
  `  Daily JSON lines: ${join(dataDir, "logs")}`,
];

const TRIAGE_LEVELS = new Set<LogLevel>(["warn", "error"]);

export interface ErrorGroup {
  code: string;
  level: LogLevel;
  count: number;
  sources: string[];
  devices: string[];
  screens: string[];
  first: string;
  last: string;
  messages: string[];
}

export interface ErrorReport {
  generatedAt: string;
  session: string | null;
  since: string | null;
  errorCount: number;
  warnCount: number;
  count: number;
  groups: ErrorGroup[];
  entries: LogEntry[];
  triage: string;
}

export const isErrorReportPath = (pathname: string | undefined): boolean =>
  pathname === ERROR_REPORT_PATH;

export const isLoopbackAddress = (address: string | undefined): boolean => {
  if (!address) return false;
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
};

const unique = (values: Array<string | null>): string[] => {
  const seen = new Set<string>();
  for (const value of values) {
    if (value) seen.add(value);
  }
  return [...seen];
};

export const triageEntries = (entries: readonly LogEntry[], since?: string | null): LogEntry[] => {
  const start = since?.trim() ? Date.parse(since) : Number.NaN;
  return entries.filter((entry) => {
    if (!TRIAGE_LEVELS.has(entry.level)) return false;
    if (Number.isNaN(start)) return true;
    const at = Date.parse(entry.time);
    return !Number.isNaN(at) && at >= start;
  });
};

export const groupErrors = (entries: readonly LogEntry[]): ErrorGroup[] => {
  const groups = new Map<string, ErrorGroup>();
  for (const entry of entries) {
    const key = `${entry.level}:${entry.code}`;
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, {
        code: entry.code,
        level: entry.level,
        count: 1,
        sources: unique([entry.source]),
        devices: unique([entry.device]),
        screens: unique([entry.screen]),
        first: entry.time,
        last: entry.time,
        messages: [entry.message],
      });
      continue;
    }
    existing.count += 1;
    existing.last = entry.time;
    if (!existing.sources.includes(entry.source)) existing.sources.push(entry.source);
    if (entry.device && !existing.devices.includes(entry.device))
      existing.devices.push(entry.device);
    if (entry.screen && !existing.screens.includes(entry.screen))
      existing.screens.push(entry.screen);
    if (!existing.messages.includes(entry.message)) existing.messages.push(entry.message);
  }
  return [...groups.values()].sort((a, b) => {
    if (a.level !== b.level) return a.level === "error" ? -1 : 1;
    if (b.count !== a.count) return b.count - a.count;
    return a.code.localeCompare(b.code);
  });
};

const dash = (values: readonly string[]): string => (values.length === 0 ? "—" : values.join(", "));

export const formatTriageText = (report: Omit<ErrorReport, "triage">): string => {
  const lines = [
    "Bloodtower error report",
    `generated: ${report.generatedAt}`,
    `session: ${report.session ?? "—"}`,
    `since: ${report.since ?? "host start"}`,
    `errors: ${report.errorCount}  warnings: ${report.warnCount}  total: ${report.count}`,
    "",
  ];
  if (report.groups.length === 0) {
    lines.push("No warnings or errors.");
    return `${lines.join("\n")}\n`;
  }
  lines.push("Groups (fix these first):", "");
  for (const group of report.groups) {
    lines.push(
      `## ${group.code}  ${group.level}  ×${group.count}`,
      `source: ${dash(group.sources)}`,
      `device: ${dash(group.devices)}`,
      `screen: ${dash(group.screens)}`,
      `first: ${group.first}`,
      `last: ${group.last}`,
    );
    for (const message of group.messages) {
      lines.push(`- ${message.replaceAll("\n", " / ")}`);
    }
    lines.push("");
  }
  lines.push("Entries:", "");
  for (const entry of report.entries) {
    lines.push(JSON.stringify(entry));
  }
  return `${lines.join("\n")}\n`;
};

export const buildErrorReport = (
  logger: HostLogger,
  options?: { since?: string | null; now?: () => Date },
): ErrorReport => {
  const since = options?.since?.trim() ? options.since.trim() : null;
  const entries = triageEntries(logger.entries(), since);
  const groups = groupErrors(entries);
  const errorCount = entries.filter((entry) => entry.level === "error").length;
  const warnCount = entries.filter((entry) => entry.level === "warn").length;
  const base = {
    generatedAt: (options?.now ?? (() => new Date()))().toISOString(),
    session: logger.session(),
    since,
    errorCount,
    warnCount,
    count: entries.length,
    groups,
    entries,
  };
  return { ...base, triage: formatTriageText(base) };
};

const queryOf = (url: string | undefined): URLSearchParams => {
  try {
    return new URL(url ?? "/", "http://localhost").searchParams;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(detail.trim() === "" ? "The error report URL could not be read." : detail);
  }
};

const send = (res: ServerResponse, status: number, type: string, body: string, head: boolean) => {
  res.writeHead(status, { "content-type": type });
  res.end(head ? undefined : body);
};

/**
 * `GET /errors` returns the triage report. Loopback only: iPads never need this list.
 * A non-loopback request is 403 and logged. The host stamps nothing from the query except
 * `since` and `format`.
 */
export const handleErrorReport = (
  req: IncomingMessage,
  res: ServerResponse,
  logger: HostLogger,
): void => {
  const head = req.method === "HEAD";
  if (req.method !== "GET" && !head) {
    res.setHeader("allow", "GET, HEAD");
    send(res, 405, "text/plain; charset=utf-8", "Method not allowed.\n", false);
    return;
  }
  if (!isLoopbackAddress(req.socket.remoteAddress)) {
    logger.warn("errors-refused", "The error report is only served on this Mac.");
    send(
      res,
      403,
      "text/plain; charset=utf-8",
      "The error report is only served on this Mac.\n",
      head,
    );
    return;
  }
  let params: URLSearchParams;
  try {
    params = queryOf(req.url);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error("errors-report", message);
    send(res, 400, "text/plain; charset=utf-8", "The error report URL could not be read.\n", head);
    return;
  }
  const since = params.get("since");
  if (since && Number.isNaN(Date.parse(since))) {
    logger.error("errors-report", `Error report refused since=${since}.`);
    send(res, 400, "text/plain; charset=utf-8", "since must be an ISO time.\n", head);
    return;
  }
  const report = buildErrorReport(logger, { since });
  const format = params.get("format");
  if (format === "text") {
    send(res, 200, "text/plain; charset=utf-8", report.triage, head);
    return;
  }
  if (format && format !== "json") {
    logger.error("errors-report", `Error report refused format=${format}.`);
    send(res, 400, "text/plain; charset=utf-8", "format must be json or text.\n", head);
    return;
  }
  send(res, 200, "application/json; charset=utf-8", `${JSON.stringify(report)}\n`, head);
};
