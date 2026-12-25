import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { AccountProfile } from "@/modules/account/components/account-profile";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "common.settings.sections" });
  return { title: t("profile") };
}

/** No prefetch: the `(app)` layout already hydrates the profile. */
export default function ProfilePage() {
  return <AccountProfile />;
}
