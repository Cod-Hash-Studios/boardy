import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Page } from "@/components/page";
import { PageHeader } from "@/components/page-header";
import { PublicHeader } from "@/components/public-header";
import { devSignInOffer } from "@/modules/auth/dev-sign-in";
import { KitCatalogue } from "./_components/kit-catalogue";

/**
 * The kit's catalogue: every primitive in each of its states, which the
 * end-to-end suite audits with axe in both schemes and every preset, on a
 * computer and a phone (`e2e/kit.spec.ts`). Served where the dev sign-in is, a local stack alone: it
 * answers 404 unless the API publishes its fixed sign-in code
 * (`devSignInOffer()`), refused in production and with a public origin.
 */
export default async function KitPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  if ((await devSignInOffer()) === null) notFound();
  const t = await getTranslations("kit");

  return (
    <div className="flex min-h-screen flex-col gap-(--spacing-section) px-(--spacing-page) py-8 md:px-(--spacing-page-wide)">
      <PublicHeader />
      <Page width="wide">
        <PageHeader title={t("title")} description={t("subtitle")} />
        <KitCatalogue />
      </Page>
    </div>
  );
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "kit" });
  return { title: t("title") };
}
