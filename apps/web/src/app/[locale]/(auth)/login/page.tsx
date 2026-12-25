import { AlertCircle } from "lucide-react";
import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { DesktopHandOff } from "@/components/desktop-hand-off";
import { FlashToast } from "@/components/flash-toast";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { redirect } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { fetchApi } from "@/lib/api/server";
import { getServerSession } from "@/lib/auth/session";
import { opensInDesktopApp } from "@/lib/desktop-pages";
import { safeNextPath } from "@/lib/safe-next";
import { AlreadySignedIn } from "@/modules/auth/components/already-signed-in";
import { AuthCard } from "@/modules/auth/components/auth-card";
import { AuthForm } from "@/modules/auth/components/auth-form";
import { DevLoginLink } from "@/modules/auth/components/dev-login-link";
import { readPublicConfig } from "@/modules/auth/public-config";
import { offeredProviders } from "@/modules/auth/social-providers";
import { AuthShell } from "../_components/auth-shell";

export default async function LoginPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ error?: string | string[]; next?: string | string[] }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const [t, tErrors, config, query, person] = await Promise.all([
    getTranslations("auth"),
    getTranslations("auth.errors"),
    readPublicConfig("login"),
    searchParams,
    // An API that does not answer leaves the page as it is: it says so itself, below.
    getServerSession().catch(() => null),
  ]);

  const next = safeNextPath(query.next);
  // AUTH-15: a person already signed in has nothing to do here. The app, or where they were going.
  if (person && next) return <AlreadySignedIn next={next} label={t("starting")} />;
  if (person) {
    redirect({
      href: "/dashboard",
      locale: hasLocale(routing.locales, locale) ? locale : routing.defaultLocale,
    });
  }
  // AUTH · Sign in · Main: the form beside a board, the language in the corner (AUTH-04).
  return (
    <AuthShell corner={<LocaleSwitcher segmented />}>
      {/* An account deleted comes back here to be told so. */}
      <FlashToast />
      {/* Signed out here, they may be signed in there. */}
      {next && opensInDesktopApp(next) ? <DesktopHandOff path={next} /> : null}
      <AuthCard>
        {config === null && (
          <Alert variant="destructive">
            <AlertCircle className="size-(--size-icon-sm)" />
            <AlertDescription>{tErrors("unavailable")}</AlertDescription>
          </Alert>
        )}
        {query.error === "oauth" && (
          <Alert variant="destructive">
            <AlertCircle className="size-(--size-icon-sm)" />
            <AlertDescription>{tErrors("oauth")}</AlertDescription>
          </Alert>
        )}
        <AuthForm
          providers={offeredProviders(config)}
          next={next}
          email={next ? await addressOfLink(next) : undefined}
        />
        <DevLoginLink config={config} />
      </AuthCard>
      <p className="type-caption text-muted-foreground">{t("terms")}</p>
    </AuthShell>
  );
}

/** AUTH-09: a link to an invitation names its address, which the server resolves from its id. */
async function addressOfLink(next: string): Promise<string | undefined> {
  const invitation = /\/invitations\/([0-9a-f-]{36})$/i.exec(next)?.[1];
  if (!invitation) return undefined;
  const answer = await fetchApi("GET /api/v1/public/invitation-address", {}, { invitation }).catch(
    () => null,
  );
  return answer?.ok ? answer.body.data.email : undefined;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "auth" });
  return { title: t("title") };
}
