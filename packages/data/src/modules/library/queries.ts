import { queryOptions } from "@tanstack/react-query";
import type { ApiRequestOptions } from "../../api-client";
import { TTL } from "../../cache";
import { type LibrarySought, libraryKeys } from "./keys";
import { readReference, searchLibrary } from "./service";

/** Every reference, the nearest to these words first: it changes with a release alone. */
export function libraryQuery(
  organizationId: string,
  sought: LibrarySought,
  options: ApiRequestOptions = {},
) {
  return queryOptions({
    queryKey: libraryKeys.search(organizationId, sought),
    queryFn: ({ signal }) =>
      searchLibrary(sought, { ...options, signal, organization: organizationId }),
    staleTime: TTL.REF,
  });
}

/** LIB-06: one, with how it is made. */
export function referenceQuery(
  organizationId: string,
  id: string,
  options: ApiRequestOptions = {},
) {
  return queryOptions({
    queryKey: libraryKeys.one(organizationId, id),
    queryFn: ({ signal }) =>
      readReference(id, { ...options, signal, organization: organizationId }),
    staleTime: TTL.REF,
  });
}
