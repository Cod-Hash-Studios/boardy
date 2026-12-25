import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { AccountPreferences } from "@/modules/account/components/account-preferences";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "common.settings.sections" });
  return { title: t("preferences") };
}

export default function PreferencesPage() {
  return <AccountPreferences />;
}
