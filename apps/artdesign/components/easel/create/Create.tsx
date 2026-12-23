"use client";

// One door for takes (#1251): drop, paste or choose a file, or have one painted from the brief. A take
// added here is kept on this computer. The pack does not change until the author uses it.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Candidate } from "../../../lib/server/candidates.ts";
import { asNotice, call } from "../../api.ts";
import { RenderTake } from "../../RenderTake.tsx";
import { canDecode, decodeBytes, Unopened } from "../sound/decode.ts";
import { isPicture } from "../takes.ts";
import type { EaselPart, EaselView } from "../view.ts";
import { Paint } from "./Paint.tsx";
import "./create.css";

const PICTURES = "image/png,image/jpeg,image/webp";
const RECORDINGS = "audio/wav,audio/mpeg,audio/ogg,audio/mp4,.wav,.mp3,.ogg,.m4a";

const filesOf = (data: DataTransfer | null): File[] => [...(data?.files ?? [])];

/** Add files as takes, one after the other, and stand the last one on the easel. */
function useAdd(view: EaselView) {
  const { ctx, row, reload, pick } = view;
  const sound = !isPicture(row);
  const [adding, setAdding] = useState(false);
  const [said, setSaid] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const busy = useRef(false);
  const add = async (files: readonly File[]) => {
    // A second drop while one is being added would race it for the easel.
    if (busy.current || files.length === 0) return;
    busy.current = true;
    // Stay here: the view would otherwise follow what the piece needs next, and hide what went wrong.
    view.go("Create");
    setAdding(true);
    setSaid("");
    const failed: string[] = [];
    let last: string | null = null;
    let count = 0;
    for (const file of files) {
      const form = new FormData();
      form.set("action", "import");
      form.set("pack", ctx.packId);
      form.set("row", row.key);
      form.set("file", file);
      try {
        // The page is what plays a recording, so it is opened here before it is kept.
        if (sound && canDecode()) await decodeBytes(await file.arrayBuffer());
        last = (await call<Candidate>("/api/workbench", "POST", form)).id;
        count += 1;
      } catch (failure) {
        const notice =
          failure instanceof Unopened
            ? { code: failure.code, message: "This does not open as a recording." }
            : asNotice(failure);
        console.error(`[${notice.code}] add a take: ${notice.message}`);
        failed.push(`${file.name}: ${notice.message} (${notice.code})`);
      }
    }
    if (last) {
      await reload();
      pick(last);
      setSaid(count === 1 ? "Added." : `Added ${count} takes.`);
    }
    setErrors(failed);
    setAdding(false);
    busy.current = false;
  };
  return { adding, said, errors, add, refuse: (why: string) => setErrors([why]) };
}

/** Every way to add a take, beside the one on the easel. */
export function CreateSide({ view }: { view: EaselView }) {
  const { ctx, row, brief } = view;
  const picture = isPicture(row);
  const what = picture ? "picture" : "recording";
  const { adding, said, errors, add, refuse } = useAdd(view);
  const [over, setOver] = useState(false);
  const asset = (row.value ?? {}) as { file?: string; status?: string };
  const editable = !row.readOnly && row.editPath !== undefined && !row.suppressed;
  const onPaste = useRef<(event: ClipboardEvent) => void>(() => {});
  onPaste.current = (event) => {
    if ((event.target as HTMLElement | null)?.closest?.("input,textarea,[contenteditable]")) return;
    if (document.querySelector("dialog[open]")) return;
    const files = filesOf(event.clipboardData);
    event.preventDefault();
    if (files.length > 0) void add(files);
    else refuse(`There is no ${what} to paste. Copy the ${what} itself, not its link.`);
  };
  const onDrop = useRef<(event: DragEvent) => void>(() => {});
  onDrop.current = (event) => {
    event.preventDefault();
    setOver(false);
    const files = filesOf(event.dataTransfer);
    if (files.length > 0) void add(files);
    else refuse(`That was a link, not a file. Copy the ${what} and paste it, or save it first.`);
  };
  // The whole window takes the drop: nobody has to aim, and a miss never leaves the app.
  useEffect(() => {
    const paste = (event: ClipboardEvent) => onPaste.current(event);
    const drop = (event: DragEvent) => onDrop.current(event);
    const drag = (event: DragEvent) => {
      event.preventDefault();
      setOver(true);
    };
    const leave = (event: DragEvent) => {
      if (event.relatedTarget === null) setOver(false);
    };
    window.addEventListener("paste", paste);
    window.addEventListener("drop", drop);
    window.addEventListener("dragover", drag);
    window.addEventListener("dragleave", leave);
    return () => {
      window.removeEventListener("paste", paste);
      window.removeEventListener("drop", drop);
      window.removeEventListener("dragover", drag);
      window.removeEventListener("dragleave", leave);
    };
  }, []);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  /** A painting can take minutes. It joins the takes, but only stands on the easel if it is awaited. */
  const painted = useCallback(
    async (id: string) => {
      await view.reload();
      if (mounted.current) view.pick(id);
    },
    [view.reload, view.pick],
  );
  return (
    <aside className="easel-side" aria-label="Beside the piece">
      <section className="create-add">
        <h2>Add a take</h2>
        <label className="create-drop" data-over={over || undefined}>
          <input
            type="file"
            multiple
            accept={picture ? PICTURES : RECORDINGS}
            disabled={adding}
            aria-label={`Choose a ${what}`}
            onChange={(event) => {
              const files = [...(event.target.files ?? [])];
              event.target.value = "";
              void add(files);
            }}
          />
          <span>{adding ? "Adding…" : `Drop a ${what} here`}</span>
          <span>or paste, or choose a file</span>
        </label>
        <p role="status">{said}</p>
        {errors.map((line) => (
          <p role="alert" key={line}>
            {line}
          </p>
        ))}
      </section>
      {editable ? (
        <>
          {picture && <Paint view={view} onPainted={painted} />}
          {!row.id.startsWith("glow.") && (
            <details className="create-render">
              <summary>Make a draft with asset-studio</summary>
              <p>
                Uses the renderer set up on this computer and the saved brief. It becomes the draft
                at once, and the earlier file is kept.
              </p>
              {brief.dirty ? (
                <p className="easel-note">Save the brief first.</p>
              ) : (
                <RenderTake
                  ctx={ctx}
                  id={row.id}
                  name={view.title}
                  picture={picture}
                  isFinal={asset.file !== undefined && asset.status !== "draft"}
                  confirm={(message) => window.confirm(message)}
                  onDone={() => view.go("Review")}
                />
              )}
            </details>
          )}
        </>
      ) : (
        <p className="easel-note">
          This piece belongs to another pack, so it cannot be made here. Takes you add stay on this
          computer.
        </p>
      )}
    </aside>
  );
}

/** Create, for a picture: the take on the stage, and beside it every way to add another. */
export const createWith =
  (Stage: EaselPart): EaselPart =>
  (view) => (
    <>
      <Stage {...view} />
      <CreateSide view={view} />
    </>
  );
