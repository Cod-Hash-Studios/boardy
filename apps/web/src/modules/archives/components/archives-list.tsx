"use client";

import {
  useArchives,
  usePurgeArchived,
  useRestoreArchived,
} from "@app/data/modules/archives/hooks";
import type { ArchiveEntryDTO } from "@app/types/modules/archives/dto";
import { Archive } from "lucide-react";
import { useTranslations } from "next-intl";
import { RowActions } from "@/components/data-table/row-actions";
import { QueryState } from "@/components/query-state";
import { ShowMore } from "@/components/show-more";
import { EntriesSkeleton } from "@/components/skeletons";
import { Button } from "@/components/ui/button";
import { useFormatter } from "@/hooks/use-formatter";
import { useOutcome } from "@/hooks/use-outcome";

/** SET · Archives · Main: what waits 30 days, restored by who may edit, deleted for good by an owner or an admin. */
export function ArchivesList({ canPurge }: { canPurge: boolean }) {
  const t = useTranslations("archives");
  const archives = useArchives();
  return (
    <QueryState
      query={archives}
      skeleton={<EntriesSkeleton rows={3} />}
      error={t("loadError")}
      empty={{
        when: (data) => data.pages.every((page) => page.items.length === 0),
        icon: Archive,
        title: t("empty.title"),
        description: t("empty.description"),
      }}
    >
      {(data) => {
        const entries = data.pages.flatMap((page) => page.items);
        return (
          <div className="flex flex-col gap-(--spacing-stack)">
            <ul className="flex flex-col gap-2">
              {entries.map((entry) => (
                <ArchiveRow key={entry.id} entry={entry} canPurge={canPurge} />
              ))}
            </ul>
            <ShowMore
              query={archives}
              status={t("shown", { count: entries.length })}
              className="self-start"
            />
            {canPurge && <p className="type-caption text-muted-foreground">{t("agentNote")}</p>}
          </div>
        );
      }}
    </QueryState>
  );
}

/** Under this many days the time left is said in the row, as a warning; above, in its tooltip alone. */
const PRESSING_DAYS = 7;

/**
 * One line on a computer: what it was, a short line of where and who, then "Restaurer" and the row's
 * menu, whose one entry deletes for good behind its confirmation. On a phone, the text, then both.
 */
function ArchiveRow({ entry, canPurge }: { entry: ArchiveEntryDTO; canPurge: boolean }) {
  const t = useTranslations("archives");
  const format = useFormatter();
  const say = useOutcome();
  const restore = useRestoreArchived();
  const purge = usePurgeArchived();
  const when = format.relativeTime(new Date(entry.deletedAt));
  const by = entry.deletedBy.agent ?? entry.deletedBy.name;
  const secondary = [
    t("kind", { kind: entry.kind }),
    entry.place?.name,
    entry.holds ? t("holds", { count: entry.holds }) : null,
    by ? t("deletedBy", { name: by, when }) : t("deleted", { when }),
  ]
    .filter(Boolean)
    .join(" · ");
  const left = t("daysLeft", { days: entry.daysLeft });
  const pressing = entry.daysLeft <= PRESSING_DAYS;
  return (
    <li
      title={`${secondary} · ${left}`}
      className="flex flex-col gap-3 py-2 md:flex-row md:items-center md:gap-4"
    >
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate type-body-strong">{entry.label}</span>
        <span className="type-caption text-pretty text-muted-foreground">{secondary}</span>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {pressing && <span className="type-caption text-warning-text">{left}</span>}
        <Button
          variant="secondary"
          size="sm"
          pending={restore.isPending}
          onClick={() =>
            say(restore.mutateAsync(entry.id), { done: t("restored", { label: entry.label }) })
          }
        >
          {t("restore")}
        </Button>
        {canPurge && (
          <RowActions
            name={entry.label}
            busy={purge.isPending}
            actions={[
              {
                label: t("purge"),
                destructive: true,
                onSelect: () =>
                  say(purge.mutateAsync(entry.id), { done: t("purged", { label: entry.label }) }),
                confirm: {
                  title: t("purgeTitle", { label: entry.label }),
                  description: t("purgeDescription"),
                  confirmLabel: t("purge"),
                },
              },
            ]}
          />
        )}
      </div>
    </li>
  );
}
