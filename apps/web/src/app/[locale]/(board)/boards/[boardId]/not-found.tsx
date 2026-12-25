import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { ClosedLink } from "../../../(app)/_components/closed-link";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("common.closedLink");
  return { title: t("board") };
}

export default function BoardNotFound() {
  return <ClosedLink kind="board" />;
}
