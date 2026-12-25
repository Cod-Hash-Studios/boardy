"use client";

import type { OrganizationAct } from "@app/types";
import { may } from "@app/utils/permissions";
import { Lock } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { NothingToShow, QueryState } from "@/components/query-state";
import { SettingsSkeleton } from "@/components/skeletons";
import { useActiveOrganization, useMyRole } from "@/modules/organizations/hooks";

/**
 * A section of the settings a role may not open: the navigation hides it, and
 * its address, typed or kept, says why rather than showing a part the API
 * would refuse.
 */
export function Allowed({ act, children }: { act: OrganizationAct; children: ReactNode }) {
  const t = useTranslations("common.settings.notAllowed");
  const tOrganizations = useTranslations("organizations");
  const active = useActiveOrganization();
  const role = useMyRole();
  return (
    <QueryState query={active} skeleton={<SettingsSkeleton />} error={tOrganizations("loadError")}>
      {() =>
        may(act, role) ? (
          children
        ) : (
          <NothingToShow icon={Lock} title={t("title")} description={t("description")} />
        )
      }
    </QueryState>
  );
}
