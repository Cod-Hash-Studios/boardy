"use client";

import { useChangeScreen } from "@app/data/modules/screens/hooks";
import type { ScreenPlaceDTO } from "@app/types/modules/boards/dto";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { z } from "zod";
import { Form, FormSubmit, useAppForm } from "@/components/form";
import { FormField } from "@/components/form-field";
import { ResponsiveDialog } from "@/components/responsive-dialog";
import { Input } from "@/components/ui/input";
import { useOutcome } from "@/hooks/use-outcome";
import { useValidationMessages } from "@/lib/validation";

type Values = { title: string };

/**
 * BRD-05 for a screen: its name changed by hand; the page read again shows it everywhere. Opened by
 * a double press on the screen's name, as a frame's is renamed.
 */
export function RenameScreen({ screen, onClose }: { screen: ScreenPlaceDTO; onClose: () => void }) {
  const t = useTranslations("boards.board.renameScreen");
  return (
    <ResponsiveDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("title")}
    >
      <RenameScreenForm screen={screen} onDone={onClose} />
    </ResponsiveDialog>
  );
}

function RenameScreenForm({ screen, onDone }: { screen: ScreenPlaceDTO; onDone: () => void }) {
  const t = useTranslations("boards.board.renameScreen");
  const v = useValidationMessages();
  const rename = useChangeScreen();
  const say = useOutcome("screens.errors");
  const schema = z.object({
    title: z
      .string()
      .trim()
      .min(1, v.tooShort(1))
      .max(SCREEN_LIMITS.title, v.tooLong(SCREEN_LIMITS.title)),
  });
  const form = useAppForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { title: screen.title },
  });
  async function onSubmit({ title }: Values) {
    const done = await say(
      rename.mutateAsync({ id: screen.id, title, revision: screen.revision }),
      {
        form,
      },
    );
    if (done) onDone();
  }
  return (
    <Form form={form} onSubmit={onSubmit} className="flex flex-col gap-(--spacing-form)">
      <FormField control={form.control} name="title" label={t("name")}>
        {(field, props) => <Input {...field} {...props} autoComplete="off" />}
      </FormField>
      <FormSubmit className="self-end">{t("submit")}</FormSubmit>
    </Form>
  );
}
