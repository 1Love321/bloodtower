"use client";

import { type ReactNode, useEffect, useState } from "react";
import { defineScreen, screenMark } from "../../lib/ScreenMark.ts";
import { ChromeBar } from "./ChromeBar.tsx";
import type { MenuContext } from "./gearMenu.ts";

/** Visual testing (#867): typing a code, a code waiting for the host, and no host. */
export const JOIN_VISUAL_STATES = ["enter", "loading", "host-unavailable"] as const;
export type JoinVariant = (typeof JOIN_VISUAL_STATES)[number];
export const JOIN_SCREEN = defineScreen({
  screen: "shell.join",
  role: "device",
  variants: JOIN_VISUAL_STATES,
  source: "apps/bloodtower/src/web/components/device/JoinScreen.tsx",
});

export const joinVariant = (shown: string | null, live: boolean): JoinVariant =>
  !shown ? "enter" : live ? "loading" : "host-unavailable";

const JOIN_MENU: MenuContext = {
  inGame: false,
  beforeBegin: true,
  sessionScreen: false,
  towerConnected: false,
  partySplit: false,
  blockedItem: null,
};

/**
 * Join landing. A device with a code waits, then the host opens /device.
 * Holdings change only from Party Join. The device token is never shown.
 */
export function JoinScreen({
  live,
  code,
  again = false,
  onRejoin,
  children,
}: {
  live: boolean;
  /** This iPad's night is over (#1195): a new one is joined with the code on the TV. */
  again?: boolean;
  code: string | null;
  onRejoin?: (token: string) => void;
  children?: ReactNode;
}) {
  const [urlCode, setUrlCode] = useState<string | null>(null);
  const [joinCode, setJoinCode] = useState("");
  const [token, setToken] = useState("");
  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get("code");
    if (value && /^\d{6}$/.test(value)) setUrlCode(value);
  }, []);
  const shown = code ?? urlCode;
  const waitingOnHost = Boolean(shown) && !live;
  return (
    <main
      {...screenMark(JOIN_SCREEN, joinVariant(shown, live))}
      className="bt-device"
      data-layout="ipad"
      data-screen="join"
      data-paused="false"
    >
      <div className="bt-scroll mx-auto flex w-full max-w-2xl flex-col gap-6">
        <header className="space-y-2">
          <p className="bt-kicker">iPad</p>
          <h1 className="text-4xl">Join</h1>
          <p className="text-xl text-[var(--bt-muted)]">
            {shown
              ? "This iPad enters the table when the host is ready."
              : again
                ? "That night is over. Scan the code on the TV to join the next one, or type it here."
                : "Type the six-digit join code shown on the Story board, or paste a rejoin token."}
          </p>
        </header>
        {/* @bt-visual-ignore: this line is the "host-unavailable" variant */}
        {waitingOnHost ? <p>Session host unavailable.</p> : null}
        {shown ? (
          <article className="bt-card space-y-3 text-2xl">
            <p>Game is loading...</p>
            <p className="text-5xl tracking-widest">{shown}</p>
          </article>
        ) : (
          <form
            suppressHydrationWarning
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              const digits = joinCode.replace(/\D/g, "");
              if (digits.length !== 6) return;
              window.location.assign(`/join?code=${digits}`);
            }}
          >
            <label className="flex flex-col gap-2 text-lg">
              Join code
              <input
                className="min-h-14 border-2 border-[var(--bt-accent)] bg-[var(--bt-card)] px-3 text-3xl tracking-[0.35em]"
                name="code"
                suppressHydrationWarning
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="\d{6}"
                maxLength={6}
                value={joinCode}
                onChange={(event) => setJoinCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
              />
            </label>
            <button type="submit" className="bt-primary" disabled={joinCode.length !== 6}>
              Enter the table
            </button>
          </form>
        )}
        {shown ? null : (
          <form
            suppressHydrationWarning
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              const next = token.trim();
              if (next.length === 0) return;
              onRejoin?.(next);
            }}
          >
            <label className="flex flex-col gap-2 text-lg">
              Rejoin token
              <input
                className="min-h-14 border-2 border-[var(--bt-accent)] bg-[var(--bt-card)] px-3 text-xl"
                name="token"
                suppressHydrationWarning
                value={token}
                disabled={!live && !onRejoin}
                onChange={(event) => setToken(event.target.value)}
              />
            </label>
            <button
              type="submit"
              className="bt-secondary"
              disabled={token.trim().length === 0 || (!live && !onRejoin)}
            >
              Rejoin
            </button>
          </form>
        )}
        {children}
      </div>
      <ChromeBar live={live} helpScreen="join" menu={JOIN_MENU} />
    </main>
  );
}
