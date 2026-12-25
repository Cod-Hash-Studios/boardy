import { desktopRequestSchema } from "@app/types/modules/auth/desktop";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { DesktopConsent } from "@/modules/auth/components/desktop-consent";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "auth.desktop" });
  return { title: t("pageTitle") };
}

/** Where the desktop app sends its person to sign in (docs/desktop.md). */
export default async function DesktopAuthorizePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const asked = desktopRequestSchema.safeParse(await searchParams);
  return (
    <main
      id="main"
      className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-(--spacing-page) py-10"
    >
      <DesktopConsent request={asked.success ? asked.data : null} />
    </main>
  );
}
