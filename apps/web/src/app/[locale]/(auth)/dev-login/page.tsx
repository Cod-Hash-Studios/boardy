import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { PublicHeader } from "@/components/public-header";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import { DevSignIn } from "@/modules/auth/components/dev-sign-in";
import { devSignInOffer } from "@/modules/auth/dev-sign-in";

/**
 * Signs in as one of the demo world's people in one click, on a local stack
 * alone: the page answers 404 unless the API publishes its fixed sign-in
 * code (`devSignInOffer()`), which `apps/api/src/config/env.ts` refuses in
 * production and with a public origin, the one place that decides.
 */
export default async function DevLoginPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const offer = await devSignInOffer();
  if (offer === null) notFound();
  const t = await getTranslations("auth.devLogin");

  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col gap-(--spacing-section) px-(--spacing-page) py-10">
      <PublicHeader />
      <Card className="mx-auto my-auto w-full max-w-md">
        <CardHeader>
          <CardTitle as="h1">{t("title")}</CardTitle>
          <CardDescription>{t("subtitle", { code: offer.code })}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-(--spacing-form)">
          <DevSignIn people={offer.people} code={offer.code} />
          <Link
            href="/login"
            className={buttonVariants({ variant: "link", size: "sm", className: "self-center" })}
          >
            {t("otherAddress")}
          </Link>
        </CardContent>
      </Card>
    </main>
  );
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "auth.devLogin" });
  return { title: t("title") };
}
