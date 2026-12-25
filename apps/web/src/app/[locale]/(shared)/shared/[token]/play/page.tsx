import { firstParam, type UrlParam } from "@app/data/params";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PublicPlay } from "@/modules/boards/components/public-play";
import { getPublicBoard } from "@/modules/boards/server";

type Props = {
  params: Promise<{ locale: string; token: string }>;
  searchParams: Promise<{ page?: UrlParam }>;
};

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { locale, token } = await params;
  const board = await getPublicBoard(token, firstParam((await searchParams).page) ?? undefined);
  if (!board) return {};
  const t = await getTranslations({ locale, namespace: "boards.play" });
  return { title: t("title", { board: board.name }) };
}

/** PRO-09: the prototype of a board by its public link, which opens and ends with the board's. */
export default async function SharedPlayPage({ params, searchParams }: Props) {
  const { token } = await params;
  const board = await getPublicBoard(token, firstParam((await searchParams).page) ?? undefined);
  if (!board) notFound();
  return <PublicPlay board={board} token={token} />;
}
