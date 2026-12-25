import { notificationsListQuery } from "@app/data/modules/notifications/queries";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Page } from "@/components/page";
import { PageHeader } from "@/components/page-header";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { prefetch } from "@/lib/api/prefetch";
import { Prefetched } from "@/lib/api/prefetched";
import { NotificationInbox } from "@/modules/notifications/components/notification-inbox";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "notifications" });
  return { title: t("title") };
}

/** The person's own rows, keyed by no organization; what they receive is chosen in the settings. */
export default async function NotificationsPage() {
  const t = await getTranslations("notifications");
  const state = await prefetch(async (queryClient, options) => {
    await queryClient.prefetchInfiniteQuery(notificationsListQuery({}, options));
  });
  return (
    <Prefetched state={state}>
      <Page width="wide">
        <PageHeader
          title={t("title")}
          description={t("subtitle")}
          actions={
            <Link href="/settings/notifications" className={buttonVariants({ variant: "outline" })}>
              {t("managePreferences")}
            </Link>
          }
        />
        <NotificationInbox />
      </Page>
    </Prefetched>
  );
}
