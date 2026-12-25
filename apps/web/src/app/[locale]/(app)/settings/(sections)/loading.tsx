import { getTranslations } from "next-intl/server";
import { Page } from "@/components/page";
import { HeaderSkeleton, Loading, SettingsSkeleton } from "@/components/skeletons";

/**
 * A section's wait, inside the settings' surface: its header, then its groups of rows. It stands
 * beside the sections alone, not above `/settings`, whose redirect, like a `notFound()`, would
 * follow the 200 it flushes.
 */
export default async function SettingsLoading() {
  const t = await getTranslations("common");
  return (
    <Page>
      <Loading label={t("loading")} className="flex flex-col gap-(--spacing-section)">
        <HeaderSkeleton />
        <SettingsSkeleton groups={2} rows={2} />
      </Loading>
    </Page>
  );
}
