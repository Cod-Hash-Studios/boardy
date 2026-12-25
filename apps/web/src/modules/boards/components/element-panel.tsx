"use client";

import { useDesignTokens } from "@app/data/modules/design/hooks";
import {
  useBoardOutline,
  useScreenFile,
  useScreenTree,
  useVariables,
} from "@app/data/modules/screens/hooks";
import type { StyleValues } from "@app/types/modules/screens/channel";
import type { ScreenFileDTO, ScreenTreeDTO } from "@app/types/modules/screens/dto";
import type { StyleProperty } from "@app/types/modules/screens/enums";
import type { ScreenEdit } from "@app/types/modules/screens/inputs";
import { Copy, Layers2, Lock, MousePointerClick, Trash2, X } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { BoardPanel } from "@/components/board-panel";
import { NothingToShow, QueryState } from "@/components/query-state";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { AddElement } from "./add-element";
import { BoxFields, ImageFields, LayoutFields, TextFields, Words } from "./element-fields";
import { type Look, ScreenLook, sizeOf, wordsOf } from "./element-look";
import { type PageSteps, samePlaces } from "./element-steps";
import { KIND_ICONS } from "./layer-row";
import { type ElementPick, followed, holdsOthers } from "./layer-rows";
import type { ElementEdits } from "./use-element-edits";

/** What sets one use of a component, as `design` has it: `otherwise`, where the board has none so named. */
export type ComponentSettingsOf = (use: {
  name: string;
  path: string;
  at: number;
  otherwise: ReactNode;
}) => ReactNode;

type Picked = ElementPick["nodes"][number] & { element: Element; look: Look };

/** Each property's value over all of them, `null` where they differ. */
function common(looks: readonly Look[]) {
  return (property: StyleProperty): string | null | undefined => {
    const [first, ...rest] = looks.map((look) => look[property]);
    return rest.every((value) => value === first) ? first : null;
  };
}

/**
 * What the elements picked in the layers look like and what a person sets of them (BRD-57): a text's
 * words first, an image's picture, a block's layout, or what several have in common.
 */
export function ElementPanel({
  edits,
  steps,
  projectId,
  screen,
  pick,
  onPick,
  onType,
  onPreview,
  settings,
  onToken,
}: {
  edits: ElementEdits;
  steps: PageSteps;
  projectId: string;
  settings: ComponentSettingsOf | undefined;
  screen: { id: string; path: string; w: number };
  pick: ElementPick;
  onPick: (pick: ElementPick | null) => void;
  /** Something is typed or dragged for the elements picked, by their places in the file shown. */
  onType: (shown: ElementPick) => void;
  /** Values seen on the elements in the screen's page and not written; `null`, taken off. */
  onPreview: (pick: ElementPick, values: StyleValues | null) => void;
  /** Opens a token where its value is set for the whole project. */
  onToken: (name: string) => void;
}) {
  const t = useTranslations("boards.board.element");
  const file = useScreenFile(edits.boardId, screen.path);
  const shown = useShown(file.data, useScreenTree(edits.boardId, screen.path).data, steps, pick);
  return (
    <BoardPanel aria-label={t("panel")} onChange={() => shown && onType(shown.at)}>
      <QueryState query={file} skeleton="h-64 w-full" error={t("loadError")}>
        {() =>
          shown ? (
            <Fields
              key={shown.seat}
              file={shown.file}
              at={shown.at}
              isBehind={
                shown.file.sha256 !== pick.sha256 && steps.isAlike(shown.file.sha256, pick.sha256)
              }
              edits={edits}
              projectId={projectId}
              screen={screen}
              onPick={onPick}
              onType={onType}
              onPreview={onPreview}
              settings={settings}
              onToken={onToken}
            />
          ) : null
        }
      </QueryState>
    </BoardPanel>
  );
}

interface Shown {
  pick: ElementPick;
  file: ScreenFileDTO;
  /** The elements picked, by their places in `file`. */
  at: ElementPick;
  /** Another for other elements: nothing typed for the ones before goes to them. */
  seat: number;
}

/**
 * The elements picked in the file read, followed through what is written to it. What was shown stays
 * so, what is typed and the focus with it, until the file and its tree, read apart, name one version;
 * while a change of this tab's is on its way, a file read may be its own, not known yet as such.
 */
function useShown(
  file: ScreenFileDTO | undefined,
  tree: ScreenTreeDTO | undefined,
  steps: PageSteps,
  pick: ElementPick,
): Shown | null {
  const isBusy = useSyncExternalStore(
    steps.subscribe,
    () => steps.isBusy,
    () => false,
  );
  const [last, setLast] = useState<Shown | null>(null);
  const was = last?.pick.screenId === pick.screenId ? last : null;
  const isKnown = !isBusy || (was && file && steps.isAlike(was.file.sha256, file.sha256));
  const read = was && !isKnown ? was.file : file;
  if (!read || (was?.pick === pick && was.file === read)) return was;
  const within = (one: ElementPick): ElementPick | null => {
    if (steps.isAlike(one.sha256, read.sha256)) return one;
    const known = tree?.sha256 === read.sha256;
    return known ? { ...one, sha256: tree.sha256, nodes: followed(one, tree) } : null;
  };
  const at = within(pick);
  if (!at) return was;
  const held = was && within(was.at);
  const isSame = held !== null && samePlaces(held.nodes, at.nodes);
  const shown = { pick, file: read, at, seat: (last?.seat ?? 0) + (isSame ? 0 : 1) };
  setLast(shown);
  return shown;
}

function Fields({
  file,
  at,
  isBehind,
  edits,
  projectId,
  screen,
  onPick,
  onType,
  onPreview,
  settings,
  onToken,
}: Omit<Parameters<typeof ElementPanel>[0], "pick" | "steps"> &
  Pick<Shown, "file" | "at"> & {
    /** The file is still the one before what this tab wrote. */
    isBehind: boolean;
  }) {
  const t = useTranslations("boards.board.element");
  const kinds = useTranslations("common.element");
  const sheet = useVariables(projectId, file.html.includes("variables.css")).data;
  const design = useDesignTokens(edits.boardId).data;
  const tokens = design?.tokens ?? [];
  const [adding, setAdding] = useState(false);
  // It names every screen of the board, and is read again at each write: only while something shows it.
  const board = useBoardOutline(
    edits.boardId,
    adding || at.nodes.some(({ kind }) => kind === "image"),
  ).data;
  /** What was sent, in its order, shown until it is refused, or the file that holds it is read. */
  const [sent, setSent] = useState<readonly { look: Look; isWritten?: true }[]>([]);
  if (!isBehind && sent.some(({ isWritten }) => isWritten))
    setSent(sent.filter(({ isWritten }) => !isWritten));

  const css = sheet?.css ?? "";
  // Parsing a file of 2 MB is worth keeping whatever else the panel draws.
  const screenLook = useMemo(
    () => new ScreenLook(file.html, css, screen.w),
    [file.html, css, screen.w],
  );
  const over: Look = Object.assign({}, ...sent.map(({ look }) => look));
  const picked = at.nodes.flatMap((node): Picked[] => {
    const element = screenLook.at(node.at);
    if (!element) return [];
    // Empty, a `div` is one to fill, with words or with others: the API names it a text.
    const isBlock = node.kind === "text" && element.tagName === "DIV" && wordsOf(element) === "";
    const kind = isBlock ? "block" : node.kind;
    return [{ ...node, kind, element, look: { ...screenLook.look(element), ...over } }];
  });
  const [one] = picked;
  const leave = useEffectEvent(() => onPreview(at, null));
  useEffect(() => () => leave(), []);
  const close = (
    <Hint label={t("close")} side="bottom">
      <Button variant="ghost" size="icon-sm" onClick={() => onPick(null)}>
        <X aria-hidden />
      </Button>
    </Hint>
  );
  if (!one)
    return (
      <div className="flex flex-col items-end">
        {close}
        <NothingToShow
          icon={MousePointerClick}
          title={t("gone.title")}
          description={t("gone.description")}
        />
      </div>
    );

  const alone = picked.length === 1 ? one : null;
  const Icon = alone ? KIND_ICONS[alone.kind] : Layers2;
  const locked = picked.some(({ element }) => element.closest("[data-cb-locked]") !== null);
  const send = async (changes: ScreenEdit[], how?: Parameters<typeof edits.send>[3]) =>
    (await edits.send(at, screen.path, changes, how)) !== null;
  const style = async (values: Partial<Record<StyleProperty, string | null>>) => {
    const shown = Object.entries(values).map(([property, value]) => [property, value ?? undefined]);
    const one = { look: Object.fromEntries(shown) as Look };
    setSent((before) => [...before, one]);
    // Seen at once: the page wears them until it shows the file that holds them.
    onPreview(at, values);
    const written = await send(picked.map((each) => ({ kind: "style", at: each.at, values })));
    const left = written ? [{ ...one, isWritten: true as const }] : [];
    setSent((before) => before.flatMap((each) => (each === one ? left : [each])));
    if (!written) onPreview(at, null);
  };
  const words = alone ? wordsOf(alone.element) : null;
  const texts = picked.every(
    ({ kind, element }) =>
      ["title", "text", "button", "link", "item"].includes(kind) ||
      !!wordsOf(element) ||
      (kind === "block" && wordsOf(element) === ""),
  );
  const images = picked.every(({ element }) => element.tagName === "IMG");
  const part = picked.some(({ kind }) => kind === "part");
  // One laid with its settings, `<cb-nom>`; a part included whole has none.
  const component = alone?.element.localName.match(/^cb-(.+)$/)?.[1];
  const wordsField =
    alone && texts && !images ? (
      <Words
        words={words}
        disabled={locked}
        onCommit={(text) =>
          send([{ kind: "text", at: alone.at, text }], {
            after: [
              { at: alone.at, kind: alone.kind === "block" ? "text" : alone.kind, words: text },
            ],
          })
        }
      />
    ) : null;
  // A component is set first by what it takes, its words among them.
  const use =
    alone && component && !locked
      ? settings?.({ name: component, path: screen.path, at: alone.at, otherwise: wordsField })
      : null;
  const fields = {
    value: common(picked.map(({ look }) => look)),
    tokens,
    disabled: locked,
    onStyle: (values: Parameters<typeof style>[0]) => void style(values),
    onTry: (values: StyleValues | null) => {
      if (values) onType(at);
      onPreview(at, values);
    },
    onToken: design?.editable ? onToken : undefined,
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="-me-2 flex items-center">
        <Icon
          aria-hidden
          className={cn("me-2 size-4 shrink-0", part ? "text-info-text" : "text-muted-foreground")}
        />
        <h2 className="min-w-0 flex-1 truncate type-body-strong">
          {alone ? kinds(alone.kind) : t("several", { count: picked.length })}
        </h2>
        {alone ? (
          <>
            <AddElement
              inside={holdsOthers(alone)}
              images={board?.assets.map(({ path }) => path) ?? []}
              parts={board?.parts.map(({ path }) => path) ?? []}
              disabled={locked || edits.pending}
              onOpenChange={setAdding}
              onAdd={(element) => {
                const said = "words" in element ? element.words : "";
                void send(
                  [
                    {
                      kind: "add",
                      at: alone.at,
                      where: holdsOthers(alone) ? "inside" : "after",
                      element,
                    },
                  ],
                  {
                    said: t("said.added"),
                    after: [
                      { at: alone.at + sizeOf(alone.element), kind: element.what, words: said },
                    ],
                  },
                );
              }}
            />
            <Hint label={t("duplicate")} side="bottom">
              <Button
                variant="ghost"
                size="icon-sm"
                disabled={locked || edits.pending}
                onClick={() =>
                  void send([{ kind: "duplicate", at: alone.at }], {
                    said: t("said.duplicated"),
                    after: at.nodes.map((node) => ({
                      ...node,
                      at: alone.at + sizeOf(alone.element),
                    })),
                  })
                }
              >
                <Copy aria-hidden />
              </Button>
            </Hint>
          </>
        ) : null}
        <Hint label={t("remove")} side="bottom">
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={locked || edits.pending}
            onClick={() =>
              void send(
                // One held by another picked leaves with it.
                picked
                  .filter(
                    ({ element }) =>
                      !picked.some(
                        (other) => other.element !== element && other.element.contains(element),
                      ),
                  )
                  .map((each) => ({ kind: "remove", at: each.at })),
                { said: t("said.removed", { count: picked.length }), after: [] },
              )
            }
          >
            <Trash2 aria-hidden />
          </Button>
        </Hint>
        {close}
      </div>
      {locked ? (
        <p className="flex items-center gap-2 type-caption text-muted-foreground">
          <Lock aria-hidden className="size-4 shrink-0" />
          {t("locked")}
        </p>
      ) : null}
      {use ?? wordsField}
      {alone && images ? (
        <ImageFields
          {...fields}
          src={alone.element.getAttribute("src") ?? ""}
          alt={alone.element.getAttribute("alt")}
          images={board?.assets ?? []}
          onImage={(change) => send([{ kind: "image", at: alone.at, ...change }])}
        />
      ) : null}
      {texts && !images ? <TextFields {...fields} /> : null}
      {picked.every(holdsOthersOf) ? <LayoutFields {...fields} /> : null}
      {part && !component ? (
        <p className="type-caption text-muted-foreground">{t("part")}</p>
      ) : null}
      {part ? null : <BoxFields {...fields} padded={!images} />}
    </div>
  );
}

const holdsOthersOf = ({ kind, element }: Picked) => holdsOthers({ kind }) && !wordsOf(element);
