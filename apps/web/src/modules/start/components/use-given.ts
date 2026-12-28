"use client";

import { BOARD_FILE_MEDIA_TYPES } from "@app/types/modules/screens/enums";
import { useEffect, useEffectEvent, useState } from "react";

export const isImage = ({ type }: Blob) =>
  (BOARD_FILE_MEDIA_TYPES as readonly string[]).includes(type);

const writes = (target: EventTarget | null) =>
  target instanceof HTMLElement && target.closest("input, textarea") !== null;

/**
 * What is handed to the page from outside it: files dropped anywhere on it (STA-07), an image or an
 * address pasted while no field takes it. Answers whether files are held over the page.
 */
export function useGiven({
  onFiles,
  onAddress,
  enabled,
}: {
  onFiles: (files: File[]) => void;
  onAddress: (address: string) => void;
  enabled: boolean;
}): boolean {
  const [over, setOver] = useState(false);
  const files = useEffectEvent(onFiles);
  const address = useEffectEvent(onAddress);
  useEffect(() => {
    if (!enabled) return;
    const holds = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;
    const onDragOver = (event: DragEvent) => {
      if (!holds(event)) return;
      event.preventDefault();
      setOver(true);
    };
    const onDragLeave = (event: DragEvent) => {
      if (event.relatedTarget === null) setOver(false);
    };
    const onDrop = (event: DragEvent) => {
      if (!holds(event)) return;
      event.preventDefault();
      setOver(false);
      files([...(event.dataTransfer?.files ?? [])]);
    };
    const onPaste = (event: ClipboardEvent) => {
      const pasted = [...(event.clipboardData?.files ?? [])];
      if (pasted.length > 0) {
        event.preventDefault();
        files(pasted);
      } else if (!writes(event.target)) {
        address(event.clipboardData?.getData("text/plain").trim() ?? "");
      }
    };
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
      window.removeEventListener("paste", onPaste);
    };
  }, [enabled]);
  return over && enabled;
}
