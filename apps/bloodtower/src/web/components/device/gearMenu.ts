/** Loremaster help lines (C2 feature 04 screen spec, 2026-10-31). */
export const HELP_LINES: Record<string, string> = {
  join: "Scan the code with each iPad to join the table.",
  claim: "Tap Pick for the hero this iPad speaks for at the table.",
  waiting: "The table is getting ready. This iPad will move on by itself.",
  "base-board-setup":
    "Lay out the board and pieces as shown. Tap Board is set up when the table is ready.",
  "tower-choice": "Tap Connect Tower to play with the tower, or Play without Tower for tonight.",
  connecting: "The app is reaching the tower. Keep it switched on and close by.",
  "tower-facing":
    "Tap Light one side, then find the lit side of the Tower and tap the kingdom it faces.",
  "tower-failed":
    "The tower didn't answer. Check it's on, then tap Connect Tower or Play without Tower.",
  volume: "Set how loud the tower is. Press a volume to hear it, then tap Keep.",
  "pick-story": "Tap the story you want to play tonight.",
  "story-settings":
    "Any iPad can change these, and the TV shows what is chosen. Tap Continue when the table agrees.",
  "starting-purse":
    "Roll once for the gold the party starts with. The die has four sides, each as likely as the next.",
  play: "The game is on. Follow the prompts on this iPad and the Story board.",
  paused: "The game is paused and nothing moves. Tap Resume to play on.",
  "tower-lost": "The tower stopped answering and the game waits. Tap Reconnect, or Go on without.",
  "piece-check": "Set the pieces back where the saved game had them. Tap Done after each step.",
  "skull-count":
    "Tap how many skulls stand on each building. The app works out how many are inside the Tower, and Continue shows it all when you play on.",
  "glyphs-facing": "Tell the app which glyphs you can see on the tower.",
  "session-screen": "Your saved games are here. Tap Continue for the last one, or New game.",
  "game-stats": "Here's how tonight went. Rate it if you like, then tap Play again.",
  "session-over":
    "The night is over. To play again, open the Story board on the TV and scan its code.",
  "day-on-the-board": "A new day begins. Move your heroes, then choose where to go.",
  "event-scene":
    "Something happened on the road. Make a choice if one is shown; the scene moves on by itself.",
  "building-menu": "Choose what to do in this building, or Leave.",
  // C4/09 and C4/10 (Loremaster 2026-10-31): the battle's two help sheets.
  "battle-board":
    "Pick Fight or Retreat on your iPad, then Attack, Cast a spell, Spend an Advantage, Drink a potion or Guard.",
  "round-picker":
    "Choose Fight or Retreat, then each hero picks Attack, Cast a spell, Spend an Advantage, Drink a potion or Guard. The round starts when everyone has picked.",
  // C5/08 Copy `help.boss-screen` (Loremaster 2026-10-31): every state of The Warden's battle.
  "boss-screen": "The Warden's last battle. Pick Fight or Retreat on your iPad, then your action.",
  // C4/11 (Loremaster 2026-10-31): the reward, retreat and fall states share one sheet.
  "reward-and-retreat": "Tap Give to {hero} on an iPad to choose who takes the card.",
  "quest-scene": "A quest is in front of you. Pick one of its options.",
  // C4/12 Copy `help.tomb-screens` (Loremaster 2026-10-31): every state of the Tomb.
  "tomb-screens":
    "Pick Left, Ahead or Right on your iPad, then Listen, Bold or On guard on that card. Tap Leave to get out.",
  // C5/07 Copy `help.tower-screens` (Loremaster 2026-10-31): every state of the Tower.
  "tower-screens":
    "Tap Open the next door to go deeper. Tap Rest at a shrine, or Retreat to fall back.",
  // C4/14 Copy `help.fight-buttons` (Loremaster 2026-10-31): any choice that offers Fight.
  "fight-buttons":
    "Tap Fight to start a battle, or Go around or Pay them off to avoid it. At The Ambush, Pay the toll instead. In a scene, Fight sits beside the scene's other choice.",
  "chapter-card": "This is your chapter goal. Finish it before the days run out.",
  "set-the-table":
    "Tick the rows that show as an aid, then tap Done. You do not have to tick them all.",
  // C4/13 Copy `help.seal-break-live`: the close Scroll through the freed skulls, with the tower.
  "seal-break-live":
    "Tick the rows on Set the table as an aid, then tap Done. Then put the skulls that fell out on buildings and tap Done. If one took a building's 4th skull, tap A building fell.",
  "outcome-scene": "The chapter is over. See how it ended; the game stats come next.",
  // C5/09 Copy `help.finale-and-endings`: the last choice and the ending it plays.
  "finale-and-endings":
    "Each hero taps Shatter the shard or Swear the oath. A tie means one more vote, then the app draws.",
};

/** The sheet for a screen, in words. A name it leaves open reads as any hero. */
export const helpText = (screen: string): string =>
  (HELP_LINES[screen] ?? HELP_LINES.play ?? "").replace("{hero}", "a hero");

type QuestChoice = { phase?: string; options?: readonly { fight?: boolean | undefined }[] };
type EventChoice = { stage?: string; options?: readonly { optionId?: string }[] };

/** The help sheet a play view shows: the outcome, event, quest, or the gear's own (C3/12, C3/14, C3/16). */
export const helpScreenFor = (
  view: {
    screen?: string | undefined;
    gear?: { helpScreen?: string | undefined } | undefined;
    table?:
      | {
          building?: { quest?: QuestChoice | null | undefined } | null | undefined;
          event?: EventChoice | null | undefined;
          tomb?: unknown;
          tower?: unknown;
          outcome?: { stage?: string; lead?: string | null | undefined } | null | undefined;
          lastChoice?: unknown;
        }
      | null
      | undefined;
  },
  inEvent: boolean,
  battle: string | null = null,
): string | undefined => {
  const onPlay = !view.screen || view.screen === "play";
  const quest = view.table?.building?.quest;
  const event = view.table?.event;
  const fight =
    onPlay &&
    ((inEvent &&
      event?.stage === "choose" &&
      event.options?.some((option) => option.optionId === "fight") === true) ||
      (quest?.phase === "choose" &&
        quest.options?.some((option) => option.fight === true) === true));
  // The last choice and its ending's own beats (C5/09), before the outcome scene they lead into.
  const outcome = view.table?.outcome;
  if (onPlay && (view.table?.lastChoice || outcome?.stage === "drawn" || outcome?.lead)) {
    return "finale-and-endings";
  }
  return onPlay && view.table?.outcome
    ? "outcome-scene"
    : onPlay && view.table?.tomb
      ? "tomb-screens"
      : battle
        ? battle
        : onPlay && view.table?.tower
          ? "tower-screens"
          : fight
            ? "fight-buttons"
            : inEvent
              ? "event-scene"
              : onPlay && view.table?.building?.quest
                ? "quest-scene"
                : view.gear?.helpScreen;
};

export const MENU_VERSION = "v0.0.0";

const ONLY_IN_GAME = "Only in a game.";
const TOWER_CONNECTED = "The tower is connected.";
/** Copy slot `gear.volume.no-tower` (Loremaster, step 45): Volume is greyed without the tower. */
export const VOLUME_NO_TOWER = "Only with the tower.";
/** Copy slot `items.empty` (locked 2026-10-31, Loremaster): no hero holds a potion or item. */
export const NO_ITEMS = "No potions or items to use.";
const OPEN_ELSEWHERE = "Open on another iPad.";
const SESSION_OVER = "The session is over.";
const GAME_ENDED = "Not available right now.";
const COUNTING = "Finish the skull count first.";
/** [COPY: split-party-none] Loremaster slot (step 45): nobody can split off or rejoin now. */
export const SPLIT_NONE = "[COPY: split-party-none]";

export type MenuContext = {
  inGame: boolean;
  beforeBegin: boolean;
  sessionScreen: boolean;
  towerConnected: boolean;
  partySplit: boolean;
  /** Some hero holds a potion or item (CU/13). Absent: nothing held. */
  itemsHeld?: boolean;
  /** Split party has a pick or a queued action to cancel (PT-18). Absent: nothing to pick. */
  regroupOpen?: boolean;
  blockedItem: string | null;
  /** Done for tonight was confirmed: every item is disabled with a reason (DEC-713). */
  sessionOver?: boolean;
  /** The table counts the skulls (#1223): the game holds still, so every item waits. */
  counting?: boolean;
  /** Abandon game is on offer: a game is on and has not ended (#1255). */
  abandonOffered?: boolean;
};

export type GearGroup = "Look up" | "Table" | "Leave";

export type GearRow = {
  id: string;
  group: GearGroup;
  label: string;
  enabled: boolean;
  reason: string | null;
  panel: boolean;
};

const row = (
  ctx: MenuContext,
  id: string,
  group: GearGroup,
  label: string,
  enabled: boolean,
  reason: string | null,
  panel: boolean,
): GearRow => {
  if (ctx.blockedItem === id && enabled) {
    return { id, group, label, enabled: false, reason: OPEN_ELSEWHERE, panel };
  }
  return { id, group, label, enabled, reason: enabled ? null : reason, panel };
};

/** The gear list in DEC-229 order. Disabled rows stay visible. */
export const gearRows = (ctx: MenuContext): GearRow[] => {
  const lookEnabled = ctx.inGame || ctx.beforeBegin;
  const splitLabel = ctx.partySplit ? "Rejoin party" : "Split party";
  const rows: GearRow[] = [
    row(ctx, "current-party", "Look up", "Current party", ctx.inGame, ONLY_IN_GAME, true),
    row(ctx, "look-up", "Look up", "Look up", lookEnabled, ONLY_IN_GAME, true),
    row(ctx, "game-board-setup", "Table", "Game board setup", true, null, true),
    // DEC-978: read-only; it needs a game to look at, and costs nothing.
    row(ctx, "check-the-board", "Table", "Check the Board", ctx.inGame, ONLY_IN_GAME, true),
    row(ctx, "volume", "Table", "Volume", ctx.towerConnected, VOLUME_NO_TOWER, true),
    row(
      ctx,
      "split-party",
      "Table",
      splitLabel,
      ctx.inGame && ctx.regroupOpen === true,
      ctx.inGame ? SPLIT_NONE : ONLY_IN_GAME,
      true,
    ),
    row(
      ctx,
      "use-potion",
      "Table",
      "Use a potion or item",
      ctx.inGame && ctx.itemsHeld === true,
      ctx.inGame ? NO_ITEMS : ONLY_IN_GAME,
      true,
    ),
    row(ctx, "change-who-holds-whom", "Table", "Change who holds whom", true, null, true),
    row(ctx, "join-another-ipad", "Table", "Join another iPad", true, null, true),
    row(ctx, "tower", "Table", "Tower", !ctx.towerConnected, TOWER_CONNECTED, true),
    row(ctx, "pause-resume", "Table", "Pause/Resume", ctx.inGame, ONLY_IN_GAME, false),
    row(ctx, "save-and-quit", "Leave", "Stop for tonight", ctx.inGame, ONLY_IN_GAME, false),
    row(
      ctx,
      "abandon-game",
      "Leave",
      "Abandon game",
      ctx.inGame && ctx.abandonOffered === true,
      ctx.inGame ? GAME_ENDED : ONLY_IN_GAME,
      false,
    ),
  ];
  const reason = ctx.sessionOver ? SESSION_OVER : ctx.counting ? COUNTING : null;
  return reason ? rows.map((item) => ({ ...item, enabled: false, reason })) : rows;
};

export const menuContextFromOffers = (quit: boolean): MenuContext => ({
  inGame: quit,
  beforeBegin: false,
  sessionScreen: !quit,
  // Outside a game with no gear snapshot the Tower stays greyed, as before.
  towerConnected: !quit,
  partySplit: false,
  blockedItem: null,
});
