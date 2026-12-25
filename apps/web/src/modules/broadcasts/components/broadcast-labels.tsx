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
  const tl = useTranslations("common.locale");
  return (
    target: Pick<BroadcastTarget, "kind" | "organizationId" | "userId" | "segment" | "locales">,
  ) => {
    const subject =
      target.kind === "everyone"
        ? t("everyone")
        : target.kind === "organization"
          ? t("organization", { id: target.organizationId ?? t("gone") })
          : target.kind === "person"
            ? t("person", { id: target.userId ?? t("gone") })
            : t("segment", { segment: target.segment ?? "" });
    return target.locales.length > 0
      ? t("inLocales", { subject, locales: target.locales.map((locale) => tl(locale)).join(", ") })
      : subject;
  };
}
