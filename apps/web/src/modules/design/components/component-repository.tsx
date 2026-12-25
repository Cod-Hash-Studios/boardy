"use client";

import { useChangeComponent, useComponent } from "@app/data/modules/design/hooks";
import { type ComponentDTO, repositoryFileSchema } from "@app/types/modules/design/dto";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { QueryState } from "@/components/query-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { UnsavedChanges } from "@/components/unsaved-changes";
import { useOutcome } from "@/hooks/use-outcome";
import { useUndo } from "../use-undo";
import { Labelled } from "./setting-fields";

/** Where the project's repository holds a component, which its code then imports (DSG-16). */
export function ComponentRepository({
  boardId,
  component,
  canEdit,
}: {
  boardId: string;
  component: ComponentDTO;
  canEdit: boolean;
}) {
  const t = useTranslations("design.component.repository");
  const detail = useComponent(boardId, component.name);
  const { code } = component;
  return (
    <section className="flex flex-col gap-3">
      <h3 className="type-body-strong">{t("title")}</h3>
      {canEdit ? (
        <QueryState query={detail} skeleton="h-24 w-full" error={t("loadError")}>
          {({ sha256 }) => (
            <Place
              key={JSON.stringify(code)}
              boardId={boardId}
              component={component}
              base={sha256}
            />
          )}
        </QueryState>
      ) : (
        <p className="type-body text-muted-foreground wrap-anywhere">{code?.file ?? t("none")}</p>
      )}
    </section>
  );
}

function Place({
  boardId,
  component,
  base,
}: {
  boardId: string;
  component: ComponentDTO;
  base: string;
}) {
  const t = useTranslations("design.component.repository");
  const write = useChangeComponent(boardId);
  const say = useOutcome("design.errors");
  const { undo } = useUndo();
  const said = component.code;
  const [typed, setTyped] = useState({
    file: said?.file ?? "",
    name: said?.name ?? "",
    from: said?.from ?? "",
  });
  const [refused, setRefused] = useState(false);
  const empty = Object.values(typed).every((one) => one.trim() === "");
  const same =
    typed.file === (said?.file ?? "") &&
    typed.name === (said?.name ?? "") &&
    typed.from === (said?.from ?? "");
  const field = (name: keyof typeof typed, hint: string) => (
    <Labelled label={t(name)}>
      {(id) => (
        <Input
          id={id}
          className="h-(--size-input-sm) bg-card"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder={hint}
          aria-invalid={refused}
          value={typed[name]}
          onChange={(event) => {
            setRefused(false);
            setTyped({ ...typed, [name]: event.target.value });
          }}
        />
      )}
    </Labelled>
  );
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (event) => {
        event.preventDefault();
        const from = typed.from.trim();
        const given = repositoryFileSchema.safeParse({
          file: typed.file.trim(),
          name: typed.name.trim(),
          ...(from ? { from } : {}),
        });
        if (!empty && !given.success) return setRefused(true);
        const made = await say(
          write.mutateAsync({
            name: component.name,
            input: { where: "code", sha256: base, code: given.success ? given.data : null },
          }),
        );
        const id = made?.value.id;
        if (id)
          toast.success(t(empty ? "removed" : "saved"), {
            action: { label: t("undo"), onClick: () => void undo(id) },
          });
      }}
    >
      <UnsavedChanges when={!same} />
      <div className="quiet-fields flex max-w-xl flex-col gap-3">
        {field("file", "src/components/ui/button.tsx")}
        {field("name", "Button")}
        {field("from", "@/components/ui/button")}
      </div>
      <p
        role={refused ? "alert" : undefined}
        className={
          refused ? "type-body text-destructive-text" : "type-caption text-muted-foreground"
        }
      >
        {t(refused ? "refused" : "note")}
      </p>
      <Button
        type="submit"
        variant="secondary"
        size="sm"
        className="self-start"
        pending={write.isPending}
        disabled={same}
      >
        {t("save")}
      </Button>
    </form>
  );
}
