// What the Studio panel and the row studio controls share. Client-safe: plain types and fetch.
import type { AiStatus } from "../lib/ai-types.ts";
import type { AssetTags } from "../lib/authoring.ts";
import type { AutoCompile } from "../lib/compile-report.ts";
import type { Mode, Row } from "../lib/rows.ts";
import { call, type Notice } from "./api.ts";

export type StudioContext = {
  revisions?: Record<string, string> | undefined;
  packId: string;
  mode: Mode;
  busy: boolean;
  rows: readonly Row[];
  /** The local AI helper's state; `null` while the first check runs. */
  ai: AiStatus | null;
  /** The model the author picked; empty means the server's default. */
  aiModel: string;
  /** Run a server call with the busy flag and error notice; resolves true when it worked. */
  run: (where: string, job: () => Promise<void>) => Promise<boolean>;
  /** After a write: show the compile-on-save result and reload the pack. */
  afterWrite: (result: { compile?: AutoCompile | undefined }) => void;
  notify: (notice: Notice) => void;
};

/** True when the AI helper can take a request. */
export const aiReady = (ctx: StudioContext): boolean => ctx.ai?.available === true;

/** Ask the local AI helper. Its answer is a suggestion; nothing is saved. */
export const askAi = <T>(ctx: StudioContext, task: string, body: Record<string, unknown>) =>
  call<T>("/api/ai", "POST", {
    pack: ctx.packId,
    task,
    ...(ctx.aiModel ? { model: ctx.aiModel } : {}),
    ...body,
  });

export type DraftRequest = {
  id: string;
  kind: string;
  file?: File | undefined;
  text?: string | undefined;
  prompt?: string | undefined;
  pool?: string | undefined;
  tags?: AssetTags | undefined;
};

/** Add a draft asset (a dropped file or a brainstormed variant). Always a draft (DEC-384). */
export async function addDraft(ctx: StudioContext, draft: DraftRequest): Promise<void> {
  const form = new FormData();
  form.set("pack", ctx.packId);
  form.set("id", draft.id);
  form.set("kind", draft.kind);
  if (draft.file) form.set("file", draft.file);
  if (draft.text) form.set("text", draft.text);
  if (draft.prompt) form.set("prompt", draft.prompt);
  if (draft.pool) form.set("pool", draft.pool);
  if (draft.tags) form.set("tags", JSON.stringify(draft.tags));
  ctx.afterWrite(await call<{ compile?: AutoCompile }>("/api/studio/draft", "POST", form));
}
