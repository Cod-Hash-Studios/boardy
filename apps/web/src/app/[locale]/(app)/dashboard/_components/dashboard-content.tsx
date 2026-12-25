"use client";

import { useTranslations } from "next-intl";
import { Page } from "@/components/page";
import { PageHeader } from "@/components/page-header";
import { QueryState } from "@/components/query-state";
import { ReceivedInvitations } from "@/modules/organizations/components/received-invitations";
import { useActiveOrganization } from "@/modules/organizations/hooks";
import { START_ACTIONS } from "./start-actions";

/** The home of an organization with no project yet; one with a project opens it (`page.tsx`). */
export function DashboardContent() {
  const t = useTranslations("dashboard");

  return (
    <Page width="wide">
      <PageHeader title={t("title")} description={<OrganizationContext />} />
      <div className="flex flex-col gap-(--spacing-section)">
        <ReceivedInvitations />
        <StartHere />
      </div>
    </Page>
  );
}

function OrganizationContext() {
  const t = useTranslations("dashboard");
  const active = useActiveOrganization();

  return (
    <QueryState query={active} line skeleton="mt-2 h-5 w-48" error={t("contextError")}>
      {(organization) => (
        <p className="text-muted-foreground type-body">
          {t("context", { organization: organization.name, members: organization.members.length })}
        </p>
      )}
    </QueryState>
  );
}

/** What each module offers an organization with nothing yet: Boardy's first project. */
function StartHere() {
  return (
    <>
      {START_ACTIONS.map(({ id, Action }) => (
        <Action key={id} />
      ))}
    </>
  );
}
