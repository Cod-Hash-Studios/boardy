import { firstParam, type UrlParam } from "@app/data/params";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Prefetched } from "@/lib/api/prefetched";
import { BoardPlay } from "@/modules/boards/components/board-play";
import { getServerBoard } from "@/modules/boards/server";

type Props = {
  params: Promise<{ locale: string; boardId: string }>;
  searchParams: Promise<{ page?: UrlParam }>;
};

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { locale, boardId } = await params;
  const { board } = await getServerBoard(
    boardId,
    firstParam((await searchParams).page) ?? undefined,
  );
  if (!board) return {};
  const t = await getTranslations({ locale, namespace: "boards.play" });
  return { title: t("title", { board: board.name }) };
}

/** The prototype (PRO-01 to PRO-15), which reads in its address what it shows (`play-view.ts`). */
export default async function PlayPage({ params, searchParams }: Props) {
  const { boardId } = await params;
  const pageId = firstParam((await searchParams).page) ?? undefined;
  const { state, board } = await getServerBoard(boardId, pageId);
  if (!board) notFound();
  return (
    <Prefetched state={state}>
      <BoardPlay boardId={boardId} pageId={pageId} />
    </Prefetched>
  );
}
