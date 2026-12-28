import { recentBoardsQuery } from "@app/data/modules/boards/queries";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { prefetchInOrganization } from "@/lib/api/prefetch";
import { Prefetched } from "@/lib/api/prefetched";
import { Recents } from "./_components/recents";

/** Kept by the browser this long: opened again, it shows at once, and its reads renew themselves. */
export const unstable_dynamicStaleTime = 300;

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
      <Recents />
    </Prefetched>
  );
}
