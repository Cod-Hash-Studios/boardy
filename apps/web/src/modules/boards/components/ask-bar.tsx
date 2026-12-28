"use client";

import {
  LOCAL_RUN_LIMITS,
  type LocalAgent,
  type LocalAgentId,
  type LocalRun,
  type LocalRunFault,
} from "@app/types/modules/agents/local";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from "react";
import type { Picked } from "@/components/references/picture";
import { ReferenceField } from "@/components/references/reference-field";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Spinner } from "@/components/ui/spinner";
import { Hint } from "@/components/ui/tooltip";
import { type AgentMaker, bridgeOf, makerOf } from "@/lib/local-agents";
import { cn } from "@/lib/utils";
import { doingOf, endOf, usedOf } from "./ask-doing";
import { GIVEN_MOST, type Given, linksOf, siteOf, wordsWith } from "./ask-given";
import { AskPlus } from "./ask-plus";
import { AskTalk } from "./ask-talk";
import { pinOnBoard } from "./board-events";
import type { Ask } from "./use-ask";
import "./ask-bar.css";

/** The makers' marks, which the page draws: they belong to the agents' module. */
export type AgentMarks = Readonly<Record<AgentMaker, ReactNode>>;

export function AgentDisc({ id, marks }: { id: LocalAgentId; marks: AgentMarks }) {
  return (
    <span aria-hidden className="agent-disc" data-agent={makerOf(id)}>
      {marks[makerOf(id)]}
    </span>
  );
}

/**
 * The field that asks the person's agent, over the board's tools (BRD-75), and the conversation it
 * opens on (BRD-77). It keeps what was typed while it is closed.
 */
export function AskBar({
  boardId,
  about,
  agents,
  ask,
  marks,
  run,
  titleOf,
  given,
  onGiven,
  onReference,
  open,
  onOpen,
  onClose,
}: {
  boardId: string;
  /** What the board says of itself (`aboutBoard()`). */
  about: string;
  /** Those ready, one at least. */
  agents: readonly LocalAgent[];
  ask: Ask;
  marks: AgentMarks;
  run: LocalRun | null;
  /** A screen's title, by its file. */
  titleOf: (path: string) => string | undefined;
  /** What goes with the sentence: the library adds to it from its own place. */
  given: readonly Given[];
  onGiven: (change: (given: readonly Given[]) => readonly Given[]) => void;
  /** Opens the library, whose pictures then join the sentence. */
  onReference: () => void;
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
}) {
  const t = useTranslations("boards.board.ask");
  const [words, setWords] = useState("");
  const [isTalking, setTalking] = useState(false);
  /** The run whose end was read, by when it began. */
  const [read, setRead] = useState<string | null>(null);
  /** The tools turned on, of the agent they are the tools of (ASK-03). */
  const [tools, setTools] = useState<{ of: LocalAgentId; names: readonly string[] } | null>(null);
  const [isPlacing, setPlacing] = useState(false);
  const field = useRef<HTMLElement>(null);
  const { chosen, isRunning } = ask;
  const doing = useDoing(run, titleOf);
  const turnedOn = tools && tools.of === chosen ? tools.names : [];

  // The start left it drawing on this board: what it does is said at once.
  const arrived = useEffectEvent(onOpen);
  useEffect(() => {
    if (isRunning) arrived();
  }, [isRunning]);
  useEffect(() => {
    if (open) field.current?.querySelector("textarea")?.focus({ preventScroll: true });
  }, [open]);

  async function takeImages(files: readonly File[]) {
    setPlacing(true);
    // One at a time: each takes the place after the last.
    for (const file of files.slice(0, GIVEN_MOST - given.length)) {
      if (!(await pinOnBoard({ kind: "file", file }, null, true))) continue;
      const one = { id: crypto.randomUUID(), name: file.name, src: URL.createObjectURL(file) };
      onGiven((now) => [...now, { kind: "image", ...one }]);
    }
    setPlacing(false);
  }

  async function send() {
    const asked = words.trim();
    if (!asked) return;
    const isBegun = await ask.send({
      words: wordsWith(asked, given),
      links: linksOf(given),
      // Left out when none is on: an app older than them refuses the field.
      ...(turnedOn.length > 0 ? { tools: [...turnedOn] } : {}),
    });
    // Refused, the words stay to be sent again.
    if (!isBegun) return;
    setWords("");
    onGiven(() => []);
  }

  const stop = () => void bridgeOf()?.stop(boardId);
  if (!open || !chosen) return null;
  return (
    <section
      ref={field}
      aria-label={t("title")}
      className="board-ask relative flex min-h-0 w-full max-w-160 origin-bottom flex-col rounded-window panel-surface duration-(--duration-base) ease-out animate-in fade-in-0 zoom-in-90"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.stopPropagation();
        onClose();
      }}
    >
      {isTalking && run ? (
        <AskTalk run={run} doing={doing} titleOf={titleOf} onStop={stop} />
      ) : (
        <Said
          run={run && run.startedAt !== read ? run : null}
          doing={doing}
          fault={ask.fault}
          onOpen={() => setTalking(true)}
          onStop={stop}
          onRead={() => {
            ask.clear();
            setRead(run?.startedAt ?? null);
          }}
        />
      )}
      <div className="ask-acts">
        {run ? (
          <Hint label={t(isTalking ? "talk.hide" : "talk.show")}>
            <Button
              variant="ghost"
              size="icon-sm"
              className="rounded-full"
              aria-expanded={isTalking}
              onClick={() => setTalking(!isTalking)}
            >
              {isTalking ? <ChevronDown aria-hidden /> : <ChevronUp aria-hidden />}
            </Button>
          </Hint>
        ) : null}
        <Hint label={t("close")}>
          <Button variant="ghost" size="icon-sm" className="rounded-full" onClick={onClose}>
            <X aria-hidden />
          </Button>
        </Hint>
      </div>
      <ReferenceField
        words={words}
        onWords={(next) => setWords(next.slice(0, LOCAL_RUN_LIMITS.words))}
        label={t("words")}
        placeholder={t(isRunning ? "next" : "placeholder")}
        add={
          <AskPlus
            agent={chosen}
            agentName={t(`names.${chosen}`)}
            about={about}
            isFull={given.length >= GIVEN_MOST}
            turnedOn={turnedOn}
            onTool={(name) =>
              setTools({
                of: chosen,
                names: turnedOn.includes(name)
                  ? turnedOn.filter((one) => one !== name)
                  : [...turnedOn, name],
              })
            }
            onReference={onReference}
            onImages={(files) => void takeImages(files)}
            onLink={(url) =>
              onGiven((now) =>
                linksOf(now).includes(url)
                  ? now
                  : [...now, { kind: "link", id: crypto.randomUUID(), url }],
              )
            }
          />
        }
        picked={given.map(pickedOf)}
        onRemove={(id) => onGiven((now) => now.filter((one) => one.id !== id))}
        marks={<Who agents={agents} chosen={chosen} marks={marks} onChoose={ask.choose} />}
        send={t(isRunning ? "wait" : "send")}
        onSend={() => void send()}
        ready={words.trim().length > 0 && !isRunning}
        pending={ask.isSending || isPlacing}
      />
    </section>
  );
}

/** The same plate where the person's agent is not plugged in yet: it is done here, and nothing else is asked. */
export function PlugPlate({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const t = useTranslations("boards.board.ask");
  return (
    <section
      aria-label={t("plug.title")}
      className="board-ask relative flex w-full max-w-120 origin-bottom flex-col gap-5 rounded-window panel-surface p-5 duration-(--duration-base) ease-out animate-in fade-in-0 zoom-in-90"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.stopPropagation();
        onClose();
      }}
    >
      <div className="flex flex-col gap-1 pe-10">
        <h2 className="type-heading">{t("plug.title")}</h2>
        <p className="type-body text-muted-foreground">{t("plug.note")}</p>
      </div>
      <div className="ask-acts">
        <Hint label={t("close")}>
          <Button variant="ghost" size="icon-sm" className="rounded-full" onClick={onClose}>
            <X aria-hidden />
          </Button>
        </Hint>
      </div>
      {children}
    </section>
  );
}

/** What goes with the sentence, as the field shows it. */
function pickedOf(one: Given): Picked {
  const { id } = one;
  if (one.kind === "link") return { kind: "link", id, title: siteOf(one.url) };
  if (one.kind === "image")
    return { kind: "picture", id, title: one.name, src: one.src, width: 4, height: 3 };
  const { site, pictures, width, height } = one.card;
  return { kind: "picture", id, title: site, src: pictures.small, width, height };
}

/** Whose agent draws: its mark, which opens the others where there are any. */
function Who({
  agents,
  chosen,
  marks,
  onChoose,
}: {
  agents: readonly LocalAgent[];
  chosen: LocalAgentId;
  marks: AgentMarks;
  onChoose: (id: LocalAgentId) => void;
}) {
  const t = useTranslations("boards.board.ask");
  const name = t(`names.${chosen}`);
  const disc = <AgentDisc id={chosen} marks={marks} />;
  if (agents.length < 2)
    return (
      <span role="img" aria-label={name}>
        {disc}
      </span>
    );
  return (
    <DropdownMenu>
      <Hint label={t("who", { agent: name })}>
        <DropdownMenuTrigger className="rounded-full outline-none focus-visible:focus-ring focus-visible:ring-ring">
          {disc}
        </DropdownMenuTrigger>
      </Hint>
      <DropdownMenuContent align="start" side="top" className="w-56">
        {agents.map(({ id }) => (
          <DropdownMenuItem key={id} onSelect={() => onChoose(id)}>
            <AgentDisc id={id} marks={marks} />
            {t(`names.${id}`)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** What it is at, in words; `null` while it draws nothing. */
function useDoing(
  run: LocalRun | null,
  titleOf: (path: string) => string | undefined,
): string | null {
  const t = useTranslations("boards.board.ask");
  if (!run?.running) return null;
  if (run.waiting) return t("waiting");
  const used = usedOf(run);
  if (used) return t("doing.using", { tool: used });
  const { doing, screen } = doingOf(run);
  const title = screen ? titleOf(screen) : undefined;
  return title && doing !== "reading"
    ? t(`doingOn.${doing}`, { screen: title })
    : t(`doing.${doing}`);
}

/** One line over the field: what the agent does, then its last words, or why it did not. */
function Said({
  run,
  doing,
  fault,
  onOpen,
  onStop,
  onRead,
}: {
  run: LocalRun | null;
  doing: string | null;
  fault: LocalRunFault | null;
  /** The whole conversation, which its last words lead to. */
  onOpen: () => void;
  onStop: () => void;
  onRead: () => void;
}) {
  const t = useTranslations("boards.board.ask");
  const end = run && endOf(run);
  const wrong = fault ?? (end?.fault && end.fault !== "stopped" ? end.fault : null);
  const now = fault ? null : doing;
  let said: string | null = null;
  if (wrong)
    said = t(wrong === "signed-out" && bridgeOf()?.hosted ? "unplugged" : `faults.${wrong}`);
  else if (end) said = end.fault === "stopped" ? t("stopped") : (end.said ?? t("done"));
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-full mb-4 flex justify-center">
      <div
        role={wrong ? "alert" : "status"}
        className={cn(
          "pointer-events-auto flex min-h-11 max-w-full items-center gap-2 rounded-full panel-surface ps-5 pe-2",
          !now && !said && "hidden",
        )}
      >
        {now && run ? (
          <>
            <span className="agent-spin" data-agent={makerOf(run.agent)}>
              <Spinner aria-hidden className="size-4" />
            </span>
            <span className="min-w-0 truncate type-body-strong">{now}</span>
            <Button variant="ghost" size="sm" className="rounded-full" onClick={onStop}>
              {t("stop")}
            </Button>
          </>
        ) : (
          <>
            {run && !wrong ? (
              <button
                type="button"
                className="min-w-0 truncate rounded-full outline-none focus-visible:focus-ring focus-visible:ring-ring"
                onClick={onOpen}
              >
                {said}
              </button>
            ) : (
              <span className={cn("min-w-0 truncate", wrong && "text-destructive-text")}>
                {said}
              </span>
            )}
            <Hint label={t("read")}>
              <Button variant="ghost" size="icon-sm" className="rounded-full" onClick={onRead}>
                <X aria-hidden />
              </Button>
            </Hint>
          </>
        )}
      </div>
    </div>
  );
}
