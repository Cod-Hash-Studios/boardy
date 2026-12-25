"use client";

import { Radio as RadioPrimitive } from "@base-ui/react/radio";
import { RadioGroup as RadioGroupPrimitive } from "@base-ui/react/radio-group";
import { CheckIcon, RotateCcwIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { type CSSProperties, type ReactNode, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Hint } from "@/components/ui/tooltip";
import { hexOf, inkOn } from "@/lib/color";
import { cn } from "@/lib/utils";

/**
 * The colours offered before any other: sixteen of one strength, named in `common.color`, in the
 * order of the wheel, the neutrals last. A colour is stored as its `#rrggbb`.
 */
const SWATCHES = [
  { name: "orange", hex: "#ff7a45" },
  { name: "red", hex: "#e5484d" },
  { name: "pink", hex: "#e93d82" },
  { name: "plum", hex: "#ab4aba" },
  { name: "violet", hex: "#5b3df5" },
  { name: "indigo", hex: "#3e63dd" },
  { name: "blue", hex: "#1971c2" },
  { name: "sky", hex: "#0e9fd8" },
  { name: "teal", hex: "#12a594" },
  { name: "green", hex: "#0b8a6a" },
  { name: "grass", hex: "#46a758" },
  { name: "lime", hex: "#99d52a" },
  { name: "amber", hex: "#ffb224" },
  { name: "brown", hex: "#ad7f58" },
  { name: "slate", hex: "#8b8d98" },
  { name: "ink", hex: "#1c2024" },
] as const;

/**
 * The chart's hues, in the order of the wheel, each from its palest to its deepest: the fourth is
 * the swatch of that name above, the others that hue at one lightness for the whole row, so a row
 * reads as one strength and a column as one colour.
 */
const HUES = [
  { name: "red", tones: ["#ffebe9", "#fecdca", "#fe9b96", "#e5484d", "#6b1e20"] },
  { name: "orange", tones: ["#feece5", "#ffcebd", "#fca07d", "#ff7a45", "#6a2200"] },
  { name: "amber", tones: ["#fceeda", "#f6d5a7", "#e7af5c", "#ffb224", "#533702"] },
  { name: "lime", tones: ["#eaf4df", "#cde4b3", "#a4c974", "#99d52a", "#2e4600"] },
  { name: "grass", tones: ["#e4f6e5", "#bde8c1", "#84d08d", "#46a758", "#004b18"] },
  { name: "teal", tones: ["#dbf7f1", "#a7ebde", "#4cd3c0", "#12a594", "#014840"] },
  { name: "sky", tones: ["#e1f3fe", "#b1e3ff", "#62c7fb", "#0e9fd8", "#02435e"] },
  { name: "blue", tones: ["#e6f2ff", "#c1defe", "#86bffe", "#1971c2", "#013e72"] },
  { name: "violet", tones: ["#edeffe", "#d3d8ff", "#adb3ff", "#5b3df5", "#343375"] },
  { name: "pink", tones: ["#feeaef", "#fecbd8", "#fa99b5", "#e93d82", "#681d39"] },
] as const;
const TONES = ["palest", "pale", "light", "full", "deep"] as const;

/** The chart's first row, from white to black. */
const GREYS = [
  "#ffffff",
  "#f3f3f3",
  "#e4e4e4",
  "#cecece",
  "#b1b1b1",
  "#8f8f8f",
  "#6c6c6c",
  "#4a4a4a",
  "#2b2b2b",
  "#000000",
] as const;

/** Where the browser's picker opens while no colour is chosen; never shown as the colour worn. */
const NONE_YET = "#8b8d98";

const swatch = (hex: string) => ({ "--swatch": hex }) as CSSProperties;

/**
 * A round swatch: it grows a little under the pointer and gives under the press; chosen, it wears
 * its own colour as a ring a step off its edge, and a check drawn light or dark by the colour.
 */
const SWATCH =
  "relative grid size-7 shrink-0 place-items-center rounded-full bg-(--swatch) swatch-edge outline-transparent transition-[scale,outline-color] duration-(--duration-fast) ease-out swatch-ring touch-target hover:scale-110 focus-visible:focus-ring focus-visible:ring-ring active:scale-press data-checked:outline-(--swatch) [&_svg]:size-4";

/** A project's colour in a panel: a tile, lifted once chosen. */
const PROJECT_SWATCH =
  "relative grid aspect-square place-items-center rounded-item bg-(--swatch) swatch-edge transition-transform duration-(--duration-fast) ease-out outline-none hover:z-1 hover:scale-110 focus-visible:z-1 focus-visible:focus-ring focus-visible:ring-ring active:scale-press data-checked:z-1 data-checked:scale-110 data-checked:shadow-raised [&_svg]:size-4";

/**
 * A cell of the chart: it touches its neighbours, the four at the corners rounded (`CORNERS`); under the
 * pointer it comes forward, and chosen it stays there, a tile over the others.
 */
const CELL =
  "relative grid h-6 place-items-center bg-(--swatch) transition-transform duration-(--duration-fast) ease-out outline-none hover:z-1 hover:scale-125 hover:rounded-xs focus-visible:z-1 focus-visible:rounded-xs focus-visible:focus-ring focus-visible:ring-ring active:scale-press data-checked:z-1 data-checked:scale-125 data-checked:rounded-xs data-checked:shadow-raised [&_svg]:size-3";

/** The chart's corners by their place, each radio being followed by its hidden field; white is edged. */
const CORNERS: Record<number, string> = {
  0: "rounded-ss-control swatch-edge",
  9: "rounded-se-control",
  50: "rounded-es-control",
  59: "rounded-ee-control",
};

const INK = {
  light: "text-(--color-project-mark)",
  dark: "text-(--color-avatar-foreground)",
} as const;

/** A colour offered by its caller, under the name the caller gives it. */
export interface Swatch {
  hex: string;
  label: string;
}

/** One colour of a group of radios, wearing its check once chosen. */
function Choice({ hex, label, className }: Swatch & { className: string }) {
  return (
    <RadioPrimitive.Root
      value={hex}
      aria-label={label}
      title={label}
      style={swatch(hex)}
      className={className}
    >
      <RadioPrimitive.Indicator
        className={cn(
          "duration-(--duration-fast) ease-out animate-in fade-in-0 zoom-in-50",
          INK[inkOn(hex)],
        )}
      >
        <CheckIcon aria-hidden strokeWidth={3} />
      </RadioPrimitive.Indicator>
    </RadioPrimitive.Root>
  );
}

/**
 * One colour chosen among the swatches, or any other typed or picked: a radio group, the arrows
 * moving between its colours, and after them a button that opens a field for a colour of the
 * person's own, which wears that colour once it is the choice.
 */
function ColorPicker({
  value,
  onValueChange,
  label,
  swatches,
  className,
}: {
  /** `#rrggbb`, or `null` while none is chosen. */
  value: string | null;
  onValueChange: (hex: string) => void;
  /** The group's name: "Couleur du projet". */
  label: string;
  /** The colours offered in place of the sixteen: a page's backgrounds, pale ones and dark ones. */
  swatches?: readonly Swatch[];
  className?: string;
}) {
  const t = useTranslations("common.color");
  const id = useId();
  const offered = swatches ?? SWATCHES.map(({ name, hex }) => ({ hex, label: t(name) }));
  const own = value !== null && !offered.some(({ hex }) => hex === value);
  return (
    <Popover>
      <RadioGroupPrimitive
        data-slot="color-picker"
        aria-label={label}
        // A colour of the person's own, or none yet, checks none of the swatches.
        value={own || value === null ? "" : value}
        onValueChange={(next: unknown) => onValueChange(next as string)}
        className={cn("flex flex-wrap gap-2", className)}
      >
        {offered.map((one) => (
          <Choice key={one.hex} {...one} className={SWATCH} />
        ))}
        <PopoverTrigger
          render={
            <button
              type="button"
              aria-label={t("other")}
              aria-pressed={own}
              style={own && value ? swatch(value) : undefined}
              className={cn(SWATCH, own ? "outline-(--swatch)" : "swatch-any")}
            />
          }
        >
          {own && value ? (
            <CheckIcon aria-hidden strokeWidth={3} className={INK[inkOn(value)]} />
          ) : null}
        </PopoverTrigger>
      </RadioGroupPrimitive>
      <PopoverContent align="end" className="flex w-60 flex-col gap-2">
        <label htmlFor={id} className="type-label text-muted-foreground">
          {t("own")}
        </label>
        <OwnColor id={id} value={value} onValueChange={onValueChange} />
      </PopoverContent>
    </Popover>
  );
}

/**
 * The colour of what is selected, in a panel: the one worn first, its code beside it, and what
 * takes it back; then the project's own colours, by their names, and a chart of every hue at every
 * strength, as a phone's own picker draws it, its cells touching so it reads as one thing.
 */
function ColorPanel({
  value,
  onValueChange,
  label,
  project,
  unset,
  empty,
  onReset,
  reset,
}: {
  /** `#rrggbb`, or `null` while none is chosen. */
  value: string | null;
  onValueChange: (hex: string) => void;
  /** The group's name: "Remplissage". */
  label: string;
  /** The project's own colours. */
  project: readonly Swatch[];
  /** The CSS colour worn while none is chosen; without it the field shows none. */
  unset?: string | undefined;
  /** What the field says while none is chosen: "Aucun remplissage". */
  empty: string;
  /** Takes the colour chosen back; none while there is none to take. */
  onReset?: (() => void) | undefined;
  /** What that says: "Couleur par défaut". */
  reset: string;
}) {
  const t = useTranslations("common.color");
  const field = useRef<HTMLDivElement>(null);
  const chart: Swatch[] = [
    ...GREYS.map((hex, at) => ({
      hex,
      label: at === 0 ? t("white") : at === GREYS.length - 1 ? t("black") : t("grey", { step: at }),
    })),
    ...TONES.flatMap((tone, at) =>
      HUES.map(({ name, tones }) => ({
        hex: tones[at] ?? "",
        label: tone === "full" ? t(name) : t(`tones.${tone}`, { color: t(name) }),
      })),
    ),
  ];
  const group = {
    value: value ?? "",
    onValueChange: (next: unknown) => onValueChange(next as string),
  };
  return (
    <div className="flex flex-col gap-3">
      <div ref={field}>
        <OwnColor
          label={label}
          value={value}
          onValueChange={onValueChange}
          unset={unset}
          empty={empty}
        >
          {onReset ? (
            <Hint label={reset} side="top">
              <Button
                variant="ghost"
                size="icon"
                aria-label={reset}
                onClick={(event) => {
                  onReset();
                  // Pressed with a key, the button leaves with the focus: its field takes it.
                  if (event.detail === 0)
                    field.current
                      ?.querySelector<HTMLInputElement>("input:not([type=color])")
                      ?.focus();
                }}
              >
                <RotateCcwIcon />
              </Button>
            </Hint>
          ) : null}
        </OwnColor>
      </div>
      {project.length > 0 ? (
        <div className="flex flex-col gap-2">
          <span className="type-caption text-muted-foreground">{t("project")}</span>
          <RadioGroupPrimitive
            {...group}
            aria-label={`${label}, ${t("project")}`}
            className="grid grid-cols-8 gap-1"
          >
            {project.map((one) => (
              <Choice key={one.hex} {...one} className={PROJECT_SWATCH} />
            ))}
          </RadioGroupPrimitive>
        </div>
      ) : null}
      <RadioGroupPrimitive
        {...group}
        data-slot="color-chart"
        aria-label={label}
        className="grid grid-cols-10"
      >
        {chart.map((one, at) => (
          <Choice key={one.hex} {...one} className={cn(CELL, CORNERS[at])} />
        ))}
      </RadioGroupPrimitive>
    </div>
  );
}

/** A colour of the person's own: the browser's picker beside its code, each following the other. */
function OwnColor({
  value,
  onValueChange,
  unset = "transparent",
  id,
  label,
  empty = "#",
  children,
}: {
  value: string | null;
  onValueChange: (hex: string) => void;
  unset?: string | undefined;
  id?: string;
  /** The code's name, where no `<label>` gives it by the `id`. */
  label?: string;
  /** What the code's field says while no colour is chosen. */
  empty?: string;
  children?: ReactNode;
}) {
  const t = useTranslations("common.color");
  // What is being typed, kept while it is not yet a colour.
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <div className="flex items-center gap-2">
      <Input
        type="color"
        aria-label={t("pick")}
        // The browser's picker has no empty state: until a colour is chosen, its swatch is painted.
        value={value ?? NONE_YET}
        style={swatch(value ?? unset)}
        onChange={(event) => {
          setTyped(null);
          onValueChange(event.target.value.toLowerCase());
        }}
        className="w-(--size-input) shrink-0 cursor-pointer p-1 [&::-moz-color-swatch]:rounded-item [&::-moz-color-swatch]:border-0 [&::-moz-color-swatch]:bg-(--swatch)! [&::-moz-color-swatch]:swatch-edge [&::-webkit-color-swatch]:rounded-item [&::-webkit-color-swatch]:border-0 [&::-webkit-color-swatch]:bg-(--swatch)! [&::-webkit-color-swatch]:swatch-edge [&::-webkit-color-swatch-wrapper]:p-0"
      />
      <Input
        id={id}
        aria-label={label}
        value={typed ?? value ?? ""}
        placeholder={empty}
        maxLength={7}
        autoComplete="off"
        spellCheck={false}
        aria-invalid={typed !== null && hexOf(typed) === null ? true : undefined}
        onChange={(event) => {
          const hex = hexOf(event.target.value);
          setTyped(hex && hex === event.target.value ? null : event.target.value);
          if (hex) onValueChange(hex);
        }}
        onBlur={() => setTyped(null)}
        className="font-mono placeholder:font-sans"
      />
      {children}
    </div>
  );
}

export { ColorPanel, ColorPicker };
