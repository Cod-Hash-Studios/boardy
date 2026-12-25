"use client";

import { useTranslations } from "next-intl";
import { ResponsiveDialog } from "@/components/responsive-dialog";
import { BOARD_SHORTCUTS, isMac, type Keys, TOOL_SHORTCUTS, WORDS_SHORTCUTS } from "../engine/keys";

/** The board's shortcuts, as this platform writes them (`BOARD · Menu`, « Raccourcis »). */
export function BoardShortcuts({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("boards.shortcuts");
  const tools = useTranslations("boards.board.tools");
  const words = useTranslations("boards.board.words");
  const mac = isMac();
  const keysOf = ({ keys }: { keys: Keys }) => (mac ? keys.mac : keys.other);
  return (
    <ResponsiveDialog open={open} onOpenChange={onOpenChange} title={t("title")} wide>
      <div className="grid items-start gap-x-(--spacing-section) gap-y-(--spacing-form) sm:grid-cols-2">
        <Rows rows={TOOL_SHORTCUTS.map((one) => ({ name: tools(one.id), keys: keysOf(one) }))} />
        <div className="flex flex-col gap-(--spacing-form)">
          <Rows rows={BOARD_SHORTCUTS.map((one) => ({ name: t(one.id), keys: keysOf(one) }))} />
          <section className="flex flex-col gap-2">
            <h3 className="type-body-strong">{words("bar")}</h3>
            <Rows
              rows={[
                ...WORDS_SHORTCUTS.map((one) => ({ name: words(one.id), keys: keysOf(one) })),
                { name: words("openLink"), keys: [mac ? "⌘" : "Ctrl", t("click")] },
              ]}
            />
          </section>
        </div>
      </div>
    </ResponsiveDialog>
  );
}

function Rows({ rows }: { rows: readonly { name: string; keys: readonly string[] }[] }) {
  return (
    <dl className="grid grid-cols-action items-center gap-x-(--spacing-field) gap-y-2">
      {rows.map(({ name, keys }) => (
        <div key={name} className="contents">
          <dt>{name}</dt>
          <dd className="flex justify-end gap-1">
            {keys.map((key) => (
              <kbd
                key={key}
                className="rounded-item bg-muted px-2 py-1 font-sans type-caption text-muted-foreground"
              >
                {key}
              </kbd>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  );
}
