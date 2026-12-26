"use client";

import { may } from "@app/utils/permissions";
import { useMyRole } from "@/modules/organizations/hooks";
import { FullWindow } from "@/modules/screens/components/full-window";

/** MEM-15, for who may read the organization's bounds: a guest is told by the refusal's sentence alone. */
export function FullOrganization() {
  return <FullWindow mayRead={may("readBounds", useMyRole())} />;
}
