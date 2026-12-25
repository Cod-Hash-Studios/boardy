"use client";

import { useChangeComponent, useComponent, useComponents } from "@app/data/modules/design/hooks";
import type {
  ComponentDetailDTO,
  ComponentDTO,
  ComponentUseDTO,
} from "@app/types/modules/design/dto";
import type { ComponentChangeInput } from "@app/types/modules/design/inputs";
import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import { QueryState } from "@/components/query-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useOutcome } from "@/hooks/use-outcome";
import { useTyped } from "@/hooks/use-typed";
import type { KeepDesign } from "@/lib/design-change";
import { calledOf, partName } from "../component-words";
import { useKept } from "../use-undo";
import { Choice, Labelled } from "./setting-fields";

type Where = "try" | "here" | "everywhere";
type Given = Pick<ComponentUseDTO, "settings" | "state" | "words">;

const keyOf = ({ path, at }: Pick<ComponentUseDTO, "path" | "at">) => `${at} ${path}`;

/**
 * A component's settings, changed in one place or everywhere it shows, which is said before anything
 * is (DSG-12). `use` is the one picked on the board; without it, a person names it here.
 */
export function ComponentSettings({
  boardId,
  name,
  use,
  trial,
  first = trial ? "try" : "here",
  onOpen,
  keep,
  otherwise = null,
}: {
  boardId: string;
  /** `bouton` */
  name: string;
  use?: Pick<ComponentUseDTO, "path" | "at">;
  /** Shown first, where trying it writes nothing. */
  trial?: ReactNode;
  first?: Where;
  /** Opens the component itself, from one of its uses. */
  onOpen?: () => void;
  /** The board's undo, where a change made here is kept; none on the components' own page. */
  keep?: KeepDesign;
  /** Shown where the board has no component so named: nothing here sets it. */
  otherwise?: ReactNode;
}) {
  const t = useTranslations("design.component");
  const components = useComponents(boardId);
  const detail = useComponent(boardId, name);
  const [where, setWhere] = useState<Where>(first);
  const [picked, setPicked] = useState<string | null>(null);
  const component = components.data?.components.find((one) => one.name === name);
  if (!component)
    return (
      <QueryState query={components} skeleton="h-40 w-full" error={t("loadError")}>
        {() => otherwise}
      </QueryState>
    );
  return (
    <section aria-label={t("settings")} className="flex flex-col gap-4">
      {onOpen ? (
        <div className="flex items-center justify-between gap-2">
          <span className="min-w-0 truncate type-label">{calledOf(name)}</span>
          <Button variant="secondary" size="sm" onClick={onOpen}>
            {t("open")}
          </Button>
        </div>
      ) : null}
      <ToggleGroup
        type="single"
        variant="segment"
        aria-label={t("where.label")}
        value={where}
        onValueChange={(next) => next && setWhere(next as Where)}
      >
        {trial ? <ToggleGroupItem value="try">{t("where.try")}</ToggleGroupItem> : null}
        <ToggleGroupItem value="here">{t("where.here")}</ToggleGroupItem>
        <ToggleGroupItem value="everywhere">
          {t("where.everywhere", { count: component.screens.length })}
        </ToggleGroupItem>
      </ToggleGroup>
      {where === "try" ? (
        trial
      ) : (
        <QueryState query={detail} skeleton="h-40 w-full" error={t("loadError")}>
          {(data) => {
            if (where === "everywhere")
              return (
                <Everywhere boardId={boardId} component={component} detail={data} keep={keep} />
              );
            const wanted = use ? keyOf(use) : picked;
            const open =
              data.uses.find((one) => keyOf(one) === wanted) ?? (use ? undefined : data.uses[0]);
            if (!open)
              return (
                <p className="type-body text-muted-foreground">{t(use ? "useGone" : "unused")}</p>
              );
            return (
              <div className="flex flex-col gap-2">
                {!use && <Places uses={data.uses} chosen={open} onChoose={setPicked} />}
                <Here
                  key={keyOf(open)}
                  boardId={boardId}
                  component={component}
                  use={open}
                  keep={keep}
                />
              </div>
            );
          }}
        </QueryState>
      )}
    </section>
  );
}

/** Which use « here » is: its screen, and what it says there. */
function Places({
  uses,
  chosen,
  onChoose,
}: {
  uses: readonly ComponentUseDTO[];
  chosen: ComponentUseDTO;
  onChoose: (key: string) => void;
}) {
  const t = useTranslations("design.component");
  const called = (use: ComponentUseDTO) => {
    const beside = uses.filter((one) => one.path === use.path);
    const place = use.title ?? calledOf(partName(use.path));
    if (use.words?.trim()) return t("place.words", { place, words: use.words.trim() });
    return beside.length > 1 ? t("place.nth", { place, nth: beside.indexOf(use) + 1 }) : place;
  };
  return (
    <Labelled label={t("place.label")}>
      {(id) => (
        <Select<string> value={keyOf(chosen)} onValueChange={(next) => next && onChoose(next)}>
          <SelectTrigger id={id} size="sm" className="w-full">
            <SelectValue>{called(chosen)}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {uses.map((use) => (
              <SelectItem key={keyOf(use)} value={keyOf(use)}>
                {called(use)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </Labelled>
  );
}

/**
 * One change after the other: until the file that holds the last is read again, what was sent is
 * shown, and the next is read against what the last left.
 */
function useChanges<Shown>(
  boardId: string,
  name: string,
  { path, sha256 }: Pick<ComponentUseDTO, "path" | "sha256">,
  read: Shown,
  keep: KeepDesign | undefined,
) {
  const t = useTranslations("design.component");
  const write = useChangeComponent(boardId);
  const say = useOutcome("design.errors");
  const { kept, pending } = useKept(keep);
  const [sent, setSent] = useState<{ on: string; left: string; shown: Shown } | null>(null);
  // Read again, it is over for good: an undo gives the file back as it was when this was sent.
  if (sent && sent.on !== sha256) setSent(null);
  const over = sent?.on === sha256 ? sent : null;
  return {
    shown: over?.shown ?? read,
    pending,
    /** Resolves to whether it was written. */
    change: async (
      inputOn: (sha256: string) => ComponentChangeInput,
      shown: Shown,
      done: string,
    ): Promise<boolean> => {
      const base = over?.left ?? sha256;
      setSent({ on: sha256, left: base, shown });
      const made = await kept(path, async (latest) => {
        const from = latest(base);
        const input = inputOn(from);
        const written = await say(write.mutateAsync({ name, input }));
        return written && { ...written.value, from, asked: { kind: "component", name, input } };
      });
      if (!made) {
        setSent(over);
        return false;
      }
      setSent({ on: sha256, left: made.sha256, shown });
      if (made.undo) toast.success(done, { action: { label: t("undo"), onClick: made.undo } });
      return true;
    },
  };
}

function Here({
  boardId,
  component,
  use,
  keep,
}: {
  boardId: string;
  component: ComponentDTO;
  use: ComponentUseDTO;
  keep: KeepDesign | undefined;
}) {
  const t = useTranslations("design.component");
  const { path, at } = use;
  const { shown, pending, change } = useChanges<Given>(boardId, component.name, use, use, keep);
  const send = (
    given: { settings?: Record<string, string | null> } & Partial<Omit<Given, "settings">>,
  ) => {
    const settings = Object.entries({ ...shown.settings, ...given.settings }).flatMap(
      ([name, value]) => (value === null ? [] : [[name, value]]),
    );
    return change(
      (sha256) => ({
        where: "here",
        path,
        at,
        sha256,
        settings: given.settings ?? {},
        ...(given.state !== undefined ? { state: given.state } : {}),
        ...(typeof given.words === "string" ? { words: given.words } : {}),
      }),
      { ...shown, ...given, settings: Object.fromEntries(settings) },
      t("changed.here"),
    );
  };
  const none =
    component.settings.length === 0 && component.states.length === 0 && shown.words === null;
  if (none) return <p className="type-body text-muted-foreground">{t("nothingToSet")}</p>;
  return (
    <>
      {component.settings.map(({ name, values, default: usual }) => (
        <Choice
          key={name}
          label={calledOf(name)}
          value={shown.settings[name] ?? ""}
          values={values}
          none={usual === null ? t("untouched") : t("follows", { value: usual })}
          disabled={pending}
          onChange={(value) => void send({ settings: { [name]: value || null } })}
        />
      ))}
      {component.states.length > 0 && (
        <Choice
          label={t("state")}
          value={shown.state ?? ""}
          values={component.states}
          none={t("rest")}
          disabled={pending}
          onChange={(state) => void send({ state: state || null })}
        />
      )}
      {component.words && shown.words !== null && (
        <Words words={shown.words} disabled={pending} onCommit={(words) => send({ words })} />
      )}
    </>
  );
}

function Words({
  words,
  disabled,
  onCommit,
}: {
  words: string;
  disabled: boolean;
  onCommit: (words: string) => Promise<boolean>;
}) {
  const t = useTranslations("design.component");
  const field = useTyped(words, onCommit);
  return (
    <Labelled label={t("words")}>
      {(id) => (
        <Input
          id={id}
          className="h-(--size-input-sm)"
          autoComplete="off"
          readOnly={disabled}
          {...field}
        />
      )}
    </Labelled>
  );
}

function Everywhere({
  boardId,
  component,
  detail,
  keep,
}: {
  boardId: string;
  component: ComponentDTO;
  detail: ComponentDetailDTO;
  keep: KeepDesign | undefined;
}) {
  const t = useTranslations("design.component");
  const defaults = Object.fromEntries(component.settings.map((one) => [one.name, one.default]));
  const { shown, pending, change } = useChanges<Record<string, string | null>>(
    boardId,
    component.name,
    { path: component.path, sha256: detail.sha256 },
    defaults,
    keep,
  );
  if (component.settings.length === 0)
    return <p className="type-body text-muted-foreground">{t("noSetting")}</p>;
  return (
    <div className="flex flex-col gap-3">
      {component.settings.map(({ name, values }) => {
        const own = detail.uses.filter((use) => use.settings[name] !== undefined).length;
        return (
          <div key={name} className="flex flex-col gap-1">
            <Choice
              label={calledOf(name)}
              value={shown[name] ?? ""}
              values={values}
              none={t("untouched")}
              disabled={pending}
              onChange={(value) =>
                void change(
                  (sha256) => ({
                    where: "everywhere",
                    sha256,
                    settings: { [name]: value || null },
                  }),
                  { ...shown, [name]: value || null },
                  t("changed.everywhere", { count: component.screens.length }),
                )
              }
            />
            {own > 0 && (
              <p className="type-caption text-muted-foreground">{t("keeps", { count: own })}</p>
            )}
          </div>
        );
      })}
    </div>
  );
}
