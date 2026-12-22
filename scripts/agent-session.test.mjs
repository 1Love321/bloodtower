import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AGENT_ENV_VARS,
  AGENT_PROVIDERS,
  detectAgentSession,
  isAgentSession,
  PROVIDER_ENV_VARS,
  stripAgentEnv,
} from "./agent-session.mjs";

describe("agent-session recognition", () => {
  it("recognizes every verified Claude, Codex, Antigravity, and Cursor session variable", () => {
    assert.deepEqual(AGENT_PROVIDERS, ["claude", "codex", "antigravity", "cursor"]);

    for (const provider of AGENT_PROVIDERS) {
      assert.ok(PROVIDER_ENV_VARS[provider].length > 0, `${provider} lists at least one variable`);
      for (const name of PROVIDER_ENV_VARS[provider]) {
        const result = detectAgentSession({ [name]: "1" });
        assert.equal(result.isAgent, true, `${provider} via ${name}`);
        assert.equal(result.provider, provider, `${provider} via ${name}`);
        assert.deepEqual(result.providers, [provider], `${provider} via ${name}`);
        assert.deepEqual(result.matchedVars, [name], `${provider} via ${name}`);
        assert.equal(isAgentSession({ [name]: "1" }), true, `${provider} via ${name}`);
      }
    }
  });

  it("still recognizes an agent session when a verified variable is set to an empty string", () => {
    for (const name of ["CLAUDECODE", "CODEX_THREAD_ID", "ANTIGRAVITY_AGENT", "CURSOR_AGENT"]) {
      const result = detectAgentSession({ [name]: "" });
      assert.equal(result.isAgent, true, `${name}=""`);
      assert.deepEqual(result.matchedVars, [name], `${name}=""`);
    }
  });

  it("treats undefined values and empty environments as ordinary human sessions", () => {
    assert.deepEqual(detectAgentSession({}), {
      isAgent: false,
      provider: null,
      providers: [],
      matchedVars: [],
    });
    assert.equal(isAgentSession({}), false);

    const allUndefined = Object.fromEntries(AGENT_ENV_VARS.map((name) => [name, undefined]));
    assert.equal(isAgentSession(allUndefined), false);
    assert.equal(detectAgentSession(allUndefined).provider, null);
  });

  it("does not misclassify human shells carrying config, credential, or generic CI variables", () => {
    const humanEnv = {
      PATH: "/usr/bin:/bin",
      HOME: "/Users/bob",
      TERM_PROGRAM: "Apple_Terminal",
      CI: "true",
      CODEX_HOME: "/Users/bob/.codex",
      CODEX_API_KEY: "sk-test",
      CODEX_CA_CERTIFICATE: "/etc/ssl/cert.pem",
      OPENAI_API_KEY: "sk-test",
      ANTHROPIC_API_KEY: "sk-ant-test",
      CLAUDE_AGENT_SDK_VERSION: "0.2.0",
      GEMINI_HOME: "/Users/bob/.gemini",
      GEMINI_API_KEY: "test",
    };

    assert.deepEqual(detectAgentSession(humanEnv), {
      isAgent: false,
      provider: null,
      providers: [],
      matchedVars: [],
    });
    assert.equal(isAgentSession(humanEnv), false);
  });

  it("reports multiple matched providers and variables deterministically", () => {
    const result = detectAgentSession({
      CODEX_THREAD_ID: "019d0000-0000-7000-8000-000000000001",
      CODEX_SANDBOX: "seatbelt",
      ANTIGRAVITY_AGENT: "1",
    });
    assert.equal(result.isAgent, true);
    assert.equal(result.provider, "codex");
    assert.deepEqual(result.providers, ["codex", "antigravity"]);
    assert.deepEqual(result.matchedVars, ["CODEX_THREAD_ID", "CODEX_SANDBOX", "ANTIGRAVITY_AGENT"]);
  });

  it("strips every verified agent variable while keeping other environment entries intact", () => {
    const dirty = {
      PATH: "/usr/bin",
      CODEX_HOME: "/Users/bob/.codex",
      CLAUDECODE: "1",
      CODEX_THREAD_ID: "thread-1",
      CODEX_CI: "1",
      ANTIGRAVITY_AGENT: "1",
      ANTIGRAVITY_CONVERSATION_ID: "conv-1",
      CURSOR_AGENT: "1",
    };
    const clean = stripAgentEnv(dirty);
    assert.equal(isAgentSession(clean), false);
    assert.equal(clean.PATH, "/usr/bin");
    assert.equal(clean.CODEX_HOME, "/Users/bob/.codex");
    assert.equal(dirty.CODEX_THREAD_ID, "thread-1", "does not mutate input env");
  });
});
