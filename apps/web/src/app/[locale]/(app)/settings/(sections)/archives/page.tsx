import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Page } from "@/components/page";
import { PageHeader } from "@/components/page-header";
import { Allowed } from "../../_components/allowed";
import { ArchivesSection } from "../../_components/archives-section";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "common.settings.sections" });
  return { title: t("archives") };
}

/** What was deleted in the organization these 30 days (ARC-01 to ARC-07). */
export default async function ArchivesPage() {
  const t = await getTranslations("archives");
  return (
    <Page width="wide">
      <PageHeader title={t("title")} description={t("description")} />
      <Allowed act="readArchives">
        <ArchivesSection />
      </Allowed>
    </Page>
  );
}
