"use client";

import { RecentBoards } from "@/modules/boards/components/recent-boards";
import { ProjectMark } from "@/modules/projects/components/project-mark";

/** The recent boards, each folder under the mark `projects` draws of it. */
export function Recents() {
  return <RecentBoards markOf={(projectId) => <ProjectMark id={projectId} />} />;
}
