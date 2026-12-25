"use client";

import { useArchiveBoard, useUpdateBoard } from "@app/data/modules/boards/hooks";
import type { BoardDTO } from "@app/types/modules/boards/dto";
import { BOARD_LIMITS } from "@app/types/modules/boards/limits";
import { zodResolver } from "@hookform/resolvers/zod";
import { Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { z } from "zod";
import { ConfirmAction } from "@/components/confirm-action";
import { Form, FormSubmit } from "@/components/form";
import { FormField } from "@/components/form-field";
import { ResponsiveDialog } from "@/components/responsive-dialog";
import { RevisionConflict, useRowForm } from "@/components/row-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useOutcome } from "@/hooks/use-outcome";
import { useValidationMessages } from "@/lib/validation";

type Values = { name: string };

/**
 * The board's settings (`BOARD · Menu`, « Réglages du tableau »): its name, and its deletion to the
 * archives, for who may edit it. A row form: a colleague's rename meanwhile is a conflict to
 * settle. Deleted, the editor leaves for the project's home.
 */
export function BoardSettings({
  open,
  onOpenChange,
  board,
  onDeleted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  board: BoardDTO;
  onDeleted: () => void;
}) {
  const t = useTranslations("boards.settings");
  const v = useValidationMessages();
  const update = useUpdateBoard();
  const archive = useArchiveBoard();
  const say = useOutcome("boards.errors");
  const row = useRowForm({
    row: board,
    values: (board): Values => ({ name: board.name }),
    revisionOf: (board) => board.revision,
    resolver: zodResolver(
      z.object({
        name: z
          .string()
          .trim()
          .min(BOARD_LIMITS.nameMin, v.tooShort(BOARD_LIMITS.nameMin))
          .max(BOARD_LIMITS.name, v.tooLong(BOARD_LIMITS.name)),
      }),
    ),
  });
  const { form } = row;

  async function onSubmit({ name }: Values) {
    const saved = await say(
      update.mutateAsync({ id: board.id, input: { name }, revision: row.revision }),
      { done: t("saved"), form },
    );
    if (!saved) return;
    row.saved(saved.value);
    onOpenChange(false);
  }

  return (
    <ResponsiveDialog open={open} onOpenChange={onOpenChange} title={t("title")}>
      <Form
        form={form}
        onSubmit={onSubmit}
        requireChange
        className="flex flex-col gap-(--spacing-form)"
      >
        <RevisionConflict rowForm={row} />
        <FormField control={form.control} name="name" label={t("name")}>
          {(field, props) => <Input {...field} {...props} autoComplete="off" />}
        </FormField>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <ConfirmAction
            title={t("deleteTitle", { name: board.name })}
            description={t("deleteDescription")}
            confirmLabel={t("delete")}
            destructive
            onConfirm={async () => {
              const done = await say(archive.mutateAsync(board.id), {
                done: t("deleted", { name: board.name }),
                form,
              });
              if (done) onDeleted();
            }}
            trigger={
              <Button type="button" variant="ghost" pending={archive.isPending}>
                <Trash2 aria-hidden />
                {t("delete")}
              </Button>
            }
          />
          <FormSubmit>{t("save")}</FormSubmit>
        </div>
      </Form>
    </ResponsiveDialog>
  );
}
