"use client";

import { thicknessOf, thinAt, weightAt, widthAt } from "@app/canvas/shapes/line-width";
import { SIZE } from "@app/canvas/shapes/words";
import { useDesignTokens } from "@app/data/modules/design/hooks";
import {
  AlignCenter,
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceAround,
  AlignLeft,
  AlignRight,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceAround,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useState, useSyncExternalStore } from "react";
import { BoardPanel } from "@/components/board-panel";
import { Button } from "@/components/ui/button";
import { ColorPanel, type Swatch } from "@/components/ui/color-picker";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Hint } from "@/components/ui/tooltip";
import { HEX_COLOR } from "@/lib/color";
import { short, type Token, worthOf } from "@/lib/tokens";
import { cn } from "@/lib/utils";
import { type DrawingChoices, useBoardPreferences } from "@/stores/board-preferences";
import { useBoardView } from "@/stores/board-view";
import type { Arrangement, BoardControls, CanvasTool, ObjectStyle } from "../canvas/board-controls";
import type { PageNode } from "../engine/page-store";
import { written } from "./element-values";

/** The ways to line up what is selected, each with its icon; the last two space three or more evenly. */
const ARRANGEMENTS = [
  ["left", AlignStartVertical],
  ["center", AlignCenterVertical],
  ["right", AlignEndVertical],
  ["top", AlignStartHorizontal],
  ["middle", AlignCenterHorizontal],
  ["bottom", AlignEndHorizontal],
  ["spread-x", AlignHorizontalSpaceAround],
  ["spread-y", AlignVerticalSpaceAround],
] as const satisfies readonly (readonly [Arrangement, unknown])[];

/** The largest side a size typed in the panel sets, in the page's units. */
const LARGEST = 100_000;

/** A line's weights: the one that suits the zoom, then thin, bold and extra bold as seen at it. */
const WIDTHS = ["auto", 1, 2, 4] as const;
const DASHES = ["solid", "dashed", "dotted"] as const;
const CORNERS = ["sharp", "round"] as const;
const ROUTES = ["straight", "curve", "elbow"] as const;
const HEADS = ["none", "arrow", "both"] as const;
const FONTS = ["plain", "hand", "code"] as const;
const SIZES = [16, 20, 28, 36] as const;
const ALIGNS = ["start", "center", "end"] as const;
const ALIGN_ICONS = { start: AlignLeft, center: AlignCenter, end: AlignRight };

/** Where an arrow has its heads; one at its start alone is none of what the panel offers. */
const headsOf = ({ head = "arrow", tail = "none" }: Pick<ObjectStyle, "head" | "tail">) =>
  tail === "none" ? head : head === "none" ? "start" : "both";

const NOTHING: What = {
  lined: false,
  dashed: false,
  filled: false,
  cornered: false,
  headed: false,
  written: false,
};

/** What each drawing tool draws, as the panel's rows read it; the other tools draw nothing. */
const DRAWN_BY: Partial<Record<CanvasTool, What>> = {
  rectangle: { ...NOTHING, lined: true, dashed: true, filled: true, cornered: true },
  diamond: { ...NOTHING, lined: true, dashed: true, filled: true, cornered: true },
  ellipse: { ...NOTHING, lined: true, dashed: true, filled: true },
  line: { ...NOTHING, lined: true, dashed: true },
  arrow: { ...NOTHING, lined: true, dashed: true, headed: true },
  // A line drawn freehand has a width and a colour, drawn whole (BRD-43).
  pencil: { ...NOTHING, lined: true },
  text: { ...NOTHING, written: true },
};

/** Which rows a selection, or the tool in hand, has a use for. */
interface What {
  /** A line, an arrow's, a shape's or one drawn freehand: its width. */
  lined: boolean;
  /** An arrow's or a shape's line, which may be dashed or dotted. */
  dashed: boolean;
  /** A shape, which a colour may fill. */
  filled: boolean;
  /** A rectangle or a diamond, whose corners may be rounded. */
  cornered: boolean;
  /** An arrow: the way it goes, and its heads. */
  headed: boolean;
  /** A text, or the words of a shape: their face and their size. */
  written: boolean;
}

/** The one value every object shares, or `""` when they differ: no toggle pressed. */
const shared = (values: readonly (string | number)[]): string => {
  const [first, ...rest] = values;
  return first !== undefined && rest.every((value) => value === first) ? String(first) : "";
};

/** The one side every node shares, to the unit, or null when they differ. */
const sameSide = (sides: readonly number[]): number | null => {
  const [first, ...rest] = sides.map(Math.round);
  return first !== undefined && rest.every((side) => side === first) ? first : null;
};

/** The colours a project may offer before the app's own: two rows of the panel. */
const MOST_COLOURS = 16;

/** The project's opaque colours, each once under the first name it has there. */
function coloursOf(tokens: readonly Token[]): Swatch[] {
  const named = new Map<string, string>();
  for (const token of tokens) {
    const hex = token.kind === "color" ? written(worthOf(token, tokens) ?? "") : "";
    if (HEX_COLOR.test(hex) && !named.has(hex)) named.set(hex, short(token.name));
  }
  return [...named].slice(0, MOST_COLOURS).map(([hex, label]) => ({ hex, label }));
}

function Row({
  label,
  beside = false,
  children,
}: {
  /** None where what stands above already says it. */
  label: string | null;
  /** On the line its values are, when they are short enough. */
  beside?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={cn("flex gap-2", beside ? "items-center" : "flex-col")}>
      {label === null ? null : (
        <span
          className={cn("type-label text-muted-foreground", beside && "w-20 shrink-0 truncate")}
        >
          {label}
        </span>
      )}
      {children}
    </div>
  );
}

/**
 * One side of what is selected (BRD-48), typed: written on Enter or as the field is left, and put
 * back as it was on Escape or for what is no size. Empty, with a word for it, when the sides differ.
 */
function Measure({
  label,
  short,
  mixed,
  value,
  onCommit,
}: {
  label: string;
  short: string;
  mixed: string;
  value: number | null;
  onCommit: (side: number) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const commit = () => {
    if (typed === null) return;
    const side = Math.round(Number(typed.replace(",", ".")));
    setTyped(null);
    if (Number.isFinite(side) && side >= 1 && side !== value) onCommit(Math.min(side, LARGEST));
  };
  return (
    <div className="relative flex min-w-0 flex-1 items-center">
      <span
        aria-hidden
        className="pointer-events-none absolute start-3 type-caption text-muted-foreground"
      >
        {short}
      </span>
      <Input
        aria-label={label}
        inputMode="decimal"
        autoComplete="off"
        className="ps-8"
        placeholder={mixed}
        value={typed ?? (value === null ? "" : String(value))}
        onChange={(event) => setTyped(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit();
          if (event.key === "Escape") setTyped(null);
        }}
      />
    </div>
  );
}

function Choice<T extends string | number>({
  label,
  beside,
  options,
  value,
  onChoose,
  name,
  drawn,
}: {
  label: string;
  beside?: boolean;
  options: readonly T[];
  /** The option pressed, as text; `""` for none. */
  value: string;
  onChoose: (option: T) => void;
  name: (option: T) => string;
  /** What an option looks like, shown for its name. */
  drawn?: (option: T) => ReactNode;
}) {
  return (
    <Row label={label} beside={beside}>
      <ToggleGroup
        type="single"
        variant="segment"
        aria-label={label}
        value={value}
        onValueChange={(next) => {
          const option = options.find((one) => String(one) === next);
          if (option !== undefined) onChoose(option);
        }}
      >
        {options.map((option) => {
          const look = drawn?.(option);
          return (
            <ToggleGroupItem
              key={option}
              value={String(option)}
              aria-label={look ? name(option) : undefined}
              title={look ? name(option) : undefined}
            >
              {look ?? name(option)}
            </ToggleGroupItem>
          );
        })}
      </ToggleGroup>
    </Row>
  );
}

/**
 * The look of what is selected, or of what the tool in hand is about to draw, in a panel that
 * comes in from the right edge of the board (BRD-39). Each row is offered for the kinds it speaks
 * of: a colour for everything but an image, a fill for a shape, the project's own colours first, a
 * line's width and dashes, a rectangle's and a diamond's corners, an arrow's path and heads, the face
 * and size of a text or of a shape's words; and for several things, screens among them, how they
 * line up. A choice is applied
 * to the whole selection at once, and kept for the next object drawn, on every board.
 */
export function PropertiesPanel({
  boardId,
  engine,
  selection,
  tool,
}: {
  boardId: string;
  engine: Pick<
    BoardControls,
    "page" | "inkOf" | "recolor" | "resize" | "restyle" | "focus" | "arrange"
  >;
  selection: readonly string[];
  tool: CanvasTool;
}) {
  const t = useTranslations("boards.board.style");
  const snapshot = useSyncExternalStore(engine.page.subscribe, engine.page.read, engine.page.read);
  // Read as a store is: the compiler would keep the first theme's.
  const ink = useSyncExternalStore(
    engine.page.subscribe,
    () => engine.inkOf(selection),
    () => engine.inkOf(selection),
  );
  const choices = useBoardPreferences((state) => state.drawing);
  const zoom = useBoardView((state) => state.cameras[snapshot.pageId]?.zoom) ?? 1;
  const remember = useBoardPreferences((state) => state.setDrawing);
  const own = coloursOf(useDesignTokens(boardId).data?.tokens ?? []);
  // Which of a shape's two colours the chart paints: its line's, or its fill.
  const [painted, setPainted] = useState<"line" | "fill">("line");

  const nodes = selection.flatMap((id): PageNode[] => {
    const node = snapshot.nodes.get(id);
    return node ? [node] : [];
  });
  const selected = nodes.length > 0 && nodes.length === selection.length;
  const objects = nodes.flatMap((node) => (node.object ? [node.object] : []));
  // An image has a size and nothing else of the panel's: no ink, no line, no fill.
  const pictured = selected && objects.some((body) => body.kind === "image");
  // A text's room is its size's and its words': the panel sizes everything else.
  const sized = selected ? nodes.filter((node) => node.object?.kind !== "note") : [];
  const drawn = selected ? null : (DRAWN_BY[tool] ?? null);
  // Two things or more, screens among them, arrows aside, which follow what they are bound to.
  const alignable = drawn
    ? 0
    : nodes.filter((node) => node.object?.kind !== "arrow").length +
      selection.filter((id) => snapshot.screens.has(id)).length;
  // A screen is placed and never drawn: with one selected, nothing but how all stand together.
  const looked = selected || drawn !== null;
  if (!looked && alignable < 2) return null;

  const shapes = objects.filter((one) => one.kind === "shape");
  const cornered = shapes.filter((one) => one.shape !== "ellipse");
  const arrows = objects.filter((one) => one.kind === "arrow");
  const dashed = [...shapes, ...arrows];
  const lined = [...dashed, ...objects.filter((one) => one.kind === "draw")];
  const worded = shapes.filter((one) => one.text);
  const texts = [...objects.filter((one) => one.kind === "note"), ...worded];
  const what: What = drawn ?? {
    lined: lined.length > 0,
    dashed: dashed.length > 0,
    filled: shapes.length > 0,
    cornered: cornered.length > 0,
    headed: arrows.length > 0,
    written: texts.length > 0,
  };

  // A choice goes to what is selected, and is kept for what is drawn next: a zone's or a section's
  // tint aside, which is no object's ink.
  const kept = !selected || objects.length > 0;
  const colour = (color: string | null) => {
    if (selected) engine.recolor(selection, color);
    if (kept) remember({ color });
  };
  const set = (style: ObjectStyle, chosen: Partial<DrawingChoices>) => {
    if (selected) engine.restyle(selection, style);
    remember(chosen);
  };

  const colours = new Set(nodes.map((node) => node.color ?? null));
  const [colourShown = null] = selected ? (colours.size === 1 ? colours : []) : [choices.color];
  // Objects with no colour of their own wear the board's ink; a zone its grey, several colours none.
  const inked = selected
    ? objects.length === nodes.length && colours.size === 1 && colours.has(null)
    : true;
  const fills = shapes.map(({ fill = null }) => fill);
  const [fillShown = null] = selected ? (new Set(fills).size === 1 ? fills : []) : [choices.fill];

  return (
    <BoardPanel
      aria-label={t("label")}
      // A choice made with the pointer hands the keyboard back to the board, before its click
      // lands, so the next key is the board's; a field being typed in keeps it, and so does who
      // moves through the panel with the keys.
      onPointerUp={(event) => {
        if (!(event.target instanceof HTMLInputElement)) engine.focus();
      }}
    >
      {sized.length > 0 ? (
        <Row label={t("box.label")}>
          <div key={selection.join()} className="flex gap-2">
            <Measure
              label={t("box.width")}
              short={t("box.w")}
              mixed={t("box.mixed")}
              value={sameSide(sized.map((node) => node.w))}
              onCommit={(w) => engine.resize(selection, { w })}
            />
            <Measure
              label={t("box.height")}
              short={t("box.h")}
              mixed={t("box.mixed")}
              value={sameSide(sized.map((node) => node.h))}
              onCommit={(h) => engine.resize(selection, { h })}
            />
          </div>
        </Row>
      ) : null}
      {alignable >= 2 ? (
        <Row label={t("arrange.label")}>
          <div className="grid grid-cols-8">
            {ARRANGEMENTS.map(([how, Icon]) => (
              <Hint key={how} label={t(`arrange.${how}`)} side="bottom">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t(`arrange.${how}`)}
                  disabled={how.startsWith("spread") && alignable < 3}
                  onClick={() => engine.arrange(selection, how)}
                >
                  <Icon aria-hidden />
                </Button>
              </Hint>
            ))}
          </div>
        </Row>
      ) : null}
      {pictured || !looked ? null : (
        <>
          {what.filled ? (
            <ToggleGroup
              type="single"
              variant="segment"
              aria-label={t("colour")}
              value={painted}
              onValueChange={(next) => {
                if (next === "line" || next === "fill") setPainted(next);
              }}
            >
              <ToggleGroupItem value="line">{t("colour")}</ToggleGroupItem>
              <ToggleGroupItem value="fill">{t("fill")}</ToggleGroupItem>
            </ToggleGroup>
          ) : null}
          {what.filled && painted === "fill" ? (
            <ColorPanel
              key="fill"
              value={fillShown}
              onValueChange={(fill) => set({ fill }, { fill })}
              label={t("fill")}
              project={own}
              empty={fills.some((one) => one !== null) ? t("box.mixed") : t("noFill")}
              reset={t("noFill")}
              onReset={
                (selected ? fills.some((one) => one !== null) : choices.fill !== null)
                  ? () => set({ fill: null }, { fill: null })
                  : undefined
              }
            />
          ) : (
            <Row label={what.filled ? null : t("colour")}>
              <ColorPanel
                key="line"
                value={colourShown}
                onValueChange={colour}
                label={t("colour")}
                project={own}
                unset={inked ? ink : undefined}
                empty={colours.size > 1 ? t("box.mixed") : t("defaultColour")}
                reset={t("defaultColour")}
                onReset={
                  (selected ? [...colours].some((one) => one !== null) : choices.color !== null)
                    ? () => colour(null)
                    : undefined
                }
              />
            </Row>
          )}
          {what.lined ? (
            <Choice
              label={t("width")}
              options={WIDTHS}
              value={
                selected
                  ? shared(lined.map((one) => weightAt(thicknessOf(one), zoom)))
                  : choices.width === "auto"
                    ? "auto"
                    : String(weightAt(choices.width, zoom))
              }
              // A weight is read at the zoom it is chosen at; the page keeps the width it makes
              // there, and so does the next line drawn, wherever it is, until `auto` is chosen again.
              onChoose={(weight) => {
                const width =
                  weight === "auto" ? thicknessOf(widthAt(zoom)) : weight * thinAt(zoom);
                set({ width }, { width: weight === "auto" ? "auto" : width });
              }}
              name={(weight) => t(`widths.${weight}`)}
              drawn={(weight) =>
                weight === "auto" ? null : (
                  <span
                    aria-hidden
                    className="w-5 rounded-full bg-current"
                    style={{ height: weight }}
                  />
                )
              }
            />
          ) : null}
          {what.dashed ? (
            <Choice
              label={t("dash")}
              options={DASHES}
              value={selected ? shared(dashed.map(({ dash = "solid" }) => dash)) : choices.dash}
              onChoose={(dash) => set({ dash }, { dash })}
              name={(dash) => t(`dashes.${dash}`)}
            />
          ) : null}
          {what.cornered ? (
            <Choice
              beside
              label={t("corners")}
              options={CORNERS}
              value={
                selected
                  ? shared(cornered.map(({ round }) => (round ? "round" : "sharp")))
                  : choices.round
                    ? "round"
                    : "sharp"
              }
              onChoose={(corners) =>
                set({ round: corners === "round" }, { round: corners === "round" })
              }
              name={(corners) => t(`cornerKinds.${corners}`)}
            />
          ) : null}
          {what.headed ? (
            <>
              <Choice
                label={t("route")}
                options={ROUTES}
                value={
                  selected ? shared(arrows.map(({ route = "straight" }) => route)) : choices.route
                }
                onChoose={(route) => set({ route }, { route })}
                name={(route) => t(`routes.${route}`)}
              />
              <Choice
                beside
                label={t("head")}
                options={HEADS}
                value={selected ? shared(arrows.map(headsOf)) : headsOf(choices)}
                onChoose={(heads) => {
                  const ends = {
                    head: heads === "none" ? "none" : "arrow",
                    tail: heads === "both" ? "arrow" : "none",
                  } as const;
                  set(ends, ends);
                }}
                name={(heads) => t(`heads.${heads}`)}
              />
            </>
          ) : null}
          {what.written ? (
            <Choice
              label={t("font")}
              options={FONTS}
              value={selected ? shared(texts.map(({ font = "plain" }) => font)) : choices.font}
              onChoose={(font) => set({ font }, { font })}
              name={(font) => t(`fonts.${font}`)}
            />
          ) : null}
          {what.written ? (
            <Choice
              beside
              label={t("size")}
              options={SIZES}
              value={selected ? shared(texts.map(({ size = SIZE }) => size)) : String(choices.size)}
              onChoose={(size) => set({ size }, { size })}
              name={(size) => t(`sizes.${size}`)}
            />
          ) : null}
          {worded.length > 0 ? (
            <Choice
              beside
              label={t("align")}
              options={ALIGNS}
              value={shared(worded.map(({ align = "center" }) => align))}
              onChoose={(align) => engine.restyle(selection, { align })}
              name={(align) => t(`aligns.${align}`)}
              drawn={(align) => {
                const Icon = ALIGN_ICONS[align];
                return <Icon aria-hidden />;
              }}
            />
          ) : null}
        </>
      )}
    </BoardPanel>
  );
}
