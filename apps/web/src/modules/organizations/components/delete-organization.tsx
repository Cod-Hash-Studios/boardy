"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { z } from "zod";
import { Form, FormSubmit, useAppForm } from "@/components/form";
import { FormField } from "@/components/form-field";
import { ResponsiveDialog } from "@/components/responsive-dialog";
import { useLeaveShownOrganization } from "@/components/shown-organization";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useOutcome } from "@/hooks/use-outcome";
import { useDeleteOrganization } from "../hooks";

type Values = { name: string };

/**
 * The owner's deletion, behind the organization's name typed in full. A person may delete their last
 * one and hold none (decision 0027).
 */
export function DeleteOrganization({ name }: { name: string }) {
  const t = useTranslations("organizations.delete");
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="destructive" className="self-start" onClick={() => setOpen(true)}>
        {t("open")}
      </Button>
      <ResponsiveDialog
        open={open}
        onOpenChange={setOpen}
        title={t("title", { name })}
        description={t("warning")}
      >
        <DeleteOrganizationForm name={name} onDeleted={() => setOpen(false)} />
      </ResponsiveDialog>
    </>
  );
}

export function DeleteOrganizationForm({
  name,
  onDeleted,
}: {
  name: string;
  onDeleted?: () => void;
}) {
  const t = useTranslations("organizations.delete");
  const leaveShown = useLeaveShownOrganization();
  const remove = useDeleteOrganization();
  const say = useOutcome();
  const schema = z.object({
    name: z.string().refine((typed) => typed.trim() === name, t("mismatch")),
  });
  const form = useAppForm<Values>({ resolver: zodResolver(schema), defaultValues: { name: "" } });

  async function onSubmit() {
    const deleted = await say(remove.mutateAsync(), { done: t("deleted", { name }), form });
    if (!deleted) return;
    onDeleted?.();
    leaveShown();
  }

  return (
    // A confirmation, nothing worth keeping: closing it asks nothing.
    <Form
      form={form}
      onSubmit={onSubmit}
      guard={false}
      className="flex flex-col gap-(--spacing-form)"
    >
      <FormField control={form.control} name="name" label={t("confirmLabel", { name })}>
        {(field, props) => <Input {...field} {...props} autoComplete="off" spellCheck={false} />}
      </FormField>
      <FormSubmit variant="destructive" className="self-end">
        {t("submit")}
      </FormSubmit>
    </Form>
  );
}
