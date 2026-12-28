"use client";

import { useUpdateShare, useWithdrawShare } from "@app/data/modules/access/hooks";
import type { ShareDTO } from "@app/types/modules/access/dto";
import { type Access, SHARE_ACCESS } from "@app/types/modules/access/enums";
import { useTranslations } from "next-intl";
import { RowActions } from "@/components/data-table/row-actions";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { useOutcome } from "@/hooks/use-outcome";
import { hashColor } from "@/lib/format";

/** The accesses no wider than the sharer's own (`docs/features/access/sharing.md`, Refusals). */
export function within(mine: Access): readonly Access[] {
  return SHARE_ACCESS.slice(0, SHARE_ACCESS.indexOf(mine) + 1);
}

/** A guest under "Who has access", and for who may change it, its menu (SHR-05). */
export function GuestRow({
  share,
  mine,
  canChange,
}: {
  share: ShareDTO;
  mine: Access;
  canChange: boolean;
}) {
  const t = useTranslations("access.share");
  const update = useUpdateShare();
  const withdraw = useWithdrawShare();
  const say = useOutcome();
  const name = share.person.name ?? share.person.email;
  return (
    <li className="flex min-h-14 items-center gap-3">
      <Avatar className="size-9">
        <AvatarFallback
          style={{
            backgroundColor: hashColor(share.person.email),
            color: "var(--color-avatar-foreground)",
          }}
        >
          {share.person.initials}
        </AvatarFallback>
      </Avatar>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate type-body-strong">{name}</span>
        {/* On a phone the access joins this line: beside the address, it left room for neither. */}
        <span className="truncate type-caption text-muted-foreground">
          <span className="md:hidden">{t(`access.${share.access}`)} · </span>
          {share.pending ? t("pending") : t("guestNote")}
        </span>
      </span>
      <span className="hidden whitespace-nowrap type-body text-muted-foreground md:inline">
        {t(`access.${share.access}`)}
      </span>
      {canChange ? (
        <RowActions
          name={name}
          busy={update.isPending || withdraw.isPending}
          actions={[
            ...within(mine)
              .filter((access) => access !== share.access)
              .map((access) => ({
                label: t(`access.${access}`),
                onSelect: () =>
                  say(
                    update.mutateAsync({
                      id: share.id,
                      input: { access },
                      revision: share.revision,
                    }),
                  ),
              })),
            {
              label: t("withdraw"),
              destructive: true,
              onSelect: () =>
                say(withdraw.mutateAsync(share.id), { done: t("withdrawn", { name }) }),
            },
          ]}
        />
      ) : null}
    </li>
  );
}
