import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { PublicHeader } from "@/components/public-header";
import { LEGAL_PAGES } from "@/i18n/public-pages";
import { pageMetadata } from "@/lib/seo";
import { Cookies, LegalFrame } from "../_components/legal-content";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  return pageMetadata(LEGAL_PAGES.cookies, (await params).locale);
}

export default async function CookiesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("legal.cookies");
  return (
    <LegalFrame title={t("title")} header={<PublicHeader />}>
      <Cookies />
    </LegalFrame>
  );
}
