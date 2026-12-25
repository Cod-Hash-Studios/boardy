"use client";

import { type AdminUserSort, readAdminUsersParams } from "@app/data/modules/users/queries";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useId, useState } from "react";
import { Page } from "@/components/page";
import { PageHeader } from "@/components/page-header";
import { SearchField } from "@/components/search-field";
import { Label } from "@/components/ui/label";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useRouter } from "@/i18n/navigation";
import { queryOf } from "@/lib/address";
import { UsersTable } from "./users-table";

/**
 * The user list and its search, page and order, all kept in the URL.
 * The box is local state and reaches the URL debounced, because the endpoint is rate-limited.
 * A new term resets the page in the same navigation, so the old page never meets the new term.
 */
export function AdminUsersContent() {
  const t = useTranslations("users");
  const router = useRouter();
  const searchParams = useSearchParams();
  const params = readAdminUsersParams({
    search: searchParams.get("search"),
    page: searchParams.get("page"),
    sort: searchParams.get("sort"),
  });
  const sort = params.sort;
  const current = params.search ?? "";
  const [term, setTerm] = useState(current);
  const searchId = useId();
  const settled = useDebouncedValue(term.trim());

  // `push` for a page, so the back button undoes paging. `replace` for the search.
  function go(
    next: { search: string; page: number; sort?: AdminUserSort },
    navigate: "replace" | "push",
  ) {
    const query = queryOf({
      search: next.search || undefined,
      page: next.page > 1 ? String(next.page) : undefined,
      sort: next.sort,
    });
    router[navigate]({ pathname: "/admin/users", query }, { scroll: false });
  }

  // Runs when the typed term settles, not when the URL catches up with it.
  const searchFor = useEffectEvent((settled: string) => {
    if (settled !== current) go({ search: settled, page: 1, sort }, "replace");
  });
  useEffect(() => searchFor(settled), [settled]);

  // The box follows a URL changed from elsewhere, such as the back button, not the typing.
  const follow = useEffectEvent((current: string) => {
    if (current !== settled) setTerm(current);
  });
  useEffect(() => follow(current), [current]);

  return (
    <Page width="wide">
      <PageHeader title={t("title")} />
      <div className="flex flex-col gap-(--spacing-stack)">
        {/* At the head of the list, its magnifier
            in the field; its label stays visible beside it, since a
            placeholder disappears once the person types. */}
        <div className="flex flex-wrap items-center gap-(--spacing-stack)">
          <Label htmlFor={searchId}>{t("searchLabel")}</Label>
          <SearchField
            id={searchId}
            label={t("searchLabel")}
            value={term}
            onSearch={setTerm}
            placeholder={t("searchPlaceholder")}
            className="w-64"
          />
        </div>
        <UsersTable
          search={current}
          page={params.page ?? 1}
          sort={sort}
          onPage={(page) => go({ search: current, page, sort }, "push")}
          onSort={(next) => go({ search: current, page: 1, sort: next }, "replace")}
        />
      </div>
    </Page>
  );
}
