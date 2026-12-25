"use client";

import { statesOf } from "@app/data/hooks/read";
import { useLapsedInvitation } from "@app/data/modules/access/hooks";
import { ORGANIZATION_PARAM } from "@app/types";
import { useTranslations } from "next-intl";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useFormatter } from "@/hooks/use-formatter";
import { useOutcome } from "@/hooks/use-outcome";
import { Link, useRouter } from "@/i18n/navigation";
import { authErrorKey } from "@/lib/auth/errors";
import { getInitials } from "@/lib/format";
import { useAcceptInvitation, useInvitation, useRejectInvitation } from "../hooks";
import { useRoleLabel } from "../role-label";

/** A 4xx, as opposed to a fault or no answer at all. */
function refusedByApi(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" && status >= 400 && status < 500;
}

/** Landing page of the invitation email. The `(invitation)` layout already ensured a session. */
export function InvitationContent({ id }: { id: string }) {
  const t = useTranslations("organizations.invitationPage");
  const tCommon = useTranslations("common");
  const roleLabel = useRoleLabel();
  const tErrors = useTranslations("auth.errors");
  const router = useRouter();
  const { data: invitation, isLoading, error, refetch, isFetching } = statesOf(useInvitation(id));
  const accept = useAcceptInvitation();
  const reject = useRejectInvitation();

  const say = useOutcome();

  async function onAccept(organizationName: string) {
    const accepted = await say(accept.mutateAsync(id), {
      done: t("accepted", { organization: organizationName }),
    });
    if (!accepted) return;
    const { organizationId } = accepted.value.invitation;
    router.push({ pathname: "/dashboard", query: { [ORGANIZATION_PARAM]: organizationId } });
  }

  async function onDecline() {
    if (await say(reject.mutateAsync(id))) router.push("/dashboard");
  }
  // A refusal means the link is dead. An outage says nothing about the invitation, so the person may retry.
  const failed = !isLoading && !invitation;
  const outage = failed && !!error && !refusedByApi(error);

  const busy = accept.isPending || reject.isPending;
  // A refused link that named an invitation of the person's own which ran out says so, and what to
  // ask, rather than leave them before a dead link (14/12/2026).
  const ranOut = statesOf(useLapsedInvitation(id, failed && !outage));
  const format = useFormatter();

  if (isLoading || ranOut.isLoading)
    return (
      <Card className="mx-auto my-auto w-full max-w-md">
        <CardContent className="flex flex-col gap-(--spacing-stack)">
          <Skeleton className="size-12 rounded-full" label={tCommon("loading")} />
          <Skeleton className="h-6 w-2/3" decorative />
          <Skeleton className="h-4 w-full" decorative />
        </CardContent>
      </Card>
    );

  if (outage)
    return (
      <Card className="mx-auto my-auto w-full max-w-md">
        <CardHeader>
          <CardTitle as="h1">{tCommon("error")}</CardTitle>
          <CardDescription>{tErrors(authErrorKey(error))}</CardDescription>
        </CardHeader>
        <CardFooter>
          <Button pending={isFetching} onClick={() => void refetch()}>
            {tCommon("retry")}
          </Button>
        </CardFooter>
      </Card>
    );

  if (!invitation && ranOut.data)
    return (
      <Card className="mx-auto my-auto w-full max-w-md">
        <CardHeader>
          <CardTitle as="h1">{t("expiredTitle")}</CardTitle>
          <CardDescription>
            {t("expiredDescription", {
              organization: ranOut.data.organizationName,
              date: format.dateTime(new Date(ranOut.data.expiresAt), { dateStyle: "long" }),
            })}
          </CardDescription>
        </CardHeader>
        <CardFooter>
          <Link href="/dashboard" className={buttonVariants({ variant: "secondary" })}>
            {t("backToDashboard")}
          </Link>
        </CardFooter>
      </Card>
    );

  if (!invitation)
    return (
      <Card className="mx-auto my-auto w-full max-w-md">
        <CardHeader>
          <CardTitle as="h1">{t("invalidTitle")}</CardTitle>
          <CardDescription>{t("invalidDescription")}</CardDescription>
        </CardHeader>
        <CardFooter>
          <Link href="/dashboard" className={buttonVariants({ variant: "secondary" })}>
            {t("backToDashboard")}
          </Link>
        </CardFooter>
      </Card>
    );

  return (
    <Card className="mx-auto my-auto w-full max-w-md">
      <CardHeader className="gap-(--spacing-stack)">
        <span
          aria-hidden="true"
          className="flex size-12 items-center justify-center rounded-full bg-primary text-primary-foreground type-title"
        >
          {getInitials(invitation.organizationName)}
        </span>
        <CardTitle as="h1">{t("title", { organization: invitation.organizationName })}</CardTitle>
        <CardDescription>
          {t("description", {
            inviter: invitation.inviterEmail,
            role: roleLabel(invitation.role),
          })}{" "}
          {t("hint", { email: invitation.email })}
        </CardDescription>
      </CardHeader>
      <CardFooter className="gap-(--spacing-field)">
        <Button pending={busy} onClick={() => void onAccept(invitation.organizationName)}>
          {t("accept")}
        </Button>
        <Button variant="ghost" pending={busy} onClick={() => void onDecline()}>
          {t("decline")}
        </Button>
      </CardFooter>
    </Card>
  );
}
