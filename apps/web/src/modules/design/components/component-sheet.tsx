"use client";

import { useComponents } from "@app/data/modules/design/hooks";
import type { ComponentDTO } from "@app/types/modules/design/dto";
import { Component, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { BoardPanel } from "@/components/board-panel";
import { NothingToShow, QueryState } from "@/components/query-state";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import type { KeepDesign } from "@/lib/design-change";
import { calledOf } from "../component-words";
import { ComponentSettings } from "./component-settings";
import { ComponentThumb } from "./component-thumb";

/**
 * A component over the board's right edge, where an element's own panel stands (DSG-23): what it is
 * given everywhere it shows, or in one place, and the way to each screen that shows it.
 */
export function ComponentSheet({
  boardId,
  name,
  canEdit,
  keep,
  onScreen,
  onPage,
  onClose,
}: {
  boardId: string;
  /** `bouton` */
  name: string;
  canEdit: boolean;
  /** The board's undo, where a change made here is kept. */
  keep: KeepDesign;
  onScreen: (screen: ComponentDTO["screens"][number]) => void;
  /** Its own page: every value and state, its text, its code. */
  onPage: () => void;
  onClose: () => void;
}) {
  const t = useTranslations("design.component");
  const list = useTranslations("design.components");
  const components = useComponents(boardId);
  return (
    <BoardPanel aria-label={t("sheet", { name: calledOf(name) })}>
      <div className="flex items-center gap-1">
        <Component aria-hidden className="me-1 size-4 shrink-0 text-info-text" />
        <h2 className="min-w-0 flex-1 truncate type-body-strong">{calledOf(name)}</h2>
        <Hint label={t("close")} side="bottom">
          <Button variant="ghost" size="icon-sm" onClick={onClose}>
            <X aria-hidden />
          </Button>
        </Hint>
      </div>
      <QueryState query={components} skeleton="h-64 w-full" error={t("loadError")}>
        {(data) => {
          const component = data.components.find((one) => one.name === name);
          if (!component)
            return (
              <NothingToShow icon={Component} title={list("title")} description={list("gone")} />
            );
          return (
            <div className="flex flex-col gap-5">
              <ComponentThumb url={component.url} title={calledOf(name)} />
              {canEdit ? (
                <ComponentSettings boardId={boardId} name={name} first="everywhere" keep={keep} />
              ) : null}
              <section className="flex flex-col gap-1">
                <h3 className="type-label">{t("places", { count: component.screens.length })}</h3>
                <ul className="-mx-2 flex flex-col">
                  {component.screens.map((screen) => (
                    <li key={screen.id}>
                      <button
                        type="button"
                        onClick={() => onScreen(screen)}
                        className="flex min-h-(--size-input-sm) w-full items-center rounded-control px-2 text-left type-body outline-none hover:bg-muted focus-visible:focus-ring focus-visible:ring-ring"
                      >
                        <span className="min-w-0 truncate">{screen.title}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
              <Button variant="secondary" size="sm" onClick={onPage}>
                {t("page")}
              </Button>
            </div>
          );
        }}
      </QueryState>
    </BoardPanel>
  );
}
