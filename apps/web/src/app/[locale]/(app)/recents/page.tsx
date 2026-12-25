import { recentBoardsQuery } from "@app/data/modules/boards/queries";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { prefetchInOrganization } from "@/lib/api/prefetch";
import { Prefetched } from "@/lib/api/prefetched";
import { RecentBoards } from "@/modules/boards/components/recent-boards";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "boards" });
  return { title: t("recents.title") };
}

/** BRD-49: the boards last changed, whatever their project; the `(app)` layout hydrates the profile. */
export default async function RecentsPage() {
  const state = await prefetchInOrganization((queryClient, options, organizationId) =>
    queryClient.prefetchQuery(recentBoardsQuery(organizationId, options)),
  );
  return (
    <Prefetched state={state}>
      <RecentBoards />
    </Prefetched>
  );
}
