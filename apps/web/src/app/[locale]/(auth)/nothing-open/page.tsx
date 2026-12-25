import { getTranslations, setRequestLocale } from "next-intl/server";
import { redirect } from "@/i18n/navigation";
import { getServerSession } from "@/lib/auth/session";
import { NothingOpen } from "@/modules/auth/components/nothing-open";
import { CreateOrganization } from "@/modules/organizations/components/create-organization";
import { AuthShell } from "../_components/auth-shell";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "auth.nothingOpen" });
  return { title: t("title") };
}

/** AUTH-14 and ONB-08: an account with no organization and no share left. */
export default async function NothingOpenPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  if (!(await getServerSession())) {
    redirect({ href: "/login", locale });
    return null;
  }
  return (
    <AuthShell>
      <NothingOpen create={<CreateOrganization />} />
    </AuthShell>
  );
}
