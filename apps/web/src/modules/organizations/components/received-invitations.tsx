"use client";

import { ORGANIZATION_PARAM } from "@app/types";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useOutcome } from "@/hooks/use-outcome";
import { useRouter } from "@/i18n/navigation";
import {
  type ReceivedInvitation,
  useAcceptInvitation,
  useReceivedInvitations,
  useRejectInvitation,
} from "../hooks";
import { useRoleLabel } from "../role-label";

/**
 * The invitations sent to the person's address, answered where they are. Nothing shows while
 * none waits: a read that fails leaves the dashboard as it was, and the emailed link still works.
 */
export function ReceivedInvitations() {
  const t = useTranslations("organizations.received");
  const { data: invitations } = useReceivedInvitations();
  if (!invitations || invitations.length === 0) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">{t("title", { count: invitations.length })}</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-col gap-(--spacing-stack)">
          {invitations.map((invitation) => (
            <ReceivedRow key={invitation.id} invitation={invitation} />
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function ReceivedRow({ invitation }: { invitation: ReceivedInvitation }) {
  const t = useTranslations("organizations.received");
  const roleLabel = useRoleLabel();
  const router = useRouter();
  const say = useOutcome();
  const accept = useAcceptInvitation();
  const decline = useRejectInvitation();
  const busy = accept.isPending || decline.isPending;
  const organization = invitation.organizationName;

  async function onAccept() {
    if (await say(accept.mutateAsync(invitation.id), { done: t("joined", { organization }) }))
      router.push({
        pathname: "/dashboard",
        query: { [ORGANIZATION_PARAM]: invitation.organizationId },
      });
  }

  return (
    <li className="flex flex-wrap items-center justify-between gap-(--spacing-field)">
      <div className="min-w-0">
        <p className="truncate type-body-strong">{organization}</p>
        <p className="text-muted-foreground type-caption">
          {t("as", { role: roleLabel(invitation.role) })}
        </p>
      </div>
      <div className="flex gap-2">
        <Button
          variant="ghost"
          disabled={busy && !decline.isPending}
          pending={decline.isPending}
          aria-label={t("declineLabel", { organization })}
          onClick={() =>
            void say(decline.mutateAsync(invitation.id), { done: t("declined", { organization }) })
          }
        >
          {t("decline")}
        </Button>
        <Button
          disabled={busy && !accept.isPending}
          pending={accept.isPending}
          aria-label={t("acceptLabel", { organization })}
          onClick={() => void onAccept()}
        >
          {t("accept")}
        </Button>
      </div>
    </li>
  );
}
