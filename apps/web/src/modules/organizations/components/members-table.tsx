"use client";

import { MEMBER_ROLES, OWNER_ROLE } from "@app/types/modules/auth/enums";
import { may } from "@app/utils/permissions";
import { isOwner, organizationRoleOf } from "@app/utils/roles";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { type Column, DataTable } from "@/components/data-table/data-table";
import type { RowAction } from "@/components/data-table/row-actions";
import { ResponsiveDialog } from "@/components/responsive-dialog";
import { useLeaveShownOrganization } from "@/components/shown-organization";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { useOutcome } from "@/hooks/use-outcome";
import { getInitials, hashColor } from "@/lib/format";
import {
  type OrganizationMember,
  useLeaveOrganization,
  useRemoveMember,
  useUpdateMemberRole,
} from "../hooks";
import { useRoleLabel } from "../role-label";
import { MemberRoleForm } from "./member-role-form";

interface MembersTableProps {
  members: OrganizationMember[];
  currentUserId: string;
  /** The caller's raw role, as Better Auth stores it. */
  myRole: string | undefined;
}

/**
 * Read from `member.user`: the member row has no name. `member.name` typechecks but is `undefined`.
 * `||`, not `??`: a user who never gave a name has `name === ""`.
 */
function memberLabel(member: { user: { name: string; email: string } }): string {
  return member.user.name || member.user.email;
}

export function MembersTable({ members, currentUserId, myRole }: MembersTableProps) {
  const t = useTranslations("organizations.members");
  const tRoles = useTranslations("organizations.roles");
  const roleLabel = useRoleLabel();
  const leaveShown = useLeaveShownOrganization();
  const removeMember = useRemoveMember();
  const updateRole = useUpdateMemberRole();
  const leave = useLeaveOrganization();
  // The member whose role the dialog changes, kept while it closes so its title stays.
  const [changing, setChanging] = useState<OrganizationMember | null>(null);
  const [open, setOpen] = useState(false);

  const say = useOutcome();

  async function onLeave() {
    if (!(await say(leave.mutateAsync()))) return;
    leaveShown();
  }
  const managesOwners = may("manageOwners", myRole);
  // Only an owner may grant the owner role.
  const grantable = MEMBER_ROLES.filter((r) => managesOwners || r !== OWNER_ROLE);

  // Better Auth stores roles comma-joined, like `"owner,admin"`. `may` and `isOwner` read the raw value.
  // This only hides controls that would fail: Better Auth enforces the same table.
  const isSelf = (member: OrganizationMember) => member.userId === currentUserId;
  const reachable = (member: OrganizationMember) =>
    !isSelf(member) && (managesOwners || !isOwner(member.role));

  const columns: [Column<OrganizationMember>, ...Column<OrganizationMember>[]] = [
    {
      header: t("columns.member"),
      cell: (member) => (
        <div className="flex items-center gap-3">
          <Avatar className="size-8">
            {/* Empty alt: the name is written beside it. */}
            {member.user.image && <AvatarImage src={member.user.image} alt="" />}
            <AvatarFallback
              style={{
                backgroundColor: hashColor(member.userId),
                color: "var(--color-avatar-foreground)",
              }}
            >
              {getInitials(memberLabel(member))}
            </AvatarFallback>
          </Avatar>
          {/* Table cells do not wrap, so without a floor this column would shrink to nothing. */}
          <div className="min-w-40">
            <div className="truncate type-body-strong">
              {memberLabel(member)}
              {isSelf(member) && <span className="text-muted-foreground"> · {t("you")}</span>}
            </div>
            {member.user.name ? (
              <div className="text-muted-foreground truncate type-caption">{member.user.email}</div>
            ) : null}
          </div>
        </div>
      ),
    },
    {
      header: t("columns.role"),
      cell: (member) => {
        const role = organizationRoleOf(member.role);
        // A role this screen does not manage is shown as stored, and never offered for a change.
        if (role === "unknown")
          return (
            <Badge variant="secondary">
              {reachable(member) && may("changeRole", myRole)
                ? t("roleUnmanaged", { role: roleLabel(member.role) })
                : roleLabel(member.role)}
            </Badge>
          );
        return (
          <Badge variant={isOwner(member.role) ? "default" : "secondary"}>{tRoles(role)}</Badge>
        );
      },
    },
  ];

  return (
    <>
      <DataTable<OrganizationMember>
        label={t("title")}
        inCard
        rows={members}
        rowKey={(member) => member.id}
        rowName={memberLabel}
        columns={columns}
        // `isPending` covers the whole mutation, so `variables` picks the row in flight.
        rowBusy={(member) =>
          isSelf(member)
            ? leave.isPending
            : (removeMember.isPending && removeMember.variables === member.id) ||
              (updateRole.isPending && updateRole.variables?.memberId === member.id)
        }
        actions={(member): RowAction[] =>
          isSelf(member)
            ? [
                {
                  label: t("leave"),
                  destructive: true,
                  confirm: {
                    title: t("leaveConfirm"),
                    description: t("leaveDescription"),
                    confirmLabel: t("leave"),
                  },
                  onSelect: () => void onLeave(),
                },
              ]
            : [
                ...(reachable(member) &&
                may("changeRole", myRole) &&
                organizationRoleOf(member.role) !== "unknown"
                  ? [
                      {
                        label: t("changeRole"),
                        onSelect: () => {
                          setChanging(member);
                          setOpen(true);
                        },
                      },
                    ]
                  : []),
                ...(reachable(member) && may("removeMember", myRole)
                  ? [
                      {
                        label: t("remove"),
                        destructive: true,
                        confirm: {
                          title: t("removeConfirm"),
                          description: t("removeDescription", { name: memberLabel(member) }),
                          confirmLabel: t("remove"),
                        },
                        onSelect: () => void say(removeMember.mutateAsync(member.id)),
                      },
                    ]
                  : []),
              ]
        }
      />
      <ResponsiveDialog
        open={open}
        onOpenChange={setOpen}
        title={t("changeRole")}
        description={changing ? memberLabel(changing) : undefined}
      >
        {changing ? (
          <MemberRoleForm member={changing} roles={grantable} onSaved={() => setOpen(false)} />
        ) : null}
      </ResponsiveDialog>
    </>
  );
}
