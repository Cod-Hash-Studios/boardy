import {
  SCREEN_SIDES,
  SCREEN_STATE_PATTERN,
  type ScreenSide,
} from "@app/types/modules/screens/channel";

/** What a device's drawing is: its icon, and whether a hand turns it. */
type DeviceKind = "phone" | "tablet" | "computer";

/** The devices a screen is run in, each its whole display in the page's own pixels, held upright. */
export const DEVICES = {
  "iphone-se": { kind: "phone", w: 375, h: 667 },
  "iphone-16": { kind: "phone", w: 393, h: 852 },
  "galaxy-s24": { kind: "phone", w: 360, h: 780 },
  "ipad-air": { kind: "tablet", w: 820, h: 1180 },
  computer: { kind: "computer", w: 1440, h: 900 },
} as const satisfies Record<string, { kind: DeviceKind; w: number; h: number }>;
export type DeviceId = keyof typeof DEVICES;
export const DEVICE_IDS = Object.keys(DEVICES) as DeviceId[];

/** One of each kind, for the same screen side by side (PRO-10). */
const COMPARED = ["iphone-16", "ipad-air", "computer"] as const satisfies readonly DeviceId[];

/**
 * How the player shows a screen: at the size it was drawn, over the whole window, in a device, or in
 * three side by side.
 */
export type PlayView = "screen" | "window" | "compare" | DeviceId;
const PLAY_VIEWS: readonly PlayView[] = ["screen", "window", "compare", ...DEVICE_IDS];

/** Where the player is, as its address says it: a link to it opens the same. */
export interface PlayAt {
  screen: string | undefined;
  /** What was chosen to show it in; none, what suits it there. */
  as: PlayView | undefined;
  /** The device on its side (PRO-08). */
  turned: boolean;
  /** Its page's map over it (PRO-11): closed, the screen is shown as it was. */
  map: boolean;
  /** The screen laid over it, and where (PRO-15). */
  over: { screen: string; side: ScreenSide } | null;
  /** The state the screen is in (PRO-23), `null` as it is laid. */
  when: string | null;
}
/** The words of its address that say it. */
export type PlayWord = "screen" | "as" | "turned" | "map" | "over" | "side" | "when";

export const isDevice = (as: PlayView): as is DeviceId => as in DEVICES;

/** The devices a view shows the screen in: none at the size drawn or over the window. */
export const devicesOf = (as: PlayView): readonly DeviceId[] =>
  as === "compare" ? COMPARED : isDevice(as) ? [as] : [];

/** Reads its address: shown as suits it, and laid over in the middle, for any word of no list. */
export function playAtOf(read: (name: PlayWord) => string | null | undefined): PlayAt {
  const as = PLAY_VIEWS.find((view) => view === read("as"));
  const over = read("over");
  const when = read("when") ?? "";
  const side = SCREEN_SIDES.find((one) => one === read("side")) ?? "center";
  return {
    screen: read("screen") ?? undefined,
    as,
    turned: read("turned") === "1" && as !== undefined && canTurn(as),
    map: read("map") === "1",
    over: over ? { screen: over, side } : null,
    when: SCREEN_STATE_PATTERN.test(when) ? when : null,
  };
}

/** The part of the address that says it, what is as usual left out. */
export function playQueryOf({
  screen,
  as,
  turned,
  map,
  over,
  when,
}: PlayAt): Record<string, string> {
  return {
    ...(screen ? { screen } : {}),
    ...(as ? { as } : {}),
    ...(turned && as && canTurn(as) ? { turned: "1" } : {}),
    ...(map ? { map: "1" } : {}),
    ...(over ? { over: over.screen, side: over.side } : {}),
    ...(when ? { when } : {}),
  };
}

export const canTurn = (as: PlayView): boolean => isDevice(as) && DEVICES[as].kind !== "computer";

export function displayOf(id: DeviceId, turned: boolean): { w: number; h: number } {
  const { w, h } = DEVICES[id];
  return turned && canTurn(id) ? { w: h, h: w } : { w, h };
}

/** The casing drawn around a display, on each side, and the space between two. */
const CASING = 8;
export const DEVICE_GAP = 24;

/**
 * The one scale at which displays side by side are whole in the room, never over their own size: a
 * phone beside a computer is as much smaller as it is in the hand.
 */
export function scaleIn(
  displays: readonly { w: number; h: number }[],
  room: { w: number; h: number },
): number {
  const taken = displays.length * 2 * CASING + (displays.length - 1) * DEVICE_GAP;
  const across = displays.reduce((sum, { w }) => sum + w, 0);
  const tallest = Math.max(...displays.map(({ h }) => h));
  return Math.max(0, Math.min(1, (room.w - taken) / across, (room.h - 2 * CASING) / tallest));
}
