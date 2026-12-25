import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { UnsubscribeEmail } from "@/modules/notifications/components/unsubscribe-email";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "notifications.unsubscribe" });
  return { title: t("title"), robots: { index: false, follow: false } };
}

/** Asks before it posts the token, since mail link checkers open every link. Only a `POST` unsubscribes (RFC 8058). */
export default async function UnsubscribePage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const { token } = await searchParams;
  return (
    <main className="mx-auto flex w-full max-w-md flex-col px-(--spacing-page) py-10">
      <UnsubscribeEmail token={typeof token === "string" ? token : null} />
    </main>
  );
}
