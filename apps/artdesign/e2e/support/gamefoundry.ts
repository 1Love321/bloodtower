// A simulated GameFoundry for one spec, at the address the app under test looks for the real one.
import { serveSimulated, simulated } from "../../lib/server/gamefoundry/simulated.ts";

export const newGamefoundry = simulated;

export const startGamefoundry = (sim = simulated()): Promise<() => Promise<void>> =>
  serveSimulated(sim, Number(process.env.GF_E2E_GAMEFOUNDRY));
