import { getTranslations, setRequestLocale } from "next-intl/server";
import { LIBRARY, STARTERS } from "@/components/references/library";
import { redirect } from "@/i18n/navigation";
import { getServerLanding, getServerOnboarding, getServerSession } from "@/lib/auth/session";
import { FieldMarks } from "@/modules/agents/components/field-marks";
import { Onboarding } from "@/modules/auth/components/onboarding";
import { Arrival } from "@/modules/start/components/arrival";
import { AuthShell } from "../_components/auth-shell";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "auth.onboarding.alone" });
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
  const onboarding = await getServerOnboarding(invitation);
  // STA-01: invited nowhere, they are asked what they want to make; any other keeps ONB-01's page.
  if (onboarding?.form === "maker")
    return (
      <main className="flex flex-1 flex-col">
        <Arrival
          name={onboarding.name}
          email={onboarding.email}
          starters={STARTERS.flatMap(({ kind, id }) => {
            const picture = LIBRARY.find((one) => one.id === id);
            return picture ? [{ kind, picture }] : [];
          })}
          around={LIBRARY}
          marks={<FieldMarks />}
        />
      </main>
    );
  return (
    <AuthShell>
      <Onboarding invitationId={invitation} />
    </AuthShell>
  );
}
