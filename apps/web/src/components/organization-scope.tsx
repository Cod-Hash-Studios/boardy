"use client";

import { markOrganizationStale } from "@app/data/hooks/tenant";
import { organizationsKeys } from "@app/data/modules/organizations/keys";
import { useRealtime } from "@app/data/modules/realtime/hooks";
import { useOrganizationId } from "@app/data/modules/users/hooks";
import { usersKeys } from "@app/data/modules/users/keys";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useEffect, useLayoutEffect, useRef } from "react";
import { useLeaveShownOrganization } from "@/components/shown-organization";
import { toast } from "@/components/ui/toast";
import { setOrganizationGoneHandler, setShownOrganization } from "@/lib/api/client";

/**
 * Ties the API client to the organization the page shows, and follows its realtime changes.
 * Moving to another organization marks the previous one's cache stale: no stream follows it any more.
 * When the API answers that the person is no longer in it, removed or the organization deleted, a
 * toast says so and the page goes to the home of one they are in.
 */
export function OrganizationScope() {
  const organizationId = useOrganizationId();
  const queryClient = useQueryClient();
  const leave = useLeaveShownOrganization();
  const t = useTranslations("common");
  useRealtime(organizationId);

  // A layout effect, so it is set before any query's first request, which starts in a passive effect.
  useLayoutEffect(() => {
    setShownOrganization(organizationId);
    return () => setShownOrganization(null);
  }, [organizationId]);

  const previous = useRef(organizationId);
  useEffect(() => {
    if (previous.current && previous.current !== organizationId) {
      markOrganizationStale(queryClient, previous.current);
    }
    previous.current = organizationId;
  }, [organizationId, queryClient]);

  useEffect(() => {
    setOrganizationGoneHandler(() => {
      void queryClient.invalidateQueries({ queryKey: usersKeys.profile() });
      void queryClient.invalidateQueries({ queryKey: organizationsKeys.list() });
      toast.info(t("errors.NO_ACTIVE_ORGANIZATION"));
      leave();
    });
    return () => setOrganizationGoneHandler(null);
  }, [queryClient, leave, t]);

  return null;
}
