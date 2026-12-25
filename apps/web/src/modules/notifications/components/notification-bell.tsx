"use client";

import {
  useMarkNotificationsRead,
  useNotificationSummary,
  useNotifications,
} from "@app/data/modules/notifications/hooks";
import { LIMITS } from "@app/types";
import { Bell } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { QueryState } from "@/components/query-state";
import { EntriesSkeleton } from "@/components/skeletons";
import { Button, buttonVariants } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Hint } from "@/components/ui/tooltip";
import { useOutcome } from "@/hooks/use-outcome";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { NotificationRow } from "./notification-inbox";

/**
 * The bell, at the sidebar's foot and in a phone's header: the unread count
 * on it, and a click opens the inbox as a dropdown, its newest rows, a
 * « mark all read » and the way to choose what arrives. `/notifications`
 * stays the page a sent notification links to, reached from the dropdown's
 * foot; nothing in the navigation leads there.
 */
export function NotificationBell({
  className,
  side = "bottom",
}: {
  className?: string;
  /** Where the dropdown opens: beside the sidebar, below a phone's header. */
  side?: "bottom" | "right" | "top";
}) {
  const t = useTranslations("notifications");
  const { data } = useNotificationSummary();
  const [open, setOpen] = useState(false);
  const unread = data?.unread ?? 0;
  const label = data?.capped
    ? t("bellCapped", { count: LIMITS.unreadCountCap })
    : unread > 0
      ? t("bellUnread", { count: unread })
      : t("bell");
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Hint label={label} side={side === "right" ? "right" : "bottom"}>
        <PopoverTrigger
          className={cn(buttonVariants({ variant: "ghost", size: "icon" }), className)}
        >
          <span className="relative inline-flex">
            <Bell aria-hidden="true" />
            {unread > 0 ? (
              <span
                aria-hidden="true"
                className="absolute -top-1 -right-2 min-w-4 rounded-full bg-primary px-1 text-center type-caption text-primary-foreground"
              >
                {data?.capped ? `${LIMITS.unreadCountCap - 1}+` : unread}
              </span>
            ) : null}
          </span>
        </PopoverTrigger>
      </Hint>
      <PopoverContent
        side={side}
        align="end"
        sideOffset={side === "right" ? 12 : 8}
        aria-label={t("title")}
        className="w-96 max-w-(--available-width) gap-0 p-0"
      >
        {open ? <Inbox onLeave={() => setOpen(false)} /> : null}
      </PopoverContent>
    </Popover>
  );
}

function Inbox({ onLeave }: { onLeave: () => void }) {
  const t = useTranslations("notifications");
  const inbox = useNotifications();
  const markAll = useMarkNotificationsRead();
  const say = useOutcome("notifications.errors");
  const rows = inbox.data?.pages.flatMap((page) => page.items) ?? [];
  const anyUnread = rows.some((row) => row.readAt === null);

  return (
    <>
      <div className="flex items-center gap-2 px-4 pt-3 pb-2">
        <h2 className="flex-1 type-body-strong">{t("title")}</h2>
        {anyUnread ? (
          <Button
            variant="ghost"
            size="sm"
            pending={markAll.isPending}
            onClick={() => say(markAll.mutateAsync({ all: true }), { done: t("markedRead") })}
          >
            {t("markAllRead")}
          </Button>
        ) : null}
      </div>
      <div className="max-h-96 overflow-y-auto overscroll-contain px-2 pb-2">
        <QueryState query={inbox} skeleton={<EntriesSkeleton rows={3} />} error={t("loadError")}>
          {() =>
            rows.length === 0 ? (
              <div className="flex flex-col items-center gap-1 px-6 py-10 text-center">
                <span className="mb-2 grid size-10 place-items-center rounded-full bg-muted text-muted-foreground">
                  <Bell aria-hidden className="size-(--size-icon-sm)" />
                </span>
                <p className="type-body-strong">{t("empty.title")}</p>
                <p className="text-balance type-caption text-muted-foreground">
                  {t("empty.description")}
                </p>
              </div>
            ) : (
              <ol className="flex flex-col gap-1">
                {rows.slice(0, 20).map((row) => (
                  <li key={row.id}>
                    <NotificationRow row={row} onOpened={onLeave} />
                  </li>
                ))}
              </ol>
            )
          }
        </QueryState>
      </div>
      <div className="flex items-center justify-between gap-2 bg-muted-tint px-2 py-2">
        <Link
          href="/settings/notifications"
          onClick={onLeave}
          className={buttonVariants({ variant: "ghost", size: "sm" })}
        >
          {t("managePreferences")}
        </Link>
        <Link
          href="/notifications"
          onClick={onLeave}
          className={buttonVariants({ variant: "ghost", size: "sm" })}
        >
          {t("seeAll")}
        </Link>
      </div>
    </>
  );
}
