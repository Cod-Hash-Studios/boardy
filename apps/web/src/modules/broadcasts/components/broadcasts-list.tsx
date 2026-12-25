"use client";

import { useBroadcasts } from "@app/data/modules/broadcasts/hooks";
import type { BroadcastRowDTO } from "@app/types/modules/broadcasts/dto";
import { Megaphone } from "lucide-react";
import { useTranslations } from "next-intl";
import { type Column, DataTable } from "@/components/data-table/data-table";
import { Page } from "@/components/page";
import { PageHeader } from "@/components/page-header";
import { NothingToShow, QueryState } from "@/components/query-state";
import { ShowMore } from "@/components/show-more";
import { buttonVariants } from "@/components/ui/button";
import { useFormatter } from "@/hooks/use-formatter";
import { Link } from "@/i18n/navigation";
import { BroadcastStatusBadge, useTargetLabel } from "./broadcast-labels";

export function BroadcastsList() {
  const t = useTranslations("broadcasts");
  const format = useFormatter();
  const targetLabel = useTargetLabel();
  const broadcasts = useBroadcasts();
  const shown = broadcasts.data?.pages.flatMap((page) => page.items) ?? [];
  const newButton = (
    <Link href="/admin/notifications/new" className={buttonVariants()}>
      {t("new")}
    </Link>
  );
  const when = (at: string) =>
    format.dateTime(new Date(at), { dateStyle: "medium", timeStyle: "short" });

  const columns: [Column<BroadcastRowDTO>, ...Column<BroadcastRowDTO>[]] = [
    {
      id: "title",
      header: t("columns.title"),
      cell: (row) => (
        <Link
          href={{ pathname: "/admin/notifications/[id]", params: { id: row.id } }}
          className="font-medium hover:underline"
        >
          {row.title}
        </Link>
      ),
    },
    {
      id: "status",
      header: t("columns.status"),
      cell: (row) => <BroadcastStatusBadge status={row.status} />,
    },
    { id: "target", header: t("columns.target"), cell: (row) => targetLabel(row.target) },
    {
      id: "sendAt",
      header: t("columns.sendAt"),
      numeric: true,
      cell: (row) => (row.sendAt ? when(row.sendAt) : t("notScheduled")),
    },
  ];

  return (
    <Page width="wide">
      <PageHeader title={t("title")} description={t("subtitle")} actions={newButton} />
      <QueryState query={broadcasts} skeleton="h-64 w-full" error={t("loadError")}>
        {() =>
          shown.length === 0 ? (
            <NothingToShow
              icon={Megaphone}
              title={t("empty.title")}
              description={t("empty.description")}
              action={newButton}
            />
          ) : (
            <div className="flex flex-col gap-(--spacing-stack)">
              <DataTable
                id="admin-broadcasts"
                label={t("title")}
                rows={shown}
                rowKey={(row) => row.id}
                rowName={(row) => row.title}
                columns={columns}
              />
              <ShowMore
                query={broadcasts}
                status={t("shown", { count: shown.length })}
                className="self-center"
              />
            </div>
          )
        }
      </QueryState>
    </Page>
  );
}
