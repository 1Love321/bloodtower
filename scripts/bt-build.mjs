// Selection and advisor-gate helpers. The active thread supplies verified host state and performs T3 actions.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const DEFAULT_ROSTER_PATH = join(REPO_ROOT, ".agents/skills/bt-build/SKILL.md");

const VALID_RISKS = new Set(["trivial", "small", "standard", "complex", "critical"]);
const VALID_GATES = new Set(["Review A", "Advisor", "Low review"]);
const REQUIRED_POOLS = ["low", "review-a-standard", "review-a-complex", "advisor"];
const TRUSTED = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

export const ADVISOR_PLAN_COMMENT = /^bt-build: advisor plan v(\d+)\b/;
export const ADVISOR_VERDICT_COMMENT =
  /^Advisor plan \(([^)]+)\), plan v(\d+), verdict (APPROVE|REQUEST_CHANGES)\b/;

export function builder({
  session,
  scheduled = false,
  job,
  ownerSelected = false,
  guardsVerified = false,
  previous,
}) {
  const fields = ["provider", "driverKind", "model"];
  if (!fields.every((k) => typeof session?.[k] === "string" && session[k].trim()))
    throw Error("Missing active T3 selection");
  const matches = (selection) => fields.every((k) => selection?.[k] === session[k]);
  if (fields.some((k) => /codex/i.test(session[k])) && ownerSelected !== true)
    throw Error("Explicit Codex request required");
  if (scheduled && (guardsVerified !== true || !matches(job)))
    throw Error("Scheduled build needs explicit matching job and verified guards");
  if (previous && !matches(previous))
    throw Error("Resume the selected builder or obtain owner approval");
  return session;
}

/**
 * Parses the `## Reviewer roster` table in `.agents/skills/bt-build/SKILL.md`.
 * That table is the single source of truth for reviewer models.
 */
export function parseRoster(markdown) {
  const lines = String(markdown ?? "").split(/\r?\n/);
  const headingAt = lines.findIndex((line) => /^##\s+Reviewer roster\s*$/i.test(line.trim()));
  if (headingAt === -1) throw Error("Missing ## Reviewer roster section");

  const section = [];
  for (const line of lines.slice(headingAt + 1)) {
    if (/^##\s/.test(line.trim())) break;
    section.push(line);
  }
  const tableStart = section.findIndex((line) => line.trim().startsWith("|"));
  if (tableStart === -1) throw Error("Missing reviewer roster table");

  const roster = {};
  for (const line of section.slice(tableStart + 2)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("|")) break;
    const cells = trimmed
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((cell) => cell.trim());
    if (cells.length < 3) continue;
    const pool = cells[0].replaceAll("`", "").trim();
    const models = [];
    for (const match of cells[2].matchAll(/`([a-zA-Z0-9._-]+):([a-zA-Z0-9._-]+)`/g)) {
      const [, driverKind, model] = match;
      if (/wright|grok-?bot/i.test(driverKind) || /wright|grok-?bot/i.test(model)) {
        throw Error(`Forbidden Grok Bot / Wright roster entry: ${driverKind}:${model}`);
      }
      models.push({ driverKind, model });
    }
    if (pool) roster[pool] = models;
  }

  for (const pool of REQUIRED_POOLS) {
    if (!Array.isArray(roster[pool]) || roster[pool].length === 0) {
      throw Error(`Reviewer roster missing pool: ${pool}`);
    }
  }
  return roster;
}

export function loadRoster(rosterPath = DEFAULT_ROSTER_PATH) {
  return parseRoster(readFileSync(rosterPath, "utf8"));
}

const poolFor = (risk, gate) => {
  if (!VALID_RISKS.has(risk)) throw Error("Unknown review risk");
  if (risk === "trivial" && !gate) return null;
  if (!VALID_GATES.has(gate)) throw Error("Unknown review gate");
  if (gate === "Advisor") return "advisor";
  if (risk === "trivial") return null;
  if (gate === "Low review") return "low";
  return ["complex", "critical"].includes(risk) ? "review-a-complex" : "review-a-standard";
};

const normalizeAuthor = (author, providers) => {
  if (!author) return { driverKind: null, providerInstanceId: null, model: null };
  if (typeof author === "object") {
    const providerInstanceId = author.providerInstanceId ?? author.provider ?? null;
    const driverKind =
      author.driverKind ??
      providers.find((p) => p?.providerInstanceId === providerInstanceId)?.driverKind ??
      null;
    return { driverKind, providerInstanceId, model: author.model ?? null };
  }
  const matched = providers.find((p) => p?.providerInstanceId === author);
  return {
    driverKind: matched?.driverKind ?? author,
    providerInstanceId: matched ? author : null,
    model: null,
  };
};

// Return roster candidates in order. Never return Wright/Grok Bot or unlisted models.
// Skip the author's provider when another provider is available; same provider (fresh session)
// is returned only when usage limits / availability leave no other choice.
export function reviewers({
  risk,
  gate,
  author,
  providers = [],
  unavailable = [],
  used = [],
  roster,
}) {
  const poolName = poolFor(risk, gate);
  if (!poolName) return [];
  const table = roster ?? loadRoster();
  const entries = table[poolName] ?? [];

  const candidates = [];
  for (const target of entries) {
    const hosts = providers.filter(
      (p) =>
        p?.driverKind === target.driverKind &&
        typeof p.providerInstanceId === "string" &&
        p.providerInstanceId.trim() &&
        Array.isArray(p.models) &&
        p.canRunChildTask === true &&
        p.models.some((m) => m?.id === target.model),
    );
    for (const host of hosts) {
      candidates.push({
        driverKind: target.driverKind,
        model: target.model,
        providerInstanceId: host.providerInstanceId,
      });
    }
  }

  const unavail = new Set(unavailable);
  const isUnavailable = (t) =>
    unavail.has(t.providerInstanceId) ||
    unavail.has(t.driverKind) ||
    unavail.has(`${t.providerInstanceId}:${t.model}`) ||
    unavail.has(`${t.driverKind}:${t.model}`);
  const available = candidates.filter((t) => !isUnavailable(t));
  if (available.length === 0) return [];

  const auth = normalizeAuthor(author, providers);
  const sameAuthorProvider = (t) =>
    Boolean(
      (auth.driverKind && t.driverKind === auth.driverKind) ||
        (auth.providerInstanceId && t.providerInstanceId === auth.providerInstanceId),
    );
  const sameExactAuthor = (t) =>
    sameAuthorProvider(t) &&
    (!auth.model || t.model === auth.model) &&
    (!auth.providerInstanceId || t.providerInstanceId === auth.providerInstanceId);

  const usedSet = new Set(used);
  const usedDrivers = new Set(
    providers.filter((p) => usedSet.has(p?.providerInstanceId)).map((p) => p.driverKind),
  );
  for (const entry of usedSet) {
    if (providers.some((p) => p?.driverKind === entry)) usedDrivers.add(entry);
  }
  const isUsedInstance = (t) =>
    usedSet.has(t.providerInstanceId) || usedSet.has(`${t.providerInstanceId}:${t.model}`);
  const isUsedDriver = (t) => usedDrivers.has(t.driverKind);

  const otherProviders = available.filter((t) => !sameAuthorProvider(t));
  if (otherProviders.length > 0) {
    const rank = (t) => {
      if (!isUsedDriver(t) && !isUsedInstance(t)) return 0;
      if (!isUsedInstance(t)) return 1;
      return 2;
    };
    return otherProviders
      .map((item, index) => ({ item, index }))
      .sort((a, b) => rank(a.item) - rank(b.item) || a.index - b.index)
      .map(({ item }) => item);
  }

  // Same provider, different session, only when usage limits leave no other choice.
  const sameProvider = available.filter(sameAuthorProvider);
  const rankFallback = (t) => {
    const usedPenalty = isUsedInstance(t) ? 2 : 0;
    const exactPenalty = sameExactAuthor(t) ? 1 : 0;
    return usedPenalty + exactPenalty;
  };
  return sameProvider
    .map((item, index) => ({ item, index }))
    .sort((a, b) => rankFallback(a.item) - rankFallback(b.item) || a.index - b.index)
    .map(({ item }) => item);
}

const CRITICAL_TOUCH =
  /^(?:AGENTS\.md$|scripts\/(?:merge-policy|check-for-bob)(?:\.test)?\.mjs$|scripts\/bt-build\.mjs$|apps\/[^/]+\/intent\/|\.(?:claude|codex)\/|\.agents\/hooks\/|\.github\/workflows\/|forgekit\.yml$)|(?:^|\/)(?:packages\/tower|apps\/tower-poc|tower|protocols)\b|(^|[./_-])(security|auth|permissions?|guards?|gates?|schema|migrat|protocol)([./_-]|$)|\.sql$/i;
const COMPLEX_TOUCH =
  /persist|sqlite|database|storage|concurren|mutex|transaction|reconnect|\/db\//i;

/**
 * Checks whether an issue/group needs the pre-coding Advisor plan gate and whether
 * coding may start based on trusted issue comments.
 */
export function advisorGate({
  flag = false,
  risk,
  labels = [],
  touches = [],
  title = "",
  comments = [],
} = {}) {
  const labelSet = new Set(labels);
  const paths = (touches ?? []).map((p) => String(p).replaceAll("`", "").trim()).filter(Boolean);
  const inferredCritical =
    risk === "critical" ||
    labelSet.has("risk:critical") ||
    /\bgate\b/i.test(title) ||
    paths.some((p) => CRITICAL_TOUCH.test(p));
  const inferredComplex =
    risk === "complex" || labelSet.has("risk:complex") || paths.some((p) => COMPLEX_TOUCH.test(p));
  const required =
    flag === true ||
    inferredCritical ||
    inferredComplex ||
    labelSet.has("advisor") ||
    labelSet.has("review:advisor");

  let latestPlanVersion = null;
  const verdictsByVersion = new Map();
  for (const comment of comments ?? []) {
    if (!TRUSTED.has(comment?.authorAssociation)) continue;
    const first = String(comment?.body ?? "")
      .trim()
      .split(/\r?\n/, 1)[0]
      .trim();
    const planMatch = ADVISOR_PLAN_COMMENT.exec(first);
    if (planMatch) {
      const version = Number(planMatch[1]);
      if (latestPlanVersion === null || version >= latestPlanVersion) {
        latestPlanVersion = version;
      }
      continue;
    }
    const verdictMatch = ADVISOR_VERDICT_COMMENT.exec(first);
    if (verdictMatch) {
      const version = Number(verdictMatch[2]);
      verdictsByVersion.set(version, {
        who: verdictMatch[1].trim(),
        version,
        verdict: verdictMatch[3],
      });
    }
  }

  const latestVerdict =
    latestPlanVersion !== null ? (verdictsByVersion.get(latestPlanVersion) ?? null) : null;

  if (!required) {
    return {
      required: false,
      canCode: true,
      status: "not-required",
      latestPlanVersion,
      approvedVersion: latestVerdict?.verdict === "APPROVE" ? latestPlanVersion : null,
      advisor: latestVerdict?.who ?? null,
      verdict: latestVerdict?.verdict ?? null,
    };
  }
  if (latestPlanVersion === null) {
    return {
      required: true,
      canCode: false,
      status: "needs-plan",
      latestPlanVersion: null,
      approvedVersion: null,
      advisor: null,
      verdict: null,
    };
  }
  if (!latestVerdict) {
    return {
      required: true,
      canCode: false,
      status: "awaiting-approval",
      latestPlanVersion,
      approvedVersion: null,
      advisor: null,
      verdict: null,
    };
  }
  if (latestVerdict.verdict === "APPROVE") {
    return {
      required: true,
      canCode: true,
      status: "approved",
      latestPlanVersion,
      approvedVersion: latestPlanVersion,
      advisor: latestVerdict.who,
      verdict: "APPROVE",
    };
  }
  return {
    required: true,
    canCode: false,
    status: "changes-requested",
    latestPlanVersion,
    approvedVersion: null,
    advisor: latestVerdict.who,
    verdict: "REQUEST_CHANGES",
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2];
  if (!["builder", "reviewers", "advisor-gate"].includes(mode)) {
    throw Error("Expected builder, reviewers, or advisor-gate");
  }
  const input = JSON.parse(readFileSync(0, "utf8"));
  const out =
    mode === "reviewers"
      ? reviewers(input)
      : mode === "advisor-gate"
        ? advisorGate(input)
        : builder(input);
  console.log(JSON.stringify(out));
}
