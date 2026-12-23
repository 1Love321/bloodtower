"use client";

import { type ReactNode, useEffect, useState } from "react";
import {
  type CapturedPageError,
  installConsoleCapture,
  installPageCapture,
} from "../../lib/pageCapture.ts";
import { reportPageLog } from "../../lib/pageLog.ts";
import { MistCard } from "./MistCard.tsx";
import { PageErrorBoundary } from "./PageErrorBoundary.tsx";

/**
 * On every page: a React error boundary, `window.onerror`, `unhandledrejection`, and
 * `console.error` / `console.warn`. An error the page cannot recover from shows the mist card.
 * The line is shipped either way.
 */
export function PageCapture({ children }: { children: ReactNode }) {
  const [mist, setMist] = useState<CapturedPageError | null>(null);

  useEffect(() => {
    const stopPage = installPageCapture(window, (captured) => {
      void reportPageLog({ level: "error", code: captured.code, message: captured.message });
      setMist(captured);
    });
    const stopConsole = installConsoleCapture(window, (captured) => {
      void reportPageLog({
        level: captured.level,
        code: captured.code,
        message: captured.message,
      });
    });
    return () => {
      stopPage();
      stopConsole();
    };
  }, []);

  return (
    <PageErrorBoundary
      onError={(captured) => {
        void reportPageLog({ level: "error", code: captured.code, message: captured.message });
      }}
    >
      {mist ? <MistCard code={mist.code} /> : children}
    </PageErrorBoundary>
  );
}
