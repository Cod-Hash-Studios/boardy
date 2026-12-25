import { adminStatsQuery, readAdminStatsParams } from "@app/data/modules/stats/queries";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { prefetch } from "@/lib/api/prefetch";
import { Prefetched } from "@/lib/api/prefetched";
import { requirePlatformAdminPage } from "@/lib/auth/session";
import { AdminStatsContent } from "@/modules/stats/components/admin-stats-content";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "stats" });
  return { title: t("title") };
}

/** The window comes from the URL, read once so the prefetch and the screen share one key. Without one, the API picks its default. */
export default async function AdminStatsPage({
  searchParams,
}: {
  // Next passes an array for a repeated parameter.
  searchParams: Promise<{ from?: string | string[]; to?: string | string[] }>;
}) {
  await requirePlatformAdminPage();
  const window = readAdminStatsParams(await searchParams);

  const state = await prefetch(async (queryClient, options) => {
    await queryClient.prefetchQuery(adminStatsQuery(window, options));
  });

  return (
    <Prefetched state={state}>
      <AdminStatsContent window={window} />
    </Prefetched>
  );
}
