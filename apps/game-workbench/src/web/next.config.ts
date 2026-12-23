import type { NextConfig } from "next";

const config: NextConfig = {
  // Agent guidance for this repo lives in the root CLAUDE.md, so skip the generated AGENTS.md.
  agentRules: false,
  // `next dev` would otherwise write upgrade instructions into that same file (#1283).
  experimental: { agentUpgrade: false },
  // The shared workbench package exports TypeScript source.
  transpilePackages: ["@dark-tower/workbench"],
};

export default config;
