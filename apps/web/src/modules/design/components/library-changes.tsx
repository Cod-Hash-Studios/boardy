"use client";

import { useComponents, useDesignLibrary, useTakeComponents } from "@app/data/modules/design/hooks";
import type { DesignLibraryDTO } from "@app/types/modules/design/dto";
import { TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { ResponsiveDialog } from "@/components/responsive-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { useOutcome } from "@/hooks/use-outcome";
import { calledOf } from "../component-words";
import { useUndo } from "../use-undo";
import { ComponentThumb } from "./component-thumb";

type Changed = DesignLibraryDTO["changed"];

/** The components taken from another board whose original was written since, and the way to see them (DSG-22). */
export function LibraryChanges({ boardId }: { boardId: string }) {
  const t = useTranslations("design.library.changes");
  const { data } = useDesignLibrary(boardId);
  const [open, setOpen] = useState(false);
  if (!data || data.changed.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="type-label">{t("told", { count: data.changed.length })}</p>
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
        <Changes boardId={boardId} changed={data.changed} onDone={() => setOpen(false)} />
      </ResponsiveDialog>
    </div>
  );
}

function Changes({
  boardId,
  changed,
  onDone,
}: {
  boardId: string;
  changed: Changed;
  onDone: () => void;
}) {
  const t = useTranslations("design.library.changes");
  const take = useTakeComponents(boardId);
  const say = useOutcome("design.library.errors");
  const { undo } = useUndo();
  // Each by the file it was chosen on: one written since is no longer the one a person agreed to
  // lose. One changed here too is chosen by hand.
  const [picked, setPicked] = useState<Readonly<Record<string, string>>>(() =>
    Object.fromEntries(
      changed.filter((one) => !one.edited).map(({ name, sha256 }) => [name, sha256]),
    ),
  );
  const chosen = changed.filter(({ name, sha256 }) => picked[name] === sha256);
  const pick = ({ name, sha256 }: Changed[number], next: boolean) =>
    setPicked((was) => ({ ...was, [name]: next ? sha256 : "" }));

  /** Board after board, each all of it or nothing: a refusal stops there, and what was done is said. */
  const put = async () => {
    const done: string[] = [];
    let count = 0;
    for (const from of new Set(chosen.map((one) => one.from.id))) {
      const components = chosen
        .filter((one) => one.from.id === from)
        .map(({ name, sha256 }) => ({ name, over: sha256 }));
      const made = await say(take.mutateAsync({ from, components }));
      if (!made) break;
      count += made.value.replaced.length;
      if (made.value.id) done.push(made.value.id);
    }
    onDone();
    if (count === 0) return;
    toast.success(t("done", { count }), {
      action: {
        label: t("undo"),
        onClick: async () => {
          for (const id of done) await undo(id);
        },
      },
    });
  };
  return (
    <div className="flex flex-col gap-3">
      <ul aria-label={t("title")} className="flex flex-col gap-2">
        {changed.map((one) => (
          <li
            key={one.name}
            className="relative flex flex-col gap-2 rounded-surface p-3 has-data-checked:bg-selected"
          >
            <Label className="gap-2 after:absolute after:inset-0">
              <Checkbox
                checked={picked[one.name] === one.sha256}
                onCheckedChange={(next) => pick(one, next === true)}
              />
              <span className="min-w-0 flex-1 truncate">{calledOf(one.name)}</span>
              <span className="min-w-0 truncate type-caption text-muted-foreground">
                {t("from", { board: one.from.name })}
              </span>
            </Label>
            <div className="grid grid-cols-2 gap-2">
              <Side label={t("here")} boardId={boardId} name={one.name} />
              <Side label={t("there")} boardId={one.from.id} name={one.name} />
            </div>
            {one.edited ? (
              <p className="flex items-start gap-2 type-caption text-warning-text">
                <TriangleAlert aria-hidden className="size-4 shrink-0" />
                {t("edited")}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
      <Button
        disabled={chosen.length === 0}
        pending={take.isPending}
        onClick={() => void put()}
        className="self-end"
      >
        {t("update", { count: chosen.length })}
      </Button>
    </div>
  );
}

/** A component as one board draws it. */
function Side({ label, boardId, name }: { label: string; boardId: string; name: string }) {
  const { data } = useComponents(boardId);
  const url = data?.components.find((one) => one.name === name)?.url;
  return (
    <figure className="flex min-w-0 flex-col gap-1">
      {url ? (
        <ComponentThumb url={url} title={`${calledOf(name)}, ${label}`} />
      ) : (
        <Skeleton decorative className="h-26 w-full" />
      )}
      <figcaption className="type-caption text-muted-foreground">{label}</figcaption>
    </figure>
  );
}
