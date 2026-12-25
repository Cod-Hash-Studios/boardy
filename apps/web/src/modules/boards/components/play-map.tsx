import type { PlayScreenDTO, PrototypeDTO } from "@app/types/modules/boards/dto";
import { Flag, Play, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ComponentProps, useEffect, useRef, useState } from "react";
import { LiveRegion } from "@/components/live-region";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Hint } from "@/components/ui/tooltip";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Journey } from "./play-journeys";
import { MAP_CARD, pathsOf, pictureH } from "./play-paths";
import { WarningMark } from "./screen-warning-mark";

/** Past it, no one finds a screen on a map of the whole page: it opens on the journey being played. */
const WHOLE = 60;

interface PlayMapProps {
  name: string;
  journeys: readonly Journey[];
  /** The screen the player is at. */
  at: string;
  prototype: PrototypeDTO;
  /** The board it was opened from. */
  back: ComponentProps<typeof Link>["href"];
  /** The player shows this screen. */
  onOpen: (screenId: string) => void;
  /** Back to the screen the player was at. */
  onClose: () => void;
  /** Chooses the screen the prototype starts at (PRO-12), absent for who may not edit. */
  onStart?: ((screenId: string) => void) | undefined;
  /** The screen being made the start. */
  starting?: string | null | undefined;
}

/**
 * The page's screens as their links lead, or those of one journey, each arrow drawn from the files
 * themselves (PRO-11). It opens on the screen the player is at.
 */
export function PlayMap(props: PlayMapProps) {
  const { name, journeys, at, prototype, back, onOpen, onClose, onStart, starting } = props;
  const t = useTranslations("boards.play");
  const [held, setHeld] = useState<string | null>(null);
  const screens = journeys.flatMap((journey) => journey.screens);
  /** The journey laid, by its place among them: `null` for the whole page. */
  const [chosen, choose] = useState(() =>
    journeys.length > 1 && screens.length > WHOLE
      ? journeys.findIndex((journey) => journey.screens.some(({ id }) => id === at))
      : null,
  );
  const laid = (chosen !== null && journeys[chosen]?.screens) || screens;
  const among = new Set(laid.map(({ id }) => id));
  const { cards, arrows, w, h, alone } = pathsOf(laid, {
    startId: prototype.startId,
    links: prototype.links.filter(({ from, to }) => among.has(from) && among.has(to)),
  });
  /** What is brought in sight as it is laid: a first step stands halfway down a long one. */
  const landing = among.has(at) ? at : cards[0]?.screen.id;
  const labelOf = (index: number | null) => {
    const journey = index === null ? null : journeys[index];
    if (!journey) return t("map.page");
    const called = journey.name || t("screens.loose");
    return journey.within ? `${journey.within} › ${called}` : called;
  };
  const startId = prototype.startId ?? screens[0]?.id;
  const titles = new Map(screens.map((screen) => [screen.id, screen.title]));
  const card = (screen: PlayScreenDTO) => {
    const opens = prototype.links.flatMap(({ from, to }) =>
      from === screen.id ? [titles.get(to) ?? ""] : [],
    );
    return (
      <MapCard
        screen={screen}
        opens={opens}
        broken={prototype.broken.flatMap(({ from, path }) => (from === screen.id ? [path] : []))}
        starts={screen.id === startId}
        lands={screen.id === landing}
        onOpen={() => onOpen(screen.id)}
        onStart={onStart && (() => onStart(screen.id))}
        starting={starting === screen.id}
        held={held === screen.id}
        onHeld={(on) => setHeld((one) => (on ? screen.id : one === screen.id ? null : one))}
      />
    );
  };
  return (
    <div className="flex h-dvh flex-col">
      <header className="flex flex-wrap items-center gap-3 p-3 md:p-4">
        <Hint label={t("back")}>
          <Link
            href={back}
            aria-label={t("back")}
            className={buttonVariants({ variant: "secondary", size: "icon" })}
          >
            <X aria-hidden />
          </Link>
        </Hint>
        <div className="min-w-0 flex-1">
          <h1 className="type-body-strong">{t("map.title")}</h1>
          <p className="truncate type-caption text-muted-foreground">{name}</p>
        </div>
        <div className="ms-auto flex min-w-0 items-center gap-3">
          {journeys.length > 1 ? (
            <Select value={chosen} onValueChange={choose}>
              <SelectTrigger aria-label={t("screens.journeys")} className="min-w-0 max-w-72">
                <SelectValue>{labelOf(chosen)}</SelectValue>
              </SelectTrigger>
              {/* Drawn at the document's root, out of the player's dark ground. */}
              <SelectContent className="dark text-foreground">
                {[null, ...journeys.keys()].map((index) => (
                  <SelectItem key={index} value={index}>
                    {labelOf(index)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
          <Button variant="secondary" onClick={onClose}>
            <Play aria-hidden />
            {t("map.close")}
          </Button>
        </div>
      </header>
      <div
        // Laid anew for another journey, from its own start.
        key={chosen}
        className="flex min-h-0 flex-1 flex-col gap-10 overflow-auto p-4 md:p-6"
      >
        {cards.length > 0 ? (
          <div className="relative m-auto shrink-0" style={{ width: w, height: h }}>
            <svg
              aria-hidden
              width={w}
              height={h}
              fill="none"
              strokeWidth={1.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              className="absolute inset-0 overflow-visible"
            >
              {arrows.map(({ from, to, d }) => {
                const own = held === from || held === to;
                return (
                  <path
                    key={`${from} ${to}`}
                    d={d}
                    data-arrow
                    className={cn(
                      "transition-opacity duration-(--duration-fast) ease-(--ease-out)",
                      own ? "stroke-foreground" : "stroke-muted-foreground",
                      held && !own ? "opacity-20" : "opacity-100",
                    )}
                  />
                );
              })}
            </svg>
            <ul aria-label={t("map.title")}>
              {cards.map(({ screen, x, y }) => (
                <li key={screen.id} className="absolute" style={{ left: x, top: y }}>
                  {card(screen)}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="mx-auto max-w-md text-center type-body text-muted-foreground">
            {t("map.none")}
          </p>
        )}
        {alone.length > 0 ? (
          <section className="flex flex-col gap-4">
            {cards.length > 0 ? (
              <h2 className="type-body-strong text-muted-foreground">{t("map.alone")}</h2>
            ) : null}
            <ul
              aria-label={t("map.alone")}
              className={cn("flex flex-wrap gap-6", cards.length === 0 && "justify-center")}
            >
              {alone.map((screen) => (
                <li key={screen.id}>{card(screen)}</li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
      <LiveRegion className="sr-only">
        {t("map.startsAt", { title: titles.get(startId ?? "") ?? "" })}
      </LiveRegion>
    </div>
  );
}

/** From its picture's foot to the top of the button laid on it. */
const START_ROOM = 32;

function MapCard({
  screen,
  opens,
  broken,
  starts,
  lands,
  onOpen,
  onStart,
  starting,
  held,
  onHeld,
}: {
  screen: PlayScreenDTO;
  /** The titles of the screens its links open. */
  opens: readonly string[];
  /** The files its links name that the board does not hold (BRD-66). */
  broken: readonly string[];
  starts: boolean;
  /** The one in sight as the map is laid. */
  lands: boolean;
  onOpen: () => void;
  onStart: (() => void) | undefined;
  starting: boolean;
  /** Under the pointer or the focus, its arrows stand out and what moves in it plays. */
  held: boolean;
  onHeld: (held: boolean) => void;
}) {
  const t = useTranslations("boards.play.map");
  const picture = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (lands) picture.current?.scrollIntoView({ block: "center", inline: "center" });
  }, [lands]);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: nothing to do here, its own buttons tell the focus as the pointer does
    <div
      className="group relative flex flex-col gap-2"
      style={{ width: MAP_CARD.w }}
      onPointerEnter={() => onHeld(true)}
      onPointerLeave={() => onHeld(false)}
      onFocus={() => onHeld(true)}
      onBlur={() => onHeld(false)}
    >
      <button
        ref={picture}
        type="button"
        aria-label={
          opens.length > 0
            ? t("playOpening", { title: screen.title, opened: opens.join(", ") })
            : t("play", { title: screen.title })
        }
        onClick={onOpen}
        className="relative block w-full shrink-0 overflow-hidden rounded-control bg-card outline-none focus-visible:focus-ring focus-visible:ring-ring"
        style={{ height: pictureH(screen) }}
      >
        {screen.imageUrl ? (
          // biome-ignore lint/performance/noImgElement: a short-lived signed address of `screens`, which an optimiser would cache past its life.
          <img
            src={screen.imageUrl}
            alt=""
            loading="lazy"
            decoding="async"
            className="size-full object-cover object-top"
          />
        ) : null}
        {held && screen.clipUrl ? (
          // Over its picture, which stays while it loads, and where a browser plays none.
          <video
            src={screen.clipUrl}
            aria-hidden
            autoPlay
            loop
            muted
            playsInline
            className="absolute inset-x-0 top-0 w-full motion-reduce:hidden"
          />
        ) : null}
      </button>
      {onStart && !starts ? (
        <Button
          size="xs"
          variant="secondary"
          pending={starting}
          aria-label={t("startAt", { title: screen.title })}
          onClick={() => {
            // The badge takes its place, which holds no focus.
            picture.current?.focus();
            onStart();
          }}
          className="absolute end-2 opacity-0 transition-opacity duration-(--duration-fast) ease-(--ease-out) group-focus-within:opacity-100 group-hover:opacity-100 aria-busy:opacity-100 pointer-coarse:opacity-100"
          style={{ top: pictureH(screen) - START_ROOM }}
        >
          {t("startHere")}
        </Button>
      ) : null}
      <div className="flex h-6 items-center justify-between gap-2">
        <span className="truncate type-caption">{screen.title}</span>
        {broken.length > 0 ? (
          <span className="me-auto flex shrink-0">
            <WarningMark
              sentence={t("broken", { count: broken.length, paths: broken.join(", ") })}
            />
          </span>
        ) : null}
        {starts ? (
          <Badge>
            <Flag aria-hidden />
            {t("start")}
          </Badge>
        ) : null}
      </div>
    </div>
  );
}
