"use client";

import type { CreateProjectInput, UpdateProjectInput } from "@app/types/modules/projects/inputs";
import { staleAfterWrite } from "../../hooks/keys";
import { useRead } from "../../hooks/read";
import { useModuleWrite } from "../../hooks/write";
import { useOrganizationId } from "../users/hooks";
import { projectKeys } from "./keys";
import { projectQuery, projectRulesQuery, projectsQuery } from "./queries";
import { addProjectRule, archiveProject, createProject, updateProject } from "./service";

export function useProjects() {
  const organizationId = useOrganizationId();
  return useRead({ ...projectsQuery(organizationId ?? ""), enabled: !!organizationId });
}

export function useProject(id: string) {
  const organizationId = useOrganizationId();
  return useRead({ ...projectQuery(organizationId ?? "", id), enabled: !!organizationId });
}

export function useProjectRules(id: string) {
  const organizationId = useOrganizationId();
  return useRead({ ...projectRulesQuery(organizationId ?? "", id), enabled: !!organizationId });
}

export function useCreateProject() {
  return useModuleWrite({
    mutationFn: (input: CreateProjectInput, { organization }) =>
      createProject(input, { organization }),
    stale: () => staleAfterWrite(projectKeys.all),
  });
}

export function useUpdateProject() {
  return useModuleWrite({
    mutationFn: (
      { id, input, revision }: { id: string; input: UpdateProjectInput; revision: number },
      { organization },
    ) => updateProject(id, input, { revision, organization }),
    stale: () => staleAfterWrite(projectKeys.all),
  });
}

export function useArchiveProject() {
  return useModuleWrite({
    mutationFn: (id: string, { organization }) => archiveProject(id, { organization }),
    stale: () => staleAfterWrite(projectKeys.all),
  });
}

export function useAddProjectRule() {
  return useModuleWrite({
    mutationFn: ({ id, rule }: { id: string; rule: string }, { key, organization }) =>
      addProjectRule(id, rule, { idempotencyKey: key(), organization }),
    stale: () => staleAfterWrite(projectKeys.all),
  });
}
