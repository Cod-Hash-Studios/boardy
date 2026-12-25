"use client";

import { useEffect } from "react";
import { guardPageZoom } from "../engine/page-zoom";

/** On every page that shows a board or its prototype: a pinch never zooms the page itself. */
export function PageZoomGuard() {
  useEffect(guardPageZoom, []);
  return null;
}
