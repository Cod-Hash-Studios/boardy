"use client";

import {
  DEFAULT_ROLE,
  MEMBER_ROLES,
  type MemberRole,
  type OrganizationRole,
} from "@app/types/modules/auth/enums";
import { organizationRoleOf } from "@app/utils/roles";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { z } from "zod";
import { Form, FormSubmit, useAppForm } from "@/components/form";
import { FormField, labelIdOf } from "@/components/form-field";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useOutcome } from "@/hooks/use-outcome";
import { type OrganizationMember, useUpdateMemberRole } from "../hooks";

/** The roles this person may grant, one chosen; saved on its submit, said once it is. */
export function MemberRoleForm({
  member,
  roles,
  onSaved,
}: {
  member: OrganizationMember;
  roles: readonly OrganizationRole[];
  onSaved: () => void;
}) {
  const t = useTranslations("organizations.members");
  const tRoles = useTranslations("organizations.roles");
  const updateRole = useUpdateMemberRole();
  const say = useOutcome();
  const current = organizationRoleOf(member.role);
  const form = useAppForm<{ role: MemberRole }>({
    resolver: zodResolver(z.object({ role: z.enum(MEMBER_ROLES) })),
    defaultValues: { role: current === "unknown" || current === "guest" ? DEFAULT_ROLE : current },
  });

  async function onSubmit({ role }: { role: MemberRole }) {
    const saved = await say(updateRole.mutateAsync({ memberId: member.id, role }), {
      done: t("roleChanged"),
      form,
    });
    if (saved) onSaved();
  }

  return (
    <Form
      form={form}
      onSubmit={onSubmit}
      requireChange
      className="flex flex-col gap-(--spacing-form)"
    >
      <FormField control={form.control} name="role" label={t("columns.role")}>
        {(field, { ref, ...props }) => (
          <RadioGroup
            {...props}
            ref={ref}
            aria-labelledby={labelIdOf(props.id)}
            value={field.value}
            onValueChange={field.onChange}
          >
            {roles.map((role) => (
              <Label key={role} className="gap-(--spacing-field)">
                <RadioGroupItem value={role} />
                {tRoles(role)}
              </Label>
            ))}
          </RadioGroup>
        )}
      </FormField>
      <FormSubmit className="self-end">{t("save")}</FormSubmit>
    </Form>
  );
}
