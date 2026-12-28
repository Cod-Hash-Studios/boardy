"use client";

import { referencePicture } from "@app/data/modules/library/service";
import {
  useEndStart,
  usePlacedPictures,
  usePlacePictures,
  useRemovePicture,
  useUpdateStart,
} from "@app/data/modules/start/hooks";
import type { PictureToPlace } from "@app/data/modules/start/place";
import {
  LOCAL_RUN_LIMITS,
  type LocalAgent,
  type LocalAgentId,
  type LocalRunAnswer,
  type LocalRunFault,
} from "@app/types/modules/agents/local";
import type { StartDTO, StartReference } from "@app/types/modules/start/dto";
import type { UpdateStartInput } from "@app/types/modules/start/inputs";
import { START_LIMITS } from "@app/types/modules/start/limits";
import { fetchWithin } from "@app/utils/outbound";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { CopyBox } from "@/components/copy-box";
import type { LibraryPicture, Picked } from "@/components/references/picture";
import { Button } from "@/components/ui/button";
import { useOutcome } from "@/hooks/use-outcome";
import { useRouter } from "@/i18n/navigation";
import { bridgeOf, useLocalRun } from "@/lib/local-agents";
import { morph } from "@/lib/morph";
import type { ProgramId } from "../lib/bridge";
import type { System } from "../lib/system";
import { sizeOf } from "../lib/taken";
import { pagesOf, sentenceFor, siteOf, wordsForAgent } from "../lib/words";
import { AgentStep } from "./agent-step";
import { AppStep, type Packages } from "./app-step";
import { BriefStep } from "./brief-step";
import { ReferencesStep } from "./references-step";
import { Scene } from "./scene";
import { ChosenPictures, type Marks, WhoDraws } from "./who-draws";

type View = "references" | "app" | "agent" | "brief" | "connect";

/** An image dropped in this page: shown from the machine, whatever the board has of it. */
interface Dropped {
  src: string;
  width: number;
  height: number;
}

/** What the app shows once opened, on a machine that has both: a picture of it, nothing found. */
const SHOWN: readonly LocalAgent[] = [
  { id: "claude-code", state: "ready", plan: "max" },
  { id: "codex", state: "ready", plan: "ChatGPT" },
];

/** Why it did not start; no answer at all is for a reason unknown. */
const refusalOf = (answer: LocalRunAnswer | null | undefined): LocalRunFault | null =>
  answer?.ok ? null : (answer?.fault ?? "unknown");

/** Whether the person's agent is ready on the machine of ours; no answer is a no: its step says why. */
async function isPluggedIn(): Promise<boolean> {
  const found = await bridgeOf()
    ?.agents()
    .catch(() => []);
  return found?.some(({ state }) => state === "ready") ?? false;
}

/** A picture of ours, the width of a screen: past this the network is what fails. */
const PICTURE_MS = 20_000;

async function fileAt(address: string): Promise<Blob> {
  const answer = await fetchWithin(PICTURE_MS, address);
  if (!answer.ok) throw new Error(`${address}: ${answer.status}`);
  return answer.blob();
}

/**
 * The start, from the references to the agent that draws (STA-05 to STA-21), opened at the step the
 * person left it at (STA-14). The page holds it and the server keeps it: each change is sent as it
 * is made, and what is chosen is on the board before anything is started.
 */
export function Start({
  start,
  inApp,
  hostedMark,
  system,
  library,
  fieldMarks,
  agentMarks,
  connect,
  signIn,
  packages,
}: {
  start: StartDTO;
  /** Opened in the desktop app, where the agents are: the app is not offered again. */
  inApp: boolean;
  /** The mark of the agent this server hosts in a browser (HST-04); `null` where it hosts none. */
  hostedMark: ReactNode | null;
  system: System;
  library: readonly LibraryPicture[];
  /** The marks in the field, and each agent's, of the agents' module. */
  fieldMarks: ReactNode;
  agentMarks: Marks;
  /** The address to paste in the agent the person uses (STA-13), of the agents' module. */
  connect: ReactNode;
  signIn: Readonly<Record<ProgramId, ReactNode>>;
  packages: Packages;
}) {
  const t = useTranslations("start");
  const router = useRouter();
  const say = useOutcome("start.errors");
  const { board } = start;
  const of = { boardId: board.id, organization: start.organizationId };
  const update = useUpdateStart();
  const end = useEndStart();
  const place = usePlacePictures(of);
  const remove = useRemovePicture(of);
  const hosted = hostedMark !== null;
  const [view, setView] = useState<View>(() =>
    start.step === "references" ? "references" : inApp || hosted ? "agent" : "app",
  );
  const [words, setWords] = useState(start.words);
  const [saved, setSaved] = useState(start.words);
  const [references, setReferences] = useState<readonly StartReference[]>(start.references);
  const [dropped, setDropped] = useState<Readonly<Record<string, Dropped>>>({});
  const [moving, setMoving] = useState(false);
  /** Who draws, once asked, and why it did not. */
  const [drawer, setDrawer] = useState<LocalAgentId | null>(null);
  const [fault, setFault] = useState<LocalRunFault | null>(null);
  const run = useLocalRun(board.id);
  const root = useRef<HTMLDivElement>(null);
  const { data: placed } = usePlacedPictures(
    of,
    references.some(({ id, kind }) => kind === "image" && !dropped[id]),
  );

  // A step that comes says itself to who does not see it.
  const shown = useRef(view);
  useEffect(() => {
    if (shown.current === view) return;
    shown.current = view;
    window.scrollTo(0, 0);
    root.current?.querySelector<HTMLElement>("h1")?.focus();
  }, [view]);

  const picked = references.flatMap((one): Picked[] => {
    if (one.kind === "link") return [{ kind: "link", id: one.id, title: siteOf(one.url) }];
    if (one.kind === "image") {
      const own = dropped[one.id];
      const src = own?.src ?? placed?.[one.id] ?? null;
      const { width, height } = own ?? { width: 4, height: 3 };
      return [{ kind: "picture", id: one.id, title: one.name, src, width, height }];
    }
    const picture = library.find(({ id }) => id === one.picture);
    if (!picture) return [];
    return [
      {
        kind: "picture",
        id: one.id,
        title: picture.title,
        src: picture.small,
        width: picture.width,
        height: picture.height,
      },
    ];
  });

  /** STA-16: ended in another tab, or its board archived there, it has nothing left to ask. */
  const save = (input: UpdateStartInput) =>
    say(update.mutateAsync(input), {
      handled: (error) => {
        if (!(error instanceof Error && "code" in error && error.code === "START_NOT_FOUND"))
          return false;
        router.push("/dashboard");
        return true;
      },
    });

  function choose(next: readonly StartReference[]) {
    const gone = references.filter(({ id }) => !next.some((one) => one.id === id));
    setReferences(next);
    void save({ references: [...next] });
    // On the board since it was dropped, or since the references were left once already.
    for (const { id, kind } of gone) if (kind !== "link") void say(remove.mutateAsync(id));
  }

  async function takeImages(files: File[]) {
    const taken: { reference: StartReference; picture: PictureToPlace; own: Dropped }[] = [];
    for (const file of files) {
      const size = await sizeOf(file);
      if (!size) continue;
      const id = crypto.randomUUID();
      taken.push({
        reference: { kind: "image", id, name: file.name.slice(0, START_LIMITS.fileName) },
        picture: { id, ...size, file: async () => file },
        own: { src: URL.createObjectURL(file), ...size },
      });
    }
    if (taken.length === 0) return;
    setDropped((held) => ({
      ...held,
      ...Object.fromEntries(taken.map(({ own, picture }) => [picture.id, own])),
    }));
    const next = [...references, ...taken.map(({ reference }) => reference)];
    setReferences(next);
    // On the board first: a reference is kept once there is a picture to find again.
    const done = await say(place.mutateAsync(taken.map(({ picture }) => picture)));
    if (done) await save({ references: next });
    else setReferences((held) => held.filter(({ id }) => !taken.some((o) => o.picture.id === id)));
  }

  function keepWords() {
    const written = words.trim();
    if (written.length < START_LIMITS.wordsMin) return setWords(saved);
    if (written === saved) return;
    setSaved(written);
    void save({ words: written });
  }

  /** STA-09: everything chosen is on the board before the page goes on. */
  async function leaveReferences() {
    setMoving(true);
    const pictures = references.flatMap((one): PictureToPlace[] => {
      const picture = one.kind === "library" && library.find(({ id }) => id === one.picture);
      return picture
        ? [
            {
              id: one.id,
              width: picture.width,
              height: picture.height,
              file: () =>
                picture.credit
                  ? referencePicture(picture.id, { organization: start.organizationId })
                  : fileAt(picture.large),
            },
          ]
        : [];
    });
    const done = pictures.length === 0 || (await say(place.mutateAsync(pictures)));
    const step = inApp || hosted ? "agent" : "app";
    const kept = done && (await save({ step, words: words.trim(), references: [...references] }));
    // HST-04: plugged in already, there is nothing to choose: its questions come at once.
    const isMet = kept && hosted && (await isPluggedIn()) && !(await meet("claude-code"));
    setMoving(false);
    if (kept && !isMet) morph(() => setView(step));
  }

  /** The start is over (STA-16): left, or drawn. The board opens either way. */
  async function finish() {
    setMoving(true);
    const ended = await say(end.mutateAsync(undefined));
    setMoving(false);
    if (ended) router.push({ pathname: "/boards/[boardId]", params: { boardId: board.id } });
  }

  const pages = pagesOf(words, references);
  const asked = (agent: LocalAgentId, told: string) => ({
    agent,
    organizationId: start.organizationId,
    boardId: board.id,
    words: told.slice(0, LOCAL_RUN_LIMITS.words),
    links: pages,
  });
  const wish = () => wordsForAgent(words.trim(), references, library);

  /** It draws, and the board opens on it. Told all again: what it was asked first may be lost. */
  async function draw(agent: LocalAgentId, answered = ""): Promise<LocalRunFault | null> {
    const told = [wish(), answered].filter(Boolean).join("\n\n");
    const refused = refusalOf(
      await bridgeOf()
        ?.run(asked(agent, told))
        .catch(() => null),
    );
    if (!refused) await finish();
    return refused;
  }

  /** STA-27: it reads and asks before it draws. An app made before that draws at once. */
  async function meet(agent: LocalAgentId): Promise<LocalRunFault | null> {
    const bridge = bridgeOf();
    if (!bridge?.brief) return draw(agent);
    const refused = refusalOf(await bridge.brief(asked(agent, wish())).catch(() => null));
    if (refused) return refused;
    setDrawer(agent);
    setFault(null);
    morph(() => setView("brief"));
    return null;
  }

  async function drawAnswered(answered: string) {
    if (!drawer) return;
    setMoving(true);
    setFault(null);
    // Drawn before it was done reading: it is told to draw instead.
    if (run?.running) await bridgeOf()?.stop(board.id);
    const refused = await draw(drawer, answered);
    setMoving(false);
    setFault(refused);
  }

  function back() {
    if (view === "connect") return morph(() => setView(inApp || hosted ? "agent" : "app"));
    // Opened from the connector's step, the one place that still offers it there.
    if (view === "app" && hosted) return morph(() => setView("connect"));
    if (view === "brief") {
      if (run?.running) void bridgeOf()?.stop(board.id);
      return morph(() => setView("agent"));
    }
    void save({ step: "references" });
    morph(() => setView("references"));
  }

  const pictures = picked.flatMap((one) => (one.kind === "picture" ? [one] : []));
  const larger = pictures.map((one) => {
    const reference = references.find(({ id }) => id === one.id);
    const picture =
      reference?.kind === "library" && library.find(({ id }) => id === reference.picture);
    return picture ? { ...one, src: picture.medium } : one;
  });
  const marks = hosted ? { ...agentMarks, "claude-code": hostedMark } : agentMarks;
  const quiet = "scene-quiet rounded-control focus-visible:focus-ring focus-visible:ring-ring";
  return (
    <div ref={root} className="contents">
      <Scene
        bare={view === "references"}
        aside={
          view !== "references" && (
            <>
              <button type="button" className={quiet} onClick={back}>
                {t("back")}
              </button>
              {view === "brief" ? (
                <button type="button" className={quiet} onClick={() => drawAnswered("")}>
                  {t("brief.now")}
                </button>
              ) : (
                view !== "connect" && (
                  <button type="button" className={quiet} onClick={finish}>
                    {t("skip")}
                  </button>
                )
              )}
            </>
          )
        }
      >
        {view === "references" && (
          <ReferencesStep
            words={words}
            onWords={(next) => setWords(next.slice(0, START_LIMITS.words))}
            onWordsLeft={keepWords}
            references={references}
            picked={picked}
            onReferences={choose}
            onImages={takeImages}
            library={library}
            marks={fieldMarks}
            busy={moving || place.isPending}
            onNext={leaveReferences}
          />
        )}
        {view === "app" && (
          <AppStep
            system={system}
            packages={packages}
            hosted={hosted}
            onBrowser={() => morph(() => setView(hosted ? "agent" : "connect"))}
            preview={
              <div>
                <div className="offer" data-wide="">
                  <p className="scene-said">{t("agent.back", { board: board.name })}</p>
                  <p className="scene-title mt-3 mb-10">{t("agent.title")}</p>
                  <WhoDraws agents={SHOWN} chosen="claude-code" marks={agentMarks} />
                </div>
                <ChosenPictures pictures={larger} />
              </div>
            }
          />
        )}
        {view === "agent" && (
          <>
            <AgentStep
              board={board.name}
              marks={marks}
              hosted={hosted}
              signIn={signIn}
              packages={packages}
              onDraw={meet}
              onAnother={() => morph(() => setView("connect"))}
            />
            <ChosenPictures pictures={larger} />
          </>
        )}
        {view === "brief" && drawer && (
          <BriefStep
            words={words.trim()}
            picked={picked}
            site={pages[0] ? siteOf(pages[0]) : null}
            agent={drawer}
            mark={marks[drawer]}
            run={run}
            fault={fault}
            drawing={moving}
            hosted={hosted}
            onDraw={drawAnswered}
          />
        )}
        {view === "connect" && (
          <>
            <section className="offer" data-wide="">
              <h1 className="scene-title outline-none" tabIndex={-1}>
                {t("connect.title")}
              </h1>
              {system === "mac" && !inApp && (
                <p className="scene-said mt-5 max-w-md">
                  {t.rich("connect.app", {
                    app: (words) => (
                      <button
                        type="button"
                        className="rounded-control text-foreground underline underline-offset-4 focus-visible:focus-ring focus-visible:ring-ring"
                        onClick={() => morph(() => setView("app"))}
                      >
                        {words}
                      </button>
                    ),
                  })}
                </p>
              )}
              <div className="mt-9 w-full">{connect}</div>
              <h2 className="talk-legend mt-9 mb-3">{t("connect.then")}</h2>
              <CopyBox
                label={t("connect.sentence")}
                value={sentenceFor(board.name, words.trim(), references.length > 0)}
                className="w-full"
              />
              <Button className="scene-action mt-11" pending={moving} onClick={finish}>
                {t("connect.open")}
              </Button>
            </section>
            <ChosenPictures pictures={larger} />
          </>
        )}
      </Scene>
    </div>
  );
}
