"use client";

import {
  LOCAL_RUN_LIMITS,
  type LocalAgent,
  type LocalAgentId,
  type LocalRun,
  type LocalRunFault,
} from "@app/types/modules/agents/local";
import { X } from "lucide-react";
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
import { pinOnBoard } from "./board-events";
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
 * The field that asks the agent of this machine, on the board, in the place of its tools (BRD-75).
 * It keeps what was typed while it is closed.
 */
export function AskBar({
  boardId,
  organizationId,
  about,
  agents,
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
  organizationId: string;
  /** What the board says of itself (`aboutBoard()`). */
  about: string;
  /** Those ready, one at least. */
  agents: readonly LocalAgent[];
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
  const [picked, setPicked] = useState<LocalAgentId | null>(null);
  const [fault, setFault] = useState<LocalRunFault | null>(null);
  const [sending, setSending] = useState(false);
  /** The run whose end was read, by when it began. */
  const [read, setRead] = useState<string | null>(null);
  /** The tools turned on, of the agent they are the tools of (ASK-03). */
  const [tools, setTools] = useState<{ of: LocalAgentId; names: readonly string[] } | null>(null);
  const [isPlacing, setPlacing] = useState(false);
  const field = useRef<HTMLElement>(null);
  const isRunning = run?.running === true;
  const chosen = agents.find(({ id }) => id === (picked ?? run?.agent))?.id ?? agents[0]?.id;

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
    const bridge = bridgeOf();
    if (!asked || !bridge || !chosen) return;
    setFault(null);
    setSending(true);
    const answer = await bridge
      .run({
        agent: chosen,
        organizationId,
        boardId,
        words: wordsWith(asked, given),
        links: linksOf(given),
        // Left out when none is on: an app older than them refuses the field.
        ...(turnedOn.length > 0 ? { tools: [...turnedOn] } : {}),
      })
      .catch(() => null);
    setSending(false);
    // Refused, the words stay to be sent again.
    if (answer?.ok) {
      setWords("");
      onGiven(() => []);
    } else setFault(answer?.fault ?? "unknown");
  }

  if (!open || !chosen) return null;
  return (
    <section
      ref={field}
      aria-label={t("title")}
      className="ask relative mx-auto w-full max-w-195 origin-bottom rounded-window panel-surface duration-(--duration-base) ease-out animate-in fade-in-0 zoom-in-90"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.stopPropagation();
        onClose();
      }}
    >
      <Said
        run={run && run.startedAt !== read ? run : null}
        fault={fault}
        titleOf={titleOf}
        onStop={() => void bridgeOf()?.stop(boardId)}
        onRead={() => {
          setFault(null);
          setRead(run?.startedAt ?? null);
        }}
      />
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
        marks={<Who agents={agents} chosen={chosen} marks={marks} onChoose={setPicked} />}
        send={t(isRunning ? "wait" : "send")}
        onSend={() => void send()}
        ready={words.trim().length > 0 && !isRunning}
        pending={sending || isPlacing}
      />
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

/** One line over the field: what the agent does, then its last words, or why it did not. */
function Said({
  run,
  fault,
  titleOf,
  onStop,
  onRead,
}: {
  run: LocalRun | null;
  fault: LocalRunFault | null;
  titleOf: (path: string) => string | undefined;
  onStop: () => void;
  onRead: () => void;
}) {
  const t = useTranslations("boards.board.ask");
  const end = run && endOf(run);
  const wrong = fault ?? (end?.fault && end.fault !== "stopped" ? end.fault : null);
  const now = run?.running && !fault ? doingOf(run) : null;
  const used = run && now ? usedOf(run) : null;
  const title = now?.screen ? titleOf(now.screen) : undefined;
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
            <span className="min-w-0 truncate type-body-strong">
              {run.waiting
                ? t("waiting")
                : used
                  ? t("doing.using", { tool: used })
                  : title && now.doing !== "reading"
                    ? t(`doingOn.${now.doing}`, { screen: title })
                    : t(`doing.${now.doing}`)}
            </span>
            <Button variant="ghost" size="sm" className="rounded-full" onClick={onStop}>
              {t("stop")}
            </Button>
          </>
        ) : (
          <>
            <span className={cn("min-w-0 truncate", wrong && "text-destructive-text")}>{said}</span>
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
