"use client";

import type { StyleProperty } from "@app/types/modules/screens/enums";
import { TextAlignCenter, TextAlignEnd, TextAlignStart } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useId } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useTyped } from "@/hooks/use-typed";
import { nameIn, short, type Token } from "@/lib/tokens";
import { cn } from "@/lib/utils";
import { ValueField } from "./value-field";

interface FieldsProps {
  value: (property: StyleProperty) => string | null | undefined;
  tokens: readonly Token[];
  disabled: boolean;
  onStyle: (values: Partial<Record<StyleProperty, string | null>>) => void;
  /** Values dragged, seen on the screen and not written; `null` when given up. */
  onTry: (values: Partial<Record<StyleProperty, string>> | null) => void;
  onToken: ((name: string) => void) | undefined;
}

/** The properties shown as a value of their own: the others make a block's layout (`LayoutFields`). */
type Shown = Exclude<
  StyleProperty,
  "display" | "flex-direction" | "justify-content" | "align-items"
>;

function Value({
  property,
  layout,
  value,
  tokens,
  disabled,
  onStyle,
  onTry,
  onToken,
}: FieldsProps & { property: Shown; layout?: "row" | "cell" }) {
  const t = useTranslations("boards.board.element");
  return (
    <ValueField
      property={property}
      label={t(`properties.${property}`)}
      layout={layout}
      value={value(property)}
      tokens={tokens}
      disabled={disabled}
      onCommit={(next) => onStyle({ [property]: next })}
      onTry={(next) => onTry(next === null ? null : { [property]: next })}
      onToken={onToken}
    />
  );
}

const NAME = "w-20 shrink-0 truncate type-label text-muted-foreground";

/** What a group of values is of, under the element's own name. */
function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h3 id={id} className="pb-1 type-body-strong">
        {title}
      </h3>
      {children}
    </section>
  );
}

/** A property with a few short words for values, chosen in one press, beside its name or on its own. */
function Choice({
  label,
  named = true,
  value,
  options,
  disabled,
  onChoose,
}: {
  label: string;
  /** Its name stands before it; without it, the words say what they set. */
  named?: boolean;
  value: string | null | undefined;
  options: readonly { value: string; name: string; icon?: ReactNode }[];
  disabled: boolean;
  onChoose: (value: string) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      {named ? (
        <span aria-hidden className={NAME}>
          {label}
        </span>
      ) : null}
      <ToggleGroup
        type="single"
        variant="segment"
        aria-label={label}
        value={value ?? ""}
        onValueChange={(next) => next && onChoose(next)}
        className="min-w-0 flex-1"
      >
        {options.map(({ value: option, name, icon }) => (
          <ToggleGroupItem
            key={option}
            value={option}
            disabled={disabled}
            aria-label={icon ? name : undefined}
            title={icon ? name : undefined}
          >
            {icon ?? name}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}

/** An element's own words, `null` when others are among them: those are typed on the page. */
export function Words({
  words,
  disabled,
  onCommit,
}: {
  words: string | null;
  disabled: boolean;
  /** Resolves to whether they were written. */
  onCommit: (text: string) => Promise<boolean>;
}) {
  const t = useTranslations("boards.board.element");
  const field = useTyped(words ?? "", onCommit);
  if (words === null)
    return <p className="type-caption text-muted-foreground">{t("mixedWords")}</p>;
  return (
    <Textarea
      aria-label={t("words")}
      rows={1}
      className="min-h-(--size-input-sm) shrink-0"
      disabled={disabled}
      {...field}
    />
  );
}

const WEIGHTS = ["400", "500", "600", "700"] as const;
const ALIGNS = [
  ["start", TextAlignStart],
  ["center", TextAlignCenter],
  ["end", TextAlignEnd],
] as const;
const SIDE: Record<string, string> = { left: "start", right: "end" };
const NAMED_WEIGHT: Record<string, string> = { normal: "400", bold: "700" };

export function TextFields(props: FieldsProps) {
  const t = useTranslations("boards.board.element");
  const { value, disabled, onStyle } = props;
  const align = value("text-align");
  const set = value("font-weight");
  const weight = set && (NAMED_WEIGHT[set] ?? set);
  const known = WEIGHTS.find((each) => each === weight);
  const token = weight && nameIn(weight);
  const said = token ? short(token) : weight;
  const heavy = useId();
  return (
    <div className="flex flex-col gap-2">
      <Value {...props} property="font-family" />
      <div className="flex items-center gap-2">
        <label htmlFor={heavy} className={NAME}>
          {t("properties.font-weight")}
        </label>
        <Select<string>
          value={weight ?? ""}
          disabled={disabled}
          onValueChange={(next) => next && onStyle({ "font-weight": next })}
        >
          <SelectTrigger
            id={heavy}
            size="sm"
            className={cn("min-w-0 flex-1", token && "bg-info-tint text-info-text")}
          >
            <SelectValue className={weight ? undefined : "text-muted-foreground"}>
              {known ? t(`weights.${known}`) : (said ?? t(set === null ? "mixed" : "unset"))}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {WEIGHTS.map((each) => (
              <SelectItem key={each} value={each}>
                {t(`weights.${each}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <Value {...props} property="font-size" />
      <Value {...props} property="line-height" />
      <Value {...props} property="letter-spacing" />
      <Value {...props} property="color" />
      <Choice
        label={t("properties.text-align")}
        value={align && (SIDE[align] ?? align)}
        options={ALIGNS.map(([each, Icon]) => ({
          value: each,
          name: t(`aligns.${each}`),
          icon: <Icon aria-hidden />,
        }))}
        disabled={disabled}
        onChoose={(next) => onStyle({ "text-align": next })}
      />
    </div>
  );
}

export function ImageFields({
  src,
  alt,
  images,
  onImage,
  ...props
}: FieldsProps & {
  src: string;
  alt: string | null;
  images: readonly { path: string; url: string }[];
  onImage: (change: { src?: string; alt?: string }) => Promise<boolean>;
}) {
  const t = useTranslations("boards.board.element");
  const hint = useId();
  const described = useTyped(alt ?? "", (text) => onImage({ alt: text }));
  const shown = images.find(({ path }) => path === src);
  const others = images.filter(({ path }) => /\.(?:png|jpe?g|webp|gif|svg)$/.test(path));
  const fit = props.value("object-fit");
  const position = props.value("object-position");
  return (
    <div className="flex flex-col gap-3">
      {shown || others.length > 0 ? (
        <div className="relative">
          {shown ? (
            // biome-ignore lint/performance/noImgElement: a signed address of the screens' origin, which the image optimiser cannot read
            <img
              src={shown.url}
              alt=""
              className="h-40 w-full rounded-control bg-input-fill object-contain"
            />
          ) : (
            <p className="grid h-20 place-items-center rounded-control bg-input-fill px-4 pb-10 type-caption text-muted-foreground">
              <span className="max-w-full truncate">{src || t("noImage")}</span>
            </p>
          )}
          {others.length > 0 ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={props.disabled}
                    className="absolute end-2 bottom-2 shadow-raised"
                  />
                }
              >
                {t("replace")}
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="max-h-72 w-64">
                {others.map(({ path, url }) => (
                  <DropdownMenuItem
                    key={path}
                    onSelect={() => {
                      if (path !== src) void onImage({ src: path });
                    }}
                  >
                    {/* biome-ignore lint/performance/noImgElement: as above */}
                    <img
                      src={url}
                      alt=""
                      loading="lazy"
                      className="size-8 shrink-0 rounded-item bg-muted object-cover"
                    />
                    <span className="min-w-0 flex-1 truncate">{path.slice("assets/".length)}</span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      ) : null}
      <Choice
        label={t("properties.object-fit")}
        value={fit}
        options={[
          { value: "cover", name: t("fits.cover") },
          { value: "contain", name: t("fits.contain") },
        ]}
        disabled={props.disabled}
        onChoose={(next) => props.onStyle({ "object-fit": next })}
      />
      {fit === "cover" ? (
        <NinePoints
          label={t("properties.object-position")}
          // In the middle until a place is set, as a browser draws it.
          value={position === undefined ? "50% 50%" : position}
          disabled={props.disabled}
          onChoose={(x, y) => props.onStyle({ "object-position": `${SHARE[x]} ${SHARE[y]}` })}
          is={(position, x, y) => position === `${SHARE[x]} ${SHARE[y]}`}
        />
      ) : null}
      <div className="flex flex-col gap-1">
        <div className="flex items-start gap-2">
          <span aria-hidden className={cn(NAME, "flex h-(--size-input-sm) items-center")}>
            {t("describeShort")}
          </span>
          <Textarea
            aria-label={t("describe")}
            aria-describedby={hint}
            rows={1}
            className={cn(
              "min-h-(--size-input-sm) min-w-0 flex-1",
              alt === null && "bg-warning-tint",
            )}
            disabled={props.disabled}
            {...described}
          />
        </div>
        <p id={hint} className="ps-22 type-caption text-muted-foreground">
          {alt === null ? <span className="text-warning-text">{t("noDescription")} </span> : null}
          {t("describeWhy")}
        </p>
      </div>
    </div>
  );
}

const POINTS = ["start", "center", "end"] as const;
type Point = (typeof POINTS)[number];
const SHARE: Record<Point, string> = { start: "0%", center: "50%", end: "100%" };

/** A place among nine, the way an element's content or an image sits in its room. */
function NinePoints({
  label,
  value,
  disabled,
  is,
  onChoose,
}: {
  label: string;
  value: string | null | undefined;
  disabled: boolean;
  is: (value: string, x: Point, y: Point) => boolean;
  onChoose: (x: Point, y: Point) => void;
}) {
  const t = useTranslations("boards.board.element");
  const all = POINTS.flatMap((y) => POINTS.map((x) => ({ x, y, key: `${x} ${y}` })));
  const now = value ? all.find(({ x, y }) => is(value, x, y)) : undefined;
  return (
    <div className="flex items-start gap-2">
      <span aria-hidden className={cn(NAME, "flex h-(--size-input-sm) items-center")}>
        {label}
      </span>
      <ToggleGroup
        type="single"
        size="sm"
        aria-label={label}
        value={now?.key ?? ""}
        onValueChange={(next) => {
          const point = all.find(({ key }) => key === next);
          if (point) onChoose(point.x, point.y);
        }}
        className="grid grid-cols-3 gap-0 rounded-control bg-input-fill p-1"
      >
        {all.map(({ x, y, key }) => (
          <ToggleGroupItem
            key={key}
            value={key}
            disabled={disabled}
            aria-label={t("point", { x: t(`points.x.${x}`), y: t(`points.y.${y}`) })}
            className="size-7 min-w-0 p-0 text-muted-foreground hover:bg-transparent data-pressed:bg-transparent data-pressed:text-foreground data-pressed:hover:bg-transparent data-pressed:hover:text-foreground"
          >
            <span
              aria-hidden
              className="size-3 scale-30 rounded-full bg-current transition-transform duration-(--duration-fast) group-hover/toggle:scale-60 group-data-pressed/toggle:scale-100 group-data-pressed/toggle:rounded-xs"
            />
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}

const plain = (value: string | null | undefined) => value?.replace("flex-", "") || "start";

/** How a block lays what it holds: in a row or a column, where it sits, the gap between. */
export function LayoutFields(props: FieldsProps) {
  const t = useTranslations("boards.board.element");
  const { value, disabled, onStyle } = props;
  const display = value("display");
  const flex = display === "flex" || display === "inline-flex";
  const column = value("flex-direction")?.startsWith("column") ?? false;
  const mode =
    display === null ? null : display === "grid" ? "grid" : flex ? (column ? "column" : "row") : "";
  const [main, cross] = [plain(value("justify-content")), plain(value("align-items"))];
  return (
    <div className="flex flex-col gap-2">
      <Choice
        label={t("layout")}
        named={false}
        value={mode}
        options={(["row", "column", "grid"] as const).map((each) => ({
          value: each,
          name: t(`layouts.${each}`),
        }))}
        disabled={disabled}
        onChoose={(next) =>
          onStyle(
            next === "grid"
              ? { display: "grid" }
              : { display: "flex", "flex-direction": next === "row" ? "row" : "column" },
          )
        }
      />
      {flex || display === "grid" ? <Value {...props} property="gap" /> : null}
      {flex ? (
        <>
          <NinePoints
            label={t("place")}
            value={`${main} ${cross}`}
            disabled={disabled}
            is={(now, x, y) => now === (column ? `${y} ${x}` : `${x} ${y}`)}
            onChoose={(x, y) => {
              const [along, across] = column ? [y, x] : [x, y];
              onStyle({ "justify-content": flexed(along), "align-items": flexed(across) });
            }}
          />
          <Label className="ms-22 min-h-(--size-input-sm) self-start">
            <Checkbox
              checked={value("flex-wrap") === "wrap"}
              disabled={disabled}
              onCheckedChange={(wraps) => onStyle({ "flex-wrap": wraps ? "wrap" : "nowrap" })}
            />
            {t("properties.flex-wrap")}
          </Label>
        </>
      ) : null}
    </div>
  );
}
const flexed = (point: Point) => (point === "center" ? point : `flex-${point}`);

const SIDES = [
  ["padding-top", "col-span-2 col-start-2 justify-self-center"],
  ["padding-left", "col-start-1 row-start-2 self-center"],
  ["padding-right", "col-start-4 row-start-2 self-center"],
  ["padding-bottom", "col-span-2 col-start-2 row-start-3 justify-self-center"],
] as const;

/** An element's inner space, side by side with what it holds, as the page lays it. */
function Padding(props: FieldsProps) {
  const t = useTranslations("boards.board.element");
  return (
    // biome-ignore lint/a11y/useSemanticElements: four fields read as one box, not a form's fieldset
    <div
      role="group"
      aria-label={t("padding")}
      className="grid grid-cols-4 gap-1 rounded-control bg-input-fill p-1"
    >
      {SIDES.map(([property, place]) => (
        <div key={property} className={cn("w-15", place)}>
          <Value {...props} property={property} layout="cell" />
        </div>
      ))}
      <span
        aria-hidden
        className="col-span-2 col-start-2 row-start-2 h-10 rounded-item bg-background shadow-raised dark:bg-secondary-hover"
      />
    </div>
  );
}

/** What an element takes of its page: its inner space and its size, then its ground and its corners. */
export function BoxFields({ padded, ...props }: FieldsProps & { padded: boolean }) {
  const t = useTranslations("boards.board.element");
  return (
    <>
      <Group title={t("groups.size")}>
        {padded ? <Padding {...props} /> : null}
        <Value {...props} property="width" />
        <Value {...props} property="height" />
      </Group>
      <Group title={t("groups.look")}>
        {padded ? <Value {...props} property="background-color" /> : null}
        <Value {...props} property="border-radius" />
      </Group>
    </>
  );
}
