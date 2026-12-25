"use client";

import type { ComponentProps } from "react";
import { ConnectorConsent } from "@/modules/agents/components/connector-consent";
import { OrganizationChoice } from "@/modules/organizations/components/organization-choice";

/** A connector agreed to in one organization, which a person of several chooses: its link opens no other. */
export function ConnectAgent(props: Omit<ComponentProps<typeof ConnectorConsent>, "within">) {
  return (
    <ConnectorConsent
      {...props}
      within={(form) => <OrganizationChoice>{form}</OrganizationChoice>}
    />
  );
}
