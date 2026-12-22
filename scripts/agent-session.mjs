// Centralized agent session detection across Claude Code, Codex CLI, and Antigravity.
//
// Only session-scoped environment variables set by an active agent runtime belong here.
// User configuration and credential variables (such as CODEX_HOME, CODEX_API_KEY,
// OPENAI_API_KEY, ANTHROPIC_API_KEY, GEMINI_HOME, CLAUDE_AGENT_SDK_VERSION, or CI) are
// deliberately excluded so ordinary human terminal sessions are never misclassified.

/** Verified session-scoped environment variables per supported provider. */
export const PROVIDER_ENV_VARS = Object.freeze({
  claude: Object.freeze(["CLAUDECODE"]),
  codex: Object.freeze([
    "CODEX_THREAD_ID",
    "CODEX_SESSION_ID",
    "CODEX_TOOL_CALL_ID",
    "CODEX_SANDBOX",
    "CODEX_CI",
  ]),
  antigravity: Object.freeze(["ANTIGRAVITY_AGENT", "ANTIGRAVITY_CONVERSATION_ID"]),
  cursor: Object.freeze(["CURSOR_AGENT"]),
});

/** Supported provider identifiers, in deterministic detection order. */
export const AGENT_PROVIDERS = Object.freeze(Object.keys(PROVIDER_ENV_VARS));

/** Flat list of every verified agent session environment variable. */
export const AGENT_ENV_VARS = Object.freeze(Object.values(PROVIDER_ENV_VARS).flat());

/**
 * True when `name` is present in `env` with a defined value (including empty string `""`, so
 * `CLAUDECODE=""` or `CODEX_THREAD_ID=""` cannot bypass a guard).
 */
const hasEnvVar = (env, name) => Object.hasOwn(env, name) && env[name] !== undefined;

/**
 * Recognizes whether `env` belongs to an active agent session.
 * Returns `{ isAgent, provider, providers, matchedVars }` where `provider` is the first matched
 * provider (`"claude"`, `"codex"`, `"antigravity"`) or `null` for an ordinary human session.
 */
export const detectAgentSession = (env = process.env) => {
  const source = env ?? {};
  const providers = [];
  const matchedVars = [];

  for (const provider of AGENT_PROVIDERS) {
    let matchedProvider = false;
    for (const name of PROVIDER_ENV_VARS[provider]) {
      if (hasEnvVar(source, name)) {
        matchedVars.push(name);
        matchedProvider = true;
      }
    }
    if (matchedProvider) providers.push(provider);
  }

  return {
    isAgent: providers.length > 0,
    provider: providers[0] ?? null,
    providers,
    matchedVars,
  };
};

/** True when `env` carries any verified Claude, Codex, or Antigravity session marker. */
export const isAgentSession = (env = process.env) => detectAgentSession(env).isAgent;

/**
 * Returns a shallow copy of `env` with every verified agent session variable removed.
 * Useful in isolated fixture tests that must behave identically regardless of which agent
 * (or human) invokes the test suite.
 */
export const stripAgentEnv = (env = process.env) => {
  const clean = { ...(env ?? {}) };
  for (const name of AGENT_ENV_VARS) delete clean[name];
  return clean;
};
