"use client";

import { useCreateShare, useShares } from "@app/data/modules/access/hooks";
import { type Access, SHARE_ACCESS, type TargetKind } from "@app/types/modules/access/enums";
import { zodResolver } from "@hookform/resolvers/zod";
import { Link2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import { z } from "zod";
import { CopyLink } from "@/components/copy-link";
import { Form, FormSubmit, useAppForm } from "@/components/form";
import { FormField } from "@/components/form-field";
import { QueryState } from "@/components/query-state";
import { ResponsiveDialog } from "@/components/responsive-dialog";
import { PeopleSkeleton } from "@/components/skeletons";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useAppLocale } from "@/hooks/use-app-locale";
import { useOutcome } from "@/hooks/use-outcome";
import { getPathname } from "@/i18n/navigation";
import { getInitials } from "@/lib/format";
import { useValidationMessages } from "@/lib/validation";
import { GuestRow, within } from "./guest-row";

type Values = { email: string; access: Access };

/** What a share opens: a project, or one board. */
export interface ShareTarget {
  kind: TargetKind;
  id: string;
  name: string;
}

/**
 * Who has access to a project or a board, and, for who may edit it, the invitation and each guest's
 * access (SHR-01 to SHR-07). The members are one line, each by their role; the guests one by one.
 */
export function ShareDialog({
  open,
  onOpenChange,
  target,
  project,
  mine,
  canInvite,
  organizationName,
  boardExtra,
  invite,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target: ShareTarget;
  /**
   * From a board (SHR-02): its project, offered beside it as "Tout le projet", for who may share the
   * project too; absent for a guest of the board alone.
   */
  project?: ShareTarget;
  /** The caller's own access on the target. */
  mine: Access;
  /** `share` and `edit` both: a viewer, a commenter or a guest sees the list alone (SHR-07). */
  canInvite: boolean;
  /** The members' line names them by their organization. */
  organizationName: string;
  /**
   * What the page that composes the sheet adds for the board itself, under who has access: its
   * public link (`boards`' own, BRD-41). Shown while the board, not its project, is the one shared.
   */
  boardExtra?: ReactNode;
  /**
   * SHR-14: the address of who asked to change the board, filled in with "Peut modifier" as the
   * sheet opens from their request's notification.
   */
  invite?: string;
}) {
  const t = useTranslations("access.share");
  const [scope, setScope] = useState<TargetKind>(target.kind);
  const shared = project && scope === "project" ? project : target;
  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("title", { name: shared.name })}
      wide
    >
      <div className="flex flex-col gap-(--spacing-section)">
        {project ? (
          <ToggleGroup
            type="single"
            variant="segment"
            value={scope}
            onValueChange={(next) => {
              if (next === "project" || next === "board") setScope(next);
            }}
            aria-label={t("scope.label")}
          >
            <ToggleGroupItem value="project">{t("scope.project")}</ToggleGroupItem>
            <ToggleGroupItem value="board">{t("scope.board")}</ToggleGroupItem>
          </ToggleGroup>
        ) : null}
        {canInvite ? (
          <InviteForm key={shared.id} target={shared} mine={mine} invite={invite} />
        ) : null}
        <WhoHasAccess
          target={shared}
          mine={mine}
          canChange={canInvite}
          organizationName={organizationName}
        />
        {shared.kind === "board" ? boardExtra : null}
        <SharedLink target={shared} />
      </div>
    </ResponsiveDialog>
  );
}

function InviteForm({
  target,
  mine,
  invite,
}: {
  target: ShareTarget;
  mine: Access;
  invite?: string | undefined;
}) {
  const t = useTranslations("access.share");
  const v = useValidationMessages();
  const create = useCreateShare();
  const say = useOutcome();
  const schema = z.object({
    email: z.string().trim().toLowerCase().pipe(z.email(v.email)),
    access: z.enum(SHARE_ACCESS),
  });
  const form = useAppForm<Values>({
    resolver: zodResolver(schema),
    // An address that asked to change the board comes filled in, with the access it asked for.
    defaultValues: invite
      ? { email: invite, access: mine === "edit" ? "edit" : mine }
      : { email: "", access: mine === "view" ? "view" : "comment" },
  });

  async function onSubmit(values: Values) {
    const made = await say(
      create.mutateAsync({ target: { kind: target.kind, id: target.id }, ...values }),
      { form },
    );
    if (!made) return;
    const share = made.value;
    toast.success(
      share.addsNothing
        ? t("addsNothing", { name: share.person.name ?? share.person.email })
        : t("invited", { email: values.email }),
    );
    form.reset({ email: "", access: values.access });
  }

  return (
    <Form form={form} onSubmit={onSubmit} className="flex flex-col gap-2">
      <div className="flex flex-col gap-(--spacing-field) sm:flex-row sm:items-end sm:*:first:min-w-0 sm:*:first:flex-1">
        <FormField control={form.control} name="email" label={t("emailLabel")}>
          {(field, props) => (
            <Input
              {...field}
              {...props}
              type="email"
              autoComplete="off"
              placeholder={t("emailPlaceholder")}
            />
          )}
        </FormField>
        <FormField
          control={form.control}
          name="access"
          label={<span className="sr-only">{t("accessLabel")}</span>}
          // A field takes its row's whole width: here the role keeps its own, the email the rest.
          className="sm:w-auto sm:shrink-0"
        >
          {(field, props) => (
            <Select value={field.value} onValueChange={field.onChange}>
              <SelectTrigger {...props}>
                <SelectValue>{t(`access.${field.value}`)}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {within(mine).map((access) => (
                  <SelectItem key={access} value={access}>
                    {t(`access.${access}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </FormField>
        <FormSubmit className="w-full self-end sm:w-auto">{t("invite")}</FormSubmit>
      </div>
      <p className="type-caption text-muted-foreground">{t("guestHint")}</p>
    </Form>
  );
}

function WhoHasAccess({
  target,
  mine,
  canChange,
  organizationName,
}: {
  target: { kind: TargetKind; id: string };
  mine: Access;
  canChange: boolean;
  organizationName: string;
}) {
  const t = useTranslations("access.share");
  const shares = useShares(target.kind, target.id);
  return (
    <section className="flex flex-col gap-2" aria-labelledby="share-who">
      <h2 id="share-who" className="type-body-strong">
        {t("who")}
      </h2>
      <QueryState
        query={shares}
        skeleton={<PeopleSkeleton rows={2} searched={false} />}
        error={t("loadError")}
      >
        {(list) => (
          <ul className="flex flex-col">
            <li className="flex min-h-14 items-center gap-3">
              <Avatar className="size-9 rounded-surface">
                <AvatarFallback className="rounded-surface bg-primary text-primary-foreground">
                  {getInitials(organizationName)}
                </AvatarFallback>
              </Avatar>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate type-body-strong">
                  {t("members", { organization: organizationName })}
                </span>
                <span className="type-caption text-muted-foreground">
                  {t("membersNote", { count: list.members.count })}
                </span>
              </span>
              <span className="whitespace-nowrap type-body text-muted-foreground">
                {t("byRole")}
              </span>
            </li>
            {list.guests.map((share) => (
              <GuestRow key={share.id} share={share} mine={mine} canChange={canChange} />
            ))}
          </ul>
        )}
      </QueryState>
    </section>
  );
}

/** SHR-06: the address of what is shared, whatever page the sheet stands on; only who has access opens it. */
function SharedLink({ target: { kind, id } }: { target: ShareTarget }) {
  const t = useTranslations("access.share");
  const locale = useAppLocale();
  const href =
    kind === "board"
      ? ({ pathname: "/boards/[boardId]", params: { boardId: id } } as const)
      : ({ pathname: "/projects/[projectId]", params: { projectId: id } } as const);
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-surface bg-muted p-4 dark:bg-card">
      <span
        aria-hidden
        className="grid size-9 shrink-0 place-items-center rounded-control bg-background text-muted-foreground"
      >
        <Link2 className="size-4" />
      </span>
      <span className="flex min-w-48 flex-1 flex-col">
        <span className="type-body-strong">{t(`link.${kind}`)}</span>
        <span className="type-caption text-muted-foreground">{t("linkHint")}</span>
      </span>
      <CopyLink
        value={getPathname({ href, locale })}
        labels={{
          copy: t("copyLink"),
          copied: t("linkCopied"),
          announced: t("copied"),
          refused: t("copyRefused"),
        }}
      />
    </div>
  );
}
