import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { PublicHeader } from "@/components/public-header";
import { LEGAL_PAGES } from "@/i18n/public-pages";
import { routing } from "@/i18n/routing";
import { TERMS } from "@/legal/terms";
import { pageMetadata } from "@/lib/seo";
import { LegalFrame, TermsOfUse } from "../_components/legal-content";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  return pageMetadata(LEGAL_PAGES.terms, (await params).locale);
}

export default async function TermsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: requested } = await params;
  const locale = hasLocale(routing.locales, requested) ? requested : routing.defaultLocale;
  setRequestLocale(locale);
  const t = await getTranslations("legal.terms");
  return (
    <LegalFrame title={t("title")} header={<PublicHeader />}>
      <TermsOfUse terms={TERMS[locale]} />
    </LegalFrame>
  );
}
