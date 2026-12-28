"use client";

import type { LocalRun } from "@app/types/modules/agents/local";
import { ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useFormatter } from "@/hooks/use-formatter";
import { bridgeOf, makerOf } from "@/lib/local-agents";
import { type Deed, drawnIn, type Exchange, exchangesOf } from "./ask-doing";

/** How far from its end the reading still follows what is said. */
const NEAR = 48;

/**
 * The one conversation held on this board (BRD-77): what was asked, what came of it, and between the
 * two, folded in a line, what the agent thought and did.
 */
export function AskTalk({
  run,
  doing,
  titleOf,
  onStop,
}: {
  run: LocalRun;
  /** What it is at, in words; `null` once it ended. */
  doing: string | null;
  titleOf: (path: string) => string | undefined;
  onStop: () => void;
}) {
  const t = useTranslations("boards.board.ask");
  const list = useRef<HTMLDivElement>(null);
  const isFollowing = useRef(true);
  const exchanges = exchangesOf(run);
  // Its end is what is read; whoever went up to read again is left there.
  // biome-ignore lint/correctness/useExhaustiveDependencies: each change of the run moves the end.
  useEffect(() => {
    const element = list.current;
    if (element && isFollowing.current) element.scrollTop = element.scrollHeight;
  }, [run]);
  return (
    <div
      ref={list}
      role="log"
      aria-label={t("talk.title")}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: what scrolls is reached by the keyboard.
      tabIndex={0}
      className="ask-talk"
      onScroll={({ currentTarget: at }) => {
        isFollowing.current = at.scrollHeight - at.scrollTop - at.clientHeight < NEAR;
      }}
    >
      {exchanges.map((one, place) => {
        const isGoing = place === exchanges.length - 1 && doing !== null;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: a conversation is only ever added to.
          <div key={place} className="flex flex-col gap-3">
            {one.asked ? <p className="ask-mine">{one.asked}</p> : null}
            {one.deeds.length > 0 || isGoing ? (
              <How deeds={one.deeds} titleOf={titleOf}>
                {isGoing ? (
                  <>
                    <span className="agent-spin" data-agent={makerOf(run.agent)}>
                      <Spinner aria-hidden className="size-4" />
                    </span>
                    <span className="min-w-0 truncate">{doing}</span>
                  </>
                ) : (
                  <Went deeds={one.deeds} />
                )}
              </How>
            ) : null}
            {isGoing ? (
              <Button
                variant="secondary"
                size="sm"
                className="self-start rounded-full"
                onClick={onStop}
              >
                {t("stop")}
              </Button>
            ) : (
              <Answer one={one} />
            )}
          </div>
        );
      })}
    </div>
  );
}

/** What it came to, in a few words. */
function Went({ deeds }: { deeds: readonly Deed[] }) {
  const t = useTranslations("boards.board.ask.talk");
  const count = drawnIn(deeds);
  return <span>{count > 0 ? t("drew", { count }) : t("worked")}</span>;
}

function Answer({ one: { answer, questions, fault } }: { one: Exchange }) {
  const t = useTranslations("boards.board.ask");
  const wrong = fault && fault !== "stopped" ? fault : null;
  return (
    <>
      {answer ? <p className="ask-said">{answer}</p> : null}
      {questions.map((ask) => (
        <p key={ask} className="ask-said">
          {ask}
        </p>
      ))}
      {wrong ? (
        <p className="text-destructive-text">
          {t(wrong === "signed-out" && bridgeOf()?.hosted ? "unplugged" : `faults.${wrong}`)}
        </p>
      ) : null}
      {fault === "stopped" ? <p className="text-muted-foreground">{t("stopped")}</p> : null}
    </>
  );
}

/** What it thought and did, in order, behind the line that sums it up. */
function How({
  deeds,
  titleOf,
  children,
}: {
  deeds: readonly Deed[];
  titleOf: (path: string) => string | undefined;
  children: React.ReactNode;
}) {
  const t = useTranslations("boards.board.ask.talk");
  const format = useFormatter();
  if (deeds.length === 0)
    return <p className="flex items-center gap-2 text-muted-foreground">{children}</p>;
  return (
    <details className="ask-how">
      <summary className="focus-visible:focus-ring focus-visible:ring-ring">
        {children}
        <ChevronRight aria-hidden className="size-4 shrink-0" />
      </summary>
      <ol>
        {deeds.map((one, place) => {
          let words = "";
          if ("text" in one) words = one.text;
          else if (one.kind === "used") words = t("used", { tool: one.tool });
          else {
            const titles = one.screens.map((path) => titleOf(path) ?? path);
            words =
              titles.length > 0 && one.doing !== "reading"
                ? t(`didOn.${one.doing}`, { screens: format.list(titles, { type: "conjunction" }) })
                : t(`did.${one.doing}`);
          }
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: what was done is only ever added to.
            <li key={place} data-kind={one.kind}>
              {words}
            </li>
          );
        })}
      </ol>
    </details>
  );
}
