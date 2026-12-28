"use client";

import { useCreateProject } from "@app/data/modules/projects/hooks";
import { PROJECT_LIMITS } from "@app/types/modules/projects/limits";
import { zodResolver } from "@hookform/resolvers/zod";
import { FolderPlus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { z } from "zod";
import { Form, FormSubmit, useAppForm } from "@/components/form";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { useOutcome } from "@/hooks/use-outcome";
import { useRouter } from "@/i18n/navigation";
import { useValidationMessages } from "@/lib/validation";
import { FIRST_COLOR } from "../first-color";

/**
 * PRJ-01: an organization with no project. The home asks one thing, what to make: an empty folder
 * waits behind a word, then a name and Enter, the project opening at once. A person who may make no
 * project reads that one will show here (PRJ-06).
 */
export function FirstProject({ canCreate }: { canCreate: boolean }) {
  const t = useTranslations("projects");
  const [isNaming, setNaming] = useState(false);
  if (canCreate && !isNaming)
    return (
      <Button
        variant="ghost"
        className="self-center rounded-full text-muted-foreground"
        onClick={() => setNaming(true)}
      >
        {t("first.open")}
      </Button>
    );
  if (canCreate)
    return (
      <section
        aria-labelledby="first-project"
        className="mx-auto flex w-full max-w-md flex-col gap-3"
      >
        <h2 id="first-project" className="text-center text-muted-foreground type-body">
          {t("first.title")}
        </h2>
        <FirstProjectForm />
      </section>
    );
  return (
    <Empty className="min-h-96">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <FolderPlus />
        </EmptyMedia>
        <EmptyTitle>
          <h2 id="first-project">{t("empty.title")}</h2>
        </EmptyTitle>
        <EmptyDescription>{t("first.waiting")}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

function FirstProjectForm() {
  const t = useTranslations("projects");
  const v = useValidationMessages();
  const router = useRouter();
  const create = useCreateProject();
  const say = useOutcome();
  const schema = z.object({
    name: z
      .string()
      .trim()
      .min(PROJECT_LIMITS.nameMin, v.tooShort(PROJECT_LIMITS.nameMin))
      .max(PROJECT_LIMITS.name, v.tooLong(PROJECT_LIMITS.name)),
  });
  const form = useAppForm<{ name: string }>({
    resolver: zodResolver(schema),
    defaultValues: { name: "" },
  });

  async function onSubmit({ name }: { name: string }) {
    // Its logo is its first letter on the first colour, changed later from its settings (PRJ-03).
    const made = await say(create.mutateAsync({ name, logo: { color: FIRST_COLOR } }), {
      done: t("created", { name: name.trim() }),
      form,
    });
    if (!made) return;
    router.push({ pathname: "/projects/[projectId]", params: { projectId: made.value.id } });
  }

  return (
    <Form
      form={form}
      onSubmit={onSubmit}
      className="flex w-full items-end gap-(--spacing-field) text-start"
    >
      <FormField control={form.control} name="name" label={t("first.nameLabel")} className="flex-1">
        {(field, props) => (
          <Input
            {...field}
            {...props}
            // Asked for by the press that showed it.
            autoFocus
            autoComplete="off"
            placeholder={t("namePlaceholder")}
          />
        )}
      </FormField>
      <FormSubmit className="self-end">{t("first.create")}</FormSubmit>
    </Form>
  );
}
