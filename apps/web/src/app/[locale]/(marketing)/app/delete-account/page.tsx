import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { PublicHeader } from "@/components/public-header";
import { serverEnv } from "@/config/env";
import { LegalFrame, LegalText } from "../../_components/legal-content";
import { OpenInApp } from "./open-in-app";

/**
 * The deletion mail from the native app links here, as a mail client may strip a custom scheme's link.
 * This page hands the token on to the app. It is never listed nor indexed.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const t = await getTranslations({ locale: (await params).locale, namespace: "legal.openInApp" });
  return { title: t("title"), robots: { index: false, follow: false } };
}

export default async function OpenInAppPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("legal.openInApp");
  return (
    <LegalFrame title={t("title")} header={<PublicHeader />}>
      <LegalText>
        <OpenInApp
          scheme={serverEnv().MOBILE_APP_SCHEME ?? null}
          words={{
            body: t("body"),
            button: t("button"),
            address: t("address"),
            onThePhone: t("onThePhone"),
            noToken: t("noToken"),
            noApp: t("noApp"),
          }}
        />
      </LegalText>
    </LegalFrame>
  );
}
