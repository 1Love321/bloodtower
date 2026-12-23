import { readFileSync } from "node:fs";
import { propose } from "../../apps/artdesign/lib/server/brief.ts";
import { loadConfig } from "../../apps/artdesign/lib/server/config.ts";
import { workRoot } from "../../apps/artdesign/lib/server/pair.ts";

const [thread, pinId, revision] = process.argv.slice(2);
if (!thread || !pinId || !revision)
  throw new Error("Expected originating thread ID, pinId and briefRevision from context.");
await propose(workRoot(), loadConfig(), thread, pinId, revision, readFileSync(0, "utf8"));
process.stdout.write("Proposal ready for review in ArtDesign.\n");
