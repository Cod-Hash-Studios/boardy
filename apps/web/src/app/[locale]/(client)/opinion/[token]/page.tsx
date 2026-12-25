import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getClientProposals } from "@/modules/proposals/server";
import { ClientPage } from "./_components/client-page";

type Props = { params: Promise<{ locale: string; token: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "proposals.client" });
  return { title: t("title") };
}

/** PRP-19, PRP-20: some proposals by a client's link, for whoever holds it, and what they prefer. */
export default async function OpinionPage({ params }: Props) {
  const { token } = await params;
  const shown = await getClientProposals(token);
  if (!shown) notFound();
  return <ClientPage shown={shown} token={token} />;
}
