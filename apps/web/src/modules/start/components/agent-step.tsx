"use client";

import type { LocalAgent, LocalAgentId, LocalRunFault } from "@app/types/modules/agents/local";
import { useTranslations } from "next-intl";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { lookAgain, useBridge } from "@/lib/local-agents";
import { cn } from "@/lib/utils";
import { GET_IT, type ProgramId, shownAgents } from "../lib/bridge";
import type { Packages } from "./app-step";
import { KeyForm } from "./key-form";
import { MAKER, type Marks, WhoDraws } from "./who-draws";

type Found = "looking" | "old" | "unread" | readonly LocalAgent[];

/** The machine's agents, looked for again when the window is back in front (STA-19). */
function useAgents(hosted: boolean) {
  const [found, setFound] = useState<Found>("looking");
  const bridge = useBridge();
  const look = useCallback(async () => {
    // A server's comes a moment after the page; an app without one is older than it.
    if (!bridge) return setFound(hosted ? "looking" : "old");
    try {
      setFound(await bridge.agents());
    } catch {
      setFound("unread");
    }
  }, [bridge, hosted]);
  useEffect(() => lookAgain(() => void look()), [look]);
  return { bridge, found, look };
}

/**
 * Who draws, in the desktop app (STA-17 to STA-21): the agents found on the machine, a key of the
 * person's own, or another agent, linked by its address. What fails is said here, with what to do.
 */
export function AgentStep({
  board,
  marks,
  hosted,
  signIn,
  packages,
  onDraw,
  onAnother,
}: {
  board: string;
  marks: Marks;
  /** In a browser, the agent is the one the server hosts for the person (HST-04). */
  hosted: boolean;
  signIn: Readonly<Record<ProgramId, ReactNode>>;
  packages: Packages;
  /** Asks the app to start it; answers why it did not, or nothing once the board opens. */
  onDraw: (agent: LocalAgentId) => Promise<LocalRunFault | null>;
  onAnother: () => void;
}) {
  const t = useTranslations("start.agent");
  const { bridge, found, look } = useAgents(hosted);
  const [picked, setPicked] = useState<LocalAgentId | null>(null);
  const [fault, setFault] = useState<LocalRunFault | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [keyOpen, setKeyOpen] = useState(false);

  if (found === "looking")
    return (
      <section className="offer" data-wide="">
        <h1 className="scene-title">{t("title")}</h1>
        <p role="status" className="scene-said mt-8 flex items-center gap-3">
          <Spinner aria-hidden="true" />
          {t(hosted ? "hosted.looking" : "looking")}
        </p>
      </section>
    );
  if (found === "old")
    return (
      <section className="offer" data-wide="">
        <h1 className="scene-title">{t("oldTitle")}</h1>
        <p className="scene-said mt-5 max-w-md">{t("oldNote")}</p>
        <a href={packages.arm64} download className={cn(buttonVariants(), "scene-action mt-9")}>
          {t("update")}
        </a>
        <p className="mt-4 text-muted-foreground">
          <a href={packages.x64} download className="scene-quiet rounded-control underline">
            {t("updateIntel")}
          </a>
        </p>
        <Another onAnother={onAnother} marks={marks} className="mt-11" />
      </section>
    );

  const agents = found === "unread" ? [] : shownAgents(found);
  const ready = agents.filter(({ state }) => state === "ready");
  const chosen = ready.find(({ id }) => id === picked)?.id ?? ready[0]?.id ?? null;
  async function draw(agent: LocalAgentId) {
    setFault(null);
    setDrawing(true);
    const refused = await onDraw(agent);
    if (!refused) return;
    setDrawing(false);
    setFault(refused);
    void look();
  }

  return (
    <section className="offer" data-wide="">
      {agents.length > 0 && <p className="scene-said">{t("back", { board })}</p>}
      <h1 className="scene-title mt-3">{t(agents.length > 0 || hosted ? "title" : "noneTitle")}</h1>
      <div className="mt-8 w-full">
        {agents.length > 0 ? (
          <WhoDraws
            agents={agents}
            chosen={chosen}
            onChoose={(id) => {
              setPicked(id);
              setFault(null);
            }}
            marks={marks}
            hosted={hosted}
            signIn={signIn}
          />
        ) : (
          <>
            <p className="scene-said max-w-md">
              {t(hosted ? "hosted.unread" : found === "unread" ? "unreadNote" : "noneNote")}
            </p>
            <div className={cn("mt-6 flex flex-wrap gap-3", hosted && "hidden")}>
              {(Object.keys(GET_IT) as ProgramId[]).map((id) => (
                <a
                  key={id}
                  href={GET_IT[id]}
                  target="_blank"
                  rel="noreferrer"
                  className={cn(buttonVariants({ variant: "secondary" }), "scene-pill")}
                >
                  {t("get", { agent: t(`names.${id}`) })}
                </a>
              ))}
            </div>
          </>
        )}
      </div>
      <div className="mt-6 flex flex-wrap items-center gap-3">
        {bridge && !hosted && (
          <Popover open={keyOpen} onOpenChange={setKeyOpen}>
            <PopoverTrigger className={cn(buttonVariants({ variant: "secondary" }), "scene-pill")}>
              {t("useKey")}
            </PopoverTrigger>
            <PopoverContent align="start" sideOffset={12} className="scene w-80 p-4">
              <KeyForm
                bridge={bridge}
                onKept={(id) => {
                  setKeyOpen(false);
                  setPicked(id);
                  setFault(null);
                  void look();
                }}
              />
            </PopoverContent>
          </Popover>
        )}
        <Another onAnother={onAnother} marks={marks} />
      </div>
      {fault && (
        <p role="alert" className="mt-6 max-w-md type-body text-destructive-text">
          {t(hosted && fault === "signed-out" ? "hosted.signedOutFault" : `faults.${fault}`)}
        </p>
      )}
      {chosen ? (
        <Button className="scene-action mt-10" pending={drawing} onClick={() => draw(chosen)}>
          {t("draw")}
        </Button>
      ) : (
        (!hosted || found === "unread") && (
          <Button variant="ghost" className="scene-pill mt-4" onClick={look}>
            {t("lookAgain")}
          </Button>
        )
      )}
    </section>
  );
}

function Another({
  onAnother,
  marks,
  className,
}: {
  onAnother: () => void;
  marks: Marks;
  className?: string;
}) {
  const t = useTranslations("start.agent");
  return (
    <Button variant="secondary" className={cn("scene-pill", className)} onClick={onAnother}>
      <span aria-hidden="true" data-agent={MAKER.codex}>
        {marks.codex}
      </span>
      {t("another")}
    </Button>
  );
}
