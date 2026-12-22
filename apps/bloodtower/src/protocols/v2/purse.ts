/**
 * The starting purse on the TV (#1185). The TV rolls the die for `PURSE_ROLL_MS`, then the total
 * stays up. The host offers no way on until `PURSE_REVEAL_MS` after the press, so one eager tap
 * cannot cut the moment short: the total gets about four seconds.
 */
export const PURSE_ROLL_MS = 2_800;
export const PURSE_REVEAL_MS = 7_000;
