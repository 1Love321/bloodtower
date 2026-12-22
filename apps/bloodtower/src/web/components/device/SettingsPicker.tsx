"use client";

import type { DeviceView, SettingView } from "bloodtower-protocols";
import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import { DIAL, nearestStop, stopForKey, stopPoint } from "../../lib/dial.ts";
import { settingAsk, settingKind, settingNote, settingUnit } from "../../lib/settingCopy.ts";
import { DialFace } from "../DialFace.tsx";

type Act = (promptId: string, actionId: string, args?: Record<string, unknown>) => void;

/** How long this iPad shows its own choice while the host has not answered. Then the host's stands. */
const ECHO_MS = 1_500;
/** A finger that moves less than this is a tap. */
const DRAG_PX = 8;

/**
 * The option this iPad shows. A press shows at once and the host's answer confirms it, so two quick
 * steps count as two. Each press sends the option itself, never "one more", so nothing adds up twice.
 * If the host does not agree in time (another iPad chose last, or the press was lost), its value shows.
 */
function useChoice(setting: SettingView, onAct: Act) {
  const [mine, setMine] = useState<string | null>(null);
  useEffect(() => {
    if (mine === null) return;
    if (mine === setting.optionId) {
      setMine(null);
      return;
    }
    const timer = setTimeout(() => setMine(null), ECHO_MS);
    return () => clearTimeout(timer);
  }, [mine, setting.optionId]);
  const optionId = mine ?? setting.optionId;
  /** A finger that turns the dial passes one value many times; a `tap` is a choice, even of the same. */
  const choose = (next: string | undefined, tap = false) => {
    if (next === undefined || (next === optionId && !tap)) return;
    if (next !== optionId) setMine(next);
    onAct("set-setting", "set", { settingId: setting.id, optionId: next });
  };
  return { optionId, choose };
}

type ControlProps = {
  setting: SettingView;
  optionId: string;
  live: boolean;
  choose: (optionId: string | undefined, tap?: boolean) => void;
};

/** Party size: a stepped dial. Turn it, tap a number, press − or +, or use the arrow keys. */
function Dial({ setting, optionId, live, choose }: ControlProps) {
  const face = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const { options } = setting;
  const count = options.length;
  const index = Math.max(
    0,
    options.findIndex((option) => option.id === optionId),
  );
  const label = options[index]?.label ?? "";
  const unit = settingUnit(setting, label);
  const goTo = (at: number) => choose(options[at]?.id);
  const goToPoint = (event: PointerEvent) => {
    const box = face.current?.getBoundingClientRect();
    if (!box) return;
    const scale = DIAL.width / box.width;
    goTo(
      nearestStop(
        (event.clientX - box.left) * scale - DIAL.cx,
        (event.clientY - box.top) * scale - DIAL.cy,
        count,
      ),
    );
  };
  const onKey = (event: KeyboardEvent) => {
    const next = stopForKey(event.key, index, count);
    if (next === null || !live) return;
    event.preventDefault();
    goTo(next);
  };
  return (
    <div className="bt-dial">
      <div
        ref={face}
        className="bt-dial-stage"
        onPointerDown={(event) => {
          if (!live) return;
          drag.current = { x: event.clientX, y: event.clientY, moved: false };
        }}
        onPointerMove={(event) => {
          const from = drag.current;
          if (!from) return;
          if (!from.moved) {
            if (Math.hypot(event.clientX - from.x, event.clientY - from.y) < DRAG_PX) return;
            from.moved = true;
            // From here the finger turns the dial, so no numeral under it takes the lift as a tap.
            event.currentTarget.setPointerCapture(event.pointerId);
          }
          goToPoint(event);
        }}
        onPointerUp={(event) => {
          const from = drag.current;
          drag.current = null;
          if (from && !from.moved && !(event.target as Element).closest("button")) goToPoint(event);
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
      >
        <DialFace labels={options.map((option) => option.label)} index={index} />
        {options.map((option, at) => {
          const point = stopPoint(at, count, DIAL.stops);
          return (
            <button
              key={option.id}
              type="button"
              className="bt-dial-stop"
              data-setting={setting.id}
              data-option={option.id}
              data-action="set"
              aria-label={`${option.label} ${settingUnit(setting, option.label)}`.trim()}
              aria-pressed={at === index}
              tabIndex={-1}
              disabled={!live}
              style={{
                left: `${(point.x / DIAL.width) * 100}%`,
                top: `${(point.y / DIAL.height) * 100}%`,
              }}
              onClick={() => choose(option.id, true)}
            >
              {option.label}
            </button>
          );
        })}
      </div>
      <div className="bt-dial-row">
        <button
          type="button"
          className="bt-secondary bt-dial-step"
          data-dial-step="down"
          aria-label="Fewer"
          disabled={!live || index === 0}
          onClick={() => goTo(index - 1)}
        >
          −
        </button>
        <div
          className="bt-dial-value"
          role="slider"
          tabIndex={live ? 0 : -1}
          aria-label={setting.label}
          aria-valuemin={Number(options[0]?.label)}
          aria-valuemax={Number(options.at(-1)?.label)}
          aria-valuenow={Number(label)}
          aria-valuetext={`${label} ${unit}`.trim()}
          aria-disabled={!live}
          data-dial-value={optionId}
          onKeyDown={onKey}
        >
          <b>{label}</b> {unit}
        </div>
        <button
          type="button"
          className="bt-secondary bt-dial-step"
          data-dial-step="up"
          aria-label="More"
          disabled={!live || index === count - 1}
          onClick={() => goTo(index + 1)}
        >
          +
        </button>
      </div>
    </div>
  );
}

/** Hints: one lever, with both of its ends named and pressable. */
function Toggle({ setting, optionId, live, choose }: ControlProps) {
  const on = optionId === "on";
  const end = (id: "on" | "off") => (
    <button
      type="button"
      className="bt-toggle-end"
      data-setting={setting.id}
      data-option={id}
      data-action="set"
      aria-pressed={optionId === id}
      tabIndex={-1}
      disabled={!live}
      onClick={() => choose(id, true)}
    >
      {setting.options.find((option) => option.id === id)?.label ?? id}
    </button>
  );
  return (
    <div className="bt-toggle">
      {end("off")}
      <button
        type="button"
        className="bt-toggle-lever"
        role="switch"
        aria-checked={on}
        aria-label={setting.label}
        data-toggle={setting.id}
        disabled={!live}
        onClick={() => choose(on ? "off" : "on")}
      >
        <span aria-hidden="true" />
      </button>
      {end("on")}
    </div>
  );
}

function List({ setting, optionId, live, choose }: ControlProps) {
  return (
    <div className="bt-choice-list">
      {setting.options.map((option) => (
        <button
          key={option.id}
          type="button"
          className="bt-secondary"
          data-setting={setting.id}
          data-option={option.id}
          data-action="set"
          aria-pressed={option.id === optionId}
          disabled={!live}
          onClick={() => choose(option.id, true)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

const CONTROL = { dial: Dial, switch: Toggle, list: List };

function Setting({
  setting,
  onTv,
  live,
  onAct,
}: {
  setting: SettingView;
  onTv: boolean;
  live: boolean;
  onAct: Act;
}) {
  const { optionId, choose } = useChoice(setting, onAct);
  const Control = CONTROL[settingKind(setting)];
  const note = settingNote({ ...setting, optionId });
  /** Touching a row brings it forward on the TV, before anything in it changes. */
  const show = () => {
    if (live && !onTv) onAct("focus-setting", "focus", { settingId: setting.id });
  };
  return (
    <div className="bt-pick" data-setting={setting.id} data-on-tv={onTv ? "true" : "false"}>
      <fieldset onFocus={show} onPointerDown={show}>
        <legend>{settingAsk(setting)}</legend>
        <Control setting={setting} optionId={optionId} live={live} choose={choose} />
        {note ? <p className="bt-pick-note">{note}</p> : null}
      </fieldset>
    </div>
  );
}

/**
 * Game settings on an iPad (#1180): every row on one page, worked by any player. The row the TV has
 * on its stage is marked, whoever put it there.
 */
export function SettingsPicker({
  view,
  live,
  onAct,
}: {
  view: DeviceView;
  live: boolean;
  onAct: Act;
}) {
  const settings = view.settings ?? [];
  const focus = view.settingFocus ?? settings[0]?.id;
  return (
    <div className="bt-picks">
      {settings.map((setting) => (
        <Setting
          key={setting.id}
          setting={setting}
          onTv={setting.id === focus}
          live={live}
          onAct={onAct}
        />
      ))}
    </div>
  );
}
