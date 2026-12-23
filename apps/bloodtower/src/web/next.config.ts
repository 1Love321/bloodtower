import type { NextConfig } from "next";

const config: NextConfig = {
  // Static export: the bloodtower server serves ./out. There is no Next.js runtime in production.
  output: "export",
  transpilePackages: [
    "bloodtower-protocols",
    "@dark-tower/pack-core",
    "@dark-tower/stage-player",
    "@asset-studio/player",
    "@asset-studio/formats",
  ],
  // iPad on the LAN opens next dev by IPv4; allow private-range hostnames for HMR (Next 16+).
  allowedDevOrigins: [
    "10.*.*.*",
    "192.168.*.*",
    "172.16.*.*",
    "172.17.*.*",
    "172.18.*.*",
    "172.19.*.*",
    "172.20.*.*",
    "172.21.*.*",
    "172.22.*.*",
    "172.23.*.*",
    "172.24.*.*",
    "172.25.*.*",
    "172.26.*.*",
    "172.27.*.*",
    "172.28.*.*",
    "172.29.*.*",
    "172.30.*.*",
    "172.31.*.*",
    "169.254.*.*",
  ],
  // A1-07 (D46): `SHOW_ASSET_IDS=1` at build time makes the board label the asset on screen. Any other
  // value is off. Static export, so the flag is fixed when the web UI is built.
  // #867: `BT_SCREEN_STAMP=1` at build time turns the screen ID badge on in every page; without it
  // the badge is opt-in per page with `?screenId=1`. Any other value is off.
  env: {
    NEXT_PUBLIC_SHOW_ASSET_IDS: process.env.SHOW_ASSET_IDS === "1" ? "1" : "",
    NEXT_PUBLIC_BT_SCREEN_STAMP: process.env.BT_SCREEN_STAMP === "1" ? "1" : "",
  },
  // Agent guidance for this repo lives in the root CLAUDE.md, so skip the generated AGENTS.md.
  agentRules: false,
  // `next dev` would otherwise write upgrade instructions into that same file (#1283).
  experimental: { agentUpgrade: false },
};

export default config;
