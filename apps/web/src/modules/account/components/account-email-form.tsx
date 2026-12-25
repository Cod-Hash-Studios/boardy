"use client";

import type { UserProfileDTO } from "@app/types/modules/users/dto";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { z } from "zod";
import { Form, FormSubmit } from "@/components/form";
import { FormField } from "@/components/form-field";
import { useRowForm } from "@/components/row-form";
import { Input } from "@/components/ui/input";
import { useAppLocale } from "@/hooks/use-app-locale";
import { useOutcome } from "@/hooks/use-outcome";
import { getPathname } from "@/i18n/navigation";
import { useValidationMessages } from "@/lib/validation";
import { useChangeEmail } from "../hooks";

type Values = { email: string };

/** Only starts the two-step email change. The person finishes it through the emailed links. */
export function AccountEmailForm({ user }: { user: UserProfileDTO }) {
  const t = useTranslations("account");
  const locale = useAppLocale();
  const v = useValidationMessages();
  const schema = z.object({
    email: z
      // Trimmed before the format check, as the API does.
      // In Zod 4 a later transform runs after the check, hence the pipe.
      .string()
      .trim()
      .toLowerCase()
      .pipe(z.email(v.email)),
  });

  // Follows a change confirmed in another tab, unless the field is being edited.
  const { form, saved } = useRowForm({
    row: user,
    values: (user): Values => ({ email: user.email }),
    resolver: zodResolver(schema),
  });
  const say = useOutcome();
  const change = useChangeEmail();

  async function onSubmit(values: Values) {
    const callbackURL = `${window.location.origin}${getPathname({ href: "/settings/profile", locale })}?flash=emailChanged`;
    const requested = await say(
      change.mutateAsync({ newEmail: values.email.trim().toLowerCase(), callbackURL }),
      { done: t("emailChangeRequested", { email: user.email }), form, fields: { email: "email" } },
    );
    if (!requested) return;
    // Nothing changes until the link is followed, so the field goes back to the current address.
    saved(user);
  }

  return (
    <Form
      form={form}
      onSubmit={onSubmit}
      requireChange
      className="flex flex-col gap-(--spacing-form)"
    >
      <FormField
        control={form.control}
        name="email"
        label={t("email")}
        description={t("emailHint")}
        orientation="row"
      >
        {(field, props) => <Input {...field} {...props} type="email" autoComplete="email" />}
      </FormField>
      <FormSubmit variant="outline" className="self-end">
        {t("changeEmail")}
      </FormSubmit>
    </Form>
  );
}
