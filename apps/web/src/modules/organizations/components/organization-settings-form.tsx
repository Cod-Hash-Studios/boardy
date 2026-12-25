"use client";

import {
  useOrganizationSettings,
  useRenameOrganization,
} from "@app/data/modules/organizations/hooks";
import { LIMITS } from "@app/types";
import type { OrganizationDTO } from "@app/types/modules/organizations/dto";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { z } from "zod";
import { Form, FormSubmit } from "@/components/form";
import { FormField } from "@/components/form-field";
import { QueryState } from "@/components/query-state";
import { RevisionConflict, useRowForm } from "@/components/row-form";
import { SettingsSkeleton } from "@/components/skeletons";
import { Input } from "@/components/ui/input";
import { useOutcome } from "@/hooks/use-outcome";
import { useValidationMessages } from "@/lib/validation";
import { OrganizationLogo } from "./organization-logo";

type Values = { name: string };

/** Read from our API with its revision, so a rename by another admin meanwhile is refused (412). */
export function OrganizationSettings({ canManage }: { canManage: boolean }) {
  const t = useTranslations("organizations");
  const settings = useOrganizationSettings();
  return (
    <QueryState query={settings} skeleton={<SettingsSkeleton rows={2} />} error={t("loadError")}>
      {(loaded) => (
        <div className="flex flex-col gap-(--spacing-form)">
          <OrganizationLogo organization={loaded} canManage={canManage} />
          <OrganizationSettingsForm organization={loaded} canManage={canManage} />
        </div>
      )}
    </QueryState>
  );
}

export function OrganizationSettingsForm({
  organization,
  canManage,
}: {
  organization: OrganizationDTO;
  canManage: boolean;
}) {
  const t = useTranslations("organizations.settings");
  const say = useOutcome();
  const v = useValidationMessages();
  const schema = z.object({
    name: z
      .string()
      .trim()
      .min(LIMITS.organizationNameMin, v.tooShort(LIMITS.organizationNameMin))
      .max(LIMITS.organizationName, v.tooLong(LIMITS.organizationName)),
  });
  const rename = useRenameOrganization();

  const row = useRowForm({
    row: organization,
    values: (organization) => ({ name: organization.name }),
    revisionOf: (organization) => organization.revision,
    resolver: zodResolver(schema),
  });
  const { form } = row;

  async function onSubmit(values: Values) {
    const saved = await say(rename.mutateAsync({ name: values.name, revision: row.revision }), {
      done: t("saved"),
      form,
    });
    if (saved) row.saved(saved.value);
  }

  return (
    <Form
      form={form}
      onSubmit={onSubmit}
      requireChange
      className="flex flex-col gap-(--spacing-form)"
    >
      <RevisionConflict rowForm={row} />
      <FormField
        control={form.control}
        name="name"
        label={t("name")}
        description={t("description", { slug: organization.slug })}
        orientation="row"
      >
        {(field, props) => <Input {...field} {...props} disabled={!canManage} />}
      </FormField>
      {canManage && <FormSubmit className="self-end">{t("save")}</FormSubmit>}
    </Form>
  );
}
