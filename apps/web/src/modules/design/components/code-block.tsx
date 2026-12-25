"use client";

import { Download } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { CopyCode } from "./copy-code";

/** Past this many characters a code is shown in one colour: a page of a thousand spans draws slowly. */
const COLOURED = 60_000;

/** What takes a colour: a comment, a string, then a tag's name. */
const PARTS = /(\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->)|("[^"\n]*")|(<\/?[A-Za-z][\w.-]*)/g;

/** The code in pieces, each with its colour, whatever it says: only ever shown as text. */
function piecesOf(code: string): { from: number; text: string; tone: string | undefined }[] {
  const pieces: { from: number; text: string; tone: string | undefined }[] = [];
  let end = 0;
  const add = (to: number, tone?: string) => {
    if (to > end) pieces.push({ from: end, text: code.slice(end, to), tone });
    end = Math.max(end, to);
  };
  if (code.length <= COLOURED)
    for (const match of code.matchAll(PARTS)) {
      add(match.index);
      const tone = match[1]
        ? "text-muted-foreground"
        : match[2]
          ? "text-success-text"
          : "text-info-text";
      add(match.index + match[0].length, tone);
    }
  add(code.length);
  return pieces;
}

/** A file's code, to copy or to download under its name. */
export function CodeBlock({
  code,
  file,
  label,
  beside = false,
}: {
  code: string;
  /** `accueil.tsx` */
  file: string;
  label: string;
  /** Read beside another, whose copy is the one that matters. */
  beside?: boolean;
}) {
  const t = useTranslations("design.dev");
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {/* biome-ignore-start lint/a11y/noNoninteractiveTabindex: it scrolls, and a keyboard scrolls what it reaches */}
      <section
        aria-label={label}
        tabIndex={0}
        className="max-h-128 overflow-auto rounded-control bg-input-fill p-4 type-code outline-none focus-visible:focus-ring focus-visible:ring-ring"
      >
        <pre className="whitespace-pre-wrap wrap-anywhere">
          <code>
            {piecesOf(code).map(({ from, text, tone }) => (
              <span key={from} className={tone}>
                {text}
              </span>
            ))}
          </code>
        </pre>
      </section>
      {/* biome-ignore-end lint/a11y/noNoninteractiveTabindex: as above */}
      <div className="flex flex-wrap gap-2">
        <CopyCode code={code} size="sm" variant={beside ? "secondary" : "default"} />
        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            const address = URL.createObjectURL(new Blob([code], { type: "text/plain" }));
            const link = document.createElement("a");
            link.href = address;
            link.download = file;
            link.click();
            URL.revokeObjectURL(address);
          }}
        >
          <Download aria-hidden />
          {t("download")}
        </Button>
      </div>
    </div>
  );
}
