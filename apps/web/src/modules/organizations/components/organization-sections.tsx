"use client";

import { useMe } from "@app/data/modules/users/hooks";
import { GUEST_ROLE } from "@app/types/modules/auth/enums";
import { may } from "@app/utils/permissions";
import { hasRole } from "@app/utils/roles";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Page } from "@/components/page";
import { PageHeader } from "@/components/page-header";
import { QueryState } from "@/components/query-state";
import { SettingRow, SettingsGroup } from "@/components/setting-row";
import { PeopleSkeleton, SettingsSkeleton } from "@/components/skeletons";
import { useActiveOrganization, useMyRole } from "../hooks";
import { invitationsToFollow } from "../received";
import { CreateOrganization } from "./create-organization";
import { DeleteOrganization } from "./delete-organization";
import { InvitationsTable } from "./invitations-table";
import { InviteMember } from "./invite-member-form";
import { MembersTable } from "./members-table";
import { OrganizationSettings } from "./organization-settings-form";

/**
 * The organization's general settings: its name, what another module adds
 * (`aiAcceptance`, passed in, never imported), another organization
 * created, and its deletion. Each part shows only for the roles `may()` allows.
 */
export function OrganizationGeneral({ aiAcceptance }: { aiAcceptance?: ReactNode }) {
  const t = useTranslations("organizations");
  const active = useActiveOrganization();
  const myRole = useMyRole();

  return (
    <Page>
      <PageHeader title={t("general.title")} description={t("general.description")} />
      <QueryState
        query={active}
        skeleton={<SettingsSkeleton groups={2} rows={2} />}
        error={t("loadError")}
      >
        {(organization) => (
          <div className="flex flex-col gap-(--spacing-section)">
            <SettingsGroup title={t("general.identity")}>
              <OrganizationSettings canManage={may("renameOrganization", myRole)} />
              <SettingRow
                id="create-organization"
                label={t("create.title")}
                help={t("create.help")}
              >
                <CreateOrganization />
              </SettingRow>
            </SettingsGroup>
            {may("manageAi", myRole) && aiAcceptance}
            {may("deleteOrganization", myRole) && (
              <SettingsGroup title={t("delete.cardTitle")}>
                <SettingRow
                  id="delete-organization"
                  label={t("delete.open")}
                  help={t("delete.cardDescription")}
                >
                  <DeleteOrganization name={organization.name} />
                </SettingRow>
              </SettingsGroup>
            )}
          </div>
        )}
      </QueryState>
    </Page>
  );
}

/**
 * The organization's members, their roles, the invitation of another for who may invite, and
 * under them the invitations not yet answered, for who may cancel one, while there are any.
 */
export function OrganizationMembers() {
  const t = useTranslations("organizations");
  const { data: user } = useMe();
  const active = useActiveOrganization();
  const myRole = useMyRole();

  return (
    <Page width="wide">
      <PageHeader
        title={t("members.title")}
        description={t("members.description")}
        actions={may("inviteMember", myRole) ? <InviteMember /> : undefined}
      />
      <QueryState query={active} skeleton={<PeopleSkeleton />} error={t("loadError")}>
        {(organization) => {
          // A guest is never listed nor counted, and a share's invitation is no member's (decision 0027).
          const members = organization.members.filter(
            (member) => !hasRole(member.role, GUEST_ROLE),
          );
          const pending = may("cancelInvitation", myRole)
            ? invitationsToFollow(
                organization.invitations,
                members.map((member) => member.user.email),
                GUEST_ROLE,
              )
            : [];
          return (
            <div className="flex flex-col gap-(--spacing-section)">
              <MembersTable members={members} currentUserId={user?.id ?? ""} myRole={myRole} />
              {pending.length > 0 ? (
                <section
                  aria-labelledby="pending-invitations"
                  className="flex flex-col gap-(--spacing-stack)"
                >
                  <h2 id="pending-invitations" className="type-heading">
                    {t("invitations.title")}
                  </h2>
                  <InvitationsTable invitations={pending} />
                </section>
              ) : null}
            </div>
          );
        }}
      </QueryState>
    </Page>
  );
}
