"use client";

// One new take of one asset from the renderer set up on this computer.
import { useState } from "react";
import type { AutoCompile } from "../lib/compile-report.ts";
import { call } from "./api.ts";
import type { StudioContext } from "./studio-context.ts";

export type TakeMode = "studio" | "ai";
export type Failed = { id: string; code: string; message: string };

/** Keep a failed take on screen with its own `AS-*`/`A1-*` code, and tell the author. */
export function useFailure(ctx: StudioContext) {
  const [failure, setFailure] = useState<Failed | null>(null);
  return {
    failure,
    clear: () => setFailure(null),
    report: (failed: Failed) => {
      console.error(`[${failed.code}] ${failed.id}: ${failed.message}`);
      setFailure(failed);
      ctx.notify({ code: failed.code, message: `${failed.id}: ${failed.message}` });
    },
  };
}

export function Failure({ failure }: { failure: Failed | null }) {
  if (failure === null) return null;
  return (
    <p className="small error" role="alert">
      <span className="code">{failure.code}</span> {failure.message}
    </p>
  );
}

export function ModePicker(props: {
  label: string;
  mode: TakeMode;
  onChange: (mode: TakeMode) => void;
}) {
  return (
    <label className="field inline">
      <span>{props.label}</span>
      <select
        value={props.mode}
        onChange={(event) => props.onChange(event.target.value as TakeMode)}
      >
        <option value="studio">asset-studio</option>
        <option value="ai">AI image (--ai)</option>
      </select>
    </label>
  );
}

/** One new take of this asset from the renderer. It costs money at a paid provider, so it asks. */
export function RenderTake(props: {
  ctx: StudioContext;
  id: string;
  /** What the author calls it; its id when left out. */
  name?: string;
  picture: boolean;
  isFinal: boolean;
  confirm: (message: string) => boolean;
  onDone?: () => void;
}) {
  const { ctx, id } = props;
  const [mode, setMode] = useState<TakeMode>("studio");
  const [final, setFinal] = useState(false);
  const { failure, clear, report } = useFailure(ctx);

  const render = () => {
    const how = mode === "ai" ? "AI image mode" : "asset-studio";
    if (
      !props.confirm(
        `Render a new take of ${props.name ?? id} with ${how}? A provider render can cost money. The take is saved as a draft.`,
      )
    ) {
      return;
    }
    clear();
    void ctx.run("render", async () => {
      const body = await call<{ failed?: Failed; compile?: AutoCompile }>("/api/studio", "POST", {
        pack: ctx.packId,
        action: "renderAsset",
        id,
        mode,
        confirm: "paid",
        ...(props.isFinal ? { final } : {}),
      });
      if (body.failed) report(body.failed);
      else {
        ctx.afterWrite(body);
        props.onDone?.();
      }
    });
  };

  return (
    <div className="render-take">
      {props.picture && <ModePicker label="Render mode" mode={mode} onChange={setMode} />}
      {props.isFinal && (
        <label className="field inline">
          <input
            type="checkbox"
            checked={final}
            onChange={(event) => setFinal(event.target.checked)}
          />
          <span>Render over a final asset</span>
        </label>
      )}
      <button type="button" disabled={ctx.busy || (props.isFinal && !final)} onClick={render}>
        Render new take
      </button>
      <Failure failure={failure} />
    </div>
  );
}
