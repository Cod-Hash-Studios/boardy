"use client";

import { useRenameMe } from "@app/data/modules/users/hooks";
import { LIMITS } from "@app/types";
import type { UserProfileDTO } from "@app/types/modules/users/dto";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { z } from "zod";
import { Form, FormSubmit } from "@/components/form";
import { FormField } from "@/components/form-field";
import { RevisionConflict, useRowForm } from "@/components/row-form";
import { Input } from "@/components/ui/input";
import { useOutcome } from "@/hooks/use-outcome";
import { useValidationMessages } from "@/lib/validation";

type Values = { name: string };

/**
 * Saved through `PATCH /api/v1/me` under its revision.
 * Better Auth's `/update-user` refuses a name.
 */
export function AccountNameForm({ user }: { user: UserProfileDTO }) {
  const t = useTranslations("account");
  const say = useOutcome();
  const v = useValidationMessages();
  const schema = z.object({
    name: z
      .string()
      .trim()
      .min(LIMITS.personNameMin, v.tooShort(LIMITS.personNameMin))
      .max(LIMITS.personName, v.tooLong(LIMITS.personName)),
  });
  const rename = useRenameMe();

  const row = useRowForm({
    row: user,
    values: (user) => ({ name: user.name }),
    revisionOf: (user) => user.revision,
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
        description={t("nameHelp")}
        orientation="row"
      >
        {(field, props) => <Input {...field} {...props} autoComplete="name" />}
      </FormField>
      <FormSubmit className="self-end">{t("save")}</FormSubmit>
    </Form>
  );
}
