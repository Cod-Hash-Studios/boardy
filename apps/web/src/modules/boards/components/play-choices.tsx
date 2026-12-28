"use client";

import { useThreads } from "@app/data/modules/comments/hooks";
import type { LivePeer } from "@app/data/modules/live/hooks";
import { usePlay } from "@app/data/modules/screens/hooks";
import type { BoardPlayDTO, PlayScreenDTO } from "@app/types/modules/boards/dto";
import { Link2, type LucideIcon, Monitor, Play, Smartphone } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import { copyAddress } from "@/components/copy-link";
import { NothingToShow, QueryState } from "@/components/query-state";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Hint } from "@/components/ui/tooltip";
import { getPathname } from "@/i18n/navigation";
import { hashColor } from "@/lib/format";
import {
  type Choice,
  choicesOf,
  journeysOf,
  kindOf,
  type ScreenKind,
  twinOf,
} from "./play-journeys";
import "./play-choices.css";

/** A way to play what is chosen, the first the one a press on its picture takes. */
export interface PlayWay {
  id: string;
  label: string;
  icon: ReactNode;
  run: (screenId: string) => void;
}

interface Choices {
  boardId: string;
  pageId: string;
  /** The screen selected on the board: its journey is the one Play opens. */
  selected: string | null;
  /** The others on the board, those who play among them (BRD-73). */
  people: readonly LivePeer[];
  ways: readonly PlayWay[];
}

/** What a screen is drawn for (PRO-19). */
export const FORMATS = [
  { kind: "computer", icon: Monitor },
  { kind: "phone", icon: Smartphone },
] as const satisfies readonly { kind: ScreenKind; icon: LucideIcon }[];

/**
 * The prototypes of a page, each by the picture of the screen it begins at (PRO-26): the one Play
 * opens comes first, chosen from the start, and says why. A press chooses another; pressed again, it
 * plays. A page drawn for a computer and for a hand shows one or the other, a journey once.
 */
export function PlayChoices(props: Choices) {
  const t = useTranslations("boards.play");
  const play = usePlay(props.boardId, props.pageId);
  return (
    <QueryState
      query={play}
      skeleton={<Skeleton decorative className="h-72 w-full rounded-surface" />}
      error={t("loadError")}
    >
      {(loaded) =>
        loaded.screens.length > 0 ? (
          <Chosen {...props} play={loaded} />
        ) : (
          <NothingToShow icon={Play} title={t("emptyTitle")} description={t("emptyDescription")} />
        )
      }
    </QueryState>
  );
}

function Chosen({
  boardId,
  pageId,
  selected,
  people,
  ways,
  play,
}: Choices & { play: BoardPlayDTO }) {
  const t = useTranslations("boards.play");
  const locale = useLocale();
  const threads = useThreads(boardId, "open").data ?? [];
  const journeys = journeysOf(play.screens, play.flows);
  const order = journeys.flatMap(({ screens }) => screens);
  const isSelected = order.some(({ id }) => id === selected);
  /** The screen Play opens: the one selected, else the page's own start. */
  const opened =
    order.find(({ id }) => id === (isSelected ? selected : play.prototype.startId)) ??
    (order[0] as PlayScreenDTO);
  const [kind, setKind] = useState(kindOf(opened.w));
  const isDrawnFor = (one: ScreenKind) => order.some(({ w }) => kindOf(w) === one);
  /** The same screen, drawn for what is chosen. */
  const twin = twinOf(order, opened, kind);
  const isUsual = (choice: Choice) => holds(choice, opened.id);
  const offered = choicesOf(journeys)
    .filter(({ screens }) => screens[kind].length > 0)
    .sort((a, b) => Number(isUsual(b)) - Number(isUsual(a)));
  const [at, setAt] = useState<string | null | undefined>(undefined);
  const chosen = offered.find(({ journey }) => journey.id === at) ?? (offered[0] as Choice);
  const firstOf = ({ screens }: Choice) =>
    screens[kind].find((one) => one === twin) ?? (screens[kind][0] as PlayScreenDTO);
  const screen = firstOf(chosen);
  const [first, ...others] = ways;
  const copy = async () => {
    const path = getPathname({
      href: {
        pathname: "/boards/[boardId]/play",
        params: { boardId },
        query: { page: pageId, screen: screen.id },
      },
      locale,
    });
    if (await copyAddress(path)) toast.success(t("link.announced.people"));
    else toast.warning(t("link.refused"));
  };
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <ul
        aria-label={t("choices.label")}
        className="play-tiles"
        data-count={Math.min(offered.length, 4)}
      >
        {offered.map((choice) => (
          <Tile
            key={choice.journey.id ?? "page"}
            choice={choice}
            kind={kind}
            screen={firstOf(choice)}
            chosen={choice === chosen}
            why={isUsual(choice) ? t(isSelected ? "choices.selected" : "choices.start") : null}
            people={people}
            remarks={threads.filter((thread) => holds(choice, thread.screen.id)).length}
            onPress={() => {
              if (choice === chosen) first?.run(screen.id);
              else setAt(choice.journey.id);
            }}
          />
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        {isDrawnFor("phone") && isDrawnFor("computer") ? (
          <ToggleGroup
            type="single"
            variant="segment"
            aria-label={t("drawnFor.label")}
            value={kind}
            onValueChange={(next) => next && setKind(next as ScreenKind)}
            className="w-fit"
          >
            {FORMATS.map(({ kind: one, icon: Icon }) => (
              <ToggleGroupItem key={one} value={one}>
                <Icon aria-hidden />
                {t(`drawnFor.${one}`)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        ) : null}
        <div className="ms-auto flex items-center gap-1">
          <Hint label={t("link.copy")}>
            <Button
              variant="ghost"
              size="icon"
              className="rounded-full"
              onClick={() => void copy()}
            >
              <Link2 aria-hidden />
            </Button>
          </Hint>
          {others.map((way) => (
            <Hint key={way.id} label={way.label}>
              <Button
                variant="ghost"
                size="icon"
                className="rounded-full"
                onClick={() => way.run(screen.id)}
              >
                {way.icon}
              </Button>
            </Hint>
          ))}
          {first ? (
            <Button className="ms-1 rounded-full" onClick={() => first.run(screen.id)}>
              {first.icon}
              {first.label}
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

const holds = ({ screens }: Choice, id: string) =>
  [...screens.phone, ...screens.computer].some((one) => one.id === id);

/** Who plays a screen of a journey now, each person once. */
function playersOf(choice: Choice, people: readonly LivePeer[]): LivePeer[] {
  const on = people.filter(({ plays }) => plays !== null && holds(choice, plays));
  return [...new Map(on.map((peer) => [peer.userId, peer])).values()];
}

function Tile({
  choice,
  kind,
  screen,
  chosen,
  why,
  people,
  remarks,
  onPress,
}: {
  choice: Choice;
  kind: ScreenKind;
  screen: PlayScreenDTO;
  chosen: boolean;
  /** Why Play opens this one; none for the others. */
  why: string | null;
  people: readonly LivePeer[];
  remarks: number;
  onPress: () => void;
}) {
  const t = useTranslations("boards.play.choices");
  const board = useTranslations("boards.board.presence");
  const on = playersOf(choice, people);
  const [player] = on;
  const said = player
    ? t("on", {
        name: player.visitor ? board("visitorName") : player.name,
        more: on.length - 1,
      })
    : remarks > 0
      ? t("remarks", { count: remarks })
      : t("screens", { count: choice.screens[kind].length });
  return (
    <li>
      <button
        type="button"
        aria-pressed={chosen}
        onClick={onPress}
        className="play-tile focus-visible:focus-ring focus-visible:ring-ring"
      >
        <span className="play-tile-cover" data-kind={kind}>
          {screen.imageUrl ? (
            // biome-ignore lint/performance/noImgElement: a short-lived signed address of `screens`, which an optimiser would cache past its life.
            <img src={screen.imageUrl} alt="" loading="lazy" decoding="async" />
          ) : null}
          <span aria-hidden className="play-tile-mark board-surface">
            <Play />
          </span>
        </span>
        <span className="flex w-full min-w-0 flex-col">
          <span className="truncate type-body-strong">{choice.journey.name || t("page")}</span>
          <span className="flex min-w-0 items-center gap-2 type-caption text-muted-foreground">
            {player ? (
              <span
                aria-hidden
                className="size-3 shrink-0 rounded-full"
                style={{ backgroundColor: hashColor(player.userId) }}
              />
            ) : null}
            <span className="truncate">{said}</span>
          </span>
          {why ? <span className="truncate type-caption text-muted-foreground">{why}</span> : null}
        </span>
      </button>
    </li>
  );
}
