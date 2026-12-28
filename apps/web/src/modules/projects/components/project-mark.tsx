"use client";

import { useProjects } from "@app/data/modules/projects/hooks";
import { ProjectLogo } from "./project-logo";

/** A project's logo by its id, small, from the list the sidebar holds. */
export function ProjectMark({ id }: { id: string }) {
  const project = useProjects().data?.find((one) => one.id === id);
  if (!project) return null;
  return <ProjectLogo logo={project.logo} name={project.name} className="size-6 shrink-0" />;
}
