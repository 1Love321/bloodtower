// Artdesign's error codes. Every error shown to the author carries one (decision 0003).

export const ERROR_CODES = {
  GF_PACKS_ROOT: "The packs folder cannot be read.",
  GF_PACK_UNKNOWN: "No pack with that id.",
  GF_PACK_READ: "A pack.json cannot be read.",
  GF_PACK_INVALID: "The pack does not pass the pack-v3 schema.",
  GF_PACK_WRITE: "The pack.json cannot be written.",
  GF_BASE_MISSING: "The base pack a story extends cannot be found.",
  GF_BASE_READONLY: "Base is read-only in story mode.",
  GF_READONLY: "This row cannot be edited.",
  GF_ROW_UNKNOWN: "No row with that key.",
  GF_NOT_STORY: "Extend and Override work only in story mode.",
  GF_NOT_INHERITED: "Only an inherited base row can be extended or overridden.",
  GF_EXTEND_ASSET: "Only a pool asset can be extended; override other assets.",
  GF_MEDIA_PATH: "That media path is outside the pack.",
  GF_MEDIA_READ: "The media file cannot be read.",
  GF_MEDIA_MISSING: "The pack folder has no such media file.",
  GF_MEDIA_ELSEWHERE: "The media file was never downloaded: git-lfs left a pointer in its place.",
  GF_MEDIA_DAMAGED: "The media file is empty or cut short.",
  GF_MEDIA_DOWNLOAD: "git-lfs could not download the media file.",
  GF_MEDIA_LOAD: "A thumbnail or audio file failed to load.",
  GF_MEDIA_DECODE: "An audio file cannot be decoded for its waveform and loudness.",
  GF_MEDIA_PLAY: "An audition could not start playing.",
  GF_STAGE: "The stage preview hit a problem.",
  GF_AUTHORING_READ: "A gamefoundry.json cannot be read.",
  GF_AUTHORING_INVALID:
    "A gamefoundry.json (anchors, history, disabled variants, beat bindings) is invalid.",
  GF_AUTHORING_WRITE: "A gamefoundry.json cannot be written.",
  GF_BINDING_INVALID: "The beat binding is invalid.",
  GF_NOT_EDITABLE: "This entry has the wrong type for that edit.",
  GF_COMPILE: "The compiler failed to run.",
  GF_STUDIO: "The asset studio refused or failed the action.",
  GF_RENDERER_MISSING: "No renderer is set; set PACK_STUDIO_RENDERER.",
  GF_APPROVE_CONFIRM: "Approving to final needs the author's explicit confirmation (DEC-384).",
  GF_ASSET_EXISTS: "An asset or file with that id already exists.",
  GF_DROP_INVALID: "The dropped file or its draft asset is invalid.",
  GF_LOOK_ONLY: "The reference library is for looking only.",
  GF_AI_OFFLINE: "The local AI helper cannot be reached.",
  GF_AI_RESPONSE: "The local AI helper sent an answer Artdesign cannot use.",
  GF_BAD_REQUEST: "The request is malformed.",
  GF_EDIT_CONFLICT: "This piece changed after you opened it.",
  GF_INTERNAL: "An unexpected server error.",
  GF_NETWORK: "The server could not be reached.",
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

/** What a refused save ran into: the fields both sides changed, and what is stored now. */
export type EditConflict = { fields: string[]; stored: unknown };

export class GfError extends Error {
  readonly code: ErrorCode;
  readonly conflict: EditConflict | undefined;
  constructor(
    code: ErrorCode,
    message: string,
    options?: { cause?: unknown; conflict?: EditConflict },
  ) {
    super(message, options);
    this.name = "GfError";
    this.code = code;
    this.conflict = options?.conflict;
  }
}

export const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** The JSON an API route sends for a failure: `{ error: { code, message } }`. */
export type ApiError = {
  error: { code: string; message: string; conflict?: EditConflict | undefined };
};
