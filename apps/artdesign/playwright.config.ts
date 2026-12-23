import { defineConfig } from "@playwright/test";
import { makeWorkspace, REPO_ROOT, ROOT_ENV, workspace } from "./e2e/support/workspace.ts";

// Artdesign's e2e suite (issue #997). One server on a temp copy of `packs/fixture` (see
// e2e/support/workspace.ts); the specs edit those packs, so they run one at a time in one worker.
// Port 4798 (dev uses 4799, Bloodtower's e2e 4788); ARTDESIGN_E2E_PORT moves it.
const port = Number(process.env.ARTDESIGN_E2E_PORT ?? 4798);
const gamefoundryPort = port + 1000;
process.env.GF_E2E_GAMEFOUNDRY = String(gamefoundryPort);
const baseURL = `http://127.0.0.1:${port}`;

// The runner makes the workspace once; each worker loads this file again and finds it in the env.
if (!process.env[ROOT_ENV]) process.env[ROOT_ENV] = makeWorkspace(REPO_ROOT).root;
const ws = workspace();

// Local watching only: E2E_SLOWMO=<ms> pauses after every browser action. Unset in CI.
const slowMo = Number(process.env.E2E_SLOWMO ?? 0) || 0;

export default defineConfig({
  testDir: "./e2e",
  outputDir: "./e2e/test-results",
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  reporter: [["list"], ["html", { open: "never", outputFolder: "e2e/playwright-report" }]],
  globalTeardown: "./e2e/support/teardown.ts",
  use: {
    baseURL,
    trace: "retain-on-failure",
    launchOptions: { slowMo },
  },
  projects: [
    {
      name: "desktop",
      use: { browserName: "chromium", viewport: { width: 1440, height: 900 } },
    },
    {
      // Safari's engine, for how it opens pictures and sound (#1241).
      name: "webkit",
      testMatch: "**/media.spec.ts",
      use: { browserName: "webkit", viewport: { width: 1440, height: 900 } },
    },
  ],
  webServer: {
    // Build first unless E2E_PREBUILT=1 (a build already made in this checkout).
    command: `${process.env.E2E_PREBUILT === "1" ? "" : "./node_modules/.bin/next build && "}./node_modules/.bin/next start -p ${port} -H 127.0.0.1`,
    cwd: import.meta.dirname,
    url: baseURL,
    env: {
      // Every config variable is set, so no default under the home folder is used.
      HOME: ws.home,
      BLOODTOWER_HOME: ws.home,
      ARTDESIGN_TV_ORIGIN: "http://127.0.0.1:4787",
      GEMINI_API_KEY: "",
      OPENAI_API_KEY: "",
      ARTDESIGN_PACKS_ROOT: ws.packsRoot,
      ARTDESIGN_BASE_DIR: "",
      ARTDESIGN_PACK: "base",
      PACKS_DIR: ws.packsDir,
      ARTDESIGN_AUTO_COMPILE: "1",
      PACK_STUDIO_RENDERER: ws.renderer,
      // Nothing listens on port 9: the AI helper is off, as it is with no local model running.
      ARTDESIGN_AI_URL: "http://127.0.0.1:9/v1",
      ARTDESIGN_AI_MODEL: "",
      // Stopped unless a spec starts the simulated one there. Never the real service.
      GAMEFOUNDRY_URL: `http://127.0.0.1:${gamefoundryPort}`,
      NEXT_TELEMETRY_DISABLED: "1",
    },
    reuseExistingServer: false,
    timeout: 240_000,
  },
});
