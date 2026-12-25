import type { PlayScreenDTO } from "@app/types/modules/boards/dto";
import { ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useDeferredValue, useEffect, useRef, useState } from "react";
import { SearchField } from "@/components/search-field";
import { cn } from "@/lib/utils";
import { type Journey, plain, stateLabel } from "./play-journeys";

/** How many screens a search lists: past it, one more word finds what is sought sooner. */
const FOUND = 60;
const FOCUS = "outline-none focus-visible:focus-ring focus-visible:ring-ring";

/**
 * Every screen of the prototype, by journey, each a press away (PRO-20, PRO-22): the journey being
 * played is unfolded, the others by their names. Under the screen on show, the states it may be in.
 */
export function PlayScreens({
  journeys,
  screen,
  when,
  states,
  onOpen,
  onWhen,
  className,
}: {
  journeys: readonly Journey[];
  /** The one on show, the state it is in, and those it may be in. */
  screen: PlayScreenDTO;
  when: string | null;
  states: readonly string[];
  onOpen: (id: string) => void;
  onWhen: (when: string | null) => void;
  className?: string;
}) {
  const t = useTranslations("boards.play.screens");
  const [words, setWords] = useState("");
  const sought = plain(useDeferredValue(words));
  const at = journeys.findIndex((one) => one.screens.some(({ id }) => id === screen.id));
  const [unfolded, setUnfolded] = useState<ReadonlySet<number>>(() => new Set([at]));
  const [seen, setSeen] = useState(at);
  if (seen !== at) {
    setSeen(at);
    setUnfolded(new Set(unfolded).add(at));
  }
  const row = (one: PlayScreenDTO, beside?: string) => (
    <ScreenRow
      key={one.id}
      screen={one}
      beside={beside}
      current={one.id === screen.id}
      onOpen={() => onOpen(one.id)}
    >
      {one.id === screen.id && states.length > 0 ? (
        <States names={states} title={one.title} when={when} onWhen={onWhen} />
      ) : null}
    </ScreenRow>
  );
  const found = sought
    ? journeys.flatMap((journey) =>
        journey.screens
          .filter(({ title }) => plain(`${title} ${journey.name}`).includes(sought))
          .map((one) => ({ one, journey })),
      )
    : [];
  const left = found.length - FOUND;
  return (
    <div className={cn("flex min-h-0 flex-col gap-3", className)}>
      <SearchField label={t("search")} onSearch={setWords} className="mx-3" />
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3">
        {sought ? (
          <>
            <ul aria-label={t("title")} className="flex flex-col gap-1">
              {found.slice(0, FOUND).map(({ one, journey }) => row(one, journey.name))}
            </ul>
            <p aria-live="polite" className="px-2 py-3 type-caption text-muted-foreground">
              {found.length === 0 ? t("none") : left > 0 ? t("more", { count: left }) : null}
            </p>
          </>
        ) : journeys.length === 1 ? (
          <ul aria-label={t("title")} className="flex flex-col gap-1">
            {journeys[0]?.screens.map((one) => row(one))}
          </ul>
        ) : (
          <ul aria-label={t("journeys")} className="flex flex-col gap-1">
            {journeys.map((journey, index) => (
              <JourneyRow
                key={journey.id ?? "loose"}
                journey={journey}
                open={unfolded.has(index)}
                onToggle={() => {
                  const next = new Set(unfolded);
                  if (!next.delete(index)) next.add(index);
                  setUnfolded(next);
                }}
              >
                {journey.screens.map((one) => row(one))}
              </JourneyRow>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** A journey by its name, its screens under it once unfolded. */
function JourneyRow({
  journey: { name, within, screens },
  open,
  onToggle,
  children,
}: {
  journey: Journey;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const t = useTranslations("boards.play.screens");
  const called = name || t("loose");
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className={cn(
          "flex w-full items-center gap-2 rounded-control p-2 text-start hover:bg-secondary",
          FOCUS,
        )}
      >
        <ChevronRight
          aria-hidden
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform duration-(--duration-fast) ease-(--ease-out)",
            open && "rotate-90",
          )}
        />
        <span className="flex min-w-0 flex-1 flex-col">
          {within ? (
            <span className="truncate type-caption text-muted-foreground">{within}</span>
          ) : null}
          <span className="truncate type-body-strong">{called}</span>
        </span>
        <span className="type-caption text-muted-foreground tabular-nums">{screens.length}</span>
      </button>
      {open ? (
        <ul aria-label={called} className="flex flex-col gap-1 pt-1 pb-2">
          {children}
        </ul>
      ) : null}
    </li>
  );
}

function ScreenRow({
  screen,
  beside,
  current,
  onOpen,
  children,
}: {
  screen: PlayScreenDTO;
  /** Where it is, when it is found by its name. */
  beside: string | undefined;
  current: boolean;
  onOpen: () => void;
  children: ReactNode;
}) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (current) button.current?.scrollIntoView({ block: "nearest" });
  }, [current]);
  return (
    // A page may hold a thousand of them: those out of sight are not laid out.
    <li style={{ contentVisibility: "auto", containIntrinsicSize: "auto 3.5rem" }}>
      <button
        ref={button}
        type="button"
        aria-current={current ? "true" : undefined}
        onClick={onOpen}
        className={cn(
          "flex w-full items-center gap-3 rounded-control p-2 text-start",
          FOCUS,
          current ? "bg-secondary" : "hover:bg-secondary",
        )}
      >
        <span className="h-10 w-12 shrink-0 overflow-hidden rounded-item bg-secondary">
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
        </span>
        <span className="flex min-w-0 flex-col">
          <span className={cn("truncate", current ? "type-body-strong" : "type-body")}>
            {screen.title}
          </span>
          {beside ? (
            <span className="truncate type-caption text-muted-foreground">{beside}</span>
          ) : null}
        </span>
      </button>
      {children}
    </li>
  );
}

/** The states of the screen on show (PRO-23), the one it is laid in first. */
function States({
  names,
  title,
  when,
  onWhen,
}: {
  names: readonly string[];
  title: string;
  when: string | null;
  onWhen: (when: string | null) => void;
}) {
  const t = useTranslations("boards.play.screens");
  return (
    <ul aria-label={t("states", { title })} className="flex flex-wrap gap-1 py-1 ps-17 pe-2">
      {[null, ...names].map((name) => (
        <li key={name}>
          <button
            type="button"
            aria-pressed={name === when}
            onClick={() => onWhen(name)}
            className={cn(
              "rounded-item px-2 py-1 type-caption",
              FOCUS,
              name === when
                ? "bg-foreground text-background"
                : "bg-secondary text-muted-foreground hover:text-foreground",
            )}
          >
            {name === null ? t("base") : stateLabel(name)}
          </button>
        </li>
      ))}
    </ul>
  );
}
