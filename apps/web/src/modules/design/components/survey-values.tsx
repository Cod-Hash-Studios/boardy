"use client";

import type { DesignGroupDTO, DesignSurveyDTO } from "@app/types/modules/design/dto";
import { ArrowRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId } from "react";
import { Swatch } from "@/components/swatch";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Toggle } from "@/components/ui/toggle";
import { short } from "@/lib/tokens";
import { cn } from "@/lib/utils";
import { type Choices, isTaken, nameOf, naming, taking, typedName } from "../survey-lines";

/** The shades drawn beside a colour; the others are counted. */
const SHADES = 7;

interface Shown {
  survey: DesignSurveyDTO;
  choices: Choices;
  /** `null` for who may only look. */
  onChoose: ((choices: Choices) => void) | null;
}

const othersOf = (group: DesignGroupDTO) =>
  group.values.map((one) => one.value).filter((value) => value !== group.value);

/** The colours to keep, before they are read. */
export function SurveySkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <Skeleton decorative className="h-5 w-52" />
      <Skeleton decorative className="h-4 w-80 max-w-full" />
      <div className="flex flex-col gap-3 pt-2">
        {["w-24", "w-16", "w-28", "w-20", "w-24", "w-32", "w-16", "w-24"].map((width, row) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: identical stand-ins, never reordered.
          <div key={row} className="flex items-center gap-3">
            <Skeleton decorative className="size-6 rounded-full" />
            <Skeleton decorative className="h-7 w-10 rounded-item" />
            <Skeleton decorative className={cn("h-4", width)} />
            <Skeleton decorative className="ms-auto h-4 w-16 md:w-32" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Each colour to keep, the shades it gathers before it. */
export function SurveyColors({
  survey,
  choices,
  wrong,
  onChoose,
}: Shown & { wrong: ReadonlyMap<string, "badName" | "sameName"> }) {
  const t = useTranslations("design.survey");
  const groups = survey.groups.filter((group) => group.kind === "color");
  if (groups.length === 0) return null;
  const gathers = groups.some((group) => othersOf(group).length > 0);
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="type-heading">
          {t("color.title", { count: survey.distinct.color, kept: groups.length })}
        </h2>
        <p className="type-body text-muted-foreground">
          {t(onChoose ? "color.noteNamed" : "color.note")}
        </p>
      </div>
      <ul className="quiet-fields flex flex-col gap-3 md:gap-1">
        {groups.map((group) => (
          <Colour
            key={group.token}
            group={group}
            gathers={gathers}
            choices={choices}
            wrong={wrong.get(group.token)}
            onChoose={onChoose}
          />
        ))}
      </ul>
    </section>
  );
}

function Colour({
  group,
  gathers,
  choices,
  wrong,
  onChoose,
}: Pick<Shown, "choices" | "onChoose"> & {
  group: DesignGroupDTO;
  /** One of the rows gathers shades: each keeps their room, so the colours kept stand in a column. */
  gathers: boolean;
  wrong: "badName" | "sameName" | undefined;
}) {
  const t = useTranslations("design.survey");
  const said = useId();
  const shades = othersOf(group);
  const name = nameOf(group, choices);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 md:min-h-(--size-input)">
      <span
        aria-hidden
        className={cn(
          "flex items-center justify-end gap-3 empty:hidden max-md:order-last max-md:w-full max-md:justify-start",
          gathers && "w-52 md:empty:flex",
        )}
      >
        {shades.length > 0 && (
          <>
            {shades.length > SHADES && (
              <span className="type-caption text-muted-foreground max-md:order-last">
                {t("more", { count: shades.length - SHADES })}
              </span>
            )}
            <span className="flex -space-x-2">
              {shades.slice(0, SHADES).map((value) => (
                <Swatch key={value} color={value} round className="size-6" />
              ))}
            </span>
            <ArrowRight className="size-4 shrink-0 text-muted-foreground max-md:-rotate-90" />
          </>
        )}
      </span>
      <Swatch color={group.value} className="h-7 w-10" />
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
        {group.known || !onChoose ? (
          <span className="type-body-strong">{short(group.token)}</span>
        ) : (
          <Input
            className="-ms-2 w-40 bg-transparent px-2 type-body-strong hover:bg-card focus-visible:bg-card md:type-body-strong"
            autoComplete="off"
            spellCheck={false}
            aria-label={t("name", { value: group.value })}
            aria-invalid={wrong !== undefined}
            aria-describedby={wrong ? said : undefined}
            value={name}
            onChange={(event) => onChoose(naming(choices, group, typedName(event.target.value)))}
          />
        )}
        <span className="type-code text-muted-foreground">{group.value}</span>
        {wrong && (
          <span id={said} className="type-caption text-destructive-text">
            {t(wrong)}
          </span>
        )}
      </span>
      <span className="type-label text-muted-foreground tabular-nums max-md:order-last max-md:w-full">
        {t("places", { uses: group.uses, files: group.files.length })}
      </span>
      {onChoose && (
        <Checkbox
          aria-label={t("take", { token: name, value: group.value })}
          checked={isTaken(group, choices)}
          onCheckedChange={(taken) => onChoose(taking(choices, group, taken))}
        />
      )}
    </li>
  );
}

const pixels = (value: string) => value.replace(/px$/, "");
/** Past it a corner is a half circle whatever the box, however long it is written. */
const PILL = 500;

/** Each text size or corner to keep, pressed while it is taken, and those it gathers. */
export function SurveyLengths({
  kind,
  survey,
  choices,
  onChoose,
}: Shown & { kind: "size" | "radius" }) {
  const t = useTranslations("design.survey");
  const groups = survey.groups
    .filter((group) => group.kind === kind)
    .sort((a, b) => Number.parseFloat(a.value) - Number.parseFloat(b.value));
  if (groups.length === 0) return null;
  return (
    <section className="flex flex-col gap-4">
      <h2 className="type-heading">
        {t(`${kind}.title`, { count: survey.distinct[kind], kept: groups.length })}
      </h2>
      <ul className="flex flex-wrap gap-2">
        {groups.map((group) => {
          const others = othersOf(group).map(pixels);
          const pill = kind === "radius" && Number.parseFloat(group.value) >= PILL;
          // Called as it is drawn, so that who says what they see reaches it.
          const value = pill
            ? `${t("pill")}, ${pixels(group.value)} px`
            : group.value.replace(/px$/, " px");
          return (
            <li key={group.token} className="flex max-w-48 min-w-12 flex-col items-center gap-1">
              <Toggle
                disabled={!onChoose}
                className="min-w-full text-muted-foreground data-pressed:bg-card data-pressed:text-foreground data-pressed:shadow-raised data-pressed:hover:bg-background data-pressed:hover:text-foreground dark:data-pressed:bg-popover dark:data-pressed:hover:bg-secondary"
                aria-label={
                  others.length ? t("length", { value, values: others.join(", ") }) : value
                }
                pressed={isTaken(group, choices)}
                onPressedChange={(taken) => onChoose?.(taking(choices, group, taken))}
              >
                {pill ? t("pill") : pixels(group.value)}
              </Toggle>
              {others.length > 0 && (
                <span aria-hidden className="type-caption text-muted-foreground">
                  {others.join(" · ")}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
