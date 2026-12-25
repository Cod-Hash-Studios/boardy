import type { ProjectDTO, ProjectRulesDTO } from "@app/types/modules/projects/dto";
import type { CreateProjectInput, UpdateProjectInput } from "@app/types/modules/projects/inputs";
import { type ApiRequestOptions, call, type MadeIn, writeOptions } from "../../api-client";

export async function listProjects(options: MadeIn): Promise<ProjectDTO[]> {
  const { data } = await call("GET /api/v1/projects", {}, options);
  return data;
}

export async function getProject(id: string, options: MadeIn): Promise<ProjectDTO> {
  const { data } = await call("GET /api/v1/projects/{id}", { params: { id } }, options);
  return data;
}

export async function createProject(
  input: CreateProjectInput,
  options: MadeIn,
): Promise<ProjectDTO> {
  const { data } = await call("POST /api/v1/projects", { body: input }, options);
  return data;
}

export async function updateProject(
  id: string,
  input: UpdateProjectInput,
  { revision, organization }: { revision: number; organization: string | null },
  options: ApiRequestOptions = {},
): Promise<ProjectDTO> {
  const { data } = await call(
    "PATCH /api/v1/projects/{id}",
    { params: { id }, body: input },
    writeOptions({ revision, organization }, options),
  );
  return data;
}

export async function archiveProject(id: string, options: MadeIn): Promise<void> {
  await call("DELETE /api/v1/projects/{id}", { params: { id } }, options);
}

export async function getProjectRules(id: string, options: MadeIn): Promise<ProjectRulesDTO> {
  const { data } = await call("GET /api/v1/projects/{id}/rules", { params: { id } }, options);
  return data;
}

/** A line added at the end of a project's rules; the very text when one of them says it already. */
export function withRule(text: string, rule: string): string {
  const line = `- ${rule.replace(/\s+/g, " ").trim()}`;
  const lines = text.trimEnd();
  if (lines.split("\n").includes(line)) return text;
  return `${lines}${lines ? "\n" : ""}${line}\n`;
}

/** PRP-14: a rule added to `rules.md`, against the text as it was just read. */
export async function addProjectRule(
  id: string,
  rule: string,
  { idempotencyKey, organization }: { idempotencyKey: string; organization: string | null },
): Promise<ProjectRulesDTO> {
  const held = await getProjectRules(id, { organization });
  const text = withRule(held.text, rule);
  if (text === held.text) return held;
  const { data } = await call(
    "PUT /api/v1/projects/{id}/rules",
    { params: { id }, body: { text, base: held.sha256 } },
    writeOptions({ idempotencyKey, organization }, {}),
  );
  return data;
}
