import type { UserProfileDTO } from "@app/types/modules/users/dto";
import { type QueryClient, queryOptions } from "@tanstack/react-query";
import type { ApiRequestOptions } from "../../api-client";
import { TTL } from "../../cache";
import { firstParam, pageParam, type UrlParam } from "../../params";
import { usersKeys } from "./keys";
import { getMe } from "./service";

/** Persisted on a phone, since every organization key waits on it. */
export function meQuery(options: ApiRequestOptions = {}) {
  return queryOptions({
    queryKey: usersKeys.profile(),
    queryFn: ({ signal }) => getMe({ ...options, signal }),
    staleTime: TTL.PRIVATE,
    meta: { persist: "account" },
  });
}

/** A function rather than `setQueryData` in the layout, so no route file names the key. */
export function seedMeProfile(queryClient: QueryClient, profile: UserProfileDTO): void {
  queryClient.setQueryData(usersKeys.profile(), profile);
}

/** Better Auth's admin plugin owns this list, so the fetcher is passed in. */

export const ADMIN_USERS_PAGE_SIZE = 20;

export type AdminUsersFilters = ReturnType<typeof adminUsersFilters>;

/** A leading `-` sorts descending. */
export const ADMIN_USER_SORTS = ["name", "-name", "createdAt", "-createdAt"] as const;
export type AdminUserSort = (typeof ADMIN_USER_SORTS)[number];
const DEFAULT_SORT: AdminUserSort = "-createdAt";

export function adminUsersFilters(
  overrides: { search?: string; page?: number; pageSize?: number; sort?: AdminUserSort } = {},
) {
  return {
    search: "",
    page: 1,
    pageSize: ADMIN_USERS_PAGE_SIZE,
    sort: DEFAULT_SORT,
    ...overrides,
  };
}

/** One reader for the server and the browser, so the prefetch lands on the key the table asks for. */
export function readAdminUsersParams(params: {
  search?: UrlParam;
  page?: UrlParam;
  sort?: UrlParam;
}) {
  const search = firstParam(params.search)?.trim();
  const page = pageParam(params.page);
  const sort = ADMIN_USER_SORTS.find(
    (offered) => offered === firstParam(params.sort) && offered !== DEFAULT_SORT,
  );
  return { ...(search ? { search } : {}), ...(page ? { page } : {}), ...(sort ? { sort } : {}) };
}

/** Declared once beside the key, so a prefetched page cannot be sorted differently from the one the hook reads. */
export function adminUsersRequest(filters: AdminUsersFilters) {
  return {
    limit: filters.pageSize,
    offset: (filters.page - 1) * filters.pageSize,
    sortBy: filters.sort.replace(/^-/, ""),
    sortDirection: filters.sort.startsWith("-") ? ("desc" as const) : ("asc" as const),
    ...(filters.search
      ? {
          searchValue: filters.search,
          searchField: "email" as const,
          searchOperator: "contains" as const,
        }
      : {}),
  };
}

export function adminUsersQuery<T>(filters: AdminUsersFilters, queryFn: () => Promise<T>) {
  return queryOptions({
    queryKey: usersKeys.list(filters),
    queryFn,
    staleTime: TTL.SHARED,
  });
}
