"use client";

import { useProposals } from "@app/data/modules/proposals/hooks";
import type { Access } from "@app/types/modules/access/enums";
import type { PlayScreenDTO } from "@app/types/modules/boards/dto";
import { BOARD_LAYOUT } from "@app/types/modules/boards/layout";
import type { ProposalDTO } from "@app/types/modules/proposals/dto";
import { Columns2, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { AskProposals } from "./ask-proposals";
import { CompareProposals } from "./compare-proposals";
import { whenNear } from "./near";
import { type Place, type PlacedScreen, pageOf, placesOn } from "./places";
import { ProposalsPanel } from "./proposals-panel";

/** The board as this layer is handed it by the page (`boards`' `BoardSurface`, read by its shape). */
export interface ProposalsSurface {
  boardId: string;
  projectId: string;
  access: Access;
  screens: readonly PlacedScreen[];
  onView: (tell: (view: { x: number; y: number; zoom: number }) => void) => () => void;
  panel: boolean;
  setPanel: (on: boolean) => void;
  setCount: (count: number) => void;
  show: (screenId: string) => void;
}

/** What a frame is told of a page, and how wide the page is. */
export type Framed = Pick<PlayScreenDTO, "id" | "title" | "url" | "version" | "w">;

/** A page in its sandboxed frame, drawn by the board's module, which owns what a frame may do. */
export type Frame = (page: Framed, style: CSSProperties) => ReactNode;

/** The room a screen's own name takes above it on the display, in pixels. */
const OVER_NAME_PX = 22;
/** Under the letters on the name's own line, where a screen is wide enough for both. */
const BESIDE_NAME_PX = 1;
/** A row of letters and the gap over it: a screen in two places, its own and its section's, has two. */
const ROW_PX = 28;
/** What a section's name takes inside its corner on the display, in pixels. */
const SECTION_NAME_PX = 36;
/**
 * Below this zoom, two rows of letters and a screen's name no longer fit between a section's name
 * and its first screens: they go inside the screen's own top, so they cover neither.
 */
const ROOM_ABOVE =
  (SECTION_NAME_PX + OVER_NAME_PX + 2 * ROW_PX) / (BOARD_LAYOUT.titleBand + BOARD_LAYOUT.nameBand);

/** A page point, placed by the layer's view (`--vx`, `--vy`, `--vz`), told at each of its frames. */
const at = ({ x, y }: { x: number; y: number }): CSSProperties => ({
  transform: `translate(calc((${x} + var(--vx)) * var(--vz) * 1px), calc((${y} + var(--vy)) * var(--vz) * 1px))`,
});

/**
 * The other ways a screen or a section could be (PRP-16): their letters above each screen, the one
 * chosen shown in the screen's own place, and the panel where a person decides. Drawn over the
 * canvas and taking no press but its letters', so the board stays as it was: nothing is written
 * until one is kept.
 */
export function BoardProposals({
  surface,
  mayShare,
  frame: drawn,
}: {
  surface: ProposalsSurface;
  /** They may send it to a client (PRP-19). */
  mayShare: boolean;
  frame: Frame;
}) {
  const frame = whenNear(drawn);
  const proposals = useProposals(surface.boardId);
  // The proposal shown in each place, by the place's key.
  const [shown, setShown] = useState<Readonly<Record<string, string | null>>>({});
  // The place compared, by its key, and the one another proposal is asked for.
  const [comparing, setComparing] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const layer = useRef<HTMLDivElement>(null);
  const { onView, setCount } = surface;
  useEffect(
    () =>
      onView((view) => {
        const style = layer.current?.style;
        style?.setProperty("--vx", String(view.x));
        style?.setProperty("--vy", String(view.y));
        style?.setProperty("--vz", String(view.zoom));
        style?.setProperty("--above", view.zoom < ROOM_ABOVE ? "0" : "1");
      }),
    [onView],
  );

  const places = placesOn(surface.screens, proposals.data ?? []);
  const open = places.flatMap((place) => place.proposals).filter((one) => one.state === "open");
  const count = open.length;
  useEffect(() => setCount(count), [setCount, count]);

  const shownIn = (place: Place) => place.proposals.find((one) => one.id === shown[place.key]);
  // One proposal at a time on a screen: another place's there gives way.
  const choose = (place: Place, id: string | null) =>
    setShown((before) => ({
      ...before,
      ...Object.fromEntries(
        places.filter((other) => sharesScreen(place, other)).map((other) => [other.key, null]),
      ),
      [place.key]: id,
    }));

  const mayDecide = surface.access === "edit";
  const placeOf = (key: string | null) => places.find((place) => place.key === key);
  const compared = placeOf(comparing);
  const asked = placeOf(asking);

  const rows = new Map<string, number>();
  const rowOver = (screen: PlacedScreen) => {
    const row = rows.get(screen.id) ?? 0;
    rows.set(screen.id, row + 1);
    return row;
  };

  return (
    <>
      {/* Clipped, not hidden: a letter reached by the keyboard out of sight would scroll what is hidden. */}
      <div ref={layer} className="pointer-events-none absolute inset-0 overflow-clip">
        {places.flatMap((place) => {
          const chosen = shownIn(place);
          const listed = place.proposals.filter((one) => one.state === "open" || one === chosen);
          if (listed.length === 0) return [];
          return place.screens.map((screen) => {
            const page = chosen ? pageOf(chosen, screen) : null;
            return (
              <div
                key={`${place.key} ${screen.id}`}
                className="absolute start-0 top-0"
                style={at(screen)}
              >
                {page ? (
                  <div
                    inert
                    className="origin-top-left overflow-hidden bg-card"
                    style={{
                      width: screen.w,
                      height: screen.h,
                      // The screen under it ends on a whole pixel: one more hides its edge.
                      transform: `scale(calc(var(--vz) + ${1 / screen.w}))`,
                    }}
                  >
                    {frame(page, { width: screen.w, height: screen.h })}
                  </div>
                ) : null}
                <Letters
                  listed={listed}
                  screen={screen}
                  row={rowOver(screen)}
                  chosen={chosen}
                  onChoose={(id) => choose(place, id)}
                  onCompare={
                    listed.some((one) => one.state === "open")
                      ? () => setComparing(place.key)
                      : null
                  }
                  onAsk={mayDecide ? () => setAsking(place.key) : null}
                />
              </div>
            );
          });
        })}
      </div>
      {surface.panel ? (
        <ProposalsPanel
          surface={surface}
          mayShare={mayShare}
          proposals={proposals}
          places={places}
          shownIn={shownIn}
          choose={choose}
          onCompare={(place) => setComparing(place.key)}
          onAsk={(place) => setAsking(place.key)}
          frame={frame}
        />
      ) : null}
      {compared ? (
        <CompareProposals
          place={compared}
          boardId={surface.boardId}
          projectId={surface.projectId}
          mayDecide={mayDecide}
          mayShare={mayShare}
          frame={frame}
          onDecided={() => {
            setComparing(null);
            choose(compared, null);
          }}
          onClose={() => setComparing(null)}
        />
      ) : null}
      {asked ? <AskProposals place={asked} onClose={() => setAsking(null)} /> : null}
    </>
  );
}

const sharesScreen = (one: Place, other: Place) =>
  one.screens.some(({ id }) => other.screens.some((screen) => screen.id === id));

/**
 * The letters over a screen: the screen itself first, then each proposal still to decide of, and
 * what compares them or asks for another.
 */
function Letters({
  listed,
  screen,
  row,
  chosen,
  onChoose,
  onCompare,
  onAsk,
}: {
  listed: readonly ProposalDTO[];
  screen: PlacedScreen;
  row: number;
  chosen: ProposalDTO | undefined;
  onChoose: (id: string | null) => void;
  /** `null` with none left to decide of. */
  onCompare: (() => void) | null;
  /** `null` for who may only view. */
  onAsk: (() => void) | null;
}) {
  const t = useTranslations("proposals.board");
  return (
    <div
      className="@container absolute start-0 top-0"
      style={
        {
          width: `calc(${screen.w}px * var(--vz))`,
          transform: "translateY(calc(-100% * var(--above)))",
          paddingTop: `calc(${(row + 1) * ROW_PX - 24}px * (1 - var(--above)))`,
          "--over": `calc(${OVER_NAME_PX + row * ROW_PX}px * var(--above))`,
          "--beside": `calc(${BESIDE_NAME_PX + row * ROW_PX}px * var(--above))`,
        } as CSSProperties
      }
    >
      {/* Too small on the display to be read, a screen shows no letter over it. */}
      <div className="hidden items-center gap-1 pb-(--over) @[8rem]:flex @[16rem]:pb-(--beside)">
        {/* The room of the name, in the letters the board draws it with: these follow it, but inside the screen. */}
        <span
          aria-hidden
          className="invisible me-1 hidden truncate type-caption font-semibold @[16rem]:block"
          style={{ maxWidth: "calc(50% * var(--above))" }}
        >
          {screen.name}
        </span>
        <fieldset className="flex gap-1">
          <legend className="sr-only">{t("letters", { screen: screen.name })}</legend>
          <Letter pressed={!chosen} onPress={() => onChoose(null)}>
            {t("current")}
          </Letter>
          {listed.map((one) => (
            <Letter
              key={one.id}
              name={t("named", { letter: one.letter, name: one.name })}
              pressed={one === chosen}
              onPress={() => onChoose(one.id)}
            >
              {one.letter}
            </Letter>
          ))}
        </fieldset>
        {onAsk ? (
          <Letter
            name={t("askNamed", { screen: screen.name })}
            onPress={onAsk}
            className="hidden px-1 @xs:block"
          >
            <Plus aria-hidden className="size-4" />
          </Letter>
        ) : null}
        {onCompare ? (
          <Letter
            name={t("compareNamed", { screen: screen.name })}
            onPress={onCompare}
            className="ms-auto hidden items-center gap-1 @xs:flex"
          >
            <Columns2 aria-hidden className="size-4" />
            {t("compare")}
          </Letter>
        ) : null}
      </div>
    </div>
  );
}

function Letter({
  name,
  pressed,
  onPress,
  className,
  children,
}: {
  name?: string;
  /** Left out by what acts rather than being chosen. */
  pressed?: boolean;
  onPress: () => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      aria-label={name}
      title={name}
      onClick={onPress}
      className={cn(
        "pointer-events-auto h-6 min-w-6 rounded-item px-2 type-caption shadow-raised outline-none transition-colors focus-visible:focus-ring focus-visible:ring-ring",
        pressed
          ? "bg-info text-info-foreground"
          : "bg-secondary text-secondary-foreground hover:bg-secondary-hover",
        className,
      )}
    >
      {children}
    </button>
  );
}
