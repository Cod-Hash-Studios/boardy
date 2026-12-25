"use client";

import { useMe, useOrganizationId } from "@app/data/modules/users/hooks";
import { isPlatformAdmin } from "@app/utils/roles";
import { useEffect } from "react";
import { useOncePer } from "@/hooks/use-once-per";
import { countViewsOf, group, holdViews, identify } from "@/lib/analytics/door";
import { currentSession } from "@/lib/auth/client";

/** Better Auth's admin plugin names the operator acting as the person. */
function impersonating(session: unknown): boolean {
  if (typeof session !== "object" || session === null || !("session" in session)) return false;
  const inner = session.session;
  return typeof inner === "object" && inner !== null && "impersonatedBy" in inner
    ? Boolean(inner.impersonatedBy)
    : false;
}

/**
 * Identifies the person by internal user id and groups them by organization, once consent started the SDK.
 * The statistics leave out a platform admin's views and an impersonating operator's.
 */
export function AnalyticsIdentity() {
  const { data: me } = useMe();
  const userId = me?.id;
  const organizationId = useOrganizationId();
  const admin = me ? isPlatformAdmin(me.role) : false;
  useEffect(() => {
    if (userId) identify(userId);
    if (organizationId) group(organizationId);
  }, [userId, organizationId]);
  // Runs before `AnalyticsConsent`'s effect by tree order, so the first view waits for the profile.
  useEffect(holdViews, []);
  // Read once for each viewer, though `<StrictMode>` runs an effect twice.
  useOncePer(userId ? `${userId}:${admin}` : null, (viewer) => {
    if (!viewer) return;
    void currentSession().then(({ data }) =>
      countViewsOf({ admin, impersonated: impersonating(data) }),
    );
  });
  return null;
}
