"use client";

import { useComponents } from "@app/data/modules/design/hooks";
import type { ComponentDTO } from "@app/types/modules/design/dto";
import { folded } from "@app/utils/folded";
import { Component, SearchX } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { LiveRegion } from "@/components/live-region";
import { NothingToShow, QueryState } from "@/components/query-state";
import { SearchField } from "@/components/search-field";
import { RowsSkeleton } from "@/components/skeletons";
import { cn } from "@/lib/utils";
import { calledOf } from "../component-words";
import { ComponentThumb } from "./component-thumb";
import { KitOffer, type KitPlace } from "./kit-offer";
import { LibraryChanges } from "./library-changes";
import { LibraryOffer } from "./library-offer";

/**
 * The board's components by name, each with the screens that show it (DSG-10): drawn small in the
 * board's left panel, a line each beside the one open.
 */
export function ComponentsTab({
  boardId,
  chosen,
  drawn = false,
  start,
  onChoose,
}: {
  boardId: string;
  /** The one open, by its name. */
  chosen?: string | undefined;
  drawn?: boolean;
  /** Where a kit's screens land, for who may put one on the board, and what follows. */
  start?: KitPlace | undefined;
  onChoose: (name: string) => void;
}) {
  const t = useTranslations("design.components");
  const components = useComponents(boardId);
  return (
    // What a query draws takes the panel's height, and the list alone scrolls in it.
    <div className="flex min-h-0 flex-1 flex-col *:flex *:min-h-0 *:flex-1 *:flex-col">
      <QueryState
        query={components}
        skeleton={<RowsSkeleton rows={6} />}
        error={t("loadError")}
        empty={{
          when: (data) => data.components.length === 0,
          icon: Component,
          title: t("empty.title"),
          description: t("empty.description"),
          action: start ? (
            <>
              <KitOffer boardId={boardId} {...start} />
              <LibraryOffer boardId={boardId} />
            </>
          ) : undefined,
        }}
      >
        {(data) => (
          <>
            <Names components={data.components} chosen={chosen} drawn={drawn} onChoose={onChoose} />
            {start ? (
              <div className="flex shrink-0 flex-col gap-2 pt-3 empty:hidden">
                <LibraryChanges boardId={boardId} />
                <LibraryOffer boardId={boardId} />
              </div>
            ) : null}
          </>
        )}
      </QueryState>
    </div>
  );
}

function Names({
  components,
  chosen,
  drawn,
  onChoose,
}: {
  components: readonly ComponentDTO[];
  chosen: string | undefined;
  drawn: boolean;
  onChoose: (name: string) => void;
}) {
  const t = useTranslations("design.components");
  const [sought, setSought] = useState("");
  const found = components.filter((one) =>
    folded(calledOf(one.name)).includes(folded(sought.trim())),
  );
  const none = found.length === 0;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <SearchField label={t("search")} value={sought} onSearch={setSought} />
      <LiveRegion className="sr-only">{none ? t("none.title") : null}</LiveRegion>
      {none ? (
        <NothingToShow icon={SearchX} title={t("none.title")} description={t("none.description")} />
      ) : (
        <ul
          aria-label={t("list")}
          className={cn(
            "overflow-y-auto overscroll-contain",
            drawn ? "-mx-1 grid grid-cols-2 gap-y-1" : "-m-1 flex flex-col gap-1 p-1",
          )}
        >
          {found.map(({ name, url, screens }) => (
            <li
              key={name}
              className={cn(
                drawn &&
                  "relative flex min-w-0 flex-col gap-1 rounded-surface p-1 has-focus-visible:focus-ring has-focus-visible:ring-inset has-focus-visible:ring-ring",
                drawn && name === chosen && "bg-selected",
              )}
            >
              {drawn ? <ComponentThumb url={url} title={calledOf(name)} /> : null}
              <button
                type="button"
                aria-current={name === chosen ? "true" : undefined}
                aria-label={t("shown", { name: calledOf(name), count: screens.length })}
                onClick={() => onChoose(name)}
                className={cn(
                  "flex w-full items-center gap-2 text-left type-label outline-none",
                  drawn
                    ? "min-h-6 px-1 after:absolute after:inset-0"
                    : "min-h-(--size-input) rounded-control px-3 focus-visible:focus-ring focus-visible:ring-ring",
                  !drawn && (name === chosen ? "bg-selected" : "hover:bg-muted"),
                )}
              >
                {drawn ? null : (
                  <Component aria-hidden className="size-4 shrink-0 text-info-text" />
                )}
                <span title={calledOf(name)} className="min-w-0 flex-1 truncate">
                  {calledOf(name)}
                </span>{" "}
                {screens.length > 0 ? (
                  <span className="type-caption text-muted-foreground">{screens.length}</span>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
