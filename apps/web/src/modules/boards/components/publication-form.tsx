"use client";

import { usePage, usePublishPrototype, useUpdatePublication } from "@app/data/modules/boards/hooks";
import type { PageDTO, PublicationDTO } from "@app/types/modules/boards/dto";
import { PUBLICATION_DEVICES, type PublicationDevice } from "@app/types/modules/boards/enums";
import { BOARD_LIMITS } from "@app/types/modules/boards/limits";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useRef } from "react";
import { type Control, useWatch } from "react-hook-form";
import { z } from "zod";
import { Form, FormSubmit, useAppForm } from "@/components/form";
import { FormField, labelIdOf } from "@/components/form-field";
import { useRowForm } from "@/components/row-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useOutcome } from "@/hooks/use-outcome";
import { useValidationMessages } from "@/lib/validation";
import { useBoardView } from "@/stores/board-view";

type Values = {
  name: string;
  /** `null` for the whole page. */
  sectionId: string | null;
  /** `null` for the usual start of what is shown. */
  startScreenId: string | null;
  device: PublicationDevice;
};

const FIELDS = "flex flex-col gap-(--spacing-form)";

/** Opened low in a window that scrolls, it comes whole into sight, its button with it. */
function Panel({ children }: { children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    panel.current?.scrollIntoView({ block: "nearest" });
  }, []);
  return (
    <div ref={panel} className="scroll-my-4 rounded-surface bg-muted p-4 dark:bg-card">
      {children}
    </div>
  );
}

/** The screens a page plays, or one of its sections with what it holds at any depth. */
function screensWithin(page: PageDTO, sectionId: string | null) {
  if (sectionId === null) return page.screens;
  const parents = new Map(page.nodes.map((node) => [node.id, node.parentId]));
  return page.screens.filter((screen) => {
    let at: string | null | undefined = screen.parentId;
    while (at && at !== sectionId) at = parents.get(at);
    return at === sectionId;
  });
}

/**
 * The sections that hold a screen, as one reads them on the page, each said with what holds it: a
 * large board gives several the same name.
 */
function sectionsOf(page: PageDTO, unnamed: string) {
  const parents = new Map(page.nodes.map((node) => [node.id, node.parentId]));
  const holding = new Set<string>();
  for (const { parentId } of page.screens)
    for (let at = parentId; at && !holding.has(at); at = parents.get(at) ?? null) holding.add(at);
  const within = Map.groupBy(
    [...page.nodes].sort((a, b) => a.y - b.y || a.x - b.x),
    (node) => node.parentId,
  );
  const walk = (parentId: string | null, holder: string): { id: string; label: string }[] =>
    (within.get(parentId) ?? []).flatMap((node) => {
      const name = node.name || unnamed;
      // One with no name says nothing of what it holds.
      const next = node.name || holder;
      const own =
        node.kind === "section" && holding.has(node.id)
          ? [{ id: node.id, label: holder ? `${holder} › ${name}` : name }]
          : [];
      return [...own, ...walk(node.id, next)];
    });
  return walk(null, "");
}

function usePublicationSchema() {
  const v = useValidationMessages();
  return z.object({
    name: z
      .string()
      .trim()
      .min(1, v.required)
      .min(BOARD_LIMITS.nameMin, v.tooShort(BOARD_LIMITS.nameMin))
      .max(BOARD_LIMITS.name, v.tooLong(BOARD_LIMITS.name)),
    sectionId: z.string().nullable(),
    startScreenId: z.string().nullable(),
    device: z.enum(PUBLICATION_DEVICES),
  });
}

/** BRD-70: the open page's prototype published, or that of one of its sections. */
export function PublishForm({
  boardId,
  page,
  onDone,
}: {
  boardId: string;
  page: PageDTO;
  onDone: () => void;
}) {
  const t = useTranslations("boards.publications");
  const publish = usePublishPrototype();
  const say = useOutcome("boards.errors");
  const sections = sectionsOf(page, t("form.unnamed"));
  // The section selected on the board is the one it is opened for.
  const chosen = useBoardView((state) =>
    state.selection.length === 1 ? state.selection[0] : undefined,
  );
  const form = useAppForm<Values>({
    resolver: zodResolver(usePublicationSchema()),
    defaultValues: {
      name: "",
      sectionId: sections.find((section) => section.id === chosen)?.id ?? null,
      startScreenId: null,
      device: "auto",
    },
  });
  const labels = new Map(sections.map((section) => [section.id, section.label]));
  const nameOf = (sectionId: string | null) =>
    (sectionId !== null && labels.get(sectionId)) || t("form.wholePage", { name: page.name });

  async function onSubmit(values: Values) {
    const made = await say(
      publish.mutateAsync({ boardId, input: { ...values, pageId: page.id } }),
      { done: t("form.published"), form },
    );
    if (made) onDone();
  }

  return (
    <Panel>
      <Form form={form} onSubmit={onSubmit} className={FIELDS}>
        <NameField control={form.control} />
        {sections.length > 0 ? (
          <FormField control={form.control} name="sectionId" label={t("form.what")}>
            {(field, props) => (
              <Select
                value={field.value}
                onValueChange={(next) => {
                  field.onChange(next);
                  // A start outside what is shown now starts nothing.
                  form.setValue("startScreenId", null);
                }}
              >
                <SelectTrigger {...props} className="w-full">
                  <SelectValue>{nameOf(field.value)}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {[null, ...sections.map((section) => section.id)].map((id) => (
                    <SelectItem key={id} value={id}>
                      {nameOf(id)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </FormField>
        ) : null}
        <StartAndDevice control={form.control} page={page} />
        <Buttons onCancel={onDone}>{t("form.submit")}</Buttons>
      </Form>
    </Panel>
  );
}

/** BRD-70: its name, its start or its format; what it shows stays, as its address does. */
export function EditPublicationForm({
  boardId,
  page,
  publication,
  onDone,
}: {
  boardId: string;
  /** The page the board has open, which the publication may not be of. */
  page: PageDTO;
  publication: PublicationDTO;
  onDone: () => void;
}) {
  const t = useTranslations("boards.publications");
  const update = useUpdatePublication();
  const say = useOutcome("boards.errors");
  const { form, saved } = useRowForm({
    row: publication,
    values: ({ name, sectionId, startScreenId, device }): Values => ({
      name,
      sectionId,
      startScreenId,
      device,
    }),
    resolver: zodResolver(usePublicationSchema()),
  });

  async function onSubmit({ name, startScreenId, device }: Values) {
    const changed = await say(
      update.mutateAsync({ id: publication.id, input: { name, startScreenId, device } }),
      { done: t("form.saved"), form },
    );
    if (!changed) return;
    saved(changed.value);
    onDone();
  }

  return (
    <Panel>
      <Form form={form} onSubmit={onSubmit} requireChange className={FIELDS}>
        <NameField control={form.control} />
        {publication.pageId === page.id ? (
          <StartAndDevice control={form.control} page={page} />
        ) : (
          <StartElsewhere control={form.control} boardId={boardId} pageId={publication.pageId} />
        )}
        <Buttons onCancel={onDone}>{t("form.save")}</Buttons>
      </Form>
    </Panel>
  );
}

function NameField({ control }: { control: Control<Values> }) {
  const t = useTranslations("boards.publications.form");
  return (
    <FormField control={control} name="name" label={t("name")} description={t("nameHint")}>
      {(field, props) => (
        <Input
          {...field}
          {...props}
          autoComplete="off"
          autoFocus
          placeholder={t("namePlaceholder")}
        />
      )}
    </FormField>
  );
}

/** The same fields for a page that is not the open one: read as the form opens. */
function StartElsewhere({
  control,
  boardId,
  pageId,
}: {
  control: Control<Values>;
  boardId: string;
  pageId: string;
}) {
  const { data } = usePage(boardId, pageId);
  // The board answers its first page for one it no longer has.
  return <StartAndDevice control={control} page={data?.id === pageId ? data : null} />;
}

function StartAndDevice({ control, page }: { control: Control<Values>; page: PageDTO | null }) {
  const t = useTranslations("boards.publications");
  const sectionId = useWatch({ control, name: "sectionId" });
  const screens = page ? screensWithin(page, sectionId) : [];
  const titleOf = (id: string | null) =>
    screens.find((screen) => screen.id === id)?.title ?? t("form.usualStart");
  return (
    <>
      <FormField control={control} name="startScreenId" label={t("form.start")}>
        {(field, props) => (
          <Select value={field.value} onValueChange={field.onChange}>
            <SelectTrigger {...props} className="w-full">
              <SelectValue>{titleOf(field.value)}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {[null, ...screens.map((screen) => screen.id)].map((id) => (
                <SelectItem key={id} value={id}>
                  {titleOf(id)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </FormField>
      <FormField
        control={control}
        name="device"
        label={t("form.device")}
        description={t("form.deviceHint")}
      >
        {(field, props) => (
          <ToggleGroup
            {...props}
            type="single"
            variant="segment"
            aria-labelledby={labelIdOf(props.id)}
            value={field.value}
            onValueChange={(next) => next && field.onChange(next)}
          >
            {PUBLICATION_DEVICES.map((device) => (
              <ToggleGroupItem key={device} value={device}>
                {t(`device.${device}`)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        )}
      </FormField>
    </>
  );
}

function Buttons({ onCancel, children }: { onCancel: () => void; children: ReactNode }) {
  const t = useTranslations("common");
  return (
    <div className="flex flex-wrap justify-end gap-2">
      <Button variant="ghost" onClick={onCancel}>
        {t("cancel")}
      </Button>
      <FormSubmit>{children}</FormSubmit>
    </div>
  );
}
