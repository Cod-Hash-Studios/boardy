"use client";

import { useCreateProject, useUpdateProject } from "@app/data/modules/projects/hooks";
import type { ProjectDTO, ProjectLogoDTO } from "@app/types/modules/projects/dto";
import type { ProjectLogoInput } from "@app/types/modules/projects/inputs";
import { PROJECT_LIMITS } from "@app/types/modules/projects/limits";
import { zodResolver } from "@hookform/resolvers/zod";
import { ImageUp, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef } from "react";
import { type UseFormReturn, useWatch } from "react-hook-form";
import { z } from "zod";
import { Form, FormSubmit, useAppForm } from "@/components/form";
import { FormField } from "@/components/form-field";
import { ResponsiveDialog } from "@/components/responsive-dialog";
import { RevisionConflict, useRowForm } from "@/components/row-form";
import { Button } from "@/components/ui/button";
import { ColorPicker } from "@/components/ui/color-picker";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { useOutcome } from "@/hooks/use-outcome";
import { useRouter } from "@/i18n/navigation";
import { HEX_COLOR } from "@/lib/color";
import { useValidationMessages } from "@/lib/validation";
import { FIRST_COLOR } from "../first-color";
import { logoImageFrom } from "../logo-image";
import { ProjectLogo } from "./project-logo";

/** The logo's image as the form holds it, and the site whose icon would replace it. */
type Values = { name: string; color: string; image: string | null; site: string };

/**
 * PRJ-02 and PRJ-03 in one dialog: a name and a logo, shown as it will be. The logo is a colour and,
 * over it, an image the person imports or the icon of a site they name; with neither, the name's
 * first letter. Made, the project's home opens; changed, it stays where it is.
 */
export function ProjectDialog({
  open,
  onOpenChange,
  project,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The project changed; none, a new one. */
  project?: ProjectDTO;
}) {
  const t = useTranslations("projects");
  const done = () => onOpenChange(false);
  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title={project ? t("editTitle") : t("newProject")}
    >
      {project ? (
        <EditProjectForm project={project} onDone={done} />
      ) : (
        <CreateProjectForm onDone={done} />
      )}
    </ResponsiveDialog>
  );
}

function useSchema() {
  const v = useValidationMessages();
  return z.object({
    name: z
      .string()
      .trim()
      .min(PROJECT_LIMITS.nameMin, v.tooShort(PROJECT_LIMITS.nameMin))
      .max(PROJECT_LIMITS.name, v.tooLong(PROJECT_LIMITS.name)),
    color: z.string().regex(HEX_COLOR),
    image: z.string().nullable(),
    site: z.string().trim().max(PROJECT_LIMITS.site, v.tooLong(PROJECT_LIMITS.site)),
  });
}

/**
 * The logo as the API takes it: a site's icon when one is named, the image only when it changed,
 * so a logo left alone is not sent again.
 */
function logoInput(values: Values, before?: ProjectLogoDTO): ProjectLogoInput {
  const site = values.site.trim();
  if (site) return { color: values.color, site };
  const unchanged = values.image === (before?.image ?? null);
  return unchanged ? { color: values.color } : { color: values.color, image: values.image };
}

function CreateProjectForm({ onDone }: { onDone: () => void }) {
  const t = useTranslations("projects");
  const router = useRouter();
  const create = useCreateProject();
  const say = useOutcome("projects.errors");
  const form = useAppForm<Values>({
    resolver: zodResolver(useSchema()),
    defaultValues: { name: "", color: FIRST_COLOR, image: null, site: "" },
  });

  async function onSubmit(values: Values) {
    const made = await say(create.mutateAsync({ name: values.name, logo: logoInput(values) }), {
      done: t("created", { name: values.name.trim() }),
      form,
    });
    if (!made) return;
    onDone();
    router.push({ pathname: "/projects/[projectId]", params: { projectId: made.value.id } });
  }

  return (
    <Form form={form} onSubmit={onSubmit} className="flex flex-col gap-(--spacing-form)">
      <ProjectFields form={form} />
      <FormSubmit className="self-end">{t("create")}</FormSubmit>
    </Form>
  );
}

/** A row form: a colleague's change meanwhile is a conflict to settle, never overwritten unseen. */
function EditProjectForm({ project, onDone }: { project: ProjectDTO; onDone: () => void }) {
  const t = useTranslations("projects");
  const update = useUpdateProject();
  const say = useOutcome("projects.errors");
  const row = useRowForm({
    row: project,
    values: (project): Values => ({
      name: project.name,
      color: project.logo.color,
      image: project.logo.image,
      site: "",
    }),
    revisionOf: (project) => project.revision,
    resolver: zodResolver(useSchema()),
  });
  const { form } = row;

  async function onSubmit(values: Values) {
    const saved = await say(
      update.mutateAsync({
        id: project.id,
        input: { name: values.name, logo: logoInput(values, project.logo) },
        revision: row.revision,
      }),
      { done: t("saved"), form },
    );
    if (!saved) return;
    row.saved(saved.value);
    onDone();
  }

  return (
    <Form
      form={form}
      onSubmit={onSubmit}
      requireChange
      className="flex flex-col gap-(--spacing-form)"
    >
      <RevisionConflict rowForm={row} />
      <ProjectFields form={form} />
      <FormSubmit className="self-end">{t("save")}</FormSubmit>
    </Form>
  );
}

function ProjectFields({ form }: { form: UseFormReturn<Values> }) {
  const t = useTranslations("projects");
  const [name, color, image] = useWatch({
    control: form.control,
    name: ["name", "color", "image"],
  });
  const file = useRef<HTMLInputElement>(null);
  const set = <Field extends "color" | "image" | "site">(field: Field, value: Values[Field]) =>
    form.setValue(field, value as never, { shouldDirty: true, shouldValidate: true });

  async function chosen(picture: File | undefined) {
    if (!picture) return;
    const drawn = await logoImageFrom(picture);
    if (!drawn) {
      toast.warning(t("logo.refused"));
      return;
    }
    // One logo comes from one place: an image imported takes the site's icon out of the way.
    set("image", drawn);
    set("site", "");
  }

  return (
    <>
      <FormField control={form.control} name="name" label={t("nameLabel")}>
        {(field, props) => (
          <Input {...field} {...props} autoComplete="off" placeholder={t("namePlaceholder")} />
        )}
      </FormField>
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 type-body-strong">{t("logo.label")}</legend>
        <div className="flex items-center gap-(--spacing-field)">
          <ProjectLogo logo={{ color, image }} name={name} className="size-16" />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="secondary" onClick={() => file.current?.click()}>
                <ImageUp aria-hidden />
                {t("logo.import")}
              </Button>
              {image ? (
                <Button type="button" variant="ghost" onClick={() => set("image", null)}>
                  <X aria-hidden />
                  {t("logo.remove")}
                </Button>
              ) : null}
            </div>
            <p className="type-caption text-muted-foreground">{t("logo.help")}</p>
          </div>
          <Input
            ref={file}
            type="file"
            accept="image/*"
            tabIndex={-1}
            aria-hidden
            className="hidden"
            onChange={(event) => {
              void chosen(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
        </div>
        <FormField control={form.control} name="site" label={t("logo.site")}>
          {(field, props) => (
            <Input
              {...field}
              {...props}
              inputMode="url"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder={t("logo.sitePlaceholder")}
            />
          )}
        </FormField>
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 type-body-strong">{t("colorLabel")}</legend>
        <ColorPicker
          value={color}
          onValueChange={(next) => set("color", next)}
          label={t("colorLabel")}
        />
      </fieldset>
    </>
  );
}
