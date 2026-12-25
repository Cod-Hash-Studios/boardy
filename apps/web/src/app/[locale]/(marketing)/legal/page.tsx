import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { PublicHeader } from "@/components/public-header";
import { LEGAL_PAGES } from "@/i18n/public-pages";
import { LEGAL_FACTS } from "@/legal/facts";
import { pageMetadata } from "@/lib/seo";
import { LegalFrame, LegalNotice } from "../_components/legal-content";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  return pageMetadata(LEGAL_PAGES.legal, (await params).locale);
}

export default async function LegalNoticePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("legal.notice");
  return (
    <LegalFrame title={t("title")} header={<PublicHeader />}>
      <LegalNotice facts={LEGAL_FACTS} />
    </LegalFrame>
  );
}
