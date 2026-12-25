import { broadcastsListQuery } from "@app/data/modules/broadcasts/queries";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { prefetch } from "@/lib/api/prefetch";
import { Prefetched } from "@/lib/api/prefetched";
import { requirePlatformAdminPage } from "@/lib/auth/session";
import { BroadcastsList } from "@/modules/broadcasts/components/broadcasts-list";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "broadcasts" });
  return { title: t("title") };
}

export default async function AdminBroadcastsPage() {
  await requirePlatformAdminPage();
  const state = await prefetch((queryClient, options) =>
    queryClient.prefetchInfiniteQuery(broadcastsListQuery(options)),
  );
  return (
    <Prefetched state={state}>
      <BroadcastsList />
    </Prefetched>
  );
}
