import type { PlayScreenDTO } from "@app/types/modules/boards/dto";

/** A section of the page and the screens it holds, as a read of a prototype says it. */
export interface PlayFlow {
  id: string | null;
  name: string;
  within: string | null;
  screens: readonly string[];
}

/** A section's screens, played one after the other (PRO-22): the page's own stand in one of no name. */
export interface Journey extends Omit<PlayFlow, "screens"> {
  screens: readonly PlayScreenDTO[];
}

/** What a screen is drawn for. A tablet's is played as a computer's: both are wider than a hand. */
export type ScreenKind = "phone" | "computer";
const PHONE_W = 500;
export const kindOf = (width: number): ScreenKind => (width <= PHONE_W ? "phone" : "computer");

/** The page's screens by journey, each screen in one: what no section holds comes first. */
export function journeysOf(
  screens: readonly PlayScreenDTO[],
  flows: readonly PlayFlow[] = [],
): Journey[] {
  const left = new Map(screens.map((screen) => [screen.id, screen]));
  const named = flows.map((flow) => ({
    ...flow,
    screens: flow.screens.flatMap((id) => {
      const screen = left.get(id);
      return screen && left.delete(id) ? [screen] : [];
    }),
  }));
  const own = named.find(({ id }) => id === null);
  const loose = {
    id: null,
    name: "",
    within: null,
    screens: [...(own?.screens ?? []), ...left.values()],
  };
  return [loose, ...named.filter((one) => one !== own)].filter((one) => one.screens.length > 0);
}

/** The words of a file's name that say what it is drawn for, a usual width among them, not what it shows. */
const KIND_WORDS =
  /(?:^|[-_.])(?:mobile|phone|iphone|tel|telephone|tablet|tablette|ipad|desktop|computer|ordinateur|ordi|360|375|390|393|402|412|430|768|820|1024|1280|1440|1920)(?=[-_.]|$)/g;
const subjectOf = (path: string) =>
  path
    .replace(/\.html$/, "")
    .replace(KIND_WORDS, "")
    .replace(/^[-_.]+/, "");

/** The same screen drawn for the other kind (PRO-19): `cart.html` and `cart-mobile.html`. */
export function twinOf(
  screens: readonly PlayScreenDTO[],
  screen: PlayScreenDTO,
  kind: ScreenKind,
): PlayScreenDTO | null {
  if (kindOf(screen.w) === kind) return screen;
  const subject = subjectOf(screen.path);
  return screens.find((one) => kindOf(one.w) === kind && subjectOf(one.path) === subject) ?? null;
}

/** A journey as it is chosen (PRO-26): its screens by what they are drawn for, wherever the page lays them. */
export interface Choice {
  journey: Journey;
  screens: Readonly<Record<ScreenKind, readonly PlayScreenDTO[]>>;
}

/**
 * The page's journeys, each with its screens drawn for a hand beside those drawn for a computer. A page
 * often keeps all its phones in one section: each goes to the journey of the screen it is the twin of
 * (PRO-19), and what has none stays a journey of its own.
 */
export function choicesOf(journeys: readonly Journey[]): Choice[] {
  const homes = new Map<string, Journey>();
  for (const journey of journeys)
    for (const { w, path } of journey.screens)
      if (kindOf(w) === "computer" && !homes.has(subjectOf(path)))
        homes.set(subjectOf(path), journey);
  const choices = new Map(
    journeys.map((journey) => [
      journey,
      { phone: [] as PlayScreenDTO[], computer: [] as PlayScreenDTO[] },
    ]),
  );
  for (const journey of journeys)
    for (const screen of journey.screens) {
      const kind = kindOf(screen.w);
      const home = kind === "phone" ? homes.get(subjectOf(screen.path)) : undefined;
      choices.get(home ?? journey)?.[kind].push(screen);
    }
  // A hand's screens follow the order of the ones they are the twins of.
  return [...choices].flatMap(([journey, { phone, computer }]) => {
    if (phone.length + computer.length === 0) return [];
    const places = new Map(computer.map(({ path }, place) => [subjectOf(path), place]));
    const placeOf = ({ path }: PlayScreenDTO) => places.get(subjectOf(path)) ?? computer.length;
    return [
      { journey, screens: { computer, phone: phone.sort((a, b) => placeOf(a) - placeOf(b)) } },
    ];
  });
}

/** The tallest window a screen is played in, by its width: past it, its page scrolls as on a device. */
const TALLEST = { phone: 932, tablet: 1180, computer: 1000 };
/** The widest a tablet is held, and how flat a computer's window may be, in heights for a width. */
const TABLET_W = 1000;
const FLATTEST = 0.6;

/**
 * The window a screen is played in, at the size it was drawn, and the scale that shows it whole in the
 * room. A computer's is as tall as the room lets it be, as a browser's; a hand's keeps its shape.
 */
export function windowIn(
  { w, h, frameH }: Pick<PlayScreenDTO, "w" | "h" | "frameH">,
  room: { w: number; h: number },
): { w: number; h: number; scale: number } {
  const drawn = Math.min(h, frameH);
  if (w <= TABLET_W) {
    const tall = Math.min(drawn, w <= PHONE_W ? TALLEST.phone : TALLEST.tablet);
    return { w, h: tall, scale: Math.min(1, room.w / w, room.h / tall) };
  }
  const across = Math.min(1, room.w / w);
  const tall = Math.min(drawn, TALLEST.computer, Math.max(room.h / across, w * FLATTEST));
  return { w, h: tall, scale: Math.min(across, room.h / tall) };
}

/**
 * Whether a screen run for real has a window so wide to itself (PRO-07). One drawn for a hand has a
 * hand's alone: across a computer's, its page would stand at the left edge, or be stretched.
 */
export const fillsWindow = (w: number, across: number): boolean =>
  w > TABLET_W || across <= (w <= PHONE_W ? PHONE_W : TABLET_W);

/** Words as they are searched: no accent, no capital. */
export const plain = (words: string) =>
  words.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

/** A state's name as a person reads it: `no-result`, "No result". */
export function stateLabel(name: string): string {
  const words = name.replaceAll("-", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}
