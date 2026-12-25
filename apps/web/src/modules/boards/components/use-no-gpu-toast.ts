"use client";

import { useTranslations } from "next-intl";
import { toast } from "@/components/ui/toast";

/** Whether it was said since the app opened: read once, it comes back neither with a page nor a board. */
let isSaid = false;

/**
 * A browser that draws with no graphics card, its hardware acceleration off or its graphics process
 * fallen: every board is slow in it, and the person would think it is the app. One sentence says
 * why and what to do, and stays until it is closed, wherever they go meanwhile.
 */
export function useNoGpuToast(): () => void {
  const t = useTranslations("boards.board.noGpu");
  return () => {
    if (isSaid) return;
    isSaid = true;
    toast.warning(t("title"), { id: "no-gpu", lasting: true, description: t("description") });
  };
}
