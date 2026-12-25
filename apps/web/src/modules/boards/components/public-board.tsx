"use client";

import { usePublicPresence } from "@app/data/modules/live/hooks";
import type { PublicBoardDTO } from "@app/types/modules/boards/dto";
import { CirclePause, CirclePlay, Play } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useState } from "react";
import { Logo } from "@/components/logo";
import { Button, buttonVariants } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import { publicEnv } from "@/config/env.public";
import { useAddressRefresh } from "@/hooks/use-address-refresh";
import { useScreen } from "@/hooks/use-is-phone";
import { useOncePer } from "@/hooks/use-once-per";
import { Link } from "@/i18n/navigation";
import { loadable } from "@/lib/loadable";
import { cn } from "@/lib/utils";
import { fromPage } from "../api-page-store";
import type { BoardControls } from "../canvas/board-controls";
import { BoardLook } from "./board-look";
import { BoardReading } from "./board-phone";
import { ShownPage } from "./shown-page";

/** SHR-10 to SHR-13: asking to change the board, loaded as someone first asks. */
const AskToEdit = loadable(() => import("./ask-to-edit").then((m) => m.AskToEdit));

/**
 * A board by its public link (BRD-41): its name, its tabs and the page open, to look at and nothing
 * else. On a computer the canvas, the hand alone; on a phone the reading list. Its screens'
 * addresses live an hour: the page is read again before they end, by the server, which alone reads
 * a public board.
 */
export function PublicBoard({
  board,
  token,
  signIn,
}: {
  board: PublicBoardDTO;
  token: string;
  /**
   * SHR-10: the sign-in form the page composes (`auth`'s), back to `next` once signed in: a module
   * imports no other.
   */
  signIn?: (next: string) => ReactNode;
}) {
  const t = useTranslations("boards.shared");
  const tb = useTranslations("boards.board.useScreen");
  const screen = useScreen();
  const searchParams = useSearchParams();
  // SHR-10: each press of "Demander à modifier" a round of its own; back from the sign-in
  // (`?ask=edit`), a round goes by itself, once. The flow loads as it first runs.
  const [round, setRound] = useState(0);
  useOncePer(searchParams.get("ask") === "edit" ? token : null, (back) => {
    if (back) setRound((was) => was + 1);
  });
  // BRD-08: those on the board see that someone reads it by its link, and where their cursor is;
  // this page hears nothing of them.
  const visitorLink = usePublicPresence(token);
  const [engine, setEngine] = useState<BoardControls | null>(null);
  useEffect(() => {
    engine?.connect(visitorLink);
    return () => engine?.connect(null);
  }, [engine, visitorLink]);
  const { page } = board;
  const [loops, setLoops] = useState(true);
  useEffect(() => engine?.setLoops(loops), [engine, loops]);
  const hasLoops = engine && page.screens.some(({ clipUrl }) => clipUrl);
  // One store per page shown: another page mounts another canvas, the same one read again keeps it.
  const [shown, setShown] = useState(() => ({ id: page.id, store: new ShownPage(fromPage(page)) }));
  if (shown.id !== page.id) setShown({ id: page.id, store: new ShownPage(fromPage(page)) });
  useEffect(() => {
    if (shown.id === page.id) shown.store.show(fromPage(page));
  }, [shown, page]);
  useAddressRefresh();

  const tabs = (
    <nav aria-label={t("pages")} className="-m-0.75 flex min-w-0 gap-1 overflow-x-auto p-0.75">
      {board.pages.map((tab) => (
        <Link
          key={tab.id}
          href={{
            pathname: "/shared/[token]",
            params: { token },
            query: { page: tab.id },
          }}
          replace
          aria-current={tab.id === page.id ? "page" : undefined}
          className={cn(
            "shrink-0 rounded-control px-3 py-2 type-body outline-none focus-visible:focus-ring focus-visible:ring-ring",
            tab.id === page.id ? "bg-muted type-body-strong" : "text-muted-foreground",
          )}
        >
          {tab.name}
        </Link>
      ))}
    </nav>
  );
  const made = (
    <Link
      href="/"
      className="flex shrink-0 items-center gap-2 rounded-control px-2 py-1 type-caption text-muted-foreground outline-none hover:text-foreground focus-visible:focus-ring focus-visible:ring-ring"
    >
      <Logo name={false} />
      {t("made", { app: publicEnv.appName })}
    </Link>
  );
  const play =
    page.screens.length > 0 ? (
      <Link
        href={{ pathname: "/shared/[token]/play", params: { token }, query: { page: page.id } }}
        className={buttonVariants({ variant: "secondary", size: "sm" })}
      >
        <Play aria-hidden />
        {t("play")}
      </Link>
    ) : null;
  const ask = (
    <Button size="sm" onClick={() => setRound((was) => was + 1)}>
      {t("askToEdit")}
    </Button>
  );
  const dialogs = round > 0 ? <AskToEdit token={token} round={round} signIn={signIn} /> : null;

  if (screen === "phone")
    return (
      <div className="min-h-dvh bg-backdrop">
        <div className="flex min-h-full flex-col gap-3 p-3">
          <div className="flex items-center gap-3 rounded-surface board-surface px-3 py-2">
            <div className="flex min-w-0 flex-1 flex-col">
              <h1 className="wrap-anywhere type-body-strong">{board.name}</h1>
              <p className="type-caption text-muted-foreground">{t("readOnly")}</p>
            </div>
            {ask}
          </div>
          {board.pages.length > 1 ? tabs : null}
          {play}
          <BoardReading page={page} />
          <div className="flex justify-center py-2">{made}</div>
        </div>
        {dialogs}
      </div>
    );

  return (
    <div className="relative h-dvh overflow-hidden bg-backdrop">
      {screen === "computer" ? (
        <BoardLook
          key={shown.id}
          store={shown.store}
          onEngine={setEngine}
          useScreen={{ stop: tb("stop"), back: tb("back"), escape: tb("escape") }}
          background={board.background}
          label={t("canvas", { name: `${board.name} · ${page.name}` })}
        />
      ) : null}
      <div className="pointer-events-none absolute inset-x-3 top-3 flex flex-wrap items-center gap-2 *:pointer-events-auto">
        <div className="flex min-h-11 min-w-0 items-center gap-3 rounded-surface board-surface px-3">
          <h1 className="max-w-80 truncate type-body-strong">{board.name}</h1>
          {board.pages.length > 1 ? tabs : null}
        </div>
        <div className="ms-auto flex min-h-11 items-center gap-2 rounded-surface board-surface px-2">
          {hasLoops ? (
            <Hint label={loops ? t("loops.stop") : t("loops.play")}>
              <Button variant="ghost" size="icon-sm" onClick={() => setLoops(!loops)}>
                {loops ? <CirclePause aria-hidden /> : <CirclePlay aria-hidden />}
              </Button>
            </Hint>
          ) : null}
          {play}
          <span className="shrink-0 rounded-control bg-muted px-2 py-1 type-caption text-muted-foreground">
            {t("readOnly")}
          </span>
          {ask}
          {made}
        </div>
      </div>
      {dialogs}
    </div>
  );
}
