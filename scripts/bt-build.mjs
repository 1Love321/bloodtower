// Selection only. The active thread supplies verified host state and performs T3 actions.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export function builder({
  session,
  scheduled = false,
  job,
  ownerSelected = false,
  guardsVerified = false,
  previous,
}) {
  if (!session?.provider || !session.driverKind || !session.model)
    throw Error("Missing active T3 selection");
  if ((session.driverKind === "codex" || session.provider === "codex") && ownerSelected !== true)
    throw Error("Explicit Codex request required");
  if (
    scheduled &&
    (guardsVerified !== true || job?.provider !== session.provider || job?.model !== session.model)
  )
    throw Error("Scheduled build needs explicit matching job and verified guards");
  if (previous && (previous.provider !== session.provider || previous.model !== session.model))
    throw Error("Resume the selected builder or obtain owner approval");
  return session;
}

const grok = { driverKind: "cursor", model: "grok-4.7" };
const bot = { adapter: "wright" };
const opus = { driverKind: "claudeAgent", model: "claude-opus-5-5" };
const neon = { driverKind: "antigravity", model: "gemini-4-neon" };
const choices = {
  trivial: [],
  small: [grok, bot, opus, neon],
  standard: [grok, opus, neon, bot],
  complex: [opus, neon, grok, bot],
  critical: [opus, neon, grok, bot],
};

// Return candidates in order. Never claim catalog presence means spare usage.
export function reviewers({
  risk,
  gate,
  author,
  providers = [],
  wright = false,
  unavailable = [],
  used = [],
  art = false,
}) {
  const candidates = [];
  for (const target of choices[risk]) {
    if (target.adapter) {
      // The mailbox emits only Review A and cannot review Grok-authored art.
      if (wright && gate === "Review A" && !art) candidates.push(target);
      continue;
    }
    if (art && target === grok) continue;
    const hosts = providers.filter(
      (p) =>
        p.driverKind === target.driverKind &&
        p.canRunChildTask &&
        p.models.some((m) => m.id === target.model),
    );
    for (const host of hosts)
      candidates.push({ ...target, providerInstanceId: host.providerInstanceId });
  }
  const id = (t) => t.adapter ?? t.providerInstanceId;
  const same = (t) => t.driverKind === author || id(t) === author;
  const available = candidates.filter((t) => !unavailable.includes(id(t)));
  const fresh = available.filter((t) => !used.includes(id(t)));
  const pool = fresh.length ? fresh : available.filter((t) => !t.adapter);
  const tier = (t) =>
    ["critical", "complex"].includes(risk) &&
    ![opus.driverKind, neon.driverKind].includes(t.driverKind)
      ? 2
      : 0;
  return pool.sort((a, b) => tier(a) - tier(b) + Number(same(a)) - Number(same(b)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const input = JSON.parse(readFileSync(0, "utf8"));
  console.log(JSON.stringify(process.argv[2] === "reviewers" ? reviewers(input) : builder(input)));
}
