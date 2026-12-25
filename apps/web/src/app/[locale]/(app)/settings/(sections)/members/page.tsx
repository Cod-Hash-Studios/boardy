import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { OrganizationMembers } from "@/modules/organizations/components/organization-sections";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "common.settings.sections" });
  return { title: t("members") };
}

export default function MembersPage() {
  return <OrganizationMembers />;
}
