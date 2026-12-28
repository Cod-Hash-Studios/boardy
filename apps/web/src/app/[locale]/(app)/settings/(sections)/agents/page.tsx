import { agentLinksQuery } from "@app/data/modules/agents/queries";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Page } from "@/components/page";
import { PageHeader } from "@/components/page-header";
import { prefetchInOrganization } from "@/lib/api/prefetch";
import { Prefetched } from "@/lib/api/prefetched";
import { AgentLinks } from "@/modules/agents/components/agent-links";
import { HostedAgent } from "@/modules/hosted/components/hosted-agent";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "common.settings.sections" });
  return { title: t("agents") };
}

/** The person's agents: the two ways to link one, those linked and what each may do (AGT-01 to AGT-10). */
export default async function AgentsSettingsPage() {
  const [t, tAgents] = await Promise.all([
    getTranslations("common.settings.sections"),
    getTranslations("agents"),
  ]);
  const state = await prefetchInOrganization((queryClient, options, organizationId) =>
    queryClient.prefetchQuery(agentLinksQuery(organizationId, options)),
  );
  return (
    <Prefetched state={state}>
      <Page width="wide">
        <PageHeader title={t("agents")} description={tAgents("description")} />
        <div className="flex flex-col gap-(--spacing-section)">
          <HostedAgent />
          <AgentLinks />
        </div>
      </Page>
    </Prefetched>
  );
}
