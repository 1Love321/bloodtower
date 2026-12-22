import { createLink, workRoot } from "../../apps/artdesign/lib/server/pair.ts";

const [thread, pack, row, origin = "http://localhost:4799"] = process.argv.slice(2);
if (!thread || !pack || !row)
  throw new Error("Expected originating thread ID, pack ID and row key.");
process.stdout.write(`${await createLink(workRoot(), thread, pack, row, origin)}\n`);
