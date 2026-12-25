import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

/** Declared here too: Next hydrates the head with this page's metadata, not `not-found.tsx`'s. */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "common" });
  return { title: t("notFoundTitle") };
}

/** Any unknown path renders the localized 404. */
export default function CatchAllPage() {
  notFound();
}
