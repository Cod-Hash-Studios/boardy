"use client";

import { useBroadcast } from "@app/data/modules/broadcasts/hooks";
import { DEFAULT_LOCALE } from "@app/types";
import { useTranslations } from "next-intl";
import { Page } from "@/components/page";
import { PageHeader } from "@/components/page-header";
import { QueryState } from "@/components/query-state";
import { useErrorMessage } from "@/hooks/use-error-message";
import { BroadcastComposer } from "./broadcast-composer";

export function NewBroadcast() {
  const t = useTranslations("broadcasts");
  return (
    <Page>
      <PageHeader
        parents={[{ label: t("title"), href: "/admin/notifications" }]}
        title={t("newTitle")}
      />
      <BroadcastComposer />
    </Page>
  );
}

export function EditBroadcast({ id }: { id: string }) {
  const t = useTranslations("broadcasts");
  const errorMessage = useErrorMessage("broadcasts.errors");
  const query = useBroadcast(id);
  const title = query.data?.copy[DEFAULT_LOCALE]?.title;
  return (
    <Page>
      <PageHeader
        parents={[
          { label: t("title"), href: "/admin/notifications" },
          ...(title
            ? [
                {
                  label: title,
                  href: { pathname: "/admin/notifications/[id]" as const, params: { id } },
                },
              ]
            : []),
        ]}
        title={t("editTitle")}
      />
      <QueryState query={query} skeleton="h-96 w-full" error={errorMessage}>
        {(broadcast) =>
          broadcast.status === "draft" || broadcast.status === "scheduled" ? (
            <BroadcastComposer broadcast={broadcast} />
          ) : (
            <p className="type-body">{t("locked")}</p>
          )
        }
      </QueryState>
    </Page>
  );
}
