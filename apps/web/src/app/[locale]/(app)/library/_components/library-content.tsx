"use client";

import { may } from "@app/utils/permissions";
import { Library } from "@/modules/library/components/library";
import { useMyRole } from "@/modules/organizations/hooks";

/** The library, whose pictures go to the home of who may make something (STA-28). */
export function LibraryContent() {
  return <Library canStart={may("createProject", useMyRole())} />;
}
