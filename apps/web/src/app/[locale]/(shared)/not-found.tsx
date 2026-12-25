import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { DeadEnd } from "@/components/dead-end";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("common");
  return { title: t("lostLinkTitle") };
}

/** A board's link that leads nowhere any more, for who may have no account to go back to. */
export default async function LostLink() {
  const t = await getTranslations("common");
  return <DeadEnd title={t("lostLinkTitle")} description={t("lostLinkDescription")} />;
}
