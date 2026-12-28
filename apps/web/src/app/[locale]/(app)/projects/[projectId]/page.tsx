import { boardsQuery } from "@app/data/modules/boards/queries";
import { projectQuery } from "@app/data/modules/projects/queries";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { DesktopHandOff } from "@/components/desktop-hand-off";
import { InOrganization } from "@/components/shown-organization";
import { prefetchInPlace } from "@/lib/api/prefetch";
import { Prefetched } from "@/lib/api/prefetched";
import { ProjectPage as Home } from "./_components/project-page";

/** Kept by the browser this long: opened again, it shows at once, and its reads renew themselves. */
export const unstable_dynamicStaleTime = 300;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "projects" });
  return { title: t("list") };
}

/**
 * A project's home (PRJ-01 to PRJ-08), the project and its boards read together before it is drawn:
 * read by the browser, the boards waited for the project, one skeleton after another. The tab then
 * shows the organization the project is in, whichever the session holds.
 */
export default async function ProjectPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const { organizationId, state } = await prefetchInPlace(
    { kind: "project", id: projectId },
    (queryClient, options, organizationId) =>
      Promise.all([
        queryClient.fetchQuery(projectQuery(organizationId, projectId, options)),
        queryClient.prefetchQuery(boardsQuery(organizationId, projectId, "", options)),
      ]),
  );
  return (
    <InOrganization id={organizationId}>
      <DesktopHandOff />
      <Prefetched state={state}>
        <Home projectId={projectId} />
      </Prefetched>
    </InOrganization>
  );
}
