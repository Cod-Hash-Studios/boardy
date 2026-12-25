"use client";

import { ApiRequestError } from "@app/data/api-client";
import { useChangeComponent, useComponent } from "@app/data/modules/design/hooks";
import type { ComponentDetailDTO, ComponentDTO } from "@app/types/modules/design/dto";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { QueryState } from "@/components/query-state";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { UnsavedChanges } from "@/components/unsaved-changes";
import { useOutcome } from "@/hooks/use-outcome";
import { useUndo } from "../use-undo";

interface Editing {
  boardId: string;
  component: ComponentDTO;
  onClose: () => void;
}

/** A component's own file, written again for every screen that shows it (DSG-12). */
export function ComponentOriginal(props: Editing) {
  const t = useTranslations("design.component");
  const detail = useComponent(props.boardId, props.component.name);
  return (
    <QueryState query={detail} skeleton="h-64 w-full" error={t("loadError")}>
      {(data) => <Editor {...props} read={data} />}
    </QueryState>
  );
}

function Editor({ boardId, component, onClose, read }: Editing & { read: ComponentDetailDTO }) {
  const t = useTranslations("design.component");
  const id = useId();
  const write = useChangeComponent(boardId);
  const say = useOutcome("design.errors");
  const { undo } = useUndo();
  // What was opened: someone else's write since is refused, never written over.
  const [opened] = useState(read);
  const [html, setHtml] = useState(read.html);
  const [since, setSince] = useState(false);
  const count = component.screens.length;
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <UnsavedChanges when={html !== opened.html} />
      <h3 id={id} className="type-body-strong">
        {component.path}
      </h3>
      <Textarea
        aria-labelledby={id}
        aria-invalid={since || undefined}
        aria-describedby={since ? `${id}-since` : undefined}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        rows={12}
        className="max-h-128 bg-card type-code md:type-code"
        value={html}
        onChange={(event) => setHtml(event.target.value)}
      />
      {since && (
        <p id={`${id}-since`} role="alert" className="type-body text-destructive-text">
          {t("original.since")}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          pending={write.isPending}
          disabled={html === opened.html || html.trim() === ""}
          onClick={async () => {
            const made = await say(
              write.mutateAsync({
                name: component.name,
                input: { where: "original", sha256: opened.sha256, html },
              }),
              {
                handled: (error) => {
                  const changed =
                    error instanceof ApiRequestError && error.code === "REVISION_CHANGED";
                  setSince(changed);
                  return changed;
                },
              },
            );
            if (!made) return;
            const change = made.value.id;
            onClose();
            if (change)
              toast.success(t("changed.everywhere", { count }), {
                action: { label: t("undo"), onClick: () => void undo(change) },
              });
          }}
        >
          {t("original.save", { count })}
        </Button>
        <Button variant="ghost" disabled={write.isPending} onClick={onClose}>
          {t("original.cancel")}
        </Button>
      </div>
    </section>
  );
}
