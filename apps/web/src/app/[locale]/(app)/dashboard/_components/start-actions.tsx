"use client";

import { may } from "@app/utils/permissions";
import type { ComponentType } from "react";
import { useMyRole } from "@/modules/organizations/hooks";
import { FirstProject } from "@/modules/projects/components/first-project";

/** PRJ-01: the first project, made from its name, for who may make one (PRJ-06). */
function FirstProjectStart() {
  return <FirstProject canCreate={may("createProject", useMyRole())} />;
}

/** One line per module. Its own file, so no other page's bundle carries the modules' forms. */
export const START_ACTIONS: readonly { id: string; Action: ComponentType }[] = [
  { id: "project", Action: FirstProjectStart },
];
