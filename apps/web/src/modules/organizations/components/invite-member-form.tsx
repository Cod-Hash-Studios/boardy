"use client";

import { MEMBER_INVITATION_ROLES } from "@app/types/modules/auth/enums";
import { zodResolver } from "@hookform/resolvers/zod";
import { UserPlus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { z } from "zod";
import { Form, FormSubmit, useAppForm } from "@/components/form";
import { FormField } from "@/components/form-field";
import { ResponsiveDialog } from "@/components/responsive-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useOutcome } from "@/hooks/use-outcome";
import { useValidationMessages } from "@/lib/validation";
import { useInviteMember } from "../hooks";

type Values = { email: string; role: (typeof MEMBER_INVITATION_ROLES)[number] };

/** The members card's action: the invitation's form in a dialog, a sheet on a phone. */
export function InviteMember() {
  const t = useTranslations("organizations.invite");
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        <UserPlus aria-hidden="true" />
        {t("submit")}
      </Button>
      <ResponsiveDialog open={open} onOpenChange={setOpen} title={t("title")}>
        <InviteMemberForm onSent={() => setOpen(false)} />
      </ResponsiveDialog>
    </>
  );
}

export function InviteMemberForm({ onSent }: { onSent?: () => void }) {
  const v = useValidationMessages();
  const schema = z.object({
    email: z
      // Trimmed before the format check, as the API does.
      // In Zod 4 a later transform runs after the check, hence the pipe.
      .string()
      .trim()
      .toLowerCase()
      .pipe(z.email(v.email)),
    role: z.enum(MEMBER_INVITATION_ROLES),
  });
  const t = useTranslations("organizations.invite");
  const tRoles = useTranslations("organizations.roles");
  const invite = useInviteMember();

  const form = useAppForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { email: "", role: "editor" },
  });
  const say = useOutcome();

  async function onSubmit(values: Values) {
    const sent = await say(invite.mutateAsync({ email: values.email, role: values.role }), {
      done: t("sent", { email: values.email }),
      form,
      fields: { email: "email" },
    });
    if (!sent) return;
    form.reset();
    onSent?.();
  }

  return (
    <Form form={form} onSubmit={onSubmit} className="flex flex-col gap-(--spacing-form)">
      <FormField control={form.control} name="email" label={t("emailLabel")}>
        {(field, props) => (
          <Input {...field} {...props} type="email" placeholder={t("emailPlaceholder")} />
        )}
      </FormField>
      <FormField control={form.control} name="role" label={t("roleLabel")}>
        {(field, props) => (
          <Select value={field.value} onValueChange={field.onChange}>
            <SelectTrigger {...props} className="w-full">
              <SelectValue>{tRoles(field.value)}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {MEMBER_INVITATION_ROLES.map((role) => (
                <SelectItem key={role} value={role}>
                  {tRoles(role)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </FormField>
      <FormSubmit className="self-end">{t("submit")}</FormSubmit>
    </Form>
  );
}
