"use client";

import { useScreenVersions, useVersionPlay } from "@app/data/modules/versions/hooks";
import type { PlayScreenDTO } from "@app/types/modules/boards/dto";
import { ChevronDown } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { PlayFrame } from "./play-frame";
import { useVersionDay, useVersionName } from "./version-name";

/** The versions shown beside the board of now. */
const SHOWN = 5;
/** How long another version is waited for with this one still on show. */
const READ_MS = 4000;
/** A picture's size in the film. */
const PICTURE_W = 40;
const PICTURE_H = 80;

/**
 * The version the player's address names (`?version=`), and how to go to another: once it is read, so
 * the screen on show stays until the other takes its place.
 */
export function usePlayedVersion(boardId: string, pageId: string) {
  const version = useSearchParams().get("version");
  const [asked, setAsked] = useState<string | null>(null);
  const read = useVersionPlay(boardId, asked, pageId).data;
  const isRead = asked !== null && read !== undefined;
  useEffect(() => {
    if (asked === null) return;
    const go = () => {
      goTo(asked);
      setAsked(null);
    };
    if (isRead) return go();
    // Not read by then, the player says why itself, and offers to try again.
    const late = setTimeout(go, READ_MS);
    return () => clearTimeout(late);
  }, [isRead, asked]);
  return {
    version,
    asked,
    choose: (id: string | null) => {
      setAsked(id === version ? null : id);
      if (id === null && version !== null) goTo(null);
    },
  };
}

/** Written in the address, the rest of it kept. */
function goTo(version: string | null): void {
  const query = new URLSearchParams(window.location.search);
  if (version) query.set("version", version);
  else query.delete("version");
  window.history.pushState(null, "", `${window.location.pathname}?${query}`);
}

export type PlayedVersion = ReturnType<typeof usePlayedVersion>;

/** The last versions a screen changed in, or that were given a name, the oldest first. */
function useFilm(boardId: string, screenId: string, version: string | null) {
  const all = useScreenVersions(boardId, screenId).data ?? [];
  const kept = all.filter((one, at) => {
    const next = all[at - 1];
    // Given a name with the same file since, it is shown by that name alone.
    const isNamedSince = one.kind !== "named" && next?.kind === "named" && !next.changed;
    return one.id === version || one.kind === "named" || (one.changed && !isNamedSince);
  });
  const last = kept.slice(0, SHOWN);
  const chosen = kept.find(({ id }) => id === version);
  return (chosen && !last.includes(chosen) ? [...last.slice(0, -1), chosen] : last).reverse();
}

/** The screen on show through its versions, in pictures: one chosen is played as it was (PRO-29). */
export function PlayFilm({
  boardId,
  screen,
  played,
}: {
  boardId: string;
  /** The screen as the board has it now. */
  screen: PlayScreenDTO;
  played: PlayedVersion;
}) {
  const t = useTranslations("boards.play.versions");
  const nameOf = useVersionName();
  const dayOf = useVersionDay();
  const film = useFilm(boardId, screen.id, played.version);
  const cell = (
    id: string | null,
    { name, day, shown }: { name: string; day: string; shown: PlayScreenDTO | null },
  ) => {
    const isOn = played.version === id;
    return (
      <li key={id ?? "now"} className="shrink-0">
        <button
          type="button"
          aria-pressed={isOn}
          aria-busy={played.asked === id && id !== null}
          onClick={() => played.choose(id)}
          className={cn(
            "flex items-center gap-3 rounded-surface p-2 pe-4 text-start outline-none transition-colors hover:bg-muted focus-visible:focus-ring focus-visible:ring-ring",
            isOn && "bg-secondary hover:bg-secondary",
          )}
        >
          <Picture screen={shown} isBusy={played.asked === id && id !== null} />
          <span className="flex max-w-36 min-w-0 flex-col">
            <span className="truncate type-body-strong">{name}</span>
            <span className="type-caption text-muted-foreground">{day}</span>
          </span>
        </button>
      </li>
    );
  };
  return (
    <ul
      aria-label={t("label")}
      className="no-scrollbar mx-auto flex max-w-full gap-1 overflow-x-auto overscroll-x-contain rounded-window board-surface p-2"
    >
      {film.map((one) =>
        cell(one.id, { name: nameOf(one), day: dayOf(one.createdAt), shown: one.screen }),
      )}
      {cell(null, { name: t("now"), day: t("nowHint"), shown: screen })}
    </ul>
  );
}

/** The screen as it was: its image where it is still that one's, else its very page, held still. */
function Picture({ screen, isBusy }: { screen: PlayScreenDTO | null; isBusy: boolean }) {
  const scale = screen ? PICTURE_W / screen.w : 1;
  return (
    <span
      aria-hidden
      inert
      className="relative grid shrink-0 place-items-center overflow-hidden rounded-item bg-muted"
      style={{ width: PICTURE_W, height: PICTURE_H }}
    >
      {screen?.imageUrl ? (
        // biome-ignore lint/performance/noImgElement: a short-lived signed address of `screens`, which an optimiser would cache past its life.
        <img
          src={screen.imageUrl}
          alt=""
          decoding="async"
          className="absolute inset-0 size-full object-cover object-top"
        />
      ) : screen ? (
        <PlayFrame
          screen={screen}
          className="pointer-events-none absolute start-0 top-0 origin-top-left"
          style={{ width: screen.w, height: PICTURE_H / scale, transform: `scale(${scale})` }}
        />
      ) : null}
      {isBusy ? <Spinner className="relative" /> : null}
    </span>
  );
}

/** The same beside the board, where there is no room for pictures: a menu of names. */
export function VersionMenu({
  boardId,
  screenId,
  played,
}: {
  boardId: string;
  screenId: string;
  played: PlayedVersion;
}) {
  const t = useTranslations("boards.play.versions");
  const nameOf = useVersionName();
  const dayOf = useVersionDay();
  const film = useFilm(boardId, screenId, played.version);
  if (film.length === 0) return null;
  const on = film.find(({ id }) => id === played.version);
  const name = on ? nameOf(on) : t("now");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t("choose", { name })}
        aria-busy={played.asked !== null}
        className={cn(
          buttonVariants({ variant: "ghost" }),
          "min-w-0 shrink rounded-full board-surface",
        )}
      >
        <span className="truncate">{name}</span>
        <ChevronDown aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-56">
        <DropdownMenuRadioGroup
          value={played.version ?? ""}
          onValueChange={(id) => played.choose(id === "" ? null : String(id))}
        >
          <DropdownMenuRadioItem value="">{t("now")}</DropdownMenuRadioItem>
          {film.toReversed().map((one) => (
            <DropdownMenuRadioItem key={one.id} value={one.id}>
              <span className="min-w-0 flex-1 truncate">{nameOf(one)}</span>
              <span className="type-caption text-muted-foreground">{dayOf(one.createdAt)}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
