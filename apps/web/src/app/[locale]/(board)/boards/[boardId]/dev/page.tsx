import { firstParam, type UrlParam } from "@app/data/params";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getServerBoard } from "@/modules/boards/server";
import { DevPage } from "@/modules/design/components/dev-page";

type Props = {
  params: Promise<{ locale: string; boardId: string }>;
  searchParams: Promise<Partial<Record<"page" | "screen" | "at" | "part", UrlParam>>>;
};

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { locale, boardId } = await params;
  const { page } = await searchParams;
  // The page's own read, once per request.
  const { board } = await getServerBoard(boardId, firstParam(page) ?? undefined);
  if (!board) return {};
  const t = await getTranslations({ locale, namespace: "design.dev" });
  return { title: t("titleOf", { board: board.name }) };
}

/** A screen's code, one of its elements' (`?at=`), or a component's (`?part=`) (DSG-14). */
export default async function BoardDevPage({ params, searchParams }: Props) {
  const { boardId } = await params;
  const query = await searchParams;
  const { board } = await getServerBoard(boardId, firstParam(query.page) ?? undefined);
  if (!board) notFound();
  const at = firstParam(query.at) ?? undefined;
  return (
    <DevPage
      board={{
        id: board.id,
        name: board.name,
        pages: board.pages.map(({ id, name }) => ({ id, name })),
        sections: board.page.nodes
          .filter((node) => node.kind !== "object")
          .map(({ id, name }) => ({ id, name })),
        canDeliver: board.myAccess !== "view",
      }}
      pageId={board.page.id}
      screenId={firstParam(query.screen) ?? undefined}
      at={at !== undefined && /^\d{1,6}$/.test(at) ? Number(at) : null}
      part={firstParam(query.part) ?? undefined}
    />
  );
}
