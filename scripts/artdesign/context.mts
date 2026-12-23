import { loadConfig } from "../../apps/artdesign/lib/server/config.ts";
import { creativeContext } from "../../apps/artdesign/lib/server/context.ts";
import { workRoot } from "../../apps/artdesign/lib/server/pair.ts";

const thread = process.argv[2];
if (!thread) throw new Error("Expected the originating T3 thread ID.");
process.stdout.write(
  JSON.stringify(await creativeContext(workRoot(), thread, loadConfig())) + "\n",
);
