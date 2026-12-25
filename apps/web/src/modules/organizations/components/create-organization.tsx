"use client";

import { LIMITS } from "@app/types";
import { zodResolver } from "@hookform/resolvers/zod";
import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { z } from "zod";
import { Form, FormSubmit, useAppForm } from "@/components/form";
import { FormField } from "@/components/form-field";
import { ResponsiveDialog } from "@/components/responsive-dialog";
import { useShowOrganization } from "@/components/shown-organization";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useOutcome } from "@/hooks/use-outcome";
import { useValidationMessages } from "@/lib/validation";
import { useCreateOrganization } from "../hooks";
import { slugify } from "../slug";

type Values = { name: string };

/** Another organization, shown at once: a team product keeps creating them here. */
export function CreateOrganization() {
  const t = useTranslations("organizations.create");
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        <Plus aria-hidden="true" />
        {t("open")}
      </Button>
      <CreateOrganizationDialog open={open} onOpenChange={setOpen} />
    </>
  );
}

export function CreateOrganizationDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("organizations.create");
  return (
    <ResponsiveDialog open={open} onOpenChange={onOpenChange} title={t("title")}>
      <CreateOrganizationForm onCreated={() => onOpenChange(false)} />
    </ResponsiveDialog>
  );
}

export function CreateOrganizationForm({ onCreated }: { onCreated?: () => void }) {
  const t = useTranslations("organizations.create");
  const v = useValidationMessages();
  const show = useShowOrganization();
  const create = useCreateOrganization();
  const say = useOutcome();
  const schema = z.object({
    name: z
      .string()
      .trim()
      .min(LIMITS.organizationNameMin, v.tooShort(LIMITS.organizationNameMin))
      .max(LIMITS.organizationName, v.tooLong(LIMITS.organizationName)),
  });
  const form = useAppForm<Values>({ resolver: zodResolver(schema), defaultValues: { name: "" } });

  async function onSubmit({ name }: Values) {
    // `slugify` adds a random suffix: two organizations can share a name, never a slug.
    const created = await say(create.mutateAsync({ name, slug: slugify(name) }), {
      done: t("created", { name }),
      form,
    });
    if (!created) return;
    onCreated?.();
    show(created.value.id);
  }

  return (
    <Form form={form} onSubmit={onSubmit} className="flex flex-col gap-(--spacing-form)">
      <FormField control={form.control} name="name" label={t("name")}>
        {(field, props) => <Input {...field} {...props} autoComplete="organization" />}
      </FormField>
      <FormSubmit className="self-end">{t("submit")}</FormSubmit>
    </Form>
  );
}
