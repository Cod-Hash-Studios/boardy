"use client";

import { may } from "@app/utils/permissions";
import { ArchivesList } from "@/modules/archives/components/archives-list";
import { useMyRole } from "@/modules/organizations/hooks";

/** The archives, their deletion for good offered to the roles that may (ARC-04, ARC-05). */
export function ArchivesSection() {
  const role = useMyRole();
  return <ArchivesList canPurge={may("purgeArchived", role)} />;
}
