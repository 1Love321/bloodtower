"use client";

// The favourites and notes on a piece's takes (#1246), as every view sees them.
import { useCallback, useEffect, useState } from "react";
import type { Mark, Marks } from "../../lib/server/marks.ts";
import { asNotice, call } from "../api.ts";

export type TakeMarks = {
  of: (take: string) => Mark;
  /** Nothing can be marked until the kept marks are here. */
  ready: boolean;
  error: string;
  /** Resolves true once it is kept. */
  set: (take: string, change: { favourite?: boolean; note?: string }) => Promise<boolean>;
};

const NONE: Mark = {};

export function useMarks(pack: string, row: string): TakeMarks {
  const [kept, setKept] = useState<Marks | null>(null);
  const [error, setError] = useState("");
  const ask = useCallback(
    async (change: Record<string, unknown>) => {
      try {
        setKept(await call<Marks>("/api/marks", "POST", { pack, row, ...change }));
        setError("");
        return true;
      } catch (failure) {
        const notice = asNotice(failure);
        console.error(`[${notice.code}] marks of ${row}: ${notice.message}`);
        setError(`${notice.code} · ${notice.message}`);
        return false;
      }
    },
    [pack, row],
  );
  useEffect(() => {
    void ask({});
  }, [ask]);
  return {
    of: (take) => kept?.[take] ?? NONE,
    ready: kept !== null,
    error,
    set: (take, change) => ask({ take, ...change }),
  };
}
