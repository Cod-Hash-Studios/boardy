import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getServerBoard } from "@/modules/boards/server";
import { SurveyPage } from "@/modules/design/components/survey-page";

type Props = {
  params: Promise<{ locale: string; boardId: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, boardId } = await params;
  const { board } = await getServerBoard(boardId, undefined);
  if (!board) return {};
  const t = await getTranslations({ locale, namespace: "design.survey" });
  return { title: t("titleOf", { board: board.name }) };
}

/** What a board's screens write in full, or the screens of the page in `?page=` (DSG-11). */
export default async function BoardSurveyPage({ params, searchParams }: Props) {
  const { boardId } = await params;
  const { page } = await searchParams;
  const { board } = await getServerBoard(boardId, undefined);
  if (!board) notFound();
  return (
    <SurveyPage
      board={{
        id: board.id,
        name: board.name,
        pages: board.pages.map(({ id, name }) => ({ id, name })),
        canEdit: board.myAccess === "edit",
      }}
      page={board.pages.find((one) => one.id === page)?.id ?? null}
    />
  );
}
