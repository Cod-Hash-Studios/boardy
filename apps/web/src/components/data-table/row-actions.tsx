"use client";

import { type LucideIcon, MoreHorizontalIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ComponentProps, useRef, useState } from "react";
import { ConfirmAction } from "@/components/confirm-action";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Hint } from "@/components/ui/tooltip";
import { Link } from "@/i18n/navigation";

/**
 * What a row's menu offers: a page to go to, a link the unsaved-changes
 * guard sees as any link (`href`), or an act done at once or once its
 * `confirm` dialog says so (`onSelect`). A navigation is never an
 * `onSelect` calling the router. Its `icon` stands before
 * its label.
 */
export type RowAction =
  | { label: string; icon?: LucideIcon; href: ComponentProps<typeof Link>["href"] }
  | {
      label: string;
      icon?: LucideIcon;
      onSelect: () => void;
      destructive?: boolean;
      confirm?: { title: string; description?: string; confirmLabel: string };
    };

/**
 * A row's actions behind its menu's button. One that asks first opens its
 * confirmation once the menu has closed, and the focus comes back to the
 * button, or to the list when the action took the row away.
 */
export function RowActions({
  name,
  actions,
  busy,
}: {
  name: string;
  actions: readonly RowAction[];
  busy: boolean;
}) {
  const t = useTranslations("common.table");
  const button = useRef<HTMLButtonElement>(null);
  const confirming = useRef(false);
  const [asked, setAsked] = useState<Extract<RowAction, { onSelect: () => void }> | null>(null);
  const [open, setOpen] = useState(false);

  return (
    <>
      <DropdownMenu>
        <Hint label={t("actionsFor", { name })}>
          <DropdownMenuTrigger
            render={<Button ref={button} variant="ghost" size="icon-sm" pending={busy} />}
          >
            <MoreHorizontalIcon />
          </DropdownMenuTrigger>
        </Hint>
        <DropdownMenuContent
          align="end"
          className="w-auto min-w-56"
          finalFocus={() => {
            // The confirmation takes the focus; it gives it back on closing.
            const back = !confirming.current;
            confirming.current = false;
            return back;
          }}
        >
          {actions.map((action) =>
            "href" in action ? (
              <DropdownMenuItem key={action.label} render={<Link href={action.href} />}>
                {action.icon ? <action.icon aria-hidden /> : null}
                {action.label}
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem
                key={action.label}
                variant={action.destructive ? "destructive" : "default"}
                onSelect={() => {
                  if (!action.confirm) return action.onSelect();
                  confirming.current = true;
                  setAsked(action);
                  setOpen(true);
                }}
              >
                {action.icon ? <action.icon aria-hidden /> : null}
                {action.label}
              </DropdownMenuItem>
            ),
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {asked?.confirm && (
        <ConfirmAction
          open={open}
          onOpenChange={setOpen}
          anchor={button}
          title={asked.confirm.title}
          description={asked.confirm.description}
          confirmLabel={asked.confirm.confirmLabel}
          destructive={asked.destructive}
          onConfirm={asked.onSelect}
        />
      )}
    </>
  );
}
