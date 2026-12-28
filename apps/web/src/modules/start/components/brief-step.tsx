"use client";

import type {
  LocalAgentId,
  LocalBrief,
  LocalRun,
  LocalRunFault,
} from "@app/types/modules/agents/local";
import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import type { Picked } from "@/components/references/picture";
import { Attached, ReferenceField } from "@/components/references/reference-field";
import { useOncePer } from "@/hooks/use-once-per";
import { answersForAgent } from "../lib/words";
import { MAKER } from "./who-draws";

/** What this run answered since it was asked: its brief, its plain words, or why it stopped. */
function heardOf(run: LocalRun | null): {
  brief: LocalBrief | null;
  fault: LocalRunFault | null;
} {
  const moments = run?.moments ?? [];
  const now = moments.slice(moments.findLastIndex(({ kind }) => kind === "asked") + 1);
  const wondered = now.findLast((one) => one.kind === "wondered");
  if (wondered) return { brief: wondered, fault: null };
  const ended = now.findLast((one) => one.kind === "ended");
  if (!ended) return { brief: null, fault: null };
  if (ended.fault) return { brief: null, fault: ended.fault === "stopped" ? null : ended.fault };
  // It answered in words of its own: they are read as they are, with a place to answer.
  const said = now.findLast((one) => one.kind === "said" && !one.thought);
  const understood = said?.kind === "said" ? said.text : null;
  return { brief: understood === null ? null : { understood, questions: [] }, fault: null };
}

/**
 * The agent answers before it draws (STA-27): what it understood of the words, the references and the
 * site, then the one to three things it misses, each with answers to press. Every one may be left:
 * what goes unsaid is the agent's to choose. With nothing to ask, it draws.
 */
export function BriefStep({
  words,
  picked,
  site,
  agent,
  mark,
  run,
  fault: refused,
  drawing,
  hosted,
  onDraw,
}: {
  words: string;
  picked: readonly Picked[];
  /** The first page it opens, by its name. */
  site: string | null;
  agent: LocalAgentId;
  mark: ReactNode;
  run: LocalRun | null;
  /** Why the drawing did not start. */
  fault: LocalRunFault | null;
  drawing: boolean;
  hosted: boolean;
  /** Draws, with what was answered. */
  onDraw: (answered: string) => void;
}) {
  const t = useTranslations("start.brief");
  const tAgent = useTranslations("start.agent");
  const [said, setSaid] = useState<Readonly<Record<string, readonly string[]>>>({});
  const [more, setMore] = useState("");
  const { brief, fault: stopped } = heardOf(run);
  const fault = refused ?? stopped;
  const questions = brief?.questions ?? [];
  const isEnough = brief !== null && run?.moments.some(({ kind }) => kind === "wondered");
  useOncePer(isEnough && questions.length === 0, (enough) => {
    if (enough) onDraw("");
  });
  const count = picked.filter(({ kind }) => kind === "picture").length;

  function press(ask: string, answer: string) {
    const held = said[ask] ?? [];
    setSaid({
      ...said,
      [ask]: held.includes(answer) ? held.filter((one) => one !== answer) : [...held, answer],
    });
  }

  return (
    <>
      <section className="talk">
        <div className="talk-mine">
          <Attached picked={picked} />
          <p>{words}</p>
        </div>
        <div className="talk-theirs">
          <span aria-hidden="true" className="who-mark" data-agent={MAKER[agent]}>
            {mark}
          </span>
          <div className="talk-words" role="status">
            {brief ? (
              <h1 className="talk-said outline-none" tabIndex={-1}>
                {brief.understood}
              </h1>
            ) : fault ? null : (
              <h1 className="talk-said talk-reading outline-none" tabIndex={-1}>
                {run?.waiting
                  ? t("waiting")
                  : site
                    ? t("readingSite", { site, count })
                    : count > 0
                      ? t("readingReferences", { count })
                      : t("reading")}
              </h1>
            )}
            {questions.map(({ ask, answers }) => (
              <fieldset key={ask} className="talk-ask">
                <legend>{ask}</legend>
                <div className="talk-answers">
                  {answers.map((answer) => (
                    <button
                      key={answer}
                      type="button"
                      aria-pressed={said[ask]?.includes(answer) ?? false}
                      className="talk-answer focus-visible:focus-ring focus-visible:ring-ring"
                      onClick={() => press(ask, answer)}
                    >
                      {answer}
                    </button>
                  ))}
                </div>
              </fieldset>
            ))}
          </div>
        </div>
        {fault && (
          <p role="alert" className="max-w-md type-body text-destructive-text">
            {tAgent(hosted && fault === "signed-out" ? "hosted.signedOutFault" : `faults.${fault}`)}
          </p>
        )}
      </section>
      <div className="like-field">
        <ReferenceField
          words={more}
          onWords={setMore}
          label={t("more")}
          placeholder={t("more")}
          send={tAgent("draw")}
          onSend={() =>
            onDraw(
              answersForAgent(
                questions.map(({ ask }) => ({ ask, said: said[ask] ?? [] })),
                more,
              ),
            )
          }
          ready
          line
          pending={drawing}
        />
      </div>
    </>
  );
}
