import { invitationQuery } from "@app/data/modules/organizations/queries";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { PublicHeader } from "@/components/public-header";
import { prefetch } from "@/lib/api/prefetch";
import { Prefetched } from "@/lib/api/prefetched";
import { InvitationContent } from "@/modules/organizations/components/invitation-content";
import { getServerInvitation } from "@/modules/organizations/server";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "organizations.invitationPage" });
  return { title: t("pageTitle") };
}

/** The invitation email's landing page. */
export default async function InvitationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const state = await prefetch(async (queryClient, options) => {
    await queryClient.prefetchQuery(
      invitationQuery(id, () => getServerInvitation(id, options.headers ?? {})),
    );
  });

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-(--spacing-section) px-(--spacing-page) py-10">
      <PublicHeader />
      <Prefetched state={state}>
        <InvitationContent id={id} />
      </Prefetched>
    </main>
  );
}
