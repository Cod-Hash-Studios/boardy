"use client";

import { useRenamePage } from "@app/data/modules/boards/hooks";
import type { PageTabDTO } from "@app/types/modules/boards/dto";
import { BOARD_LIMITS } from "@app/types/modules/boards/limits";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useOutcome } from "@/hooks/use-outcome";
import { loadable } from "@/lib/loadable";

/** The open page's menu, out of the board's first load. */
const PageMenu = loadable(() => import("./page-menu").then((m) => m.PageMenu));

/**
 * BRD-51: one page's tab. A press opens the page; for who arranges, a double press renames it in
 * place, and the open page's menu, beside its tab or by its context menu, offers to rename it or to
 * send it to the archives (a board keeps one page).
 */
export function PageTab({
  page,
  active,
  canEdit,
  last,
  onOpen,
  onArchived,
}: {
  page: PageTabDTO;
  active: boolean;
  canEdit: boolean;
  /** The board's only page, which stays. */
  last: boolean;
  onOpen: () => void;
  /** The page went to the archives: the board opens another. */
  onArchived: () => void;
}) {
  const t = useTranslations("boards.board.pageTab");
  const rename = useRenamePage();
  const say = useOutcome("boards.errors");
  const [naming, setNaming] = useState(false);
  const [menu, setMenu] = useState(false);
  const tab = useRef<HTMLButtonElement>(null);

  const save = async (name: string) => {
    setNaming(false);
    const next = name.trim();
    if (!next || next === page.name) return;
    await say(rename.mutateAsync({ id: page.id, name: next, revision: page.revision }));
  };

  const shown = naming ? (
    <Input
      aria-label={t("name")}
      defaultValue={page.name}
      maxLength={BOARD_LIMITS.pageName}
      autoFocus
      onFocus={(event) => event.currentTarget.select()}
      onBlur={(event) => void save(event.currentTarget.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") setNaming(false);
      }}
      className="h-(--size-input-sm) w-40"
    />
  ) : (
    <Button
      ref={tab}
      variant={active ? "secondary" : "ghost"}
      size="sm"
      aria-current={active ? "page" : undefined}
      data-page-id={page.id}
      // As the press lands: a name typed in another tab is left by it, and that field closing moves
      // this tab from under the pointer before a click is made.
      onMouseDown={active ? undefined : (event) => event.button === 0 && onOpen()}
      onClick={active ? undefined : onOpen}
      onDoubleClick={canEdit ? () => setNaming(true) : undefined}
      onContextMenu={
        canEdit
          ? (event) => {
              event.preventDefault();
              if (active) setMenu(true);
              else onOpen();
            }
          : undefined
      }
    >
      {page.name}
    </Button>
  );

  if (!canEdit || !active) return shown;
  return (
    <>
      {shown}
      {/* Beside the field too: taken away as it closes, it would give the keyboard to what had it before. */}
      <PageMenu
        page={page}
        last={last}
        open={menu}
        onOpenChange={setMenu}
        onRename={() => setNaming(true)}
        onArchived={onArchived}
        finalFocus={() => {
          if (!tab.current) return true;
          tab.current.focus();
          return false;
        }}
      />
    </>
  );
}
