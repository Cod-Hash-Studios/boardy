"use client";

import type { PlayScreenDTO } from "@app/types/modules/boards/dto";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Expand,
  History,
  MessageSquare,
  Monitor,
  PanelLeft,
  Play,
  Shrink,
  Smartphone,
  Waypoints,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";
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
import { Link } from "@/i18n/navigation";
import { useBoardPreferences } from "@/stores/board-preferences";
import { PlayDevices } from "./play-devices";
import { PlayDrawn, PlayWhole } from "./play-drawn";
import { type PlayedVersion, PlayFilm } from "./play-film";
import { kindOf, type ScreenKind } from "./play-journeys";
import { PlayLight } from "./play-light";
import { PlayMap } from "./play-map";
import { PlayMore } from "./play-more";
import { type Href, type PlayedProps, usePlayer } from "./play-player";
import { PlayRemarks, type PlaySurface } from "./play-remarks";
import { PlayScreens } from "./play-screens";
import { AT_ONCE } from "./play-trail";
import { PlayViewMenu } from "./play-view-menu";

/** The player's ground, light or dark as the rest is: what a read says stands in its middle. */
export function PlayGround({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-backdrop text-foreground *:flex *:flex-1 *:flex-col">
      {children}
    </div>
  );
}

/** A board's own words on its prototype, never handed to a public link's player. */
export interface PlayReview {
  boardId: string;
  /** Its screens as they are now, whatever version is played. */
  now: readonly PlayScreenDTO[];
  version: PlayedVersion;
  /** `comments`' layer, which the page composes; none for who may not comment. */
  comments?: ((surface: PlaySurface) => ReactNode) | undefined;
}

interface StageProps extends PlayedProps {
  /** The board's name and its page's, or the published prototype's. */
  name: string;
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
  /** What is said of it and what it was, for the people of its board alone (PRO-28, PRO-29). */
  review?: PlayReview | undefined;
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

/** The player over the whole window. */
function Shown(props: StageProps) {
  const { name, prototype, back, commentOn, openTo, published } = props;
  const t = useTranslations("boards.play");
  const player = usePlayer(props);
  const { at, as, whole, kind, devices, journeys, order, journey, index, screen, when } = player;
  const { states, previous, next, over, seen, onPhone, played } = player;
  const { addressOf, go, show, showIn, showFor, close, place, setFramed } = player;
  const { review } = props;
  const comment = commentOn?.(seen);
  const [isRemarking, setRemarking] = useState(false);
  const [isFilm, setFilm] = useState(false);
  const filmed = review?.now.find(({ id }) => id === screen.id);
  const isFilmed = isFilm || Boolean(review?.version.version);
  /** Beside its page, the screen leaves the whole window. */
  const besidePage = (then: () => void) => {
    if (whole) {
      setFramed(true);
      go({ as: undefined });
    }
    then();
  };
  /** What is commented is what is seen: a screen laid over another is shown by itself. */
  const remark = () =>
    besidePage(() => {
      if (over) show(over.screen.id);
      setRemarking(!isRemarking || whole || over !== null);
    });
  const [listKept, keepList] = [
    useBoardPreferences((preferences) => preferences.screens),
    useBoardPreferences((preferences) => preferences.setScreens),
  ];
  const [listOpen, openList] = useState(false);

  /** The list of screens stands beside the one on show, or comes over it as it is asked for. */
  const docked = !published && !whole && !onPhone;
  // Folded while remarks stand beside the device, whose room they take.
  const listed = docked ? listKept && !isRemarking : listOpen;
  const setListed = docked ? keepList : openList;

  // The arrows of the keyboard, as the buttons (PRO-03).
  const stepped = useEffectEvent((event: KeyboardEvent) => {
    if (at.map || event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey) return;
    // Pressed in a field, a menu or a choice, they are its own.
    if (
      event.target instanceof Element &&
      event.target.closest('input, textarea, [role="menu"], [role="group"]')
    )
      return;
    if (event.key === "Escape" && over) close();
    if (event.key.toLowerCase() === "c" && review?.comments && !onPhone) remark();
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
    "grid size-11 shrink-0 place-items-center rounded-control outline-none focus-visible:focus-ring focus-visible:ring-ring aria-disabled:opacity-40 aria-pressed:bg-secondary data-open:bg-secondary";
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
          onClick={() => {
            setListed(!listed);
            if (docked) setRemarking(false);
          }}
        >
          <PanelLeft aria-hidden className="size-5" />
        </button>
      </Hint>
    ) : null;
  const reviewing =
    review && !onPhone ? (
      <>
        {review.comments ? (
          <Hint label={t("comment")} shortcut="C">
            <button
              type="button"
              aria-pressed={isRemarking && !whole}
              className={control}
              onClick={remark}
            >
              <MessageSquare aria-hidden className="size-5" />
            </button>
          </Hint>
        ) : null}
        <Hint label={t("versions.label")}>
          <button
            type="button"
            aria-expanded={isFilmed && !whole}
            data-open={(isFilmed && !whole) || undefined}
            className={control}
            onClick={() =>
              besidePage(() => {
                if (isFilmed && !whole) review.version.choose(null);
                setFilm(!isFilmed || whole);
              })
            }
          >
            <History aria-hidden className="size-5" />
          </button>
        </Hint>
      </>
    ) : null;
  const sheet = onPhone ? (
    <BottomSheet open={listOpen} onOpenChange={openList}>
      <BottomSheetContent>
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
          {reviewing}
          <CopyLink value={address} labels={linkLabels} size="control" />
          <Hint label={t("stopRun")}>
            <button
              type="button"
              className={control}
              onClick={() => {
                setFramed(true);
                go({ as: undefined });
              }}
            >
              <Shrink aria-hidden className="size-5" />
            </button>
          </Hint>
          {steps}
          {back ? (
            <Hint label={t("back")}>
              <Link href={back} className={control}>
                <X aria-hidden className="size-5" />
              </Link>
            </Hint>
          ) : null}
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
    <div className="relative isolate flex h-dvh flex-col gap-4 overflow-hidden p-3 md:p-4">
      <PlayLight screen={filmed ?? screen} />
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
          {comment && !review?.comments ? (
            <Hint label={t("comment")}>
              <Link href={comment} className={control}>
                <MessageSquare aria-hidden className="size-5" />
              </Link>
            </Hint>
          ) : null}
          {reviewing}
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
        <div className="relative flex min-w-0 flex-1 items-center justify-center gap-4">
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
          {review?.comments && isRemarking && !over && devices.length < 2 && !onPhone ? (
            <PlayRemarks
              key={screen.id}
              boardId={review.boardId}
              screen={screen}
              place={place}
              version={review.version.version}
              onClose={() => setRemarking(false)}
            >
              {review.comments}
            </PlayRemarks>
          ) : null}
        </div>
      </div>
      {review && filmed && isFilmed && !onPhone ? (
        <PlayFilm boardId={review.boardId} screen={filmed} played={review.version} />
      ) : null}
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
