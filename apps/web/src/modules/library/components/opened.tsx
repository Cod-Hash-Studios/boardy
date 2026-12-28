"use client";

import { useRecentBoards } from "@app/data/modules/boards/hooks";
import { usePinReference, useReference } from "@app/data/modules/library/hooks";
import type { LibraryCardDTO } from "@app/types/modules/library/dto";
import { ArrowLeft, ArrowRight, ArrowUpRight, ChevronRight, X } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { PageBanner, useFailure } from "@/components/page-banner";
import { QueryState } from "@/components/query-state";
import { type Area, cut, headed, picturesOf } from "@/components/references/picture";
import { Shelf } from "@/components/references/shelf";
import { Swatch } from "@/components/swatch";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/toast";
import { Hint } from "@/components/ui/tooltip";
import { useOutcome } from "@/hooks/use-outcome";
import { useRouter } from "@/i18n/navigation";
import { framed } from "../lib/framed";

/** The boards a reference is put on from here: the last ones, as one says "that one". */
const BOARDS = 6;

/** Whether a page stands on a dark ground: `true` or absent, as an attribute is. */
function isDim(ground = "#ffffff"): true | undefined {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) =>
    Number.parseInt(ground.slice(at, at + 2), 16),
  );
  return 0.299 * r + 0.587 * g + 0.114 * b < 96 || undefined;
}

/**
 * One reference over the whole window, in the light of its own picture (LIB-22 to LIB-25): whose it
 * is, what to keep of it, each part framed as it is pointed at, its colours, its typefaces and how it
 * is made. The arrows go through the wall it was opened from.
 */
export function Opened({
  card,
  before,
  after,
  alike,
  onCard,
  onClose,
  onStart,
}: {
  card: LibraryCardDTO;
  before: LibraryCardDTO | undefined;
  after: LibraryCardDTO | undefined;
  alike: readonly LibraryCardDTO[];
  onCard: (card: LibraryCardDTO) => void;
  onClose: () => void;
  onStart?: ((card: LibraryCardDTO) => void) | undefined;
}) {
  const t = useTranslations("library");
  const common = useTranslations("common");
  const scroller = useRef<HTMLDivElement>(null);
  /** The part framed, and of which reference: another one opens whole. */
  const [part, setPart] = useState<{ of: string; id: string; area: Area } | null>(null);
  const shown = part?.of === card.id ? part : null;
  const { id, site, url, by, width, height, pictures } = card;

  // biome-ignore lint/correctness/useExhaustiveDependencies: another reference is read from its head.
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [id]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    // What floats from it is a child of React's alone: its arrows are its own.
    if (!event.currentTarget.contains(event.target as Node)) return;
    const next = event.key === "ArrowLeft" ? before : event.key === "ArrowRight" ? after : null;
    if (next) onCard(next);
  }

  return (
    <Dialog open onOpenChange={(next) => next || onClose()}>
      <DialogContent
        showCloseButton={false}
        className="opened"
        onKeyDown={onKeyDown}
        // On what is read, not on the cross, whose name would take the first Escape.
        initialFocus={scroller}
      >
        <div aria-hidden="true" className="opened-light" data-dim={isDim(card.colours[0])}>
          {/* biome-ignore lint/performance/noImgElement: drawn at its sizes already, which the optimiser would only store again. */}
          <img src={pictures.small} alt="" />
        </div>
        <PageBanner className="z-30" />
        <div ref={scroller} tabIndex={-1} className="opened-scroll outline-none">
          <div className="opened-bar">
            <Hint label={common("close")} side="bottom">
              <DialogClose
                render={<Button size="icon" variant="ghost" className="opened-act panel-surface" />}
              >
                <X aria-hidden />
              </DialogClose>
            </Hint>
            <div className="ms-auto flex gap-1">
              <Step label={t("previous")} card={before} onCard={onCard}>
                <ArrowLeft aria-hidden />
              </Step>
              <Step label={t("next")} card={after} onCard={onCard}>
                <ArrowRight aria-hidden />
              </Step>
            </div>
          </div>
          <div className="opened-main" data-held={card.device === "phone" || undefined}>
            <div
              className="opened-frame"
              style={
                { aspectRatio: `${width} / ${height}`, "--wide": width / height } as CSSProperties
              }
            >
              {/* biome-ignore lint/performance/noImgElement: drawn at its sizes already, which the optimiser would only store again. */}
              <img
                key={id}
                src={pictures.large}
                alt={card.title}
                width={width}
                height={height}
                style={{
                  transform: framed(shown?.area ?? null),
                  // The wall's own picture, there already, until the large one is.
                  backgroundImage: `url(${JSON.stringify(pictures.medium)})`,
                }}
              />
            </div>
            <div className="opened-said">
              <div>
                <DialogTitle className="opened-site">{site}</DialogTitle>
                <DialogDescription className="sr-only">{card.title}</DialogDescription>
                <p className="mt-2 text-muted-foreground">
                  <a
                    href={url}
                    target="_blank"
                    rel="noreferrer"
                    className="opened-link focus-visible:focus-ring focus-visible:ring-ring"
                  >
                    <span className="sr-only">{t("visit")} </span>
                    {URL.parse(url)?.hostname.replace(/^www\./, "") ?? url}
                    <ArrowUpRight aria-hidden />
                  </a>
                  {by && ` ${t("by", { by })}`}
                </p>
              </div>
              <ul aria-label={t("keep")} className="opened-keep">
                {card.keep.map((one) => {
                  const area = "area" in one ? one.area : null;
                  const art = (
                    <>
                      <span
                        aria-hidden="true"
                        className="opened-part"
                        style={
                          "swatch" in one
                            ? { backgroundColor: one.swatch }
                            : cut({ src: pictures.medium, width, height }, one.area, 1.5)
                        }
                      />
                      {headed(one.label)}
                    </>
                  );
                  const look = () => area && setPart({ of: id, id: one.id, area });
                  return (
                    <li key={one.id}>
                      {area ? (
                        <button
                          type="button"
                          aria-pressed={shown?.id === one.id}
                          className="opened-line focus-visible:focus-ring focus-visible:ring-ring"
                          onPointerEnter={({ pointerType }) => pointerType === "mouse" && look()}
                          onPointerLeave={({ pointerType }) =>
                            pointerType === "mouse" && setPart(null)
                          }
                          onFocus={look}
                          onBlur={() => setPart(null)}
                          onClick={look}
                        >
                          {art}
                        </button>
                      ) : (
                        <span className="opened-line">{art}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
              <ul aria-label={t("palette")} className="flex flex-wrap gap-2">
                {card.colours.map((colour) => (
                  <li key={colour}>
                    <Colour colour={colour} />
                  </li>
                ))}
              </ul>
              <Made id={id} />
              <div className="flex flex-wrap gap-2">
                {onStart && (
                  <Button size="lg" className="rounded-full" onClick={() => onStart(card)}>
                    {t("start")}
                  </Button>
                )}
                <PutOnBoard card={card} />
              </div>
            </div>
          </div>
          {alike.length > 0 && (
            <section aria-labelledby="opened-alike" className="opened-alike">
              <h2 id="opened-alike">{t("like")}</h2>
              <Shelf
                pictures={picturesOf(alike)}
                onPress={(picture) => {
                  const next = alike.find((one) => one.id === picture.id);
                  if (next) onCard(next);
                }}
              />
            </section>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** One way through the wall: at its end, it stays, and does nothing. */
function Step({
  label,
  card,
  onCard,
  children,
}: {
  label: string;
  card: LibraryCardDTO | undefined;
  onCard: (card: LibraryCardDTO) => void;
  children: ReactNode;
}) {
  return (
    <Hint label={label} side="bottom">
      <Button
        size="icon"
        variant="ghost"
        className="opened-act panel-surface"
        disabled={!card}
        onClick={() => card && onCard(card)}
      >
        {children}
      </Button>
    </Hint>
  );
}

/** A colour of the picture, whose code a press copies. */
function Colour({ colour }: { colour: string }) {
  const t = useTranslations("library");
  const failed = useFailure();
  return (
    <Hint label={t("copy", { colour })}>
      <button
        type="button"
        className="opened-colour focus-visible:focus-ring focus-visible:ring-ring"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(colour);
            toast.success(t("copied", { colour }));
          } catch {
            failed(t("copyFailed"));
          }
        }}
      >
        <Swatch round color={colour} className="size-9" />
      </button>
    </Hint>
  );
}

/** Its typefaces, and its recipe, folded: read by who wants to make it again. */
function Made({ id }: { id: string }) {
  const t = useTranslations("library");
  const reference = useReference(id);
  return (
    <QueryState query={reference} line skeleton="h-14 w-full" error={t("recipeError")}>
      {({ type, recipe }) => (
        <div className="flex flex-col gap-4">
          <p>{type}</p>
          <details key={id} className="opened-recipe">
            <summary className="focus-visible:focus-ring focus-visible:ring-ring">
              {t("recipe")}
              <ChevronRight aria-hidden />
            </summary>
            <p>{recipe}</p>
          </details>
        </div>
      )}
    </QueryState>
  );
}

/** LIB-25: on the first page of a board the person may change, one of the last. */
function PutOnBoard({ card }: { card: LibraryCardDTO }) {
  const t = useTranslations("library");
  const router = useRouter();
  const say = useOutcome("boards.errors");
  const pin = usePinReference();
  const boards = (useRecentBoards().data ?? [])
    .filter(({ myAccess }) => myAccess === "edit")
    .slice(0, BOARDS);
  if (boards.length === 0) return null;

  async function put(boardId: string, board: string) {
    const done = await say(pin.mutateAsync({ boardId, card }));
    if (!done) return;
    toast.success(t(done.value === "there" ? "putThere" : "putDone", { board }), {
      action: {
        label: t("openBoard"),
        onClick: () => router.push({ pathname: "/boards/[boardId]", params: { boardId } }),
      },
    });
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button size="lg" variant="secondary" className="rounded-full" pending={pin.isPending} />
        }
      >
        {t("put")}
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" className="w-72">
        {boards.map(({ id, name, projectName }) => (
          <DropdownMenuItem key={id} onSelect={() => void put(id, name)}>
            <span className="min-w-0 flex-1 truncate">{name}</span>
            <span className="max-w-28 truncate text-muted-foreground">{projectName}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
