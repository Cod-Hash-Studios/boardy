"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { toast } from "@/components/ui/toast";

export const ARRIVED_TOAST = "board-arrived";

/**
 * Screens a read brought while none of them is in view (an agent wrote them, the board was left
 * empty and opened again): one sentence offers « Voir les nouveaux écrans », which fits the view on
 * them. It stays until they are in view, by that action or by the person's own camera.
 */
export function useArrivedToast(fit: (ids: ReadonlySet<string>) => void) {
  const t = useTranslations("boards.board.arrived");
  const fitted = useRef(fit);
  useEffect(() => {
    fitted.current = fit;
  });
  // A lasting toast outlives no page.
  useEffect(() => () => toast.dismiss(ARRIVED_TOAST), []);

  return (ids: ReadonlySet<string> | null) => {
    if (!ids) {
      toast.dismiss(ARRIVED_TOAST);
      return;
    }
    toast.info(t("text", { count: ids.size }), {
      id: ARRIVED_TOAST,
      lasting: true,
      action: { label: t("show"), onClick: () => fitted.current(ids) },
    });
  };
}
