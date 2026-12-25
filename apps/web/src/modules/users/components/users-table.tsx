"use client";

import { useMe } from "@app/data/modules/users/hooks";
import { ADMIN_USERS_PAGE_SIZE, type AdminUserSort } from "@app/data/modules/users/queries";
import { isPlatformAdmin } from "@app/utils/roles";
import { UserSearch } from "lucide-react";
import { useTranslations } from "next-intl";
import { ConfirmAction } from "@/components/confirm-action";
import { type Column, DataTable, useSelection } from "@/components/data-table/data-table";
import type { RowAction } from "@/components/data-table/row-actions";
import { LiveRegion } from "@/components/live-region";
import { NothingToShow, QueryState } from "@/components/query-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useFormatter } from "@/hooks/use-formatter";
import { useOutcome } from "@/hooks/use-outcome";
import {
  type AdminUser,
  useAdminUsers,
  useBanUser,
  useBanUsers,
  useSetUserRole,
  useUnbanUser,
  useUnbanUsers,
} from "../hooks";

export function UsersTable({
  search,
  page,
  sort,
  onPage,
  onSort,
}: {
  search: string;
  page: number;
  sort?: AdminUserSort;
  onPage: (page: number) => void;
  onSort: (sort: AdminUserSort | undefined) => void;
}) {
  const t = useTranslations("users");
  const format = useFormatter();
  const { data: me } = useMe();
  const users = useAdminUsers({ search, page, ...(sort ? { sort } : {}) });
  const ban = useBanUser();
  const unban = useUnbanUser();
  const setRole = useSetUserRole();
  const banMany = useBanUsers();
  const unbanMany = useUnbanUsers();
  const say = useOutcome();

  const shown = users.data?.users ?? [];
  // An admin never bans or demotes their own account here.
  const selection = useSelection(shown.filter((user) => user.id !== me?.id).map((user) => user.id));
  const selected = shown.filter((user) => selection.selected.includes(user.id));
  const toBan = selected.filter((user) => !user.banned).map((user) => user.id);
  const toUnban = selected.filter((user) => user.banned).map((user) => user.id);

  // `isPending` covers the whole mutation, so `variables` picks the row in flight.
  const rowBusy = (user: AdminUser) =>
    (ban.isPending && ban.variables?.userId === user.id) ||
    (unban.isPending && unban.variables === user.id) ||
    (setRole.isPending && setRole.variables?.userId === user.id);

  const nameOf = (user: AdminUser) => user.name || user.email;

  // Ascending first, then the other way.
  const sorting = (column: "name" | "createdAt") => {
    const current = sort ?? "-createdAt";
    const direction =
      current === column ? "ascending" : current === `-${column}` ? "descending" : undefined;
    const next: AdminUserSort = direction === "ascending" ? `-${column}` : column;
    return {
      direction,
      onSort: (to?: "ascending" | "descending") => {
        const chosen: AdminUserSort = to ? (to === "ascending" ? column : `-${column}`) : next;
        onSort(chosen === "-createdAt" ? undefined : chosen);
      },
    } as const;
  };

  const columns: [Column<AdminUser>, ...Column<AdminUser>[]] = [
    {
      id: "user",
      header: t("columns.user"),
      sort: sorting("name"),
      cell: (user) => (
        <>
          <div className="type-body-strong">{user.name || "—"}</div>
          <div className="text-muted-foreground type-caption">{user.email}</div>
        </>
      ),
    },
    {
      id: "role",
      header: t("columns.role"),
      cell: (user) => {
        const isAdmin = isPlatformAdmin(user.role);
        return (
          <Badge variant={isAdmin ? "info" : "secondary"}>
            {isAdmin ? t("roles.admin") : t("roles.user")}
          </Badge>
        );
      },
    },
    {
      id: "status",
      header: t("columns.status"),
      cell: (user) =>
        user.banned ? (
          <Badge variant="destructive">{t("status.banned")}</Badge>
        ) : (
          <Badge variant="outline">{t("status.active")}</Badge>
        ),
    },
    {
      id: "createdAt",
      header: t("columns.createdAt"),
      numeric: true,
      sort: sorting("createdAt"),
      cell: (user) => format.dateTime(new Date(user.createdAt), { dateStyle: "medium" }),
    },
  ];

  // Promoting and banning ask for confirmation. Demoting and unbanning undo them, so they do not.
  const actions = (user: AdminUser): RowAction[] => {
    if (user.id === me?.id) return [];
    const name = nameOf(user);
    return [
      isPlatformAdmin(user.role)
        ? {
            label: t("actions.demote"),
            onSelect: () => void say(setRole.mutateAsync({ userId: user.id, role: "user" })),
          }
        : {
            label: t("actions.promote"),
            confirm: {
              title: t("promoteConfirm"),
              description: t("promoteDescription", { name }),
              confirmLabel: t("actions.promote"),
            },
            onSelect: () => void say(setRole.mutateAsync({ userId: user.id, role: "admin" })),
          },
      user.banned
        ? { label: t("actions.unban"), onSelect: () => void say(unban.mutateAsync(user.id)) }
        : {
            label: t("actions.ban"),
            destructive: true,
            confirm: {
              title: t("banConfirm"),
              description: t("banDescription", { name }),
              confirmLabel: t("actions.ban"),
            },
            onSelect: () => void say(ban.mutateAsync({ userId: user.id })),
          },
    ];
  };

  return (
    <QueryState query={users} skeleton="h-64 w-full" error={t("loadError")}>
      {(data) => renderTable(data)}
    </QueryState>
  );

  function renderTable(data: NonNullable<typeof users.data>) {
    const totalPages = Math.max(1, Math.ceil(data.total / ADMIN_USERS_PAGE_SIZE));
    return (
      <div className="flex flex-col gap-(--spacing-stack)">
        {data.users.length === 0 ? (
          <NothingToShow
            icon={UserSearch}
            title={t("empty.title")}
            description={t("empty.description")}
          />
        ) : (
          <DataTable
            id="admin-users"
            label={t("title")}
            rows={data.users}
            rowKey={(user) => user.id}
            rowName={nameOf}
            columns={columns}
            actions={actions}
            rowBusy={rowBusy}
            selection={selection}
            bulkActions={
              <>
                {toBan.length > 0 && (
                  <ConfirmAction
                    title={t("banManyConfirm", { count: toBan.length })}
                    description={t("banManyDescription")}
                    confirmLabel={t("actions.ban")}
                    destructive
                    onConfirm={() => void say(banMany.mutateAsync(toBan))}
                    trigger={
                      <Button variant="destructive" size="sm" pending={banMany.isPending}>
                        {t("actions.banSelected")}
                      </Button>
                    }
                  />
                )}
                {toUnban.length > 0 && (
                  <Button
                    variant="outline"
                    size="sm"
                    pending={unbanMany.isPending}
                    onClick={() => void say(unbanMany.mutateAsync(toUnban))}
                  >
                    {t("actions.unbanSelected")}
                  </Button>
                )}
              </>
            }
          />
        )}
        <div className="text-muted-foreground flex items-center justify-between type-body">
          {/* A screen reader hears the new count or page where nothing under its cursor moved. */}
          <LiveRegion>
            {`${t("total", { count: data.total })} · ${t("pageOf", { page, count: totalPages })}`}
          </LiveRegion>
          <div className="flex gap-1">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => onPage(page - 1)}
            >
              {t("previous")}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => onPage(page + 1)}
            >
              {t("next")}
            </Button>
          </div>
        </div>
      </div>
    );
  }
}
