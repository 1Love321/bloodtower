"use client";

// The board of one piece (#1248), shared by the views that show it.
import { useCallback, useEffect, useState } from "react";
import type { Pin, Ref } from "../../../lib/server/board.ts";
import { asNotice, call } from "../../api.ts";

export type Board = {
  pins: readonly Pin[];
  loading: boolean;
  error: string;
  /** What is being pinned or removed now. */
  working: string | null;
  has: (ref: Ref) => Pin | undefined;
  pin: (ref: Ref) => Promise<boolean>;
  unpin: (id: string) => Promise<boolean>;
  reload: () => Promise<boolean>;
  urlOf: (pin: Pin) => string;
};

export const refKey = (ref: Ref): string =>
  ref.from === "packs" ? `packs ${ref.pack} ${ref.row}` : `${ref.from} ${ref.id}`;

export function useBoard(pack: string, row: string): Board {
  const [pins, setPins] = useState<Pin[] | null>(null);
  const [error, setError] = useState("");
  const [working, setWorking] = useState<string | null>(null);
  const ask = useCallback(
    async (body: Record<string, unknown>, what: string | null) => {
      setWorking(what);
      try {
        setPins(await call<Pin[]>("/api/board", "POST", { pack, row, ...body }));
        setError("");
        return true;
      } catch (failure) {
        const notice = asNotice(failure);
        console.error(`[${notice.code}] board of ${row}: ${notice.message}`);
        setError(`${notice.message} (${notice.code})`);
        return false;
      } finally {
        setWorking(null);
      }
    },
    [pack, row],
  );
  const reload = useCallback(() => ask({ action: "list" }, null), [ask]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return {
    pins: pins ?? [],
    loading: pins === null && error === "",
    error,
    working,
    has: (ref) => pins?.find((item) => refKey(item.ref) === refKey(ref)),
    pin: (ref) => ask({ action: "pin", ref }, refKey(ref)),
    unpin: (id) => ask({ action: "unpin", id }, id),
    reload,
    urlOf: (pin) => `/api/board?${new URLSearchParams({ pack, row, id: pin.id })}`,
  };
}
