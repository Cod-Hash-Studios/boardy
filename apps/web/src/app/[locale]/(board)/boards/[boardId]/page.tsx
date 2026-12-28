import { firstParam, type UrlParam } from "@app/data/params";
import { shareInviteOf } from "@app/types/modules/access/notifications";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Prefetched } from "@/lib/api/prefetched";
import { getServerBoard } from "@/modules/boards/server";
import { BoardPage as Board } from "./_components/board-page";

type Props = {
  params: Promise<{ locale: string; boardId: string }>;
  searchParams: Promise<{
    page?: UrlParam;
    screen?: UrlParam;
    share?: UrlParam;
  }>;
};

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { locale, boardId } = await params;
  const { board, project } = await getServerBoard(
    boardId,
    firstParam((await searchParams).page) ?? undefined,
  );
  if (!board) return {};
  const t = await getTranslations({ locale, namespace: "boards.board" });
  return {
    title: project ? t("title", { board: board.name, project: project.name }) : board.name,
  };
}

/**
 * A board (BRD-01 to BRD-10): its canvas over the whole window, the page open in `?page=`, framed on
 * the screen in `?screen=` when one is named.
 */
export default async function BoardPage({ params, searchParams }: Props) {
  const { boardId } = await params;
  const query = await searchParams;
  const pageId = firstParam(query.page) ?? undefined;
  const { state, board, project } = await getServerBoard(boardId, pageId);
  if (!board) notFound();
  // An agent names a screen by its file.
  const asked = firstParam(query.screen) ?? undefined;
  const screen = board.page.screens.find((one) => one.path === asked)?.id ?? asked;
  return (
    <Prefetched state={state}>
      <Board
        boardId={boardId}
        pageId={pageId}
        screenId={screen}
        invite={shareInviteOf(firstParam(query.share) ?? undefined)}
        project={project ? { id: project.id, name: project.name } : null}
      />
    </Prefetched>
  );
}
