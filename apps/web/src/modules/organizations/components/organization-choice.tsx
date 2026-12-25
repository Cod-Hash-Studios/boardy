"use client";

import { useOrganizationId } from "@app/data/modules/users/hooks";
import { useTranslations } from "next-intl";
import { type ReactNode, useId, useState } from "react";
import { QueryState } from "@/components/query-state";
import { InOrganization } from "@/components/shown-organization";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useOrganizations } from "../hooks";

/**
 * Says which organization a page out of the app acts in, for a person of several to choose: the one
 * their session holds first. What it holds is drawn anew in the one chosen, so nothing picked in one
 * is sent for another. A person of one is asked nothing.
 */
export function OrganizationChoice({ children }: { children: ReactNode }) {
  const t = useTranslations("organizations");
  const id = useId();
  const [chosen, setChosen] = useState(useOrganizationId());
  return (
    <QueryState query={useOrganizations()} skeleton="h-48 w-full" error={t("switcher.loadError")}>
      {(organizations) => {
        const active = organizations.find((organization) => organization.id === chosen);
        if (!active || organizations.length === 1) return children;
        return (
          <div className="flex flex-col gap-(--spacing-form)">
            <Field>
              <FieldLabel htmlFor={id}>{t("choice.label")}</FieldLabel>
              <Select value={active.id} onValueChange={setChosen}>
                <SelectTrigger id={id} aria-describedby={`${id}-note`} className="w-full">
                  <SelectValue>{active.name}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {organizations.map((organization) => (
                    <SelectItem key={organization.id} value={organization.id}>
                      {organization.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldDescription id={`${id}-note`}>{t("choice.description")}</FieldDescription>
            </Field>
            <InOrganization id={active.id}>{children}</InOrganization>
          </div>
        );
      }}
    </QueryState>
  );
}
