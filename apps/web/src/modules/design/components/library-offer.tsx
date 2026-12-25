"use client";

import { useComponents, useDesignLibrary, useTakeComponents } from "@app/data/modules/design/hooks";
import type { ComponentDTO, DesignLibraryDTO, DesignTakenDTO } from "@app/types/modules/design/dto";
import { DESIGN_LIMITS } from "@app/types/modules/design/limits";
import { Component } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { QueryState } from "@/components/query-state";
import { ResponsiveDialog } from "@/components/responsive-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { useOutcome } from "@/hooks/use-outcome";
import { calledOf } from "../component-words";
import { ComponentThumb } from "./component-thumb";
import { Labelled } from "./setting-fields";

/**
 * The way to take components from another board (DSG-22), for who may change this one: absent while
 * no other board they may look at holds any. It may leave with an emptiness it fills, its dialog
 * too: the outcome is a toast's.
 */
export function LibraryOffer({ boardId }: { boardId: string }) {
  const t = useTranslations("design.library");
  const { data } = useDesignLibrary(boardId);
  const [open, setOpen] = useState(false);
  if (!data || data.boards.length === 0) return null;
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        {t("open")}
      </Button>
      <ResponsiveDialog
        open={open}
        onOpenChange={setOpen}
        title={t("title")}
        description={t("description")}
        wide
      >
        <Shelves boardId={boardId} boards={data.boards} onDone={() => setOpen(false)} />
      </ResponsiveDialog>
    </>
  );
}

/** The boards to take from, one of them open: the last changed, until another is chosen. */
function Shelves({
  boardId,
  boards,
  onDone,
}: {
  boardId: string;
  boards: DesignLibraryDTO["boards"];
  onDone: () => void;
}) {
  const t = useTranslations("design.library");
  const [chosen, setChosen] = useState<string | null>(null);
  const source = boards.find((one) => one.id === chosen) ?? boards[0];
  if (!source) return null;
  const projects = [...new Set(boards.map((one) => one.project))];
  return (
    <>
      <Labelled label={t("board")}>
        {(id) => (
          <Select<string> value={source.id} onValueChange={(next) => next && setChosen(next)}>
            <SelectTrigger id={id} className="w-full">
              <SelectValue>{source.name}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {projects.map((project) => (
                <SelectGroup key={project}>
                  <SelectLabel>{project}</SelectLabel>
                  {boards
                    .filter((one) => one.project === project)
                    .map((one) => (
                      <SelectItem key={one.id} value={one.id}>
                        {one.name}
                      </SelectItem>
                    ))}
                </SelectGroup>
              ))}
            </SelectContent>
          </Select>
        )}
      </Labelled>
      <Shelf key={source.id} boardId={boardId} from={source.id} onDone={onDone} />
    </>
  );
}

/** One board's components, each drawn: those this one has under the same name already stay. */
function Shelf({ boardId, from, onDone }: { boardId: string; from: string; onDone: () => void }) {
  const t = useTranslations("design.library");
  const components = useTranslations("design.components");
  const theirs = useComponents(from);
  const own = useComponents(boardId);
  const held = new Set(own.data?.components.map((one) => one.name));
  return (
    <QueryState
      query={theirs}
      skeleton="h-64 w-full"
      error={t("loadError")}
      empty={{
        when: (data) => data.components.length === 0,
        icon: Component,
        title: components("empty.title"),
        description: components("empty.description"),
      }}
    >
      {(data) => (
        <Picking
          boardId={boardId}
          from={from}
          components={data.components}
          held={held}
          onDone={onDone}
        />
      )}
    </QueryState>
  );
}

function Picking({
  boardId,
  from,
  components,
  held,
  onDone,
}: {
  boardId: string;
  from: string;
  components: readonly ComponentDTO[];
  held: ReadonlySet<string>;
  onDone: () => void;
}) {
  const t = useTranslations("design.library");
  const take = useTakeComponents(boardId);
  const say = useOutcome("design.library.errors");
  const told = useTaken();
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const free = components.filter((one) => !held.has(one.name)).map((one) => one.name);
  const names = free.filter((name) => picked.has(name));
  // One request takes so many: the rest is taken by the next.
  const most = free.slice(0, DESIGN_LIMITS.taken);
  const whole = names.length >= most.length;
  const put = async () => {
    const made = await say(take.mutateAsync({ from, components: names.map((name) => ({ name })) }));
    onDone();
    if (made) told(made.value);
  };
  return (
    <div className="flex flex-col gap-3">
      <div className="flex min-h-(--size-input-sm) items-center justify-between gap-2">
        <p className="type-label text-muted-foreground">
          {t("count", { count: components.length })}
        </p>
        {free.length > 0 ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setPicked(new Set(whole ? [] : most))}
            className="-me-3"
          >
            {t(whole ? "none" : "all")}
          </Button>
        ) : null}
      </div>
      <ul aria-label={t("list")} className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {components.map(({ name, url }) => {
          const here = held.has(name);
          return (
            <li
              key={name}
              className="relative flex min-w-0 flex-col gap-2 rounded-surface p-2 has-data-checked:bg-selected"
            >
              <ComponentThumb url={url} title={calledOf(name)} />
              <Label className="gap-2 after:absolute after:inset-0">
                <Checkbox
                  checked={!here && picked.has(name)}
                  disabled={here}
                  onCheckedChange={(next) =>
                    setPicked(
                      new Set(next ? [...names, name] : names.filter((one) => one !== name)),
                    )
                  }
                />
                <span className="min-w-0 flex-1 truncate">{calledOf(name)}</span>
                {here ? (
                  <span className="type-caption text-muted-foreground">{t("held")}</span>
                ) : null}
              </Label>
            </li>
          );
        })}
      </ul>
      <Button
        disabled={names.length === 0 || names.length > DESIGN_LIMITS.taken}
        pending={take.isPending}
        onClick={() => void put()}
        className="self-end"
      >
        {t("take", { count: names.length })}
      </Button>
    </div>
  );
}

/** What a board took, said once: what came with it, and what stayed as it was. */
function useTaken() {
  const t = useTranslations("design.library");
  return ({ components, tokens, images, kept }: DesignTakenDTO) => {
    if (components.length + tokens.length + images.length === 0) toast.info(t("nothing"));
    else
      toast.success(
        t("taken", {
          components: components.length,
          tokens: tokens.length,
          images: images.length,
          kept: kept.length,
        }),
      );
  };
}
