"use client";

import type { AiSourceSpan } from "@app/types";
import { HOUR, MINUTE, SECOND } from "@app/utils/time";
import { useTranslations } from "next-intl";
import { useFormatter } from "@/hooks/use-formatter";

/** Characters of material shown on each side of a passage. */
const CONTEXT = 80;

export interface Material {
  label: string;
  text?: string;
}

/**
 * The one rendering of an `AiSourceSpan`. A text passage shows highlighted in context. A page box
 * or an audio stretch shows as a labelled reference until page and transcript screens exist.
 * The material is the person's own text, not the AI's, so it shows as is.
 */
export function SourceSpan({
  span,
  materials,
}: {
  span: AiSourceSpan | null;
  materials: Readonly<Record<string, Material>>;
}) {
  const t = useTranslations("common.ai.source");
  const format = useFormatter();
  if (!span) return <p className="type-caption text-warning-text">{t("none")}</p>;
  const material = materials[span.material];
  const label = material?.label ?? span.material;
  switch (span.kind) {
    case "text": {
      const text = material?.text ?? "";
      const from = Math.max(0, span.start - CONTEXT);
      const to = Math.min(text.length, span.end + CONTEXT);
      return (
        <figure className="flex flex-col gap-1">
          <figcaption className="type-caption text-muted-foreground">
            {t("text", { material: label })}
          </figcaption>
          <blockquote className="rounded-control bg-muted px-3 py-2 type-body whitespace-pre-wrap">
            {from > 0 && "…"}
            {text.slice(from, span.start)}
            <mark className="rounded-item bg-warning-mark text-foreground">
              {text.slice(span.start, span.end)}
            </mark>
            {text.slice(span.end, to)}
            {to < text.length && "…"}
          </blockquote>
        </figure>
      );
    }
    case "page":
      return (
        <p className="type-caption text-muted-foreground">
          {t("page", {
            material: label,
            page: span.page + 1,
            x: format.number(span.box.x, { maximumFractionDigits: 0 }),
            y: format.number(span.box.y, { maximumFractionDigits: 0 }),
          })}
        </p>
      );
    case "audio":
      return (
        <p className="type-caption text-muted-foreground">
          {t("audio", { material: label, start: clock(span.startMs), end: clock(span.endMs) })}
        </p>
      );
  }
}

/** `m:ss`, or `h:mm:ss` past an hour. */
export function clock(ms: number): string {
  const hours = Math.floor(ms / HOUR);
  const minutes = Math.floor((ms % HOUR) / MINUTE);
  const rest = Math.floor((ms % MINUTE) / SECOND);
  const pad = (value: number) => String(value).padStart(2, "0");
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(rest)}` : `${minutes}:${pad(rest)}`;
}
