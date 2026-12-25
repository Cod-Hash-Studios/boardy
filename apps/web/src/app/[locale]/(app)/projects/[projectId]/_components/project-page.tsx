"use client";

import dynamic from "next/dynamic";
import {
  BoardsSearch,
  NewBoardButton,
  ProjectBoards,
  ProjectBoardsScope,
} from "@/modules/boards/components/project-boards";
import { useActiveOrganization, useMyRole } from "@/modules/organizations/hooks";
import { ProjectHome } from "@/modules/projects/components/project-home";

/** `access`' share sheet, loaded as it first opens. */
const ShareDialog = dynamic(
  () => import("@/modules/access/components/share-dialog").then((m) => m.ShareDialog),
  { ssr: false },
);

/** The project's home, with `boards`' grid, `access`' share sheet and the caller's role it reads by. */
export function ProjectPage({ projectId }: { projectId: string }) {
  const role = useMyRole();
  const organization = useActiveOrganization();
  return (
    <ProjectHome
      projectId={projectId}
      memberRole={role}
      share={(sheet) => <ShareDialog {...sheet} organizationName={organization.data?.name ?? ""} />}
      boards={(project) => ({
        scope: (page) => (
          <ProjectBoardsScope projectId={project.id} canCreate={project.canEdit}>
            {page}
          </ProjectBoardsScope>
        ),
        search: <BoardsSearch />,
        create: <NewBoardButton />,
        grid: <ProjectBoards />,
      })}
    />
  );
}
