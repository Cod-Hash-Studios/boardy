"use client";

import { useCreateAgentLink, useUpdateAgentLink } from "@app/data/modules/agents/hooks";
import type { AgentLinkDTO, CreatedAgentLinkDTO } from "@app/types/modules/agents/dto";
import {
  type AgentCapability,
  type AgentLinkKind,
  NEW_LINK_CAPABILITIES,
} from "@app/types/modules/agents/enums";
import { AGENT_LINK_LIMITS } from "@app/types/modules/agents/limits";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import { useWatch } from "react-hook-form";
import { z } from "zod";
import { CopyBox } from "@/components/copy-box";
import { Form, FormSubmit, useAppForm } from "@/components/form";
import { type ControlProps, FormField, labelIdOf } from "@/components/form-field";
import { RevisionConflict, useRowForm } from "@/components/row-form";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useOutcome } from "@/hooks/use-outcome";
import { useValidationMessages } from "@/lib/validation";
import { connectorAddress, connectorCommand, linkCommand } from "../commands";
import { type ReachedBoard, ReachedBoards, type ScopeEntry, ScopePicker } from "./agent-scope";

/** The capabilities drawn, in the artboard's order. */
export const DRAWN_CAPABILITIES = [
  "write_screens",
  "arrange",
  "manage",
  "comment",
  "invite",
  "delete",
] as const satisfies readonly AgentCapability[];
type Drawn = (typeof DRAWN_CAPABILITIES)[number];
/** What a new link holds: every capability but `invite`, which its person turns on (AGT-05). */
const HELD: ReadonlySet<AgentCapability> = new Set(NEW_LINK_CAPABILITIES);

const scopeSchema = z
  .array(z.object({ kind: z.enum(["project", "board"]), id: z.string() }))
  .max(AGENT_LINK_LIMITS.scope);

/** A link is on its person's whole account, or on what is ticked: never on nothing. */
function useReachRule() {
  const t = useTranslations("agents.scope");
  return {
    check: (values: { whole: boolean; scope: ScopeEntry[] }) =>
      values.whole || values.scope.length > 0,
    issue: { path: ["scope"], message: t("required") },
  };
}

/** What is sent of a reach: the whole account, or the scope ticked. */
const reachOf = (values: { whole: boolean; scope: ScopeEntry[] }) =>
  values.whole ? { whole: true, scope: [] } : { whole: false, scope: values.scope };

/**
 * AGT-10: the whole account, what is made later included, which is what most people want, or
 * some projects and boards, ticked under it.
 */
function ReachChoice({
  whole,
  onChange,
  labelledBy,
}: {
  whole: boolean;
  onChange: (whole: boolean) => void;
  labelledBy: string;
}) {
  const t = useTranslations("agents.create.reach");
  return (
    <ToggleGroup
      type="single"
      variant="segment"
      aria-labelledby={labelledBy}
      value={whole ? "whole" : "some"}
      onValueChange={(value) => value && onChange(value === "whole")}
    >
      <ToggleGroupItem value="whole">{t("whole")}</ToggleGroupItem>
      <ToggleGroupItem value="some">{t("some")}</ToggleGroupItem>
    </ToggleGroup>
  );
}

/** The scope's control in either form, its field's value typed by the form. */
function scopeControl(
  field: { value: ScopeEntry[]; onChange: (scope: ScopeEntry[]) => void },
  props: ControlProps,
) {
  return (
    <ScopePicker
      id={props.id}
      ref={props.ref}
      labelledBy={labelIdOf(props.id)}
      invalid={props["aria-invalid"]}
      describedBy={props["aria-describedby"]}
      value={field.value}
      onChange={(scope) => field.onChange(scope)}
    />
  );
}

type CreateValues = {
  name: string;
  whole: boolean;
  scope: ScopeEntry[];
  can: Record<Drawn, boolean>;
};

const each = <T,>(value: (capability: Drawn) => T) =>
  Object.fromEntries(
    DRAWN_CAPABILITIES.map((capability) => [capability, value(capability)]),
  ) as Record<Drawn, T>;

/** What a link is made of, as its form holds it. */
export interface LinkChoices {
  name: string;
  whole: boolean;
  scope: ScopeEntry[];
  capabilities: AgentCapability[];
}

/**
 * AGT-02, AGT-03, AGT-10: a link of a folder or of the connector, named, opened on what is ticked,
 * holding each capability unless unticked. Made, its secret is shown once in its place. A
 * connector that signs in by itself passes `agree`: the same choices, sent as its agreement.
 */
export function CreateLinkForm({
  kind,
  onMade,
  agree,
}: {
  kind: AgentLinkKind;
  onMade: (made: CreatedAgentLinkDTO) => void;
  agree?: {
    name: string;
    label: string;
    send: (
      choices: LinkChoices,
      form: ReturnType<typeof useAppForm<CreateValues>>,
    ) => Promise<void>;
    /** The way out beside the agreement: the client is told no. */
    refuse: { label: string; act: () => void };
  };
}) {
  const t = useTranslations("agents");
  const v = useValidationMessages();
  const create = useCreateAgentLink();
  const say = useOutcome("agents.errors");
  const reach = useReachRule();
  // A connector that signs in by itself is agreed to in one press: its choices open on demand.
  const [tuning, setTuning] = useState(!agree);
  const schema = z
    .object({
      name: z
        .string()
        .trim()
        .min(AGENT_LINK_LIMITS.nameMin, v.required)
        .max(AGENT_LINK_LIMITS.name, v.tooLong(AGENT_LINK_LIMITS.name)),
      whole: z.boolean(),
      scope: scopeSchema,
      can: z.object(each(() => z.boolean())),
    })
    .refine(reach.check, reach.issue);
  const form = useAppForm<CreateValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: agree?.name ?? "",
      whole: true,
      scope: [],
      can: each((capability) => HELD.has(capability)),
    },
  });

  // Subscribed, not read: the compiler keeps a `watch()` read as it was at the first render.
  const whole = useWatch({ control: form.control, name: "whole" });

  async function onSubmit(values: CreateValues) {
    const capabilities: AgentCapability[] = DRAWN_CAPABILITIES.filter(
      (capability) => values.can[capability],
    );
    if (agree) {
      await agree.send({ name: values.name.trim(), ...reachOf(values), capabilities }, form);
      return;
    }
    const made = await say(
      create.mutateAsync({
        kind,
        name: values.name.trim(),
        ...reachOf(values),
        capabilities,
      }),
      // No toast: the dialog's title says it, and a toast would lie over the secret on a phone.
      { form },
    );
    if (made) onMade(made.value);
  }

  return (
    <Form form={form} onSubmit={onSubmit} className="flex flex-col gap-(--spacing-form)">
      {tuning ? (
        <>
          <FormField
            control={form.control}
            name="name"
            label={t("create.nameLabel")}
            description={t("create.nameDescription")}
          >
            {(field, props) => (
              <Input
                {...field}
                {...props}
                autoComplete="off"
                placeholder={t("create.namePlaceholder")}
              />
            )}
          </FormField>
          <FormField
            control={form.control}
            name="whole"
            label={t("create.scopeLabel")}
            description={whole ? t("create.reach.wholeNote") : undefined}
          >
            {(field, props) => (
              <ReachChoice
                whole={field.value}
                onChange={field.onChange}
                labelledBy={labelIdOf(props.id)}
              />
            )}
          </FormField>
          {whole ? null : (
            <FormField
              control={form.control}
              name="scope"
              label={t("create.reach.pick")}
              description={t("create.scopeDescription")}
            >
              {scopeControl}
            </FormField>
          )}
          <fieldset className="grid gap-x-(--spacing-form) gap-y-3 md:grid-cols-2">
            <legend className="mb-3 type-label">{t("create.capabilitiesLabel")}</legend>
            {DRAWN_CAPABILITIES.map((capability) => (
              <FormField
                key={capability}
                control={form.control}
                name={`can.${capability}`}
                label={t(`capabilities.${capability}.label`)}
                description={t(`capabilities.${capability}.note`)}
                orientation="horizontal"
              >
                {(field, props) => (
                  <Checkbox
                    {...props}
                    checked={field.value}
                    onCheckedChange={(checked) => field.onChange(checked === true)}
                  />
                )}
              </FormField>
            ))}
          </fieldset>
        </>
      ) : (
        <div className="flex flex-col items-start gap-2">
          <p className="type-body text-muted-foreground">{t("consent.summary")}</p>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="-ms-3"
            onClick={() => setTuning(true)}
          >
            {t("consent.tune")}
          </Button>
        </div>
      )}
      {agree ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button type="button" variant="ghost" onClick={agree.refuse.act}>
            {agree.refuse.label}
          </Button>
          <FormSubmit>{agree.label}</FormSubmit>
        </div>
      ) : (
        <FormSubmit className="self-end">{t("create.submit")}</FormSubmit>
      )}
    </Form>
  );
}

/** The secret, shown this once; closed, it is gone. */
function Secret({ made }: { made: CreatedAgentLinkDTO }) {
  const t = useTranslations("agents.secret");
  return made.secret ? (
    <div className="flex flex-col gap-2">
      <p className="type-body-strong">{t("once")}</p>
      <CopyBox label={t("label")} value={made.secret} />
    </div>
  ) : (
    <p className="type-body text-warning-text">{t("replayed")}</p>
  );
}

/**
 * The secret beside what links the agent: a folder's command (`agent-door.md`, §6.1), or the
 * connector's address and the command that adds it to Claude Code (AGT-03). Neither command holds
 * the secret: the CLI asks for it, and both read `BOARDY_LIEN`.
 */
export function SecretOnce({ made, onDone }: { made: CreatedAgentLinkDTO; onDone: () => void }) {
  const t = useTranslations("agents.secret");
  if (made.kind === "connector")
    return (
      <div className="flex flex-col gap-(--spacing-form)">
        <Secret made={made} />
        <div className="flex flex-col gap-2">
          <p className="type-label">{t("address")}</p>
          <CopyBox label={t("address")} value={connectorAddress()} />
        </div>
        <div className="flex flex-col gap-2">
          <p className="type-label">{t("claudeCode")}</p>
          <CopyBox label={t("claudeCode")} value={connectorCommand()} />
          <p className="type-caption text-muted-foreground">{t("connectorHow")}</p>
        </div>
        <Button className="self-end" onClick={onDone}>
          {t("done")}
        </Button>
      </div>
    );
  return <FolderSecret made={made} onDone={onDone} />;
}

function FolderSecret({ made, onDone }: { made: CreatedAgentLinkDTO; onDone: () => void }) {
  const t = useTranslations("agents.secret");
  // Every board the link reaches, by id, in the order found: the first is the command's at once.
  const [boards, setBoards] = useState<ReadonlyMap<string, string>>(new Map());
  const [chosen, setChosen] = useState<string | null>(null);
  const found = useCallback(
    (more: readonly ReachedBoard[]) =>
      setBoards((known) => {
        if (more.every((board) => known.get(board.id) === board.name)) return known;
        const next = new Map(known);
        for (const board of more) next.set(board.id, board.name);
        return next;
      }),
    [],
  );
  const boardId = chosen ?? boards.keys().next().value ?? null;
  return (
    <div className="flex flex-col gap-(--spacing-form)">
      <ReachedBoards scope={made.scope} whole={made.whole} onFound={found} />
      <Secret made={made} />
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="type-label">{t("command")}</p>
          <Select
            value={boardId}
            onValueChange={(id) => {
              if (typeof id === "string") setChosen(id);
            }}
          >
            <SelectTrigger size="sm" aria-label={t("board")}>
              <SelectValue>{(boardId && boards.get(boardId)) || t("board")}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <ReachedBoards scope={made.scope} whole={made.whole} items />
            </SelectContent>
          </Select>
        </div>
        {boardId ? <CopyBox label={t("command")} value={linkCommand(boardId)} /> : null}
        <p className="type-caption text-muted-foreground">{t("how")}</p>
      </div>
      <Button className="self-end" onClick={onDone}>
        {t("done")}
      </Button>
    </div>
  );
}

/** AGT-10 "Change": the scope ticked again, against the link's revision; it holds at the next call. */
export function ScopeForm({ link, onDone }: { link: AgentLinkDTO; onDone: () => void }) {
  const t = useTranslations("agents.scope.change");
  const tCreate = useTranslations("agents.create");
  const update = useUpdateAgentLink();
  const say = useOutcome("agents.errors");
  const reach = useReachRule();
  const row = useRowForm({
    row: link,
    values: (link): { whole: boolean; scope: ScopeEntry[] } => ({
      whole: link.whole,
      scope: link.scope.map(({ kind, id }) => ({ kind, id })),
    }),
    revisionOf: (link) => link.revision,
    resolver: zodResolver(
      z.object({ whole: z.boolean(), scope: scopeSchema }).refine(reach.check, reach.issue),
    ),
  });
  const { form } = row;
  // Subscribed, not read: the compiler keeps a `watch()` read as it was at the first render.
  const whole = useWatch({ control: form.control, name: "whole" });

  async function onSubmit(values: { whole: boolean; scope: ScopeEntry[] }) {
    const saved = await say(
      update.mutateAsync({ id: link.id, input: reachOf(values), revision: row.revision }),
      { done: t("saved", { name: link.name }), form },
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
      <FormField
        control={form.control}
        name="whole"
        label={tCreate("scopeLabel")}
        description={whole ? tCreate("reach.wholeNote") : undefined}
      >
        {(field, props) => (
          <ReachChoice
            whole={field.value}
            onChange={field.onChange}
            labelledBy={labelIdOf(props.id)}
          />
        )}
      </FormField>
      {whole ? null : (
        <FormField
          control={form.control}
          name="scope"
          label={tCreate("reach.pick")}
          description={tCreate("scopeDescription")}
        >
          {scopeControl}
        </FormField>
      )}
      <FormSubmit className="self-end">{t("submit")}</FormSubmit>
    </Form>
  );
}
