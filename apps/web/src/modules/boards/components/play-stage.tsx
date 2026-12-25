"use client";

import type { PlayScreenDTO, PrototypeDTO } from "@app/types/modules/boards/dto";
import type { ScreenLink } from "@app/types/modules/screens/channel";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Expand,
  MessageSquare,
  Monitor,
  PanelLeft,
  Play,
  Shrink,
  Smartphone,
  Waypoints,
  X,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { type ReactNode, useEffect, useEffectEvent, useState } from "react";
import { CopyLink } from "@/components/copy-link";
import { NothingToShow } from "@/components/query-state";
import {
  BottomSheet,
  BottomSheetContent,
  BottomSheetHeader,
  BottomSheetTitle,
} from "@/components/ui/bottom-sheet";
import { Button, buttonVariants } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Hint } from "@/components/ui/tooltip";
import { useIsPhone } from "@/hooks/use-is-phone";
import { getPathname, Link } from "@/i18n/navigation";
import { useBoardPreferences } from "@/stores/board-preferences";
import { PlayDevices } from "./play-devices";
import { PlayDrawn, PlayWhole } from "./play-drawn";
import {
  type Journey,
  journeysOf,
  kindOf,
  type PlayFlow,
  type ScreenKind,
  twinOf,
} from "./play-journeys";
import { PlayMap } from "./play-map";
import { PlayMore } from "./play-more";
import { PlayScreens } from "./play-screens";
import { PlayState } from "./play-state";
import { AT_ONCE, useNear, useTrail } from "./play-trail";
import { DEVICES, devicesOf, isDevice, type PlayAt, type PlayView, playAtOf } from "./play-view";
import { PlayViewMenu } from "./play-view-menu";
import type { Played } from "./play-window";

/** The screen a link names, by its file's name, relative or not, its query and anchor left aside. */
export function screenNamed(
  screens: readonly Pick<PlayScreenDTO, "id" | "path">[],
  href: string,
): string | null {
  const path = href.split(/[?#]/)[0]?.split("/").pop() ?? "";
  return screens.find((screen) => screen.path === path)?.id ?? null;
}

/** The player's dark ground, whatever the theme around it: what a read says stands in its middle. */
export function PlayGround({ children }: { children: ReactNode }) {
  return (
    <div className="dark flex min-h-dvh flex-col bg-background text-foreground *:flex *:flex-1 *:flex-col">
      {children}
    </div>
  );
}

type Href = Parameters<typeof getPathname>[0]["href"];

interface StageProps {
  /** The board's name and its page's, or the published prototype's. */
  name: string;
  screens: readonly PlayScreenDTO[];
  prototype: PrototypeDTO;
  /** The sections the screens lie in, each a journey of its own (PRO-22). */
  flows?: readonly PlayFlow[] | undefined;
  /** The player's address there. */
  hrefOf: (at: PlayAt) => Href;
  /** The board it was opened from (PRO-06), none for who was only given the prototype. */
  back?: Href | undefined;
  /** Where a screen is commented (PRO-05), absent for who may only look. */
  commentOn?: ((screenId: string) => Href) | undefined;
  /** Chooses the screen its page starts at (PRO-12), absent for who may not edit. */
  onStart?: ((screenId: string) => void) | undefined;
  /** The screen being made the start. */
  starting?: string | null | undefined;
  /** Whom its address opens for: the people of the board, or anyone, by its public link (PRO-09). */
  openTo: "people" | "anyone";
  /** Published at an address of its own: used as the app it draws, on the device it was made for. */
  published?: { device: "auto" | "phone" | "desktop" } | undefined;
}

export function Stage({ screens, ...props }: StageProps) {
  const t = useTranslations("boards.play");
  if (screens.length > 0) return <Shown screens={screens} {...props} />;
  return (
    <div className="grid min-h-dvh place-items-center p-6">
      <NothingToShow
        icon={Play}
        title={t("emptyTitle")}
        description={t("emptyDescription")}
        action={
          props.back ? (
            <Link href={props.back} className={buttonVariants({ variant: "secondary" })}>
              {t("back")}
            </Link>
          ) : null
        }
      />
    </div>
  );
}

/** What a published prototype is shown in until its reader chooses: on a phone, all of the phone. */
function usualOf(device: "auto" | ScreenKind, { w }: PlayScreenDTO, onPhone: boolean): PlayView {
  if (onPhone) return "window";
  return (device === "auto" ? kindOf(w) : device) === "phone" ? "iphone-16" : "window";
}

/**
 * What its address says to show, moved in the address alone, with no word to the server: a screen
 * opens as fast as its page loads.
 */
function Shown(props: StageProps) {
  const { name, screens, prototype, hrefOf, back, commentOn, openTo, published } = props;
  const t = useTranslations("boards.play");
  const locale = useLocale();
  const search = useSearchParams();
  const onPhone = useIsPhone() ?? false;
  const at = playAtOf((word) => search.get(word));
  const [move, setMove] = useState(AT_ONCE);
  const [state] = useState(() => new PlayState());
  const [listKept, keepList] = [
    useBoardPreferences((preferences) => preferences.screens),
    useBoardPreferences((preferences) => preferences.setScreens),
  ];
  const [listOpen, openList] = useState(false);

  const journeys = journeysOf(screens, props.flows);
  const order = journeys.flatMap((journey) => journey.screens);
  const byId = new Map(order.map((one) => [one.id, one]));
  const find = (id: string | null | undefined) => (id ? byId.get(id) : undefined);
  const made = published?.device === "desktop" ? "computer" : (published?.device ?? "auto");
  const first = find(prototype.startId) ?? (order[0] as PlayScreenDTO);
  const start = published && onPhone ? (twinOf(order, first, "phone") ?? first) : first;
  const screen = find(at.screen) ?? start;
  const usual = published ? usualOf(made, screen, onPhone) : "screen";
  const as = at.as ?? usual;
  const devices = devicesOf(as);
  /** What it is played on now: what a link opens is the screen drawn for it, when there is one. */
  const kind: ScreenKind = isDevice(as)
    ? kindOf(DEVICES[as].w)
    : as === "window" && onPhone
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
  const comment = commentOn?.((laid ?? screen).id);

  const addressOf = ({ as: chosen = as, ...change }: Partial<PlayAt>) =>
    getPathname({
      href: hrefOf({
        ...at,
        screen: screen.id,
        when,
        ...change,
        as: chosen === usual ? undefined : chosen,
      }),
      locale,
    });
  const go = (change: Partial<PlayAt>, kept = false) =>
    window.history[kept ? "pushState" : "replaceState"](null, "", addressOf(change));
  const show = (id: string, how = AT_ONCE, change: Partial<PlayAt> = {}, kept = false) => {
    setMove(how);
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
    const alone = chosen === "phone" && published ? "iphone-16" : "screen";
    show(twin.id, AT_ONCE, { as: alone, when: stateOf(twin.id, when) });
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
    const asked = stateOf(to.id, link.when);
    if (to.id === screen.id && !over) {
      if (link.when) go({ when: asked });
      return;
    }
    if (link.over && to.id !== screen.id)
      return go({ over: { screen: to.id, side: link.over } }, true);
    const isBack = link.transition === "back" || (to.id === before && link.transition !== "push");
    const usually = kind === "phone" ? (isBack ? "back" : "push") : "none";
    show(to.id, { how: link.transition ?? usually, back: isBack }, { when: asked }, true);
  };
  const close = () => go({ over: null });
  const played: Played = {
    screen,
    when,
    move,
    near: devices.length > 1 ? [] : beside.flatMap((id) => find(id) ?? []),
    over,
    state,
    onOpen: open,
    onWhen: (shown) => go({ when: shown }),
    onClose: close,
  };

  const whole = as === "window";
  /** The list of screens stands beside the one on show, or comes over it as it is asked for. */
  const docked = !published && !whole && !onPhone;
  const listed = docked ? listKept : listOpen;
  const setListed = docked ? keepList : openList;

  // The arrows of the keyboard, as the buttons (PRO-03).
  const stepped = useEffectEvent((event: KeyboardEvent) => {
    if (at.map || event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey) return;
    // Pressed in a field, a menu or a choice, they are its own.
    if (
      event.target instanceof Element &&
      event.target.closest('input, [role="menu"], [role="group"]')
    )
      return;
    if (event.key === "Escape" && over) close();
    const to = event.key === "ArrowLeft" ? previous : event.key === "ArrowRight" ? next : null;
    if (to) show(to.id);
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => stepped(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  if (at.map && back)
    return (
      <PlayMap
        name={name}
        journeys={journeys}
        at={screen.id}
        prototype={prototype}
        back={back}
        onOpen={(id) => show(id)}
        onClose={() => go({ map: false })}
        onStart={props.onStart}
        starting={props.starting}
      />
    );

  const spot = { title: screen.title, index: index + 1, count: journey.screens.length };
  const where =
    journeys.length > 1 && journey.name
      ? t("whereIn", { ...spot, journey: journey.name })
      : t("where", spot);
  const misfit = !whole && devices.length < 2 && kindOf(screen.w) !== kind;
  const address = addressOf({});
  const linkLabels = {
    copy: t("link.copy"),
    copied: t("link.copied"),
    announced: t(`link.announced.${openTo}`),
    refused: t("link.refused"),
  };
  const control =
    "grid size-11 shrink-0 place-items-center rounded-control outline-none focus-visible:focus-ring focus-visible:ring-ring aria-disabled:opacity-40";
  const step = (to: PlayScreenDTO | undefined, label: string, key: "←" | "→", icon: ReactNode) => (
    <Hint label={label} shortcut={key}>
      {to ? (
        <button type="button" className={control} onClick={() => show(to.id)}>
          {icon}
        </button>
      ) : (
        <button type="button" aria-disabled className={control}>
          {icon}
        </button>
      )}
    </Hint>
  );
  const steps = [
    step(previous, t("previous"), "←", <ChevronLeft aria-hidden className="size-5" />),
    step(next, t("next"), "→", <ChevronRight aria-hidden className="size-5" />),
  ];
  const list = (className?: string) => (
    <PlayScreens
      journeys={journeys}
      screen={screen}
      when={when}
      states={states}
      onOpen={(id) => {
        show(id, AT_ONCE, {}, true);
        openList(false);
      }}
      onWhen={(shown) => go({ when: shown })}
      className={className}
    />
  );
  const listing =
    order.length > 1 || states.length > 0 ? (
      <Hint label={t(listed ? "screens.hide" : "screens.show")}>
        <button
          type="button"
          aria-expanded={listed}
          className={control}
          onClick={() => setListed(!listed)}
        >
          <PanelLeft aria-hidden className="size-5" />
        </button>
      </Hint>
    ) : null;
  const sheet = onPhone ? (
    <BottomSheet open={listOpen} onOpenChange={openList}>
      {/* The sheet is drawn at the document's root, out of the player's dark ground. */}
      <BottomSheetContent className="dark text-foreground">
        <BottomSheetHeader>
          <BottomSheetTitle>{t("screens.title")}</BottomSheetTitle>
        </BottomSheetHeader>
        {list("-mx-3")}
      </BottomSheetContent>
    </BottomSheet>
  ) : null;

  if (whole)
    return (
      <div className="fixed inset-0 bg-card">
        <PlayWhole played={played} />
        <p aria-live="polite" className="sr-only">
          {where}
        </p>
        {listOpen && !onPhone ? (
          <aside
            aria-label={t("screens.title")}
            className="absolute inset-y-4 start-4 flex w-72 flex-col rounded-surface panel-surface pt-3 text-foreground"
          >
            {list("flex-1")}
          </aside>
        ) : null}
        {sheet}
        <RunControls label={t("controls")} folded={published !== undefined}>
          {listing}
          <CopyLink value={address} labels={linkLabels} size="control" />
          <Hint label={t("stopRun")}>
            <button type="button" className={control} onClick={() => go({ as: "screen" })}>
              <Shrink aria-hidden className="size-5" />
            </button>
          </Hint>
          {steps}
        </RunControls>
      </div>
    );

  const view = {
    as,
    turned: at.turned,
    onShow: showIn,
    onTurn: (turned: boolean) => go({ turned }),
  };
  return (
    <div className="relative flex h-dvh flex-col gap-4 p-3 md:p-4">
      <div className="hidden items-center gap-3 md:flex">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {listing}
          {back ? (
            <Link href={back} className={buttonVariants({ variant: "secondary" })}>
              <X aria-hidden />
              {t("back")}
            </Link>
          ) : null}
          <p className="min-w-0 truncate ps-1 type-body text-muted-foreground max-lg:sr-only">
            {name}
          </p>
        </div>
        <ToggleGroup
          type="single"
          variant="segment"
          aria-label={t("drawnFor.label")}
          value={as === "compare" ? "" : kind}
          onValueChange={(value) => value && showFor(value as ScreenKind)}
          className="w-fit"
        >
          <ToggleGroupItem value="phone">
            <Smartphone aria-hidden />
            {t("drawnFor.phone")}
          </ToggleGroupItem>
          <ToggleGroupItem value="computer">
            <Monitor aria-hidden />
            {t("drawnFor.computer")}
          </ToggleGroupItem>
        </ToggleGroup>
        <div className="flex flex-1 shrink-0 items-center justify-end gap-1">
          <PlayViewMenu {...view} />
          {back ? (
            <Hint label={t("map.title")}>
              <button type="button" className={control} onClick={() => go({ map: true })}>
                <Waypoints aria-hidden className="size-5" />
              </button>
            </Hint>
          ) : null}
          {comment ? (
            <Hint label={t("comment")}>
              <Link href={comment} className={control}>
                <MessageSquare aria-hidden className="size-5" />
              </Link>
            </Hint>
          ) : null}
          <CopyLink value={address} labels={linkLabels} size="control" />
          <Button className="ms-1" onClick={() => go({ as: "window" })}>
            <Expand aria-hidden />
            {t("run")}
          </Button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 gap-4">
        {listed && !onPhone && listing ? (
          <aside
            aria-label={t("screens.title")}
            className="hidden w-72 shrink-0 flex-col rounded-surface bg-card pt-3 md:flex"
          >
            {list("flex-1")}
          </aside>
        ) : null}
        <div className="flex min-w-0 flex-1 items-center justify-center gap-4">
          <div className="hidden rounded-surface bg-secondary md:block">{steps[0]}</div>
          {/* On a phone, its two bars lie over the room left above and under the page. */}
          <figure className="flex h-full min-w-0 max-w-full flex-1 flex-col items-center gap-2 pt-14 pb-20 md:py-0">
            {devices.length > 0 ? (
              <PlayDevices played={played} devices={devices} turned={at.turned} />
            ) : (
              <PlayDrawn played={played} />
            )}
            <figcaption className="hidden type-caption text-muted-foreground md:block">
              {misfit ? `${where} · ${t(`drawnFor.only.${kindOf(screen.w)}`)}` : where}
            </figcaption>
          </figure>
          <div className="hidden rounded-surface bg-secondary md:block">{steps[1]}</div>
        </div>
      </div>
      <p aria-live="polite" className="sr-only">
        {where}
      </p>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => openList(true)}
        className="absolute start-1/2 top-5 flex max-w-11/12 -translate-x-1/2 items-center gap-1 rounded-control bg-secondary px-3 py-2 type-caption outline-none focus-visible:focus-ring focus-visible:ring-ring md:hidden"
      >
        <span className="truncate">{where}</span>
        <ChevronDown aria-hidden className="size-4 shrink-0" />
      </button>
      {sheet}
      <nav
        aria-label={t("controls")}
        className="absolute start-1/2 bottom-6 flex -translate-x-1/2 gap-1 rounded-surface board-surface p-1 md:hidden"
      >
        {back ? (
          <Hint label={t("back")}>
            <Link href={back} className={control}>
              <X aria-hidden className="size-5" />
            </Link>
          </Hint>
        ) : null}
        {steps}
        <PlayViewMenu {...view} compact />
        <Hint label={t("run")}>
          <button type="button" className={control} onClick={() => go({ as: "window" })}>
            <Expand aria-hidden className="size-5" />
          </button>
        </Hint>
        <PlayMore
          address={address}
          labels={linkLabels}
          comment={comment}
          onMap={back ? () => go({ map: true }) : undefined}
        />
      </nav>
    </div>
  );
}

/**
 * The controls over a screen run for real, which has the whole window: they fold to one button as
 * the person goes into the page, and come back by it.
 */
function RunControls({
  label,
  folded,
  children,
}: {
  label: string;
  /** From the start, over an app its reader came to use. */
  folded: boolean;
  children: ReactNode;
}) {
  const t = useTranslations("boards.play");
  const [open, setOpen] = useState(!folded);
  useEffect(() => {
    // The window loses the focus to its own frame as the page is pressed: the one sign it gives.
    // Firefox names the frame only once the event is over.
    const entered = () =>
      setTimeout(() => {
        if (document.activeElement instanceof HTMLIFrameElement) setOpen(false);
      });
    window.addEventListener("blur", entered);
    return () => window.removeEventListener("blur", entered);
  }, []);
  return (
    <nav
      aria-label={label}
      className="absolute end-4 bottom-4 flex gap-1 rounded-surface board-surface p-1"
    >
      {open ? children : null}
      <Hint label={t(open ? "fold" : "unfold")}>
        <button
          type="button"
          aria-expanded={open}
          className="grid size-11 shrink-0 place-items-center rounded-control outline-none focus-visible:focus-ring focus-visible:ring-ring"
          onClick={() => setOpen(!open)}
        >
          {open ? (
            <ChevronDown aria-hidden className="size-5" />
          ) : (
            <ChevronUp aria-hidden className="size-5" />
          )}
        </button>
      </Hint>
    </nav>
  );
}
