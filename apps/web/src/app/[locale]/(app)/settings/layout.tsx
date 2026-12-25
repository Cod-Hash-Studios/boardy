import { activeOrganizationQuery } from "@app/data/modules/organizations/queries";
import { prefetchInOrganization } from "@/lib/api/prefetch";
import { Prefetched } from "@/lib/api/prefetched";
import { getServerActiveOrganization } from "@/modules/organizations/server";
import { SettingsSurface } from "./_components/settings-surface";

/**
 * The settings, over the app: its shell stays beneath, and its guard
 * (`(app)/layout.tsx`) holds for every section. The active organization is
 * read here, once for every section: the navigation reads the person's role
 * in it before any section renders, and a query it starts first would keep
 * a section's own prefetch out of the cache.
 */
export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  const state = await prefetchInOrganization((queryClient, options, organizationId) =>
    queryClient.prefetchQuery(
      activeOrganizationQuery(organizationId, () =>
        getServerActiveOrganization(organizationId, options.headers ?? {}),
      ),
    ),
  );
  return (
    <Prefetched state={state}>
      <SettingsSurface>{children}</SettingsSurface>
    </Prefetched>
  );
}
