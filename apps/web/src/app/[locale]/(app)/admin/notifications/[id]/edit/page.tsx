import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Prefetched } from "@/lib/api/prefetched";
import { requirePlatformAdminPage } from "@/lib/auth/session";
import { EditBroadcast } from "@/modules/broadcasts/components/broadcast-screens";
import { prefetchBroadcast } from "@/modules/broadcasts/server";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "broadcasts" });
  return { title: t("editTitle") };
}

/** The composer reads the segments itself. */
export default async function EditBroadcastPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePlatformAdminPage();
  const { id } = await params;
  const { state } = await prefetchBroadcast(id);
  return (
    <Prefetched state={state}>
      <EditBroadcast id={id} />
    </Prefetched>
  );
}
