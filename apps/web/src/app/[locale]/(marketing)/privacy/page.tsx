import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { PublicHeader } from "@/components/public-header";
import { LEGAL_PAGES } from "@/i18n/public-pages";
import { LEGAL_FACTS } from "@/legal/facts";
import { hostsAgents } from "@/lib/push/config";
import { pageMetadata } from "@/lib/seo";
import { LegalFrame, Privacy } from "../_components/legal-content";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  return pageMetadata(LEGAL_PAGES.privacy, (await params).locale);
}

export default async function PrivacyPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("legal.privacy");
  return (
    <LegalFrame title={t("title")} header={<PublicHeader />}>
      <Privacy facts={LEGAL_FACTS} hostsAgents={await hostsAgents()} />
    </LegalFrame>
  );
}
