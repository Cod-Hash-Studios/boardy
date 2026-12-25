"use client";

import { useTranslations } from "next-intl";
import { useState, useSyncExternalStore } from "react";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { PRESETS, type Preset, presetCookie, presetOf } from "@/lib/theme-preset";

const unsubscribe = () => () => {};

/** The preset `<html>` carries, which the root layout wrote from the cookie; none on the server. */
const shown = () => presetOf(document.documentElement.dataset.preset);
const unknown = () => null;

/**
 * The theme's preset, one of four: kept
 * in the `board-theme` cookie, which the root layout reads to paint the next
 * page in it, and set on `<html>` at once for this one. The light or dark
 * scheme is its own choice (`SchemePicker`).
 */
export function PresetPicker({ labelledBy }: { labelledBy?: string }) {
  const t = useTranslations("account.theme");
  const current = useSyncExternalStore(unsubscribe, shown, unknown);
  const [chosen, setChosen] = useState<Preset | null>(null);

  const choose = (value: string) => {
    const preset = presetOf(value);
    // biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API is not available in every supported browser.
    document.cookie = presetCookie(preset, window.location.protocol);
    document.documentElement.dataset.preset = preset;
    setChosen(preset);
  };

  return (
    <RadioGroup
      aria-label={labelledBy ? undefined : t("label")}
      aria-labelledby={labelledBy}
      value={chosen ?? current ?? null}
      onValueChange={choose}
      className="grid-cols-2 gap-(--spacing-form)"
    >
      {PRESETS.map((preset) => (
        <Label key={preset} className="flex items-center gap-2 type-body">
          <RadioGroupItem value={preset} />
          {t(`presets.${preset}`)}
        </Label>
      ))}
    </RadioGroup>
  );
}
