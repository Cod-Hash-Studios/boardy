"use client";

import { useOrganizationId } from "@app/data/modules/users/hooks";
import { useEffect, useEffectEvent } from "react";
import { offerHosted } from "@/lib/local-agents";

/** Where this server hosts agents: gives the page the person's own. In the desktop app, theirs are on the machine. */
export function HostedAgents() {
  const organizationId = useOrganizationId();
  const shown = useEffectEvent(() => organizationId);
  useEffect(() => {
    if (/\bElectron\//.test(navigator.userAgent)) return;
    let left = false;
    void import("@/lib/hosted-agents").then(
      ({ hostedBridge }) => {
        if (!left) offerHosted(hostedBridge(() => shown()));
      },
      // Not loaded, the page stays as it is where none is hosted.
      () => {},
    );
    return () => {
      left = true;
      offerHosted(null);
    };
  }, []);
  return null;
}
