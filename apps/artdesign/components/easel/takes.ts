"use client";

// The takes of one piece (issue #1245): the file in use, the ones it replaced, and the files added
// on this computer. One list, so every view of the easel talks about the same takes by the same names.
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Row } from "../../lib/rows.ts";
import type { Candidate, candidates } from "../../lib/server/candidates.ts";
import { packMediaUrl } from "../../lib/stage.ts";
import { asNotice, call } from "../api.ts";

export type Take = {
  id: string;
  /** What the author calls it: "In use", "Earlier 1", "Take 3". */
  name: string;
  url: string;
  /** The same picture at tray size. */
  small: string;
  /** The pack plays this one now. */
  now: boolean;
  /** An added picture whose file is gone from this computer. */
  missing: boolean;
  /** The pack file behind it: in use, or replaced. */
  file?: string | undefined;
  /** The picture added on this computer behind it. */
  candidate?: Candidate | undefined;
};

type Listed = Awaited<ReturnType<typeof candidates>>;

const stem = (file: string): string => (file.split("/").pop() ?? "").replace(/\.[^.]+$/, "");
const media = (row: Row) => {
  const value = (row.value ?? {}) as { file?: unknown; rejects?: unknown };
  return {
    file: typeof value.file === "string" ? value.file : undefined,
    rejects: Array.isArray(value.rejects)
      ? value.rejects.filter((file): file is string => typeof file === "string")
      : [],
  };
};

export const candidateUrl = (item: { pack: string; row: string; id: string }, small = false) =>
  `/api/workbench?${new URLSearchParams({ pack: item.pack, row: item.row, id: item.id, size: small ? "thumb" : "full" })}`;

/** The takes in the order they were made. A flat stand-in is not a take. */
export function takesOf(row: Row, packId: string, listed: Listed): Take[] {
  const { file, rejects } = media(row);
  const owner = row.media?.pack ?? packId;
  const added = listed
    .filter((item): item is Exclude<typeof item, { unreadable: true }> => !("unreadable" in item))
    .sort((a, b) => a.created.localeCompare(b.created));
  const known = new Set(added.map((item) => item.id));
  const inPack = (name: string, path: string, now: boolean): Take => {
    const url = packMediaUrl(owner, path);
    return { id: path, name, url, small: `${url}&size=small`, now, missing: false, file: path };
  };
  return [
    ...rejects
      .filter((path) => path !== file && !known.has(stem(path)))
      .map((path, at) => inPack(`Earlier ${at + 1}`, path, false)),
    ...(file && row.media && !row.standIn && !known.has(stem(file))
      ? [inPack("In use", file, true)]
      : []),
    ...added.map((item, at) => {
      const now = file !== undefined && stem(file) === item.id;
      return {
        id: item.id,
        name: `Take ${at + 1}`,
        url: candidateUrl(item),
        small: candidateUrl(item, true),
        now,
        missing: item.missing,
        file: now ? file : undefined,
        candidate: item,
      };
    }),
  ];
}

export const isPicture = (row: Row): boolean =>
  row.section === "assets" &&
  row.kind === "atomic" &&
  (row.detail === "image" || row.detail === "portrait");

const SOUNDS = new Set(["voice", "sfx", "ambient", "music"]);
export const isSound = (row: Row): boolean =>
  row.section === "assets" && row.kind === "atomic" && SOUNDS.has(row.detail ?? "");

export function useTakes(packId: string, row: Row) {
  const [listed, setListed] = useState<{ key: string; items: Listed } | null>(null);
  const [error, setError] = useState("");
  const key = `${packId}/${row.key}`;
  const standing = (isPicture(row) || isSound(row)) && !row.suppressed;
  const reload = useCallback(async () => {
    if (!standing) return;
    try {
      const items = await call<Listed>("/api/workbench", "POST", {
        action: "list",
        pack: packId,
        row: row.key,
      });
      setListed({ key, items });
      setError("");
    } catch (failure) {
      const notice = asNotice(failure);
      console.error(`[${notice.code}] takes of ${row.key}: ${notice.message}`);
      setError(`${notice.code} · ${notice.message}`);
    }
  }, [key, packId, standing, row.key]);
  useEffect(() => {
    void reload();
  }, [reload]);
  const items = listed?.key === key ? listed.items : null;
  const takes = useMemo(() => takesOf(row, packId, items ?? []), [row, packId, items]);
  return {
    takes,
    /** The added pictures are still being read. */
    loading: standing && items === null && error === "",
    error,
    /** Added pictures whose records cannot be read. */
    unreadable: (items ?? []).filter((item) => "unreadable" in item).length,
    reload,
  };
}
