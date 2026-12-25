"use client";

import { useTranslations } from "next-intl";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

/**
 * `DiscardChanges`' alert dialog (`unsaved-changes.tsx`), in a module of its
 * own that it loads when it is first asked.
 */
export function DiscardDialog({
  open,
  returnTo = null,
  onKeep,
  onDiscard,
}: {
  open: boolean;
  returnTo?: HTMLElement | null;
  onKeep: () => void;
  onDiscard: () => void;
}) {
  const t = useTranslations("common.unsaved");
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onKeep()}>
      <AlertDialogContent finalFocus={() => (returnTo?.isConnected ? returnTo : true)}>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("title")}</AlertDialogTitle>
          <AlertDialogDescription>{t("description")}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("keep")}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onDiscard}>
            {t("discard")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
