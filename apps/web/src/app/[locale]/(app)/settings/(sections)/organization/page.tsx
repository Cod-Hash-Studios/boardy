import { organizationSettingsQuery } from "@app/data/modules/organizations/queries";
import { AI_TASKS } from "@app/types";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { prefetchInOrganization } from "@/lib/api/prefetch";
import { Prefetched } from "@/lib/api/prefetched";
import { AiAcceptanceCard } from "@/modules/ai/components/ai-acceptance";
import { OrganizationGeneral } from "@/modules/organizations/components/organization-sections";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "common.settings.sections" });
  return { title: t("organization") };
}

export default async function OrganizationSettingsPage() {
  // The name with its revision, which the settings form edits; the layout reads the rest.
  const state = await prefetchInOrganization((queryClient, options, organizationId) =>
    queryClient.prefetchQuery(organizationSettingsQuery(organizationId, options)),
  );
  return (
    <Prefetched state={state}>
      {/* How the AI's proposals fared says something only where the product has an AI task. */}
      <OrganizationGeneral aiAcceptance={AI_TASKS.length > 0 ? <AiAcceptanceCard /> : undefined} />
    </Prefetched>
  );
}
