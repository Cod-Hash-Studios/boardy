"use client";

import { useAuditLog } from "@app/data/modules/audit/hooks";
import type { AuditEntryDTO } from "@app/types/modules/audit/dto";
import { primaryRole } from "@app/utils/roles";
import { History } from "lucide-react";
import { useTranslations } from "next-intl";
import { QueryState } from "@/components/query-state";
import { ShowMore } from "@/components/show-more";
import { EntriesSkeleton } from "@/components/skeletons";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useFormatter } from "@/hooks/use-formatter";
import type { Formatter } from "@/i18n/formatting-locale";
import { auditHomeOf, auditSentenceOf } from "../audit-home";

/**
 * The organization's audit log, as a card of the settings' activity, whose header says what it is.
 * The page mounts it for managers only, so the query needs no gate of its own.
 */
export function AuditLogCard() {
  const t = useTranslations("audit");
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">{t("title")}</CardTitle>
      </CardHeader>
      <CardContent>
        <AuditLog />
      </CardContent>
    </Card>
  );
}

function AuditLog() {
  const t = useTranslations("audit");
  const words = useTranslations();
  const format = useFormatter();
  const log = useAuditLog();

  return (
    <QueryState
      query={log}
      skeleton={<EntriesSkeleton />}
      error={t("loadError")}
      empty={{
        when: (data) => data.pages.every((page) => page.items.length === 0),
        icon: History,
        title: t("empty.title"),
        description: t("empty.description"),
      }}
    >
      {(data) => {
        const entries = data.pages.flatMap((page) => page.items);
        return (
          <div className="flex flex-col gap-(--spacing-stack)">
            <ol className="flex flex-col gap-3">
              {entries.map((entry) => (
                <li key={entry.id} className="flex flex-col gap-1 type-body">
                  <span>
                    <span className="font-medium">{actorName(entry.actor, t)}</span>{" "}
                    <span className="text-muted-foreground">
                      {entrySentence(entry, words, format)}
                    </span>
                  </span>
                  <time dateTime={entry.createdAt} className="type-caption text-muted-foreground">
                    {format.dateTime(new Date(entry.createdAt), {
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}
                  </time>
                </li>
              ))}
            </ol>
            <ShowMore
              query={log}
              status={t("shown", { count: entries.length })}
              className="self-start"
            />
          </div>
        );
      }}
    </QueryState>
  );
}

/** Who acted, as the sentence opens. A name erased on request reads as a deleted account. */
function actorName(
  actor: AuditEntryDTO["actor"],
  t: ReturnType<typeof useTranslations<"audit">>,
): string {
  if (!actor) return t("actor.nobody");
  if (actor.kind === "job") return t(`actor.job.${actor.job}`);
  const name = actor.label ?? t("actor.deleted");
  if (actor.kind === "operator") return t("actor.operator", { name });
  if (actor.kind === "agent") return t("actor.agent", { name });
  return actor.impersonated ? t("actor.impersonated", { name }) : name;
}

/** Metadata keys holding a role, which the messages translate with an ICU `select`. */
const ROLE_KEYS = new Set(["role", "from", "to"]);

/**
 * The sentence for one entry, keyed by its action under its owner's audit messages.
 * next-intl reads a dot as nesting, so a flat `"member.role_changed"` key would never be found.
 * Roles and field names go through their labels, so no stored code reaches the reader.
 * A list is joined here because an ICU message cannot format an array.
 */
function entrySentence(
  entry: AuditEntryDTO,
  words: ReturnType<typeof useTranslations<never>>,
  format: Formatter,
): string {
  const [subject] = entry.action.split(".");
  const home = auditHomeOf(entry.action);
  const metadata = entry.metadata as Record<string, unknown>;
  const values = Object.fromEntries(
    Object.entries(metadata).map(([key, value]) => {
      if (Array.isArray(value)) {
        // The key is cast because it comes from a stored entry. An old value with no label reaches `onError`.
        const labels = value.map((field) =>
          words(`${home}.field.${subject}.${String(field)}` as never),
        );
        return [key, format.list(labels, { type: "conjunction" })];
      }
      return [key, ROLE_KEYS.has(key) ? primaryRole(String(value)) : String(value)];
    }),
  );
  // Typed by `AuditAction`: an action with no sentence does not compile.
  return words(auditSentenceOf(entry.action), values as never);
}
