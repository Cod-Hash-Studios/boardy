"use client";

import type { PlayLink } from "@app/data/modules/live/hooks";
import type { PlayScreenDTO, PrototypeDTO } from "@app/types/modules/boards/dto";
import type { ScreenLink } from "@app/types/modules/screens/channel";
import { useSearchParams } from "next/navigation";
import { useLocale } from "next-intl";
import { useEffect, useState } from "react";
import { useIsHandset, useIsPhone } from "@/hooks/use-is-phone";
import { getPathname } from "@/i18n/navigation";
import {
  type Journey,
  journeysOf,
  kindOf,
  type PlayFlow,
  type ScreenKind,
  twinOf,
} from "./play-journeys";
import { PlayPlace } from "./play-place";
import { PlayState } from "./play-state";
import { AT_ONCE, useNear, useTrail } from "./play-trail";
import {
  canTurn,
  DEVICES,
  devicesOf,
  isDevice,
  type PlayAt,
  type PlayView,
  playAtOf,
} from "./play-view";
import type { Played } from "./play-window";

/** The screen a link names, by its file's name, relative or not, its query and anchor left aside. */
export function screenNamed(
  screens: readonly Pick<PlayScreenDTO, "id" | "path">[],
  href: string,
): string | null {
  const path = href.split(/[?#]/)[0]?.split("/").pop() ?? "";
  return screens.find((screen) => screen.path === path)?.id ?? null;
}

export type Href = Parameters<typeof getPathname>[0]["href"];

/** What is played, wherever it is shown. */
export interface PlayedProps {
  screens: readonly PlayScreenDTO[];
  prototype: PrototypeDTO;
  /** The sections the screens lie in, each a journey of its own (PRO-22). */
  flows?: readonly PlayFlow[] | undefined;
  /** The player's address there. */
  hrefOf: (at: PlayAt) => Href;
  /** Published at an address of its own: used as the app it draws, on the device it was made for. */
  published?: { device: "auto" | "phone" | "desktop" } | undefined;
  /** Tells those on the board the screen before the person (BRD-73). */
  presence: PlayLink;
}

/**
 * What a screen is shown in until its reader chooses, so one address suits all: on a phone, all of
 * the phone; on a computer, a phone's screen in its phone, a computer's in the window (PRO-25).
 */
function usualOf(device: "auto" | ScreenKind, { w }: PlayScreenDTO, onHand: boolean): PlayView {
  if (onHand) return "window";
  return (device === "auto" ? kindOf(w) : device) === "phone" ? "iphone-16" : "window";
}

/**
 * What its address says to show, moved in the address alone, with no word to the server: a screen
 * opens as fast as its page loads. `besideBoard`: next to its board, where nothing has the whole window.
 */
export function usePlayer(
  { screens, prototype, hrefOf, published, presence, flows }: PlayedProps,
  besideBoard = false,
) {
  const locale = useLocale();
  const search = useSearchParams();
  const onPhone = useIsPhone();
  const onHand = useIsHandset();
  const at = playAtOf((word) => search.get(word));
  const [move, setMove] = useState(AT_ONCE);
  const [state] = useState(() => new PlayState());
  const [standing] = useState(() => new PlayPlace());

  const journeys = journeysOf(screens, flows);
  const order = journeys.flatMap((journey) => journey.screens);
  const byId = new Map(order.map((one) => [one.id, one]));
  const find = (id: string | null | undefined) => (id ? byId.get(id) : undefined);
  const made = published?.device === "desktop" ? "computer" : (published?.device ?? "auto");
  const first = find(prototype.startId) ?? (order[0] as PlayScreenDTO);
  const start = onHand ? (twinOf(order, first, "phone") ?? first) : first;
  // An agent names a screen by its file.
  const screen = find(at.screen) ?? order.find((one) => one.path === at.screen) ?? start;
  // A phone's drawing around a screen held in a phone would be a phone in a phone.
  const isInHand = at.as && onHand && isDevice(at.as) && kindOf(DEVICES[at.as].w) === "phone";
  // Beside its board, there is room for one screen, never for the whole window.
  const isTooWide = besideBoard && (at.as === "window" || at.as === "compare");
  const asked = isInHand || isTooWide ? undefined : at.as;
  // Among the player's tools, a screen that would have the whole window stays among them.
  const [framed, setFramed] = useState(besideBoard);
  const usual = usualOf(made, screen, onHand);
  const as = asked ?? (framed && usual === "window" ? "screen" : usual);
  const whole = as === "window";
  const devices = devicesOf(as);
  /** What it is played on now: what a link opens is the screen drawn for it, when there is one. */
  const kind: ScreenKind = isDevice(as)
    ? kindOf(DEVICES[as].w)
    : as === "window" && onHand
      ? "phone"
      : kindOf(screen.w);

  const statesOf = (id: string) => prototype.states.find((one) => one.id === id)?.names ?? [];
  const stateOf = (id: string, when: string | null | undefined) =>
    when && statesOf(id).includes(when) ? when : null;
  const when = stateOf(screen.id, at.when);
  const states = statesOf(screen.id);

  const journey = journeys.find((one) => one.screens.includes(screen)) as Journey;
  const [index, place] = [journey.screens.indexOf(screen), order.indexOf(screen)];
  const [previous, next] = [order[place - 1], order[place + 1]];
  const laid = at.over?.screen === screen.id ? undefined : find(at.over?.screen);
  const over = at.over && laid ? { screen: laid, side: at.over.side } : null;
  const seen = (laid ?? screen).id;
  useEffect(() => presence?.play(seen), [presence, seen]);

  // A view that was not chosen is not written: the address suits whatever opens it next.
  const addressOf = (change: Partial<PlayAt>) => {
    const chosen = "as" in change ? change.as : asked;
    // On its side is said of a device, which is then named.
    const shown = chosen ?? (canTurn(as) ? as : undefined);
    const turned = (change.turned ?? at.turned) && shown !== undefined && canTurn(shown);
    return getPathname({
      href: hrefOf({
        ...at,
        screen: screen.id,
        when,
        ...change,
        turned,
        as: turned ? shown : chosen,
      }),
      locale,
    });
  };
  const go = (change: Partial<PlayAt>, kept = false) =>
    window.history[kept ? "pushState" : "replaceState"](null, "", addressOf(change));
  const show = (id: string, how = AT_ONCE, change: Partial<PlayAt> = {}, kept = false) => {
    setMove(how);
    if (!whole && !published) setFramed(true);
    go({ screen: id, when: null, map: false, over: null, ...change }, kept);
  };
  /** Shows it in a device: the screen drawn for that one, when there are two (PRO-19). */
  const showIn = (chosen: PlayView) => {
    const twin = isDevice(chosen) && twinOf(order, screen, kindOf(DEVICES[chosen].w));
    if (!twin || twin.id === screen.id) go({ as: chosen });
    else show(twin.id, AT_ONCE, { as: chosen, when: stateOf(twin.id, when) });
  };
  const showFor = (chosen: ScreenKind) => {
    const twin = twinOf(order, screen, chosen);
    if (!twin) return showIn(chosen === "phone" ? "iphone-16" : "computer");
    show(twin.id, AT_ONCE, { as: undefined, when: stateOf(twin.id, when) });
  };

  const before = useTrail(screen.id);
  const linked = prototype.links.flatMap(({ from, to }) => (from === screen.id ? [to] : []));
  const beside = useNear(screen.id, before, linked);
  // The browser's own way back leaves each screen as it was; its own gesture already moves.
  useEffect(() => {
    const left = () => setMove({ how: "none", back: true });
    window.addEventListener("popstate", left);
    return () => window.removeEventListener("popstate", left);
  }, []);

  // A link of the screen, told by its own page: the screen it names (PRO-02), drawn for what it is
  // played on. One to itself is none, but from a screen laid over it, which goes.
  const open = (link: ScreenLink) => {
    const named = find(screenNamed(screens, link.path));
    if (!named) return;
    const to = named.id === screen.id ? named : (twinOf(order, named, kind) ?? named);
    const inState = stateOf(to.id, link.when);
    if (to.id === screen.id && !over) {
      if (link.when) go({ when: inState });
      return;
    }
    if (link.over && to.id !== screen.id)
      return go({ over: { screen: to.id, side: link.over } }, true);
    const isBack = link.transition === "back" || (to.id === before && link.transition !== "push");
    const usually = kind === "phone" ? (isBack ? "back" : "push") : "none";
    show(to.id, { how: link.transition ?? usually, back: isBack }, { when: inState }, true);
  };
  const close = () => go({ over: null });
  const played: Played = {
    screen,
    when,
    move,
    near: devices.length > 1 ? [] : beside.flatMap((id) => find(id) ?? []),
    over,
    state,
    place: standing,
    onOpen: open,
    onWhen: (shown) => go({ when: shown }),
    onClose: close,
  };

  return {
    at,
    as,
    whole,
    kind,
    devices,
    journeys,
    order,
    journey,
    index,
    screen,
    when,
    states,
    previous,
    next,
    over,
    seen,
    onPhone,
    addressOf,
    go,
    show,
    showIn,
    showFor,
    close,
    played,
    place: standing,
    setFramed,
  };
}
