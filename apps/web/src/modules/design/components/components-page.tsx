"use client";

import { useComponents } from "@app/data/modules/design/hooks";
import type { ComponentDTO } from "@app/types/modules/design/dto";
import { Component } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { BoardColumns, BoardPage, BoardSide } from "@/components/board-page";
import { NothingToShow, QueryState } from "@/components/query-state";
import { RowsSkeleton } from "@/components/skeletons";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useLeaveGuard } from "@/components/unsaved-changes";
import { Link, useRouter } from "@/i18n/navigation";
import { calledOf } from "../component-words";
import { ComponentGallery } from "./component-gallery";
import { ComponentOriginal } from "./component-original";
import { ComponentRepository } from "./component-repository";
import { ComponentSettings } from "./component-settings";
import { ComponentUse } from "./component-use";
import { ComponentsTab } from "./components-tab";

/** The board's components (DSG-10): their names, the one open with its values and states, its settings. */
export function ComponentsPage({
  board,
  chosen,
}: {
  board: { id: string; name: string; canEdit: boolean };
  /** The one its address names; the first when it names none. */
  chosen: string | undefined;
}) {
  const t = useTranslations("design.components");
  const router = useRouter();
  const leave = useLeaveGuard();
  const components = useComponents(board.id);
  // Kept while the board has it: one that sorts before it since takes no place of what is written.
  const [first, setFirst] = useState<string>();
  const held = components.data?.components;
  if (held?.[0] && !held.some((one) => one.name === first)) setFirst(held[0].name);
  const name = chosen ?? first;
  const params = { boardId: board.id };
  return (
    <BoardPage
      board={board}
      title={t("title")}
      actions={
        <Link
          href={{ pathname: "/boards/[boardId]/survey", params }}
          className={buttonVariants({ variant: "secondary", size: "sm" })}
        >
          {t("survey")}
        </Link>
      }
    >
      <QueryState
        query={components}
        skeleton={<ComponentsSkeleton />}
        error={t("loadError")}
        empty={{
          when: (data) => data.components.length === 0,
          icon: Component,
          title: t("empty.title"),
          description: t("empty.description"),
        }}
      >
        {(data) => {
          const open = data.components.find((one) => one.name === name);
          return (
            <BoardColumns
              start={
                <BoardSide tall aria-label={t("list")} className={LIST}>
                  <ComponentsTab
                    boardId={board.id}
                    chosen={name}
                    onChoose={(next) =>
                      leave(() =>
                        router.replace(
                          {
                            pathname: "/boards/[boardId]/components",
                            params,
                            query: { name: next },
                          },
                          { scroll: false },
                        ),
                      )
                    }
                  />
                </BoardSide>
              }
              end={open ? <Settings key={open.name} board={board} component={open} /> : null}
            >
              {open ? (
                <Shown key={open.name} board={board} component={open} />
              ) : (
                <NothingToShow icon={Component} title={t("title")} description={t("gone")} />
              )}
            </BoardColumns>
          );
        }}
      </QueryState>
    </BoardPage>
  );
}

const LIST = "overflow-hidden p-3 max-md:max-h-72";

/** The names, then a component and the picture of its values and states. */
function ComponentsSkeleton() {
  return (
    <BoardColumns
      start={
        <BoardSide tall className={LIST}>
          <RowsSkeleton rows={6} />
        </BoardSide>
      }
      end={
        <BoardSide side="end">
          <RowsSkeleton rows={4} />
        </BoardSide>
      }
    >
      <div className="flex flex-col gap-(--spacing-section)">
        <Skeleton decorative className="h-7 w-40" />
        <Skeleton decorative className="h-72 rounded-surface" />
      </div>
    </BoardColumns>
  );
}

/** What the open component is given, at the right as on the board. */
function Settings({
  board: { id: boardId, canEdit },
  component,
}: {
  board: { id: string; canEdit: boolean };
  component: ComponentDTO;
}) {
  const t = useTranslations("design.component");
  return (
    <BoardSide side="end" aria-label={t("sheet", { name: calledOf(component.name) })}>
      <p className="flex min-w-0 items-center gap-2 type-body-strong">
        <Component aria-hidden className="size-4 shrink-0 text-info-text" />
        <span className="truncate">{calledOf(component.name)}</span>
      </p>
      {canEdit ? (
        <ComponentSettings
          boardId={boardId}
          name={component.name}
          trial={<ComponentUse component={component} />}
        />
      ) : (
        <ComponentUse component={component} />
      )}
    </BoardSide>
  );
}

function Shown({
  board: { id: boardId, canEdit },
  component,
}: {
  board: { id: string; canEdit: boolean };
  component: ComponentDTO;
}) {
  const t = useTranslations("design.component");
  const [editing, setEditing] = useState(false);
  const name = calledOf(component.name);
  return (
    <article aria-label={name} className="flex flex-col gap-(--spacing-section)">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="type-title">{name}</h2>
        <div className="flex flex-wrap gap-2">
          <Link
            href={{
              pathname: "/boards/[boardId]/dev",
              params: { boardId },
              query: { part: component.name },
            }}
            className={buttonVariants({ variant: "secondary", size: "sm" })}
          >
            {t("code")}
          </Link>
          {canEdit && !editing && (
            <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
              {t("original.edit")}
            </Button>
          )}
        </div>
      </div>
      {component.faults.length > 0 && (
        <Alert variant="warning">
          <AlertTitle>{t("faults.intro", { file: component.path })}</AlertTitle>
          <AlertDescription>
            <ul className="flex flex-col gap-1">
              {component.faults.map((one) => (
                <li key={JSON.stringify(one)}>
                  {t("faults.text", {
                    fault: one.fault,
                    component: one.component,
                    name: one.name ?? "",
                    value: one.value ?? "",
                  })}
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}
      <ComponentGallery url={component.url} title={t("gallery", { name })} />
      {editing && (
        <ComponentOriginal
          boardId={boardId}
          component={component}
          onClose={() => setEditing(false)}
        />
      )}
      <ComponentRepository boardId={boardId} component={component} canEdit={canEdit} />
      <section className="flex flex-col gap-3">
        <h3 className="type-body-strong">{t("places", { count: component.screens.length })}</h3>
        <ul className="grid grid-cols-2 gap-x-6 lg:grid-cols-4 gap-y-2">
          {component.screens.map((screen) => (
            <li key={screen.id} className="min-w-0">
              <Link
                href={{
                  pathname: "/boards/[boardId]",
                  params: { boardId },
                  query: { page: screen.pageId, screen: screen.id },
                }}
                className="relative touch-target block truncate rounded-item type-body underline-offset-4 outline-none hover:underline focus-visible:focus-ring focus-visible:ring-ring"
              >
                {screen.title}
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </article>
  );
}
