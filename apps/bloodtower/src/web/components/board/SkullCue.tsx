"use client";

import type { SkullCueView } from "../../../protocols/v2/views.ts";

/** What the Tower waits for, or has (#1188, DEC-1004). Over any scene of a turn; display only. */
export function SkullCue({ cue }: { cue: SkullCueView }) {
  return (
    <p className="bt-skull-cue" data-skull-cue={cue.state} role="status">
      {cue.text}
    </p>
  );
}
