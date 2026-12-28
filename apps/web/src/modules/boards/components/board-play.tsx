"use client";

import { useBoard } from "@app/data/modules/boards/hooks";
import { usePlayPresence } from "@app/data/modules/live/hooks";
import { useChangeScreen, usePlay } from "@app/data/modules/screens/hooks";
import { useVersionPlay } from "@app/data/modules/versions/hooks";
import type { BoardDTO } from "@app/types/modules/boards/dto";
import { useTranslations } from "next-intl";
import { QueryState } from "@/components/query-state";
import { Skeleton } from "@/components/ui/skeleton";
import { useOutcome } from "@/hooks/use-outcome";
import { boardGone } from "./board-gone";
import { usePlayedVersion } from "./play-film";
import { PlayGround, type PlayReview, Stage } from "./play-stage";
import { playQueryOf } from "./play-view";

interface PlayProps {
  boardId: string;
  pageId: string | undefined;
  comments?: PlayReview["comments"];
}

/** The prototype of a board's page (`BOARD · Prototype · Main`, PRO-01 to PRO-23). */
export function BoardPlay({ boardId, pageId, comments }: PlayProps) {
  const tb = useTranslations("boards.board");
  const board = useBoard(boardId, pageId);
  return (
    <PlayGround>
      <QueryState
        query={board}
        skeleton={<PlaySkeleton />}
        error={tb("loadError")}
        gone={boardGone}
      >
        {(loaded) => <Player board={loaded} comments={comments} />}
      </QueryState>
    </PlayGround>
  );
}

/** A page in the middle of the stage, for the board's read then its screens'. */
function PlaySkeleton() {
  return (
    <div className="flex h-dvh items-center justify-center p-4">
      <Skeleton decorative className="aspect-4/3 w-full max-w-4xl rounded-surface bg-secondary" />
    </div>
  );
}

function Player({ board, comments }: { board: BoardDTO } & Pick<PlayProps, "comments">) {
  const t = useTranslations("boards.play");
  const play = usePlay(board.id, board.page.id);
  const version = usePlayedVersion(board.id, board.page.id);
  const then = useVersionPlay(board.id, version.version, board.page.id);
  const presence = usePlayPresence(board.id, board.page.id);
  const back = {
    pathname: "/boards/[boardId]",
    params: { boardId: board.id },
    query: { page: board.page.id },
  } as const;
  const change = useChangeScreen();
  const say = useOutcome("screens.errors");
  const start = (id: string) => {
    const revision = board.page.screens.find((screen) => screen.id === id)?.revision;
    if (revision && !change.isPending)
      void say(change.mutateAsync({ id, revision, starts: true }), { done: t("map.started") });
  };
  const canComment = board.myAccess === "comment" || board.myAccess === "edit";
  return (
    <div className="flex flex-1 flex-col *:flex *:flex-1 *:flex-col">
      <QueryState
        query={version.version ? then : play}
        skeleton={<PlaySkeleton />}
        error={t("loadError")}
      >
        {(loaded) => (
          <Stage
            name={`${board.name} · ${board.page.name}`}
            screens={loaded.screens}
            prototype={loaded.prototype}
            flows={loaded.flows}
            hrefOf={(to) => ({
              pathname: "/boards/[boardId]/play",
              params: { boardId: board.id },
              query: {
                page: board.page.id,
                ...(version.version ? { version: version.version } : {}),
                ...playQueryOf(to),
              },
            })}
            back={back}
            commentOn={
              canComment ? (screen) => ({ ...back, query: { ...back.query, screen } }) : undefined
            }
            onStart={board.myAccess === "edit" && !version.version ? start : undefined}
            starting={change.isPending ? change.variables.id : null}
            openTo="people"
            presence={presence}
            review={{
              boardId: board.id,
              now: play.data?.screens ?? [],
              version,
              comments: canComment ? comments : undefined,
            }}
          />
        )}
      </QueryState>
    </div>
  );
}
