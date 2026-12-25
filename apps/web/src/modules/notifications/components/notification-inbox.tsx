"use client";

import {
  useMarkNotificationsRead,
  useNotifications,
  useOpenNotification,
} from "@app/data/modules/notifications/hooks";
import type { NotificationDTO } from "@app/types/modules/notifications/dto";
import { Bell } from "lucide-react";
import { useTranslations } from "next-intl";
import { QueryState } from "@/components/query-state";
import { ShowMore } from "@/components/show-more";
import { EntriesSkeleton } from "@/components/skeletons";
import { Button } from "@/components/ui/button";
import { useFormatter } from "@/hooks/use-formatter";
import { useOutcome } from "@/hooks/use-outcome";
import { useRouter } from "@/i18n/navigation";
import { hrefOfLink } from "@/lib/notification-link";
import { cn } from "@/lib/utils";

/** Opening a row marks it read, then follows its link. A link no route matches only marks it read. */
export function NotificationInbox() {
  const t = useTranslations("notifications");
  const inbox = useNotifications();
  const markAll = useMarkNotificationsRead();
  const say = useOutcome("notifications.errors");

  return (
    <QueryState
      query={inbox}
      skeleton={<EntriesSkeleton rows={4} />}
      error={t("loadError")}
      empty={{
        when: (data) => data.pages.every((page) => page.items.length === 0),
        icon: Bell,
        title: t("empty.title"),
        description: t("empty.description"),
      }}
    >
      {(data) => {
        const rows = data.pages.flatMap((page) => page.items);
        return (
          <div className="flex flex-col gap-(--spacing-stack)">
            {rows.some((row) => row.readAt === null) ? (
              <Button
                variant="outline"
                className="self-start"
                onClick={() => say(markAll.mutateAsync({ all: true }), { done: t("markedRead") })}
              >
                {t("markAllRead")}
              </Button>
            ) : null}
            <ol className="flex flex-col gap-1">
              {rows.map((row) => (
                <li key={row.id}>
                  <NotificationRow row={row} />
                </li>
              ))}
            </ol>
            <ShowMore
              query={inbox}
              status={t("shown", { count: rows.length })}
              className="self-start"
            />
          </div>
        );
      }}
    </QueryState>
  );
}

/**
 * One notification: a dot while unread, its title, its sentence on two lines
 * at most, and when, said relative to now. Opening it marks it read, then
 * follows its link; `onOpened` closes what holds it (the bell's dropdown).
 */
export function NotificationRow({
  row,
  onOpened,
}: {
  row: NotificationDTO;
  onOpened?: () => void;
}) {
  const t = useTranslations("notifications");
  const format = useFormatter();
  const router = useRouter();
  const open = useOpenNotification();
  const say = useOutcome("notifications.errors");
  const unread = row.readAt === null;

  async function onOpen() {
    const opened = await say(open.mutateAsync({ id: row.id, channel: "in_app" }));
    const href = hrefOfLink(row.link);
    if (opened) onOpened?.();
    if (opened && href) router.push(href as Parameters<typeof router.push>[0]);
  }

  return (
    <button
      type="button"
      onClick={onOpen}
      className="grid w-full grid-cols-icon gap-x-3 gap-y-1 rounded-item px-3 py-2 text-left transition-colors outline-none hover:bg-muted focus-visible:focus-ring focus-visible:ring-ring"
    >
      <span
        className={cn("mt-2 size-2 rounded-full", unread ? "bg-primary" : "bg-transparent")}
        aria-hidden
      />
      <span className={cn("min-w-0 type-body", unread && "type-body-strong")}>
        {row.title}
        {unread ? <span className="sr-only">, {t("unread")}</span> : null}
      </span>
      <span className="col-start-2 line-clamp-2 type-body text-muted-foreground">{row.body}</span>
      <time
        dateTime={row.createdAt}
        title={format.dateTime(new Date(row.createdAt), {
          dateStyle: "medium",
          timeStyle: "short",
        })}
        className="col-start-2 type-caption text-muted-foreground"
      >
        {format.relativeTime(new Date(row.createdAt))}
      </time>
    </button>
  );
}
