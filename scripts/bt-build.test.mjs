import assert from "node:assert/strict";
import { test } from "node:test";
import { builder, reviewers } from "./bt-build.mjs";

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
test("prefer available independent reviewers, exclude automatic Codex and park exhausted gates", () => {
  const providers = [
    ["cursor", "grok-4.7"],
    ["antigravity", "gemini-4-neon"],
    ["claudeAgent", "claude-opus-5-5"],
    ["codex", "default"],
  ].map(([driverKind, id]) => ({
    driverKind,
    providerInstanceId: driverKind,
    models: [{ id }],
    canRunChildTask: true,
  }));
  const input = { risk: "small", gate: "Review A", providers, wright: true, author: "other" };
  assert.equal(reviewers(input)[0].driverKind, "cursor");
  assert.equal(reviewers({ ...input, author: "cursor" })[0].adapter, "wright");
  assert.equal(reviewers({ ...input, risk: "critical" })[0].driverKind, "claudeAgent");
  assert.equal(
    reviewers({ ...input, risk: "complex", used: ["claudeAgent"] })[0].driverKind,
    "antigravity",
  );
  assert.deepEqual(reviewers({ ...input, providers: [], gate: "Low review" }), []);
  assert.deepEqual(
    reviewers({ ...input, unavailable: ["cursor", "wright", "antigravity", "claudeAgent"] }),
    [],
  );
  assert.deepEqual(
    reviewers({ ...input, art: true }).map((t) => t.driverKind),
    ["claudeAgent", "antigravity"],
  );
});

test("use another compatible instance or a fresh session without downgrading the gate", () => {
  const host = {
    driverKind: "claudeAgent",
    canRunChildTask: true,
    models: [{ id: "claude-opus-5-5" }],
  };
  const providers = ["one", "two"].map((providerInstanceId) => ({ ...host, providerInstanceId }));
  const request = {
    risk: "critical",
    gate: "Review B",
    providers,
    author: "claudeAgent",
    used: ["one"],
  };
  assert.equal(reviewers(request)[0].providerInstanceId, "two");
  assert.equal(reviewers({ ...request, unavailable: ["two"] })[0].providerInstanceId, "one");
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
test("different drivers beat another instance of the same reviewer", () => {
  const providers = ["one", "two", "three"].map((providerInstanceId, i) => ({
    providerInstanceId,
    driverKind: i === 2 ? "antigravity" : "claudeAgent",
    canRunChildTask: true,
    models: [{ id: i === 2 ? "gemini-4-neon" : "claude-opus-5-5" }],
  }));
  const input = { risk: "critical", gate: "Review B", used: ["one"], providers };
  assert.equal(reviewers(input)[0].providerInstanceId, "three");
  assert.deepEqual(
    reviewers({ ...input, providers: [{ driverKind: "claudeAgent", canRunChildTask: true }] }),
    [],
  );
  assert.throws(() => reviewers({ ...input, risk: "bogus" }), /risk/);
});
