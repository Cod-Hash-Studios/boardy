import { useAddProjectRule } from "@app/data/modules/projects/hooks";
import { PROPOSAL_LIMITS } from "@app/types/modules/proposals/limits";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { z } from "zod";
import { Form, FormSubmit, useAppForm } from "@/components/form";
import { FormField } from "@/components/form-field";
import { Input } from "@/components/ui/input";
import { useOutcome } from "@/hooks/use-outcome";
import { useValidationMessages } from "@/lib/validation";

/** PRP-14, by hand: a rule added at the end of the project's. */
export function AddRule({ projectId }: { projectId: string }) {
  const t = useTranslations("proposals.journal");
  const decided = useTranslations("proposals.decide");
  const v = useValidationMessages();
  const add = useAddProjectRule();
  const say = useOutcome();
  const form = useAppForm<{ rule: string }>({
    resolver: zodResolver(
      z.object({
        rule: z
          .string()
          .trim()
          .min(1, v.required)
          .max(PROPOSAL_LIMITS.reason, v.tooLong(PROPOSAL_LIMITS.reason)),
      }),
    ),
    defaultValues: { rule: "" },
  });
  async function onSubmit({ rule }: { rule: string }) {
    const done = await say(add.mutateAsync({ id: projectId, rule }), {
      done: decided("ruled"),
      form,
    });
    if (done) form.reset();
  }
  return (
    <Form form={form} onSubmit={onSubmit} className="flex flex-col gap-3">
      <FormField control={form.control} name="rule" label={t("newRule")}>
        {(field, props) => <Input {...field} {...props} autoComplete="off" />}
      </FormField>
      <FormSubmit variant="secondary" className="self-start">
        {t("addRule")}
      </FormSubmit>
    </Form>
  );
}
