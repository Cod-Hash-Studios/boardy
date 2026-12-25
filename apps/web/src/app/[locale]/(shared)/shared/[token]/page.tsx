import { firstParam, type UrlParam } from "@app/data/params";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getPublicBoard } from "@/modules/boards/server";
import { AuthBoard } from "../../../(auth)/_components/auth-board";
import { SharedBoard } from "./_components/shared-board";

type Props = {
  params: Promise<{ locale: string; token: string }>;
  searchParams: Promise<{ page?: UrlParam }>;
};

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { locale, token } = await params;
  const board = await getPublicBoard(token, firstParam((await searchParams).page) ?? undefined);
  if (!board) return {};
  const t = await getTranslations({ locale, namespace: "boards.shared" });
  return { title: t("title", { board: board.name }), description: t("description") };
}

/** BRD-41: a board by its public link, for anyone holding it: to look at, and nothing else. */
export default async function SharedBoardPage({ params, searchParams }: Props) {
  const { token } = await params;
  const board = await getPublicBoard(token, firstParam((await searchParams).page) ?? undefined);
  if (!board) notFound();
  return <SharedBoard board={board} token={token} aside={<AuthBoard />} />;
}
