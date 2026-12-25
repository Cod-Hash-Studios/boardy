import { getTranslations, setRequestLocale } from "next-intl/server";
import { redirect } from "@/i18n/navigation";
import { getServerLanding, getServerSession } from "@/lib/auth/session";
import { Onboarding } from "@/modules/auth/components/onboarding";
import { AuthShell } from "../_components/auth-shell";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "auth.onboarding.maker" });
  return { title: t("title") };
}

/** Between the first code and every page of the app, until it is finished (ONB-05). */
export default async function OnboardingPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ invitation?: string | string[] }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const [user, landing, query] = await Promise.all([
    getServerSession(),
    getServerLanding(),
    searchParams,
  ]);
  if (!user) {
    redirect({ href: "/login", locale });
    return null;
  }
  if (landing && landing.kind !== "onboarding") {
    redirect({ href: "/dashboard", locale });
    return null;
  }
  const invitation = typeof query.invitation === "string" ? query.invitation : undefined;
  return (
    <AuthShell>
      <Onboarding invitationId={invitation} />
    </AuthShell>
  );
}
