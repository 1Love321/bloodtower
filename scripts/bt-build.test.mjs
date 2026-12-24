import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { advisorGate, builder, loadRoster, parseRoster, reviewers } from "./bt-build.mjs";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = fileURLToPath(new URL("./bt-build.mjs", import.meta.url));
const GATE_PY = join(REPO_ROOT, ".agents/skills/review/gate.py");

const FULL_PROVIDERS = [
  {
    driverKind: "claudeAgent",
    providerInstanceId: "claudeAgent",
    canRunChildTask: true,
    models: [
      { id: "claude-opus-5-6" },
      { id: "claude-sonnet-5-6" },
      { id: "claude-opus-5-5" },
      { id: "claude-sonnet-5-5" },
      { id: "claude-haiku-5-5" },
    ],
  },
  {
    driverKind: "antigravity",
    providerInstanceId: "antigravity",
    canRunChildTask: true,
    models: [{ id: "gemini-4-neon" }, { id: "gemini-helium" }, { id: "gemini-4-carbon" }],
  },
  {
    driverKind: "cursor",
    providerInstanceId: "cursor",
    canRunChildTask: true,
    models: [{ id: "grok-4.7" }, { id: "grok-4.8" }, { id: "default" }],
  },
  {
    driverKind: "codex",
    providerInstanceId: "codex",
    canRunChildTask: true,
    models: [{ id: "gpt-6.3-astra" }, { id: "gpt-6.2-sol" }],
  },
];

const keyOf = (t) => `${t.driverKind}:${t.model}`;

test("builder selection is explicit, stable and provider independent", () => {
  const session = { provider: "custom", driverKind: "other", model: "new" };
  assert.equal(builder({ session }), session);
  assert.throws(() => builder({ session, scheduled: true, guardsVerified: true }));
  assert.throws(() => builder({ session, scheduled: true, job: session }));
  assert.equal(builder({ session, scheduled: true, job: session, guardsVerified: true }), session);
  assert.throws(() => builder({ session, previous: { ...session, model: "old" } }));
  const codex = { ...session, driverKind: "codex" };
  assert.throws(() => builder({ session: codex }));
  assert.throws(() => builder({ session: codex, ownerSelected: "false" }));
  assert.equal(builder({ session: codex, ownerSelected: true }), codex);
});

test("Codex aliases require consent and the driver is pinned on resume and schedule", () => {
  const session = { provider: "codex-anvil", driverKind: "codexAgent", model: "gpt-5.3-codex" };
  assert.throws(() => builder({ session }), /Codex/);
  const other = { ...session, driverKind: "other" };
  assert.throws(() => builder({ session, ownerSelected: true, previous: other }), /Resume/);
  assert.throws(
    () =>
      builder({ session, ownerSelected: true, scheduled: true, job: other, guardsVerified: true }),
    /Scheduled/,
  );
});

test("loadRoster reads the bt-build SKILL.md roster table as the single reviewer model list", () => {
  const roster = loadRoster();
  assert.deepEqual(roster.low.map(keyOf), [
    "claudeAgent:claude-sonnet-5-6",
    "antigravity:gemini-4-neon",
    "antigravity:gemini-helium",
    "cursor:grok-4.7",
  ]);
  assert.deepEqual(roster["review-a-standard"].map(keyOf), [
    "claudeAgent:claude-sonnet-5-6",
    "antigravity:gemini-4-neon",
    "antigravity:gemini-helium",
    "cursor:grok-4.7",
  ]);
  assert.deepEqual(roster["review-a-complex"].map(keyOf), [
    "claudeAgent:claude-opus-5-6",
    "antigravity:gemini-4-neon",
    "claudeAgent:claude-sonnet-5-6",
    "cursor:grok-4.7",
  ]);
  assert.deepEqual(roster.advisor.map(keyOf), [
    "claudeAgent:claude-opus-5-6",
    "codex:gpt-6.3-astra",
  ]);
  assert.throws(() => parseRoster("# No roster here\n"), /Reviewer roster/);
  assert.throws(
    () =>
      parseRoster(
        [
          "## Reviewer roster",
          "| Pool | Gate | Models |",
          "| --- | --- | --- |",
          "| `low` | Low | Wright (`wright:grok-bot`) |",
        ].join("\n"),
      ),
    /Forbidden/,
  );
});

test("reviewers returns only roster models for each pool and never Wright or Grok Bot", () => {
  assert.deepEqual(
    reviewers({
      risk: "small",
      gate: "Low review",
      providers: FULL_PROVIDERS,
      wright: true,
    }).map(keyOf),
    [
      "claudeAgent:claude-sonnet-5-6",
      "antigravity:gemini-4-neon",
      "antigravity:gemini-helium",
      "cursor:grok-4.7",
    ],
  );
  assert.deepEqual(
    reviewers({
      risk: "standard",
      gate: "Review A",
      providers: FULL_PROVIDERS,
      wright: true,
    }).map(keyOf),
    [
      "claudeAgent:claude-sonnet-5-6",
      "antigravity:gemini-4-neon",
      "antigravity:gemini-helium",
      "cursor:grok-4.7",
    ],
  );
  assert.deepEqual(
    reviewers({
      risk: "complex",
      gate: "Review A",
      providers: FULL_PROVIDERS,
      wright: true,
    }).map(keyOf),
    [
      "claudeAgent:claude-opus-5-6",
      "antigravity:gemini-4-neon",
      "claudeAgent:claude-sonnet-5-6",
      "cursor:grok-4.7",
    ],
  );
  assert.deepEqual(
    reviewers({
      risk: "critical",
      gate: "Advisor",
      providers: FULL_PROVIDERS,
      wright: true,
    }).map(keyOf),
    ["claudeAgent:claude-opus-5-6", "codex:gpt-6.3-astra"],
  );
  // --advisor can run on small/standard issues too.
  assert.deepEqual(
    reviewers({
      risk: "standard",
      gate: "Advisor",
      providers: FULL_PROVIDERS,
    }).map(keyOf),
    ["claudeAgent:claude-opus-5-6", "codex:gpt-6.3-astra"],
  );
  assert.deepEqual(reviewers({ risk: "trivial", providers: FULL_PROVIDERS }), []);
  assert.deepEqual(reviewers({ risk: "trivial", gate: "Review A", providers: FULL_PROVIDERS }), []);
  // Unlisted models (Opus 5.5, Sonnet 5.5, Haiku 5.5, Grok 4.8, Sol) are never returned.
  const unlistedOnly = [
    {
      driverKind: "claudeAgent",
      providerInstanceId: "claudeAgent",
      canRunChildTask: true,
      models: [{ id: "claude-opus-5-5" }, { id: "claude-sonnet-5-5" }, { id: "claude-haiku-5-5" }],
    },
    {
      driverKind: "cursor",
      providerInstanceId: "cursor",
      canRunChildTask: true,
      models: [{ id: "grok-4.8" }],
    },
    {
      driverKind: "codex",
      providerInstanceId: "codex",
      canRunChildTask: true,
      models: [{ id: "gpt-6.2-sol" }],
    },
  ];
  assert.deepEqual(
    reviewers({ risk: "complex", gate: "Review A", providers: unlistedOnly, wright: true }),
    [],
  );
  assert.deepEqual(reviewers({ risk: "complex", gate: "Advisor", providers: unlistedOnly }), []);
  assert.throws(
    () => reviewers({ risk: "complex", gate: "Review B", providers: FULL_PROVIDERS }),
    /gate/,
  );
  assert.throws(
    () => reviewers({ risk: "bogus", gate: "Review A", providers: FULL_PROVIDERS }),
    /risk/,
  );
});

test("author exclusion prefers different providers and falls back to same provider only when exhausted", () => {
  // Author is Claude: Advisor returns only Codex Astra while Astra is available.
  assert.deepEqual(
    reviewers({
      risk: "complex",
      gate: "Advisor",
      author: "claudeAgent",
      providers: FULL_PROVIDERS,
    }).map(keyOf),
    ["codex:gpt-6.3-astra"],
  );
  // When Codex is unavailable (usage limits), Advisor falls back to a fresh Claude Opus 5.6 session.
  assert.deepEqual(
    reviewers({
      risk: "complex",
      gate: "Advisor",
      author: "claudeAgent",
      unavailable: ["codex"],
      providers: FULL_PROVIDERS,
    }).map(keyOf),
    ["claudeAgent:claude-opus-5-6"],
  );
  // Author is Antigravity: Review A (standard) excludes Gemini Neon & Helium while Claude/Grok exist.
  assert.deepEqual(
    reviewers({
      risk: "standard",
      gate: "Review A",
      author: { driverKind: "antigravity", model: "gemini-4-neon" },
      providers: FULL_PROVIDERS,
    }).map(keyOf),
    ["claudeAgent:claude-sonnet-5-6", "cursor:grok-4.7"],
  );
  // When all other providers are unavailable, same-provider fallback prefers a different model first.
  assert.deepEqual(
    reviewers({
      risk: "standard",
      gate: "Review A",
      author: { driverKind: "antigravity", model: "gemini-4-neon" },
      unavailable: ["claudeAgent", "cursor"],
      providers: FULL_PROVIDERS,
    }).map(keyOf),
    ["antigravity:gemini-helium", "antigravity:gemini-4-neon"],
  );
  // When all candidates in the pool are unavailable, returns empty (park the gate).
  assert.deepEqual(
    reviewers({
      risk: "complex",
      gate: "Advisor",
      author: "claudeAgent",
      unavailable: ["codex", "claudeAgent"],
      providers: FULL_PROVIDERS,
    }),
    [],
  );
});

test("distinct providers beat another instance of a reviewer already used on the PR", () => {
  // Author is Antigravity, Advisor is Claude Opus 5.6 -> Review A (complex) prefers Grok 4.7 first.
  assert.deepEqual(
    reviewers({
      risk: "complex",
      gate: "Review A",
      author: "antigravity",
      used: ["claudeAgent"],
      providers: FULL_PROVIDERS,
    }).map(keyOf),
    ["cursor:grok-4.7", "claudeAgent:claude-opus-5-6", "claudeAgent:claude-sonnet-5-6"],
  );

  // Two instances of the same provider: unused instance beats used instance when no other provider remains.
  const host = {
    driverKind: "claudeAgent",
    canRunChildTask: true,
    models: [{ id: "claude-opus-5-6" }],
  };
  const providers = ["one", "two"].map((providerInstanceId) => ({ ...host, providerInstanceId }));
  const request = {
    risk: "critical",
    gate: "Advisor",
    providers,
    author: "claudeAgent",
    used: ["one"],
  };
  assert.equal(reviewers(request)[0].providerInstanceId, "two");
  assert.equal(reviewers({ ...request, unavailable: ["two"] })[0].providerInstanceId, "one");
});

test("advisorGate blocks coding until the latest plan version has a trusted Advisor APPROVE", () => {
  const trusted = (body) => ({ body, authorAssociation: "OWNER" });
  const untrusted = (body) => ({ body, authorAssociation: "NONE" });

  // Routine small/standard issue without --advisor does not need the pre-coding gate.
  assert.equal(
    advisorGate({
      labels: ["kind:code"],
      touches: ["apps/bloodtower/src/web/Button.tsx"],
      comments: [],
    }).canCode,
    true,
  );

  // --advisor requires a plan and approval even on a small issue.
  const flagged = advisorGate({
    flag: true,
    labels: ["kind:code"],
    touches: ["apps/bloodtower/src/web/Button.tsx"],
    comments: [],
  });
  assert.equal(flagged.required, true);
  assert.equal(flagged.canCode, false);
  assert.equal(flagged.status, "needs-plan");

  // Complex/critical by label or touches also requires the gate.
  assert.equal(advisorGate({ labels: ["kind:code", "risk:complex"] }).canCode, false);
  assert.equal(advisorGate({ labels: ["kind:code", "risk:critical"] }).canCode, false);
  assert.equal(
    advisorGate({ labels: ["kind:code"], touches: ["apps/bloodtower/src/server/storage.ts"] })
      .canCode,
    false,
  );
  assert.equal(
    advisorGate({ labels: ["kind:code"], touches: ["scripts/merge-policy.mjs"] }).canCode,
    false,
  );

  // Plan posted without advisor verdict -> awaiting-approval.
  const planV1 = trusted("bt-build: advisor plan v1 (builder: antigravity/gemini-4-neon)");
  assert.equal(advisorGate({ flag: true, comments: [planV1] }).status, "awaiting-approval");

  // Untrusted approval is ignored.
  assert.equal(
    advisorGate({
      flag: true,
      comments: [planV1, untrusted("Advisor plan (Mallory), plan v1, verdict APPROVE")],
    }).canCode,
    false,
  );

  // Advisor REQUEST_CHANGES keeps coding blocked.
  const reqChanges = advisorGate({
    flag: true,
    comments: [
      planV1,
      trusted("Advisor plan (Claude Opus 5.6 on Hammer, sess-1), plan v1, verdict REQUEST_CHANGES"),
    ],
  });
  assert.equal(reqChanges.canCode, false);
  assert.equal(reqChanges.status, "changes-requested");

  // Advisor APPROVE unblocks coding and records the advisor.
  const approvedV1 = advisorGate({
    flag: true,
    comments: [
      planV1,
      trusted("Advisor plan (Claude Opus 5.6 on Hammer, sess-1), plan v1, verdict APPROVE"),
    ],
  });
  assert.equal(approvedV1.canCode, true);
  assert.equal(approvedV1.status, "approved");
  assert.equal(approvedV1.approvedVersion, 1);
  assert.equal(approvedV1.advisor, "Claude Opus 5.6 on Hammer, sess-1");

  // Material plan change (v2) requires a new approval before continuing.
  const planV2 = trusted("bt-build: advisor plan v2 (material change: new storage table)");
  const staleAfterChange = advisorGate({
    flag: true,
    comments: [
      planV1,
      trusted("Advisor plan (Claude Opus 5.6 on Hammer, sess-1), plan v1, verdict APPROVE"),
      planV2,
    ],
  });
  assert.equal(staleAfterChange.canCode, false);
  assert.equal(staleAfterChange.status, "awaiting-approval");
  assert.equal(staleAfterChange.latestPlanVersion, 2);

  // Approving v2 unblocks again.
  const approvedV2 = advisorGate({
    flag: true,
    comments: [
      planV1,
      trusted("Advisor plan (Claude Opus 5.6 on Hammer, sess-1), plan v1, verdict APPROVE"),
      planV2,
      trusted("Advisor plan (Claude Opus 5.6 on Hammer, sess-2), plan v2, verdict APPROVE"),
    ],
  });
  assert.equal(approvedV2.canCode, true);
  assert.equal(approvedV2.approvedVersion, 2);
});

test("CLI reviewers and advisor-gate subcommands work end to end", () => {
  const rev = spawnSync(process.execPath, [SCRIPT, "reviewers"], {
    input: JSON.stringify({
      risk: "complex",
      gate: "Advisor",
      author: "claudeAgent",
      providers: FULL_PROVIDERS,
    }),
    encoding: "utf8",
  });
  assert.equal(rev.status, 0, rev.stderr);
  assert.deepEqual(JSON.parse(rev.stdout).map(keyOf), ["codex:gpt-6.3-astra"]);

  const gate = spawnSync(process.execPath, [SCRIPT, "advisor-gate"], {
    input: JSON.stringify({ flag: true, comments: [] }),
    encoding: "utf8",
  });
  assert.equal(gate.status, 0, gate.stderr);
  assert.equal(JSON.parse(gate.stdout).canCode, false);
});

test("forgekit.yml removes Wright/Grok Bot and review/gate.py approves Review A + Advisor", () => {
  const yml = readFileSync(join(REPO_ROOT, "forgekit.yml"), "utf8");
  const uncommented = yml
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("#"))
    .join("\n");
  assert.match(uncommented, /^specialists:\s*\{\s*\}$/m);
  assert.doesNotMatch(uncommented, /\bwright\b/i);
  assert.match(uncommented, /grok:\s*\n\s*enabled:\s*false/);

  const head = "a".repeat(40);
  const payload = {
    project: {
      review: {
        allowSelfReview: false,
        requireCurrentHead: true,
        maxRounds: 3,
        byKind: {
          code: [
            { id: "review-a", reviewer: "non-author-session", level: "full", excludeAuthor: true },
            { id: "advisor", reviewer: "non-author-session", level: "full", excludeAuthor: true },
          ],
        },
      },
      specialists: {},
      extensions: { grok: { enabled: false } },
    },
    kinds: ["code"],
    head,
    updateHeads: [],
    provider: "antigravity",
    approvedProviders: ["claudeAgent", "codex"],
    authors: [{ type: "session", id: "author-1" }],
    dispatched: [
      {
        gate: "review-a",
        head,
        verdict: "APPROVE",
        reviewer: { type: "session", id: "rev-a-1", provider: "claudeAgent" },
      },
      {
        gate: "advisor",
        head,
        verdict: "APPROVE",
        reviewer: { type: "session", id: "adv-1", provider: "codex" },
      },
    ],
    comments: [
      { body: `Review A (Claude Opus 5.6 on Hammer, rev-a-1), head ${head}, verdict APPROVE` },
      { body: `Advisor (Codex Astra on Hammer, adv-1), head ${head}, verdict APPROVE` },
    ],
  };
  const out = spawnSync("python3", ["-I", "-B", GATE_PY], {
    input: JSON.stringify(payload),
    encoding: "utf8",
  });
  assert.equal(out.status, 0, out.stderr || out.stdout);
  const decision = JSON.parse(out.stdout);
  assert.equal(decision.status, "approved");
  assert.deepEqual(
    decision.gates.map((g) => g.label),
    ["Review A", "Advisor"],
  );
});
