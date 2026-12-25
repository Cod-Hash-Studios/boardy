import { broadcastSegmentsQuery } from "@app/data/modules/broadcasts/queries";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { prefetch } from "@/lib/api/prefetch";
import { Prefetched } from "@/lib/api/prefetched";
import { requirePlatformAdminPage } from "@/lib/auth/session";
import { NewBroadcast } from "@/modules/broadcasts/components/broadcast-screens";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "broadcasts" });
  return { title: t("newTitle") };
}

export default async function NewBroadcastPage() {
  await requirePlatformAdminPage();
  const state = await prefetch((queryClient, options) =>
    queryClient.prefetchQuery(broadcastSegmentsQuery(options)),
  );
  return (
    <Prefetched state={state}>
      <NewBroadcast />
    </Prefetched>
  );
}
