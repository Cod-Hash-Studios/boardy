"use client";

import type { BroadcastTarget } from "@app/types/modules/broadcasts/dto";
import type { BroadcastStatus } from "@app/types/modules/broadcasts/enums";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import type { Status } from "@/components/ui/status";

const TONE: Record<BroadcastStatus, Status | "secondary"> = {
  draft: "info",
  scheduled: "warning",
  sending: "warning",
  sent: "success",
  cancelled: "secondary",
};

export function BroadcastStatusBadge({ status }: { status: BroadcastStatus }) {
  const t = useTranslations("broadcasts.status");
  return <Badge variant={TONE[status]}>{t(status)}</Badge>;
}

export function useTargetLabel() {
  const t = useTranslations("broadcasts.target");
  return (target: Pick<BroadcastTarget, "kind" | "organizationId" | "userId" | "segment">) => {
    if (target.kind === "everyone") return t("everyone");
    if (target.kind === "organization")
      return t("organization", { id: target.organizationId ?? t("gone") });
    if (target.kind === "person") return t("person", { id: target.userId ?? t("gone") });
    return t("segment", { segment: target.segment ?? "" });
  };
}
