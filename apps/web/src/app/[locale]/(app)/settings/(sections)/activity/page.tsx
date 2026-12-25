import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Page } from "@/components/page";
import { PageHeader } from "@/components/page-header";
import { AuditLogCard } from "@/modules/audit/components/audit-log";
import { Allowed } from "../../_components/allowed";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "common.settings.sections" });
  return { title: t("activity") };
}

/** What was done in the organization, for the roles that may read its audit log. */
export default async function ActivityPage() {
  const t = await getTranslations("common.settings.sections");
  const tAudit = await getTranslations("audit");
  return (
    <Page width="wide">
      <PageHeader title={t("activity")} description={tAudit("description")} />
      <Allowed act="readAuditLog">
        <AuditLogCard />
      </Allowed>
    </Page>
  );
}
