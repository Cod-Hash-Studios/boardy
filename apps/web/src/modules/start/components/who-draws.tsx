"use client";

import type { LocalAgent, LocalAgentId } from "@app/types/modules/agents/local";
import { Check } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { headed } from "@/components/references/picture";
import { isProgram } from "../lib/bridge";

/** Each maker's mark, drawn by the page: it belongs to the agents' module. */
export type Marks = Readonly<Record<LocalAgentId, ReactNode>>;

export const MAKER: Readonly<Record<LocalAgentId, string>> = {
  "claude-code": "claude",
  codex: "openai",
  "anthropic-key": "claude",
  "openai-key": "openai",
};

/** The agents of the machine, each with the plan it says it has; one that is ready is chosen (STA-17). */
export function WhoDraws({
  agents,
  chosen,
  onChoose,
  marks,
  hosted = false,
  signIn,
}: {
  agents: readonly LocalAgent[];
  chosen: LocalAgentId | null;
  onChoose?: (id: LocalAgentId) => void;
  marks: Marks;
  /** It runs on a machine of ours: nothing says it is on theirs. */
  hosted?: boolean;
  /** The command that signs a program in, to copy (STA-18). */
  signIn?: Readonly<Partial<Record<LocalAgentId, ReactNode>>>;
}) {
  const t = useTranslations("start.agent");
  return (
    <ul className="flex w-full flex-col gap-2">
      {agents.map(({ id, state, plan }) => {
        const line = (
          <>
            <span aria-hidden="true" className="who-mark" data-agent={MAKER[id]}>
              {marks[id]}
            </span>
            <span className="min-w-0 flex-1">
              <span className="who-name">{t(`names.${id}`)}</span>
              <span className="text-muted-foreground">
                {state !== "ready"
                  ? t(hosted ? "hosted.signedOut" : "signedOut")
                  : !isProgram(id)
                    ? t("withKey")
                    : plan
                      ? t(hosted ? "hosted.withPlan" : "withPlan", { plan: headed(plan) })
                      : t(hosted ? "hosted.ready" : "onMac")}
              </span>
            </span>
          </>
        );
        return (
          <li key={id}>
            {state === "ready" ? (
              <button
                type="button"
                aria-pressed={chosen === id}
                className="who focus-visible:focus-ring focus-visible:ring-ring"
                onClick={() => onChoose?.(id)}
              >
                {line}
                <span aria-hidden="true" className="who-check">
                  {chosen === id && <Check className="size-5" />}
                </span>
              </button>
            ) : (
              <>
                <div className="who">{line}</div>
                {signIn?.[id]}
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** What was chosen to start from, laid beside the question it goes with. */
export function ChosenPictures({
  pictures,
}: {
  pictures: readonly { id: string; src: string | null; width: number; height: number }[];
}) {
  if (pictures.length === 0) return null;
  return (
    <div aria-hidden="true" className="who-pictures">
      {pictures.slice(0, 3).map(({ id, src, width, height }) => (
        <div
          key={id}
          className="who-picture"
          style={{
            aspectRatio: `${width} / ${height}`,
            ...(src ? { backgroundImage: `url(${JSON.stringify(src)})` } : {}),
          }}
        />
      ))}
    </div>
  );
}
