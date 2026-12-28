"use client";

import { useLibrary } from "@app/data/modules/library/hooks";
import type { LibrarySought } from "@app/data/modules/library/keys";
import type { LibraryCardDTO } from "@app/types/modules/library/dto";
import { START_LIMITS } from "@app/types/modules/start/limits";
import { Images, SearchX } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Glow } from "@/components/ambience";
import { HomeSearch } from "@/components/home-search";
import { Page } from "@/components/page";
import { useFailure } from "@/components/page-banner";
import { NothingToShow, QueryState } from "@/components/query-state";
import { picturesOf } from "@/components/references/picture";
import { SearchField } from "@/components/search-field";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useRouter } from "@/i18n/navigation";
import { morph } from "@/lib/morph";
import { fromLibrary, useHomeDraft } from "@/stores/home-draft";
import { near } from "../lib/near";
import { useAddress } from "../lib/use-address";
import { Filters } from "./filters";
import { Opened } from "./opened";
import { Wall } from "./wall";
import "./library.css";

/** Nothing asked: every reference, which one opened by its link is found among. */
const WHOLE: LibrarySought = {};
/** Those like the one opened, under it. */
const ALIKE = 8;

const isAsked = (sought: LibrarySought) => Object.keys(sought).length > 0;

/**
 * The library's own page (LIB-20 to LIB-25): words, what it is, its screen and its colour, all in the
 * address, over a wall of whole pictures. One opened grows from its place and goes back to it.
 */
export function Library({ canStart }: { canStart: boolean }) {
  const t = useTranslations("library");
  const router = useRouter();
  const failed = useFailure();
  const attach = useHomeDraft((draft) => draft.attach);
  /** The picture of the wall that carries the name the opened one takes. */
  const [wearing, setWearing] = useState<string | null>(null);
  const [{ sought, open }, show] = useAddress((follow) => turn(follow));
  const [typed, setTyped] = useState(sought.words ?? "");
  const settled = useDebouncedValue(typed.trim(), 250);
  const head = useRef<HTMLElement>(null);
  /** The field has gone up out of sight: the bar under it is held at the top, with a field of its own. */
  const [isHeld, setHeld] = useState(false);
  /** Kept while it is typed in: fewer pictures make a shorter page, which brings the first field back. */
  const [isAgain, setAgain] = useState(false);
  const found = useLibrary(sought, true);
  const whole = useLibrary(WHOLE, true).data ?? [];

  const { words = "", ...rest } = sought;
  // What is typed asks once it settles; what changes elsewhere does not ask again.
  const askFor = useEffectEvent((next: string) => {
    if (next !== words) ask(next ? { ...rest, words: next } : rest);
  });
  useEffect(() => askFor(settled), [settled]);
  useEffect(() => {
    if (!head.current) return;
    const seen = new IntersectionObserver(([one]) => {
      if (one) setHeld(!one.isIntersecting && one.boundingClientRect.top < 0);
    });
    seen.observe(head.current);
    return () => seen.disconnect();
  }, []);
  // Changed by Back or by a link, the words come back to the field.
  const [known, setKnown] = useState(words);
  if (known !== words) {
    setKnown(words);
    if (words !== typed.trim()) setTyped(words);
  }

  const cards = found.data ?? [];
  const card = open
    ? (cards.find(({ id }) => id === open) ?? whole.find(({ id }) => id === open) ?? null)
    : null;
  const row = cards.some(({ id }) => id === open) ? cards : whole;
  const at = row.findIndex(({ id }) => id === open);

  /** Asked from the bar held over a wall long scrolled, the answer is read from its beginning. */
  function ask(next: LibrarySought) {
    show({ sought: next, open });
    const first = head.current;
    if (isHeld && first) window.scrollTo(0, first.offsetTop + first.offsetHeight + 1);
  }

  /** From the wall to the picture opened and back: the one picture moves, whichever way it is asked. */
  function turn(change: () => void) {
    const place = open && document.querySelector(`.whole[data-reference="${open}"]`);
    // Gone through with the arrows, it may be far from where the wall was left.
    if (place) place.scrollIntoView({ block: "nearest" });
    morph(
      () => {
        change();
        setWearing(open);
      },
      undefined,
      () => setWearing(null),
    );
  }
  function openCard(one: LibraryCardDTO) {
    if (open) return morph(() => show({ sought, open: one.id }));
    morph(
      () => {
        setWearing(null);
        show({ sought, open: one.id }, "push");
      },
      () => setWearing(one.id),
    );
  }
  const close = () => turn(() => show({ sought, open: null }));

  function start(one: LibraryCardDTO) {
    const [picture] = picturesOf([one]);
    if (picture && !attach(fromLibrary(picture)))
      return failed(t("full", { most: START_LIMITS.references }));
    router.push("/dashboard");
  }

  return (
    <Page width="wide">
      <header ref={head} className="seek">
        <Glow colours={cards.flatMap(({ colours }) => colours)} />
        <h1 className="seek-title">{t("title")}</h1>
        <HomeSearch
          label={t("searchLabel")}
          placeholder={t("search")}
          value={typed}
          onSearch={setTyped}
        />
      </header>
      <div className="seek-bar" data-held={isHeld || isAgain || undefined}>
        <span aria-hidden="true" className="seek-glass panel-surface" />
        {(isHeld || isAgain) && (
          <SearchField
            label={t("searchLabel")}
            placeholder={t("searchAgain")}
            value={typed}
            onSearch={setTyped}
            onFocus={() => setAgain(true)}
            onBlur={() => setAgain(false)}
            className="seek-again"
          />
        )}
        <Filters
          sought={sought}
          held={new Set(whole.flatMap(({ types }) => types))}
          onSought={ask}
        />
      </div>
      <QueryState query={found} skeleton={<Waiting />} error={t("error")}>
        {(answered) => (
          <>
            {answered.length === 0 &&
              (isAsked(sought) ? (
                <NothingToShow
                  icon={SearchX}
                  title={t("noneTitle")}
                  description={t("none")}
                  action={
                    <Button
                      variant="secondary"
                      onClick={() => {
                        setTyped("");
                        show({ sought: WHOLE, open });
                      }}
                    >
                      {t("clear")}
                    </Button>
                  }
                />
              ) : (
                <NothingToShow icon={Images} title={t("emptyTitle")} description={t("empty")} />
              ))}
            <Wall
              cards={answered}
              wearing={wearing}
              onOpen={openCard}
              onStart={canStart ? start : undefined}
            />
          </>
        )}
      </QueryState>
      {card && (
        <Opened
          card={card}
          before={row[at - 1]}
          after={row[at + 1]}
          alike={near(card, whole, ALIKE)}
          onCard={openCard}
          onClose={close}
          onStart={canStart ? start : undefined}
        />
      )}
    </Page>
  );
}

/** The wall as it will be laid, before its first answer. */
function Waiting() {
  return (
    <div aria-hidden="true" className="wall-waiting">
      {Array.from({ length: 12 }, (_, at) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: twelve places, always the same.
        <Skeleton key={at} decorative className="aspect-8/5 rounded-surface" />
      ))}
    </div>
  );
}
