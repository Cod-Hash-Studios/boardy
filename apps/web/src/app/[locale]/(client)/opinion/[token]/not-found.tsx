import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { DeadEnd } from "@/components/dead-end";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("common");
  return { title: t("lostLinkTitle") };
}

/** A client's link that leads nowhere any more: who opens it has no account, and nothing to go back to. */
export default async function LostLink() {
  const t = await getTranslations("common");
  return <DeadEnd title={t("lostLinkTitle")} description={t("lostLinkDescription")} />;
}
