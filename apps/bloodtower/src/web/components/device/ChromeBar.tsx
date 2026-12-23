"use client";

import type { SharedHelp } from "bloodtower-protocols";
import { useEffect, useRef, useState } from "react";
import { SKULL_COUNT_PROMPT } from "../../lib/skullCount.ts";
import { WAKE_STATUS_COPY, type WakeStatus } from "../../lib/wakeLock.ts";
import {
  gearRows,
  helpText,
  MENU_VERSION,
  type MenuContext,
  menuContextFromOffers,
} from "./gearMenu.ts";
import { IpadCorners } from "./IpadCorners.tsx";

type Offer = {
  promptId: string;
  actionId: string;
  label: string;
};

/** The iPad bottom bar, its Menu dialog, and the help sheet. Closing the Menu sends nothing. */
export function ChromeBar({
  live,
  back,
  quit,
  abandon,
  countToStop = false,
  onAct,
  helpScreen = "join",
  menu,
  wake,
  help,
  deviceId,
  initialMenuOpen = false,
}: {
  live: boolean;
  back?: Offer;
  quit?: Offer;
  /** Abandon game (#1255): ends the game for good and clears its save. */
  abandon?: Offer;
  /** Stopping counts the skulls first (#1223): the app does not know where they are. */
  countToStop?: boolean;
  onAct?: (promptId: string, actionId: string, args?: Record<string, unknown>) => void;
  helpScreen?: string;
  menu?: MenuContext;
  /** This page's keep-awake request (DEC-712). Absent: no row. */
  wake?: WakeStatus | undefined;
  /** The Help on the TV now (#1180), and this iPad's id, to know whose it is. Absent on Join. */
  help?: SharedHelp | undefined;
  deviceId?: string | undefined;
  /** Tests open the dialog without a click. */
  initialMenuOpen?: boolean;
}) {
  const [menuOpen, setMenuOpen] = useState(initialMenuOpen);
  const [confirmQuit, setConfirmQuit] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [confirmAbandon, setConfirmAbandon] = useState(false);
  const shared = deviceId !== undefined && onAct !== undefined;
  const mine = help !== undefined && help.by === deviceId;
  const wasMine = useRef(false);
  const closing = useRef(false);
  const context = {
    ...(menu ?? menuContextFromOffers(Boolean(quit))),
    abandonOffered: abandon !== undefined,
  };
  const rows = gearRows(context);

  const openHelp = () => {
    closing.current = false;
    setHelpOpen(true);
    if (shared && live) onAct?.("shared-help", "open", { screen: helpScreen });
  };
  const closeHelp = () => {
    closing.current = true;
    setHelpOpen(false);
    // Another iPad's Help stays up. One the TV has not shown yet is still ours to take back.
    if (shared && live && (!help || mine)) onAct?.("shared-help", "close");
  };
  // Help belongs to the TV and to this sheet at once: a reload finds it open again, the TV moving on
  // closes it, and a sheet whose step has changed takes its new words to the TV.
  const helpOnTv = help?.screen;
  useEffect(() => {
    if (mine && !wasMine.current && !closing.current) setHelpOpen(true);
    if (wasMine.current && helpOnTv === undefined) setHelpOpen(false);
    if (!mine) closing.current = false;
    wasMine.current = mine;
  }, [mine, helpOnTv]);
  // A Close pressed while the host was away is sent once it is back, or the TV would keep the Help.
  const wasLive = useRef(live);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only as the host comes back, not per render's new onAct
  useEffect(() => {
    const back = live && !wasLive.current;
    wasLive.current = live;
    if (back && mine && closing.current) onAct?.("shared-help", "close");
  }, [live, mine]);
  const moved = mine && helpOpen && live && helpOnTv !== helpScreen;
  // biome-ignore lint/correctness/useExhaustiveDependencies: send once per change of sheet, not per render's new onAct
  useEffect(() => {
    if (moved) onAct?.("shared-help", "open", { screen: helpScreen });
  }, [moved, helpScreen]);
  // The listener below keeps the newest close without being bound again on every view.
  const closeHelpNow = useRef(closeHelp);
  useEffect(() => {
    closeHelpNow.current = closeHelp;
  });

  // Another iPad ended the game while this one asked "Are you sure?": the question goes with it.
  useEffect(() => {
    if (!abandon) setConfirmAbandon(false);
  }, [abandon]);

  const closeMenu = () => {
    setMenuOpen(false);
    setConfirmQuit(false);
    setConfirmAbandon(false);
  };

  useEffect(() => {
    if (!menuOpen && !helpOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (helpOpen) closeHelpNow.current();
      else {
        setMenuOpen(false);
        setConfirmQuit(false);
        setConfirmAbandon(false);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [menuOpen, helpOpen]);

  const openItem = (id: string) => {
    setMenuOpen(false);
    setConfirmQuit(false);
    setConfirmAbandon(false);
    onAct?.("gear", "open", { item: id });
  };

  const group = (name: "Look up" | "Table" | "Leave") => (
    <section key={name} aria-label={name}>
      <h2>{name}</h2>
      {rows
        .filter((item) => item.group === name)
        .map((item) => (
          <button
            key={item.id}
            type="button"
            className={
              item.enabled
                ? "bt-secondary bt-gear-item"
                : "bt-secondary bt-gear-item bt-row--disabled"
            }
            data-gear-item={item.id}
            aria-disabled={item.enabled ? undefined : true}
            disabled={!item.enabled}
            style={item.enabled ? undefined : { opacity: 0.5 }}
            onClick={() => {
              if (!item.enabled) return;
              if (item.id === "save-and-quit") {
                setConfirmQuit(true);
                return;
              }
              if (item.id === "abandon-game") {
                setConfirmAbandon(true);
                return;
              }
              if (item.id === "pause-resume") {
                setMenuOpen(false);
                return;
              }
              if (item.panel) openItem(item.id);
            }}
          >
            <span className="bt-gear-label">{item.label}</span>
            {item.reason ? (
              <span className="bt-gear-reason" data-reason>
                {item.reason}
              </span>
            ) : null}
          </button>
        ))}
      {name === "Leave" && quit ? (
        <button
          type="button"
          className="bt-gear-legacy"
          data-prompt-id={quit.promptId}
          data-action-id={quit.actionId}
          data-action={quit.actionId}
          disabled={!live || !onAct}
          onClick={() => {
            setMenuOpen(false);
            onAct?.(quit.promptId, quit.actionId);
          }}
        >
          Quit story
        </button>
      ) : null}
    </section>
  );

  return (
    <>
      <IpadCorners />
      {menuOpen ? (
        <button
          type="button"
          className="bt-menu-scrim"
          data-menu-scrim
          aria-label="Close menu"
          onClick={closeMenu}
        />
      ) : null}
      {menuOpen ? (
        <div className="bt-menu-dialog" role="dialog" aria-label="Menu" data-menu>
          {confirmAbandon ? (
            <>
              <h2>Abandon game</h2>
              <p>
                The game ends for good and its save is removed. Continue will not bring it back. Are
                you sure?
              </p>
              <button
                type="button"
                className="bt-primary bt-menu-close"
                data-abandon-confirm
                disabled={!live || !abandon || !onAct}
                onClick={() => {
                  if (!abandon) return;
                  setMenuOpen(false);
                  setConfirmAbandon(false);
                  onAct?.(abandon.promptId, abandon.actionId);
                }}
              >
                Abandon game
              </button>
              <button
                type="button"
                className="bt-secondary bt-menu-close"
                onClick={() => setConfirmAbandon(false)}
              >
                Back
              </button>
            </>
          ) : confirmQuit ? (
            <>
              <h2>Stop for tonight</h2>
              <p>
                {countToStop
                  ? "First the table counts the skulls on the Board. Then the game is saved."
                  : "The game is saved, and Continue brings it back. Are you sure?"}
              </p>
              <button
                type="button"
                className="bt-primary bt-menu-close"
                disabled={!live || !quit || !onAct}
                onClick={() => {
                  if (!quit) return;
                  setMenuOpen(false);
                  setConfirmQuit(false);
                  setConfirmAbandon(false);
                  if (countToStop) onAct?.(SKULL_COUNT_PROMPT, "open");
                  else onAct?.(quit.promptId, quit.actionId);
                }}
              >
                Stop for tonight
              </button>
              <button
                type="button"
                className="bt-secondary bt-menu-close"
                onClick={() => {
                  setConfirmQuit(false);
                  setConfirmAbandon(false);
                }}
              >
                Back
              </button>
            </>
          ) : (
            <>
              {group("Look up")}
              {group("Table")}
              {/* After Done for tonight the page lets the iPad sleep, so there is nothing to say. */}
              {wake && !context.sessionOver ? (
                <section aria-label="Keep awake" data-wake-status={wake}>
                  <h2>Keep awake</h2>
                  <p data-wake-title="">
                    <b>{WAKE_STATUS_COPY[wake].title}</b>
                  </p>
                  <p data-wake-detail="">{WAKE_STATUS_COPY[wake].detail}</p>
                </section>
              ) : null}
              {group("Leave")}
              <p data-version>{MENU_VERSION}</p>
              <button type="button" className="bt-secondary bt-menu-close" onClick={closeMenu}>
                Close
              </button>
            </>
          )}
        </div>
      ) : null}
      {helpOpen ? (
        <div
          className="bt-menu-dialog"
          role="dialog"
          aria-label="Help"
          data-help
          data-help-screen={helpScreen}
        >
          <h2>Help</h2>
          <p>{helpText(helpScreen)}</p>
          {/* @bt-visual-ignore: says who else can read it, on any look */}
          {mine ? <small className="bt-help-shared">The TV shows this to everyone.</small> : null}
          <button type="button" className="bt-primary bt-menu-close" onClick={closeHelp}>
            Close
          </button>
        </div>
      ) : null}
      <footer className="bt-bottom-bar bt-bar bt-bar--bottom" data-bottom-bar>
        {/* CU/18 (UI-032): ? and gear stay the bar's first and last buttons, drawn as round
            medallions in the lower corners. The 60 pt disc carries the state colours. */}
        <button
          type="button"
          className="bt-medallion bt-medallion--help bt-help"
          data-action="help"
          aria-label="Help"
          aria-expanded={helpOpen}
          onClick={openHelp}
        >
          <span className="bt-medallion-disc" data-medallion>
            ?
          </span>
        </button>
        <span className="bt-bar-mid">
          {back ? (
            <button
              type="button"
              className="bt-ghost"
              data-prompt-id={back.promptId}
              data-action-id={back.actionId}
              data-action="back"
              disabled={!live || !onAct}
              onClick={() => onAct?.(back.promptId, back.actionId)}
            >
              Back
            </button>
          ) : (
            <button
              type="button"
              className="bt-ghost"
              data-action="back"
              aria-disabled="true"
              disabled
            >
              Back
            </button>
          )}
          <button
            type="button"
            className="bt-ghost"
            data-action="replay"
            aria-disabled="true"
            disabled
          >
            Replay
          </button>
        </span>
        <button
          type="button"
          className="bt-medallion bt-medallion--menu"
          data-action="menu"
          aria-label="Menu"
          aria-expanded={menuOpen}
          onClick={() => {
            if (menuOpen) closeMenu();
            else setMenuOpen(true);
          }}
        >
          <span className="bt-medallion-disc" data-medallion>
            <svg
              aria-hidden="true"
              width="28"
              height="28"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="12" cy="12" r="3.2" />
              <path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1" />
              <circle cx="12" cy="12" r="6.8" />
            </svg>
          </span>
        </button>
      </footer>
    </>
  );
}
