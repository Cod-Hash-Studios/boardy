"use client";

import type { NewElement } from "@app/types/modules/screens/inputs";
import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Hint } from "@/components/ui/tooltip";

const IMAGE = /\.(?:png|jpe?g|webp|gif|svg)$/;
const WRITTEN = ["title", "text", "button"] as const;

/** What a person adds in the block picked, or after any other element (BRD-58). */
export function AddElement({
  inside,
  images,
  parts,
  disabled,
  onOpenChange,
  onAdd,
}: {
  inside: boolean;
  /** The project's files, by their paths, and the board's parts. */
  images: readonly string[];
  parts: readonly string[];
  disabled: boolean;
  onOpenChange: (open: boolean) => void;
  onAdd: (element: NewElement) => void;
}) {
  const t = useTranslations("boards.board.element.add");
  const files = [
    { what: "image", paths: images.filter((path) => IMAGE.test(path)) },
    { what: "part", paths: parts },
  ] as const;
  const label = t(inside ? "inside" : "after");
  return (
    <DropdownMenu onOpenChange={onOpenChange}>
      <Hint label={label} side="bottom">
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" disabled={disabled} />}>
          <Plus aria-hidden />
        </DropdownMenuTrigger>
      </Hint>
      <DropdownMenuContent align="end" className="w-48">
        {WRITTEN.map((what) => (
          <DropdownMenuItem key={what} onSelect={() => onAdd({ what, words: t(`words.${what}`) })}>
            {t(`what.${what}`)}
          </DropdownMenuItem>
        ))}
        <DropdownMenuItem onSelect={() => onAdd({ what: "block" })}>
          {t("what.block")}
        </DropdownMenuItem>
        {files.map(({ what, paths }) =>
          paths.length > 0 ? (
            <DropdownMenuSub key={what}>
              <DropdownMenuSubTrigger>{t(`what.${what}`)}</DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="max-h-72 w-56">
                {paths.map((src) => (
                  <DropdownMenuItem key={src} onSelect={() => onAdd({ what, src })}>
                    <span className="min-w-0 flex-1 truncate">
                      {src.slice(src.indexOf("/") + 1)}
                    </span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ) : null,
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
