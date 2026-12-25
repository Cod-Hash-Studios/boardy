import { DEFAULT_LOCALE } from "@app/types";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Prefetched } from "@/lib/api/prefetched";
import { requirePlatformAdminPage } from "@/lib/auth/session";
import { BroadcastDetail } from "@/modules/broadcasts/components/broadcast-detail";
import { prefetchBroadcast } from "@/modules/broadcasts/server";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}): Promise<Metadata> {
  const { locale, id } = await params;
  const t = await getTranslations({ locale, namespace: "broadcasts" });
  await requirePlatformAdminPage();
  const { broadcast } = await prefetchBroadcast(id);
  return { title: broadcast?.copy[DEFAULT_LOCALE]?.title ?? t("detailTitle") };
}

export default async function BroadcastPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePlatformAdminPage();
  const { id } = await params;
  const { state } = await prefetchBroadcast(id);
  return (
    <Prefetched state={state}>
      <BroadcastDetail id={id} />
    </Prefetched>
  );
}
