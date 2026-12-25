import { queryOptions } from "@tanstack/react-query";
import type { ApiRequestOptions } from "../../api-client";
import { TTL } from "../../cache";
import { projectKeys } from "./keys";
import { getProject, getProjectRules, listProjects } from "./service";

export function projectsQuery(organizationId: string, options: ApiRequestOptions = {}) {
  return queryOptions({
    queryKey: projectKeys.list(organizationId),
    queryFn: ({ signal }) => listProjects({ ...options, signal, organization: organizationId }),
    staleTime: TTL.SHARED,
  });
}

export function projectQuery(organizationId: string, id: string, options: ApiRequestOptions = {}) {
  return queryOptions({
    queryKey: projectKeys.detail(organizationId, id),
    queryFn: ({ signal }) => getProject(id, { ...options, signal, organization: organizationId }),
    staleTime: TTL.SHARED,
  });
}

export function projectRulesQuery(
  organizationId: string,
  id: string,
  options: ApiRequestOptions = {},
) {
  return queryOptions({
    queryKey: projectKeys.rules(organizationId, id),
    queryFn: ({ signal }) =>
      getProjectRules(id, { ...options, signal, organization: organizationId }),
    staleTime: TTL.SHARED,
  });
}
