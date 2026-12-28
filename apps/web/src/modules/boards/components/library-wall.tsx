"use client";

import { useLibrary } from "@app/data/modules/library/hooks";
import type { LibrarySought } from "@app/data/modules/library/keys";
import { useBoardOutline } from "@app/data/modules/screens/hooks";
import type { LibraryCardDTO } from "@app/types/modules/library/dto";
import {
  LIBRARY_TYPES,
  type LibraryDevice,
  type LibraryType,
} from "@app/types/modules/library/enums";
import { folded } from "@app/utils/folded";
import {
  ArrowLeft,
  ArrowUpRight,
  ImagePlus,
  Images,
  type LucideIcon,
  Monitor,
  Plus,
  Smartphone,
} from "lucide-react";
import { useTranslations } from "next-intl";
import {
  type MouseEvent,
  type PointerEvent as Pressed,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { QueryState } from "@/components/query-state";
import { cut, headed } from "@/components/references/picture";
import { SearchField } from "@/components/search-field";
import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Hint } from "@/components/ui/tooltip";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { cn } from "@/lib/utils";
import "./library.css";

/** A picture of the wall: a reference of ours, or an image the board's project holds. */
export type WallPicture =
  | { readonly kind: "reference"; readonly card: LibraryCardDTO }
  | { readonly kind: "own"; readonly name: string; readonly src: string };

export const keyOf = (one: WallPicture) =>
  one.kind === "reference" ? one.card.id : `own ${one.name}`;
export const srcOf = (one: WallPicture) =>
  one.kind === "reference" ? one.card.pictures.medium : one.src;

/** What is looked through: what suits the board, everything, or the images its project holds. */
const SCOPES = ["board", "all", "own"] as const;
type Scope = (typeof SCOPES)[number];

/** What a screen is for, and what is made in 3D, which any of them may be. */
const SHOWN = [...LIBRARY_TYPES, "3d"] as const;
type Shown = LibraryType | "3d";

const DEVICES = [
  { device: "computer", icon: Monitor },
  { device: "phone", icon: Smartphone },
] as const satisfies readonly { device: LibraryDevice; icon: LucideIcon }[];

const IMAGE = /^assets\/(.+\.(?:png|jpe?g|webp|gif))$/i;
/** Each card's height for its width, by its place: two columns that never line up. */
const TALL = [1.1, 1.2, 1.3, 1, 0.96, 1.12] as const;
const tallAt = (index: number) => TALL[index % TALL.length] ?? 1;
/** A phone's screen keeps its shape, from its top, cut before it takes a column alone. */
const PHONE_TALL = 1.75;
/** An app's screen is read across: cut to its middle, a table or a chart says nothing. */
const APP_TALL = 0.72;
const isTall = ({ width, height }: LibraryCardDTO) => height > width;

function tallOf(one: WallPicture, index: number): number {
  if (one.kind !== "reference") return tallAt(index);
  if (isTall(one.card)) return PHONE_TALL;
  return one.card.types[0] === "landing" ? tallAt(index) : APP_TALL;
}

/** What a card shows of a page wider than it: what is best kept of it, in the middle. */
function middleOf(card: LibraryCardDTO): string {
  if (isTall(card)) return "50% 0%";
  const { keep } = card;
  const area = keep.flatMap((one) => ("area" in one ? [one.area] : []))[0];
  return area ? `${Math.round(area.x + area.w / 2)}% 50%` : "50% 50%";
}

/** One asked for the board: where the pointer pressed for it, `null` for the keyboard or a finger. */
type Take = (one: WallPicture, from: { x: number; y: number } | null) => void;

/** Where a press came from: a key's click has no place, and a finger leaves the screen after its own. */
const fromOf = ({ detail, clientX, clientY, nativeEvent }: MouseEvent<HTMLElement>) => {
  const isFinger = nativeEvent instanceof PointerEvent && nativeEvent.pointerType === "touch";
  return detail === 0 || isFinger ? null : { x: clientX, y: clientY };
};

/** The hands a card is taken by, given by who has a board to put it on. */
export type Grip = (one: WallPicture) => {
  onPointerDown: (event: Pressed<HTMLElement>) => void;
};

/**
 * The library, to look through (LIB-01, LIB-02, LIB-10): words, what the screen is for and what it is
 * drawn for, two columns of pictures and nothing over them until one is pointed at. One opened shows whose it is and what is worth
 * keeping of it. `onTake` puts one on the board; without it, on a phone, they are looked at.
 */
export function LibraryWall({
  boardId,
  about,
  shown,
  onTake,
  onAddOwn,
  grip,
  busy = null,
  aside,
}: {
  boardId: string;
  /** What the board says of itself, its own words: what "For this board" is asked with. */
  about: string;
  /** Whether it is on screen: nothing is read before. */
  shown: boolean;
  onTake?: Take;
  /** Asks for an image of the person's own. */
  onAddOwn?: () => void;
  grip?: Grip;
  /** The one on its way to the board, by its key. */
  busy?: string | null;
  /** Beside the search: what closes it. */
  aside?: ReactNode;
}) {
  const t = useTranslations("boards.board.library");
  const named = useTranslations("common.references");
  const [typed, setTyped] = useState("");
  const [scope, setScope] = useState<Scope>("board");
  const [kind, setKind] = useState<Shown | null>(null);
  const [device, setDevice] = useState<LibraryDevice | null>(null);
  const [opened, setOpened] = useState<LibraryCardDTO | null>(null);
  const field = useRef<HTMLDivElement>(null);
  const words = useDebouncedValue(typed.trim(), 250);
  const sought: LibrarySought = {
    ...(words || scope === "board" ? { words: words || about } : {}),
    ...(kind === "3d" ? { kind } : kind ? { type: kind } : {}),
    ...(device ? { device } : {}),
  };
  const found = useLibrary(sought, shown && scope !== "own");
  const files = useBoardOutline(boardId, shown && scope === "own");

  // A phone's keyboard would hide half of what is looked at.
  const isTyped = onTake !== undefined;
  useEffect(() => {
    if (shown && isTyped) field.current?.querySelector("input")?.focus({ preventScroll: true });
  }, [shown, isTyped]);

  if (opened)
    return (
      <Opened
        card={opened}
        onBack={() => setOpened(null)}
        busy={busy === opened.id}
        {...(onTake
          ? {
              onTake: (event) => onTake({ kind: "reference", card: opened }, fromOf(event)),
            }
          : {})}
      />
    );
  const cards = (pictures: readonly WallPicture[]) => (
    <Columns
      pictures={pictures}
      busy={busy}
      grip={grip}
      onTake={onTake}
      onOpen={(one, event) =>
        one.kind === "reference" ? setOpened(one.card) : onTake?.(one, fromOf(event))
      }
    />
  );
  return (
    <>
      <div ref={field} className="flex items-center gap-1">
        <SearchField
          label={t("search")}
          className="library-search min-w-0 flex-1"
          value={typed}
          onSearch={setTyped}
        />
        {aside}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <ToggleGroup
          type="single"
          size="sm"
          aria-label={t("families")}
          value={scope}
          onValueChange={(next) => {
            const one = SCOPES.find((each) => each === next);
            if (one) setScope(one);
          }}
          className="gap-0"
        >
          {SCOPES.map((one) => (
            <ToggleGroupItem
              key={one}
              value={one}
              className="rounded-full px-3 not-data-pressed:text-muted-foreground"
            >
              {t(`family.${one}`)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        {scope === "own" ? null : (
          <ToggleGroup
            type="single"
            size="sm"
            aria-label={t("drawnFor")}
            value={device ?? ""}
            onValueChange={(next) =>
              setDevice(DEVICES.find((one) => one.device === next)?.device ?? null)
            }
            className="ms-auto gap-0"
          >
            {DEVICES.map(({ device: one, icon: Icon }) => (
              <Hint key={one} label={t(`device.${one}`)} side="bottom">
                <ToggleGroupItem
                  value={one}
                  aria-label={t(`device.${one}`)}
                  className="rounded-full not-data-pressed:text-muted-foreground"
                >
                  <Icon aria-hidden />
                </ToggleGroupItem>
              </Hint>
            ))}
          </ToggleGroup>
        )}
      </div>
      {scope === "own" ? null : (
        <ToggleGroup
          type="single"
          size="sm"
          aria-label={t("types")}
          value={kind ?? ""}
          onValueChange={(next) => {
            setKind(SHOWN.find((one) => one === next) ?? null);
            // All of that kind, not the few of it that suit the board.
            if (next && scope === "board") setScope("all");
          }}
          className="library-types"
        >
          {SHOWN.map((one) => (
            <ToggleGroupItem key={one} value={one} className="library-type">
              {named(`types.${one}`)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      )}
      <div className="library-list">
        {scope === "own" ? (
          <QueryState query={files} skeleton={<Waiting />} error={t("error")}>
            {({ assets }) => {
              const own = assets.flatMap(({ path, url }): WallPicture[] => {
                const name = IMAGE.exec(path)?.[1];
                return name && folded(name).includes(folded(words))
                  ? [{ kind: "own", name, src: url }]
                  : [];
              });
              return (
                <>
                  {cards(own)}
                  {own.length === 0 ? (
                    <div className="flex flex-col items-center gap-3 py-12 text-center">
                      <Images aria-hidden className="size-6 text-muted-foreground" />
                      <p className="max-w-52 text-balance text-muted-foreground">{t("noneOwn")}</p>
                      {onAddOwn ? (
                        <Button variant="secondary" className="rounded-full" onClick={onAddOwn}>
                          <ImagePlus aria-hidden />
                          {t("addOwn")}
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </>
              );
            }}
          </QueryState>
        ) : (
          <QueryState query={found} skeleton={<Waiting />} error={t("error")}>
            {(answered) =>
              answered.length > 0 ? (
                cards(answered.map((card) => ({ kind: "reference", card })))
              ) : (
                <p className="py-12 text-center text-muted-foreground">{t("none")}</p>
              )
            }
          </QueryState>
        )}
      </div>
    </>
  );
}

/** Each picture under the shorter column so far. */
function Columns({
  pictures,
  busy,
  grip,
  onOpen,
  onTake,
}: {
  pictures: readonly WallPicture[];
  busy: string | null;
  grip: Grip | undefined;
  onOpen: (one: WallPicture, event: MouseEvent<HTMLElement>) => void;
  onTake: Take | undefined;
}) {
  const empty = (height: number) => ({
    height,
    pictures: [] as { one: WallPicture; tall: number }[],
  });
  // The second starts lower.
  const columns: [ReturnType<typeof empty>, ReturnType<typeof empty>] = [empty(0), empty(0.25)];
  for (const [index, one] of pictures.entries()) {
    const tall = tallOf(one, index);
    const column = columns[0].height <= columns[1].height ? columns[0] : columns[1];
    column.pictures.push({ one, tall });
    column.height += tall;
  }
  return (
    <div className="library-columns">
      {columns.map((column, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: two columns, always the same two.
        <ul key={index}>
          {column.pictures.map(({ one, tall }) => (
            <Card
              key={keyOf(one)}
              one={one}
              tall={tall}
              busy={busy === keyOf(one)}
              grip={grip}
              onOpen={(event) => onOpen(one, event)}
              onTake={onTake && ((event) => onTake(one, fromOf(event)))}
            />
          ))}
        </ul>
      ))}
    </div>
  );
}

function Card({
  one,
  tall,
  busy,
  grip,
  onOpen,
  onTake,
}: {
  one: WallPicture;
  tall: number;
  busy: boolean;
  grip: Grip | undefined;
  onOpen: (event: MouseEvent<HTMLElement>) => void;
  onTake: ((event: MouseEvent<HTMLElement>) => void) | undefined;
}) {
  const t = useTranslations("boards.board.library");
  const card = one.kind === "reference" ? one.card : null;
  const title = card ? card.title : one.kind === "own" ? one.name : "";
  return (
    <li className="library-card" style={{ aspectRatio: `1 / ${tall}` }}>
      <button
        type="button"
        data-reference={keyOf(one)}
        aria-label={title}
        className="library-picture focus-visible:focus-ring focus-visible:ring-ring"
        onClick={onOpen}
        {...grip?.(one)}
      >
        {/* biome-ignore lint/performance/noImgElement: drawn at its sizes already, which the optimiser would only store again. */}
        <img
          src={srcOf(one)}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          style={card ? { objectPosition: middleOf(card) } : undefined}
        />
      </button>
      {card || onTake ? (
        <div className="library-said">
          {card ? (
            <a
              href={card.url}
              target="_blank"
              rel="noreferrer"
              className="library-site shadow-raised focus-visible:focus-ring focus-visible:ring-ring"
            >
              <span className="truncate">{card.site}</span>
              <ArrowUpRight aria-hidden />
            </a>
          ) : null}
          {onTake ? (
            <Hint label={t("take")}>
              <Button size="icon-sm" className="library-take" pending={busy} onClick={onTake}>
                <Plus aria-hidden />
              </Button>
            </Hint>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/** One reference, whole: whose it is, and what is worth keeping of it (LIB-06, LIB-10). */
function Opened({
  card,
  onBack,
  onTake,
  busy,
}: {
  card: LibraryCardDTO;
  onBack: () => void;
  onTake?: (event: MouseEvent<HTMLElement>) => void;
  busy: boolean;
}) {
  const t = useTranslations("boards.board.library");
  const credit = useTranslations("common.references");
  const back = useRef<HTMLDivElement>(null);
  const leave = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    // The panel's own Escape closes it: this one goes back to the pictures.
    event.stopPropagation();
    onBack();
  });
  useEffect(() => {
    const element = back.current;
    if (!element) return;
    element.querySelector("button")?.focus({ preventScroll: true });
    const pressed = (event: KeyboardEvent) => leave(event);
    element.addEventListener("keydown", pressed);
    return () => element.removeEventListener("keydown", pressed);
  }, []);
  const { site, by, url, width, height, pictures } = card;
  return (
    <div
      ref={back}
      className="flex min-h-0 flex-1 flex-col gap-4 duration-(--duration-base) ease-out animate-in fade-in-0 zoom-in-95"
    >
      <div className="flex items-center gap-1">
        <Hint label={t("back")} side="bottom">
          <Button variant="ghost" size="icon" className="rounded-full" onClick={onBack}>
            <ArrowLeft aria-hidden />
          </Button>
        </Hint>
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className={cn(buttonVariants({ variant: "ghost" }), "min-w-0 shrink rounded-full")}
        >
          <span className="truncate">{by ? credit("creditBy", { site, by }) : site}</span>
          <ArrowUpRight aria-hidden />
        </a>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain">
        {/* biome-ignore lint/performance/noImgElement: drawn at its sizes already, which the optimiser would only store again. */}
        <img
          src={pictures.medium}
          srcSet={`${pictures.medium} 640w, ${pictures.large} ${width}w`}
          sizes="24rem"
          alt={card.title}
          width={width}
          height={height}
          className={cn(
            "h-auto shrink-0 rounded-surface bg-secondary",
            isTall(card) ? "mx-auto w-2/3" : "w-full",
          )}
        />
        <ul className="flex flex-col gap-2">
          {card.keep.map((one) => (
            <li key={one.id} className="flex items-center gap-3">
              <span
                aria-hidden
                className="library-kept"
                style={
                  "swatch" in one
                    ? { backgroundColor: one.swatch }
                    : cut({ src: pictures.medium, width, height }, one.area, 1.4)
                }
              />
              <span className="min-w-0 type-body-strong">{headed(one.label)}</span>
            </li>
          ))}
        </ul>
      </div>
      {onTake ? (
        <Button size="lg" className="mb-4 shrink-0 rounded-full" pending={busy} onClick={onTake}>
          {t("take")}
        </Button>
      ) : null}
    </div>
  );
}

function Waiting() {
  return (
    <div className="library-columns">
      {[0, 1].map((column) => (
        <ul key={column}>
          {[0, 1, 2].map((row) => (
            <li
              key={row}
              className="library-card"
              style={{ aspectRatio: `1 / ${tallAt(row * 2 + column)}` }}
            >
              <Skeleton decorative className="size-full rounded-surface" />
            </li>
          ))}
        </ul>
      ))}
    </div>
  );
}
