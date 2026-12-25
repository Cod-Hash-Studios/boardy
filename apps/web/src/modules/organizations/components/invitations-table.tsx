"use client";

import { useTranslations } from "next-intl";
import { DataTable } from "@/components/data-table/data-table";
import { useFormatter } from "@/hooks/use-formatter";
import { useOutcome } from "@/hooks/use-outcome";
import { useRelativeTime } from "@/hooks/use-relative-time";
import { type OrganizationInvitation, useCancelInvitation, useResendInvitation } from "../hooks";
import { useRoleLabel } from "../role-label";

export function InvitationsTable({
  invitations,
}: {
  invitations: (OrganizationInvitation & { lapsed: boolean })[];
}) {
  const t = useTranslations("organizations.invitations");
  const roleLabel = useRoleLabel();
  const say = useOutcome();
  const relativeTime = useRelativeTime();
  const format = useFormatter();
  const cancel = useCancelInvitation();
  const resend = useResendInvitation();

  return (
    <DataTable
      label={t("title")}
      inCard
      rows={invitations}
      rowKey={(invitation) => invitation.id}
      rowName={(invitation) => invitation.email}
      columns={[
        { header: t("columns.email"), cell: (invitation) => invitation.email },
        {
          header: t("columns.role"),
          cell: (invitation) => roleLabel(invitation.role),
        },
        {
          header: t("columns.expires"),
          // Words like "in 3 days", so aligned as text, not as a number.
          cell: (invitation) =>
            invitation.lapsed
              ? t("lapsed", {
                  date: format.dateTime(new Date(invitation.expiresAt), { dateStyle: "medium" }),
                })
              : relativeTime.until(invitation.expiresAt),
        },
      ]}
      // `isPending` covers the whole mutation, so `variables` picks the row in flight.
      rowBusy={(invitation) =>
        (cancel.isPending && cancel.variables === invitation.id) ||
        (resend.isPending && resend.variables?.email === invitation.email)
      }
      actions={(invitation) => [
        {
          label: t("resend"),
          onSelect: () =>
            void say(resend.mutateAsync({ email: invitation.email, role: invitation.role }), {
              done: t("resent", { email: invitation.email }),
            }),
        },
        // One that ran out has nothing left to cancel: it is sent again, or left.
        ...(invitation.lapsed
          ? []
          : [
              {
                label: t("cancel"),
                onSelect: () =>
                  void say(cancel.mutateAsync(invitation.id), { done: t("cancelled") }),
              },
            ]),
      ]}
    />
  );
}
