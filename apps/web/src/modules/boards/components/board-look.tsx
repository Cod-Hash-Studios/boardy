"use client";

import { loadable } from "@/lib/loadable";
import type { EditingCanvasProps } from "../canvas/editing-canvas";

const EditingCanvas = loadable(() =>
  import("../canvas/editing-canvas").then((m) => m.EditingCanvas),
);

/** A page looked at and never written, the hand alone: a public link's (BRD-41), a version's (HIS-02). */
export function BoardLook(
  shown: Pick<EditingCanvasProps, "store" | "onEngine" | "useScreen" | "background" | "label">,
) {
  return <EditingCanvas {...shown} tool="hand" readOnly />;
}
