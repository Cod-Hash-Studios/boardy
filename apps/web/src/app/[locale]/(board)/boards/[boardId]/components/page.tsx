import { firstParam, type UrlParam } from "@app/data/params";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getServerBoard } from "@/modules/boards/server";
import { ComponentsPage } from "@/modules/design/components/components-page";

type Props = {
  params: Promise<{ locale: string; boardId: string }>;
  searchParams: Promise<{ name?: UrlParam }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, boardId } = await params;
  const { board } = await getServerBoard(boardId, undefined);
  if (!board) return {};
  const t = await getTranslations({ locale, namespace: "design.components" });
  return { title: t("titleOf", { board: board.name }) };
}

/** A board's components (DSG-10), the one in `?name=` open. */
export default async function BoardComponentsPage({ params, searchParams }: Props) {
  const { boardId } = await params;
  const { name } = await searchParams;
  const { board } = await getServerBoard(boardId, undefined);
  if (!board) notFound();
  return (
    <ComponentsPage
      board={{ id: board.id, name: board.name, canEdit: board.myAccess === "edit" }}
      chosen={firstParam(name) ?? undefined}
    />
  );
}
