import { notificationPreferencesQuery } from "@app/data/modules/notifications/queries";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Page } from "@/components/page";
import { PageHeader } from "@/components/page-header";
import { prefetch } from "@/lib/api/prefetch";
import { Prefetched } from "@/lib/api/prefetched";
import { webPushKeys } from "@/lib/push/config";
import { NotificationPreferences } from "@/modules/notifications/components/notification-preferences";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "common.settings.sections" });
  return { title: t("notifications") };
}

/** The person's own preferences, keyed by no organization. */
export default async function NotificationsSettingsPage() {
  const t = await getTranslations("notifications.preferences");
  const [state, pushKeys] = await Promise.all([
    prefetch(async (queryClient, options) => {
      await queryClient.prefetchQuery(notificationPreferencesQuery(options));
    }),
    webPushKeys(),
  ]);
  return (
    <Prefetched state={state}>
      <Page>
        <PageHeader title={t("title")} description={t("description")} />
        <NotificationPreferences pushKeys={pushKeys} />
      </Page>
    </Prefetched>
  );
}
