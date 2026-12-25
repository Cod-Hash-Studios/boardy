import type {
  ComponentFaultDTO,
  DeliveryChangesDTO,
  DeliveryDTO,
  DesignChangeResultDTO,
  DesignCheckDTO,
  DesignCodeDTO,
  DesignGroupDTO,
  DesignSurveyDTO,
  DesignTokensDTO,
  DesignUndoneDTO,
  TokenFilesDTO,
  TokensImportedDTO,
} from "@app/types/modules/design/dto";
import {
  type ComponentFault,
  DESIGN_KINDS,
  type DesignSkip,
  TOKEN_KINDS,
  type TokenKind,
  type TokenSkip,
} from "@app/types/modules/design/enums";
import { DESIGN_LIMITS } from "@app/types/modules/design/limits";
import { z } from "zod";
import { Names } from "./names";
import { counted, quoted, some, unbroken } from "./said";
import { type Api, board, boardAt, nameOrId, ToolRefusal, text, tool } from "./tool";

/**
 * What an agent is told of a board's design system, which comes out of what is drawn already: every
 * name, value and class of it is a file's words, so each stands on its line (`./said.ts`).
 */

const KIND_TITLES: Record<TokenKind, string> = {
  color: "Colours",
  size: "Text sizes",
  spacing: "Spacings",
  radius: "Corners",
  shadow: "Shadows",
  font: "Fonts",
  other: "Others",
};

/** The tokens the sheet holds, a line a kind. */
function tokenLines({ tokens }: DesignTokensDTO): string[] {
  if (tokens.length === 0) return [];
  const said = ({ name, value, themes }: DesignTokensDTO["tokens"][number]) =>
    [name, value, ...Object.entries(themes).map(([theme, one]) => `(${theme} ${one})`)]
      .filter(Boolean)
      .map(quoted)
      .join(" ");
  return [
    "In variables.css:",
    ...TOKEN_KINDS.flatMap((kind) => {
      const those = tokens.filter((token) => token.kind === kind);
      return those.length ? [`  ${KIND_TITLES[kind]}: ${those.map(said).join(", ")}`] : [];
    }),
  ];
}

function lineOf(group: DesignGroupDTO): string {
  const taken = group.values.filter((one) => one.value !== group.value).map((one) => one.value);
  return [
    `  ${quoted(group.token)} ${group.value}${group.known ? " (in variables.css)" : ""}: ${counted(group.uses, "use")} in ${counted(group.files.length, "file")}`,
    taken.length ? `takes ${taken.join(" ")}` : "",
    group.translucent ? `${group.translucent} with an opacity stay` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

interface Scope {
  page?: string | undefined;
  section?: string | undefined;
}

/** The names an agent gives, turned to the ids the routes take. */
async function scopeOf(
  api: Api,
  boardId: string,
  { page, section }: Scope,
): Promise<Record<string, string>> {
  const names = new Names(api, boardId);
  const pageId = page === undefined ? undefined : await names.page(page);
  if (section !== undefined) return { section: (await names.section(section, pageId)).id };
  return pageId ? { page: pageId } : {};
}

/** What the board's screens write in full, gathered (DSG-01): `outline`'s answer to `detail: "design"`. */
export async function designOf(api: Api, boardId: string, scope: Scope): Promise<string> {
  const query = new URLSearchParams(await scopeOf(api, boardId, scope));
  const [found, held] = await Promise.all([
    api.get<DesignSurveyDTO>(`${boardAt(boardId)}/design-survey?${query}`),
    api.get<DesignTokensDTO>(`${boardAt(boardId)}/design-tokens`),
  ]);
  const { color, size, radius } = found.distinct;
  return [
    ...tokenLines(held),
    `${counted(found.files.length, "file")}: ${counted(color, "colour")}, ${counted(size, "text size")}, ${counted(radius, "corner")} written in full.`,
    ...DESIGN_KINDS.flatMap((kind) => {
      const groups = found.groups.filter((group) => group.kind === kind);
      return groups.length ? [KIND_TITLES[kind], ...groups.map(lineOf)] : [];
    }),
    ...(found.blocks.length ? ["Blocks, each a component"] : []),
    ...found.blocks.map(
      ({ name, uses, ways, files, component, known }) =>
        `  "${quoted(name)}": ${counted(uses, "use")} in ${counted(files.length, "file")}${ways.length > 1 ? `, written ${ways.length} ways (${some(ways.map(quoted), 4)})` : ""} · ${known ? `use ${tagOf(component)}` : `to write as ${component}`}`,
    ),
    ...(found.beyond.length
      ? [`Their parts show in other screens too: ${some(found.beyond, 10)}.`]
      : []),
  ].join("\n");
}

/** `parts/bouton.html` as a page uses it. */
const tagOf = (path: string) => `<cb-${path.slice("parts/".length, -".html".length)}>`;

/** What is wrong with a component's use, and what it takes instead. */
function faultLine({ component, fault, name, value, takes }: ComponentFaultDTO): string {
  const instead = takes?.length
    ? ` (it takes ${some(takes.map(quoted), 8)})`
    : takes
      ? " (it has none)"
      : "";
  const [named, given] = [quoted(name ?? ""), quoted(value ?? "")];
  const said: Record<ComponentFault, string> = {
    missing: "is not on the board",
    unreadable:
      'has settings that are not read: {"settings":{"<name>":{"values":["…"],"default":"…"}},"states":["…"]}',
    root: "needs one element, and one only, to bear its settings",
    unknown_setting: `has no setting "${named}"${instead}`,
    unknown_value: `takes no ${named}="${given}"${instead}`,
    unknown_state: `has no state "${given}"${instead}`,
    unknown_slot: `has no slot "${named}"${instead}`,
    no_slot: "has no <slot></slot> for what it is given",
    unclosed: "is not closed: what follows it is not given to it",
    inside_itself: "stands inside itself: left out",
    too_deep: `lies more than ${DESIGN_LIMITS.componentLevels} components deep: left out`,
    repeated: `shows ${named}="${given}" again, once a screen at most`,
  };
  return `${component} ${said[fault]}`;
}

/**
 * What files just written hold in full though a token does (DSG-05), and what they ask of a component
 * that is not there (DSG-07) or draw again (DSG-08), a line each, never refused.
 */
export async function checked(api: Api, boardId: string, paths: readonly string[]) {
  const drawn = paths.filter((path) => path.endsWith(".html")).slice(0, DESIGN_LIMITS.checked);
  if (drawn.length === 0) return [];
  const { files } = await api
    .get<DesignCheckDTO>(`${boardAt(boardId)}/design-check?files=${drawn.join(",")}`)
    .catch((error: unknown): DesignCheckDTO => {
      // The files are written: a check that fails says nothing.
      if (error instanceof ToolRefusal) return { files: [] };
      throw error;
    });
  const faults = files.flatMap(({ path, faults: all }) => {
    // A screen's answer names the parts it lacks already.
    const told = all.filter((one) => one.fault !== "missing" || path.startsWith("parts/"));
    return told.length ? [`${path}: ${some(told.map(faultLine), 5)}`] : [];
  });
  const redrawn = files.flatMap(({ path, redrawn: all }) =>
    all.length
      ? [
          `${path}: ${some(
            all.map(({ component, uses }) => `${tagOf(component)} ×${uses}`),
            5,
          )}`,
        ]
      : [],
  );
  const lines = [
    ...(faults.length ? [`Components: ${some(faults, 5)}.`] : []),
    ...(redrawn.length ? [`Drawn again though a part holds it, use it: ${some(redrawn, 5)}.`] : []),
  ];
  const typed = files.filter(({ held }) => held.length > 0);
  if (typed.length === 0) return lines;
  const said = typed.map(
    ({ path, held }) =>
      `${path}: ${some(
        held.map(
          ({ token, values }) =>
            `${quoted(token)} for ${some(
              values.map((one) => one.value),
              3,
            )}`,
        ),
        5,
      )}`,
  );
  return [
    ...lines,
    `Typed in full though variables.css holds it, use var(): ${said.slice(0, 5).join("; ")}${said.length > 5 ? `; and ${said.length - 5} more files` : ""}.`,
  ];
}

/** A file as a repository keeps it (DSG-14): `read`'s answer to `as`. */
export async function codeOf(
  api: Api,
  boardId: string,
  path: string,
  as: "react" | "tailwind" | "json" | undefined,
  element?: number,
): Promise<string> {
  if (as === "tailwind" || as === "json")
    return (await api.get<TokenFilesDTO>(`${boardAt(boardId)}/design-tokens/files`))[as];
  const query = new URLSearchParams({ file: path });
  if (element !== undefined) query.set("at", String(element));
  const { react, css } = await api.get<DesignCodeDTO>(`${boardAt(boardId)}/design-code?${query}`);
  return css ? `${react}\n/* Beside it, in a stylesheet: what no class says. */\n${css}` : react;
}

/** What changed since each screen's latest delivery (DSG-18): `outline`'s answer to `detail: "delivery"`. */
export async function deliveryOf(api: Api, boardId: string): Promise<string> {
  const { last, screens, removed, tokens, moreTokens, components, moreComponents } =
    await api.get<DeliveryDTO>(`${boardAt(boardId)}/delivery`);
  if (!last)
    return "Nothing was delivered yet: a person marks a delivery on the board's Code page.";
  const pathOf = new Map(screens.map((screen) => [screen.id, screen.path]));
  const seenIn = (ids: readonly string[], others = 0) =>
    some(
      ids.flatMap((id) => pathOf.get(id) ?? []),
      10,
      others,
    ) || "no screen";
  const why = (screen: DeliveryDTO["screens"][number]) =>
    some(
      [...(screen.file ? ["its file"] : []), ...screen.parts, ...screen.tokens.map(quoted)],
      10,
      screen.moreParts + screen.moreTokens,
    );
  const moved = screens.filter((screen) => screen.state !== "same");
  return [
    `Last delivery: ${last.at}${last.by ? `, by "${quoted(last.by)}"` : ""}.`,
    ...moved.map((screen) =>
      screen.state === "new"
        ? `  ${screen.path} "${quoted(screen.title)}": never delivered`
        : `  ${screen.path} "${quoted(screen.title)}": ${why(screen)}, since ${screen.deliveredAt}`,
    ),
    ...removed.map((screen) => `  "${quoted(screen.title)}": off the board`),
    ...(tokens.length ? ["Tokens"] : []),
    ...tokens.map(
      ({ name, theme, before, after, screens: ids }) =>
        `  ${quoted(name)}${theme ? ` (${quoted(theme)})` : ""}: ${quoted(before ?? "none")} -> ${quoted(after ?? "none")} · ${ids ? seenIn(ids) : "too large a board to tell where"}`,
    ),
    ...(moreTokens ? [`  and ${moreTokens} more`] : []),
    ...(components.length ? ["Parts"] : []),
    ...components.map(
      (one) => `  ${one.path}: ${one.state} · ${seenIn(one.screens, one.moreScreens)}`,
    ),
    ...(moreComponents ? [`  and ${moreComponents} more`] : []),
    `${counted(screens.length - moved.length, "screen")} the same.`,
  ].join("\n");
}

/** A screen's code now against its latest delivery (DSG-18): `read`'s answer to `previous` as React. */
export async function codeChanged(api: Api, boardId: string, path: string): Promise<string> {
  const { deliveredAt, changes } = await api.get<DeliveryChangesDTO>(
    `${boardAt(boardId)}/delivery-changes?${new URLSearchParams({ file: path })}`,
  );
  if (changes.length === 0) return `The same code as delivered on ${deliveredAt}.`;
  return [
    `Since ${deliveredAt}:`,
    ...changes.flatMap(({ line, before, after }) => [
      `@@ line ${line}`,
      ...before.map((one) => `-${unbroken(one)}`),
      ...after.map((one) => `+${unbroken(one)}`),
    ]),
  ].join("\n");
}

const WHY: Record<DesignSkip, string> = {
  shown_elsewhere: "a part of screens this change does not hold or leaves",
  own_name: "it gives one of these names a value of its own",
  no_head: "it has no <head> to load variables.css from",
  sheet_rules: "it loads no variables.css, and this one holds rules beside its variables",
};

const WHY_LEFT: Record<TokenSkip, string> = {
  name: "no CSS variable takes that name, or another here has it",
  value: "no plain value",
  type: "a type no single value says",
  reference: "it names a token found nowhere, or itself",
  place: "for a width or one place of the page",
  base: "a theme alone gives it",
  own: "variables.css gives it by a rule of its own",
};

/** What a file of tokens brings to the sheet (DSG-24), shown or written. */
function importLines({ id, added, changed, ignored, counts }: TokensImportedDTO): string[] {
  const under = (theme: string | null) => (theme ? ` (${quoted(theme)})` : "");
  const moved = counts.added + counts.changed;
  return [
    id
      ? `variables.css changed. To take it back: undo ${id}`
      : moved
        ? "Nothing written yet: the same with `apply` writes this."
        : "Nothing new for variables.css.",
    ...(counts.added
      ? [
          `Added: ${some(
            added.map(({ name, value }) => `${quoted(name)} ${quoted(value)}`),
            30,
            counts.added - added.length,
          )}`,
        ]
      : []),
    ...(counts.changed
      ? [
          `Changed: ${some(
            changed.map(
              ({ name, theme, before, after }) =>
                `${quoted(name)}${under(theme)} ${quoted(before ?? "none")} -> ${quoted(after)}`,
            ),
            30,
            counts.changed - changed.length,
          )}`,
        ]
      : []),
    ...(counts.ignored
      ? [
          `Left: ${some(
            ignored.map(
              ({ name, theme, why }) => `${quoted(name)}${under(theme)}, ${WHY_LEFT[why]}`,
            ),
            30,
            counts.ignored - ignored.length,
          )}`,
        ]
      : []),
    ...(counts.same ? [`${counted(counts.same, "value")} the same.`] : []),
  ];
}

/** Written only once it was judged, over the sheet it was judged on. */
async function imported(
  api: Api,
  boardId: string,
  file: { text: string; theme: string | undefined },
  apply: boolean,
): Promise<string> {
  const send = (over: Pick<TokensImportedDTO, "sha256"> | null) =>
    api.send<TokensImportedDTO>("POST", `${boardAt(boardId)}/design-tokens/imports`, {
      ...file,
      ...over,
    });
  const shown = await send(null);
  const news = shown.counts.added + shown.counts.changed > 0;
  const answer = apply && news ? await send({ sha256: shown.sha256 }) : shown;
  return importLines(answer).join("\n");
}

export const design = tool({
  name: "design",
  title: "Name the design",
  description:
    "Puts tokens in place of values written in full, as outline's `design` detail proposes: in variables.css and the files, one change that `undo` takes back by its id. `import`: tokens from elsewhere (topic 'variables').",
  needs: "write_screens",
  input: z.object({
    board: board.optional(),
    page: nameOrId.optional(),
    section: nameOrId.optional(),
    lines: z
      .array(
        z.object({ token: z.string(), value: z.string(), from: z.array(z.string()).optional() }),
      )
      .optional(),
    undo: z.uuid().optional(),
    import: z.string().optional(),
    theme: z.string().optional(),
    apply: z.boolean().optional(),
  }),
  run: async (
    { board: boardId, lines, undo, import: file, theme, apply = false, ...scope },
    api,
  ) => {
    if (undo) {
      const { files, kept } = await api.send<DesignUndoneDTO>(
        "POST",
        `/api/v1/design-changes/${undo}/undo`,
        undefined,
      );
      return [
        text(
          `${counted(files.length, "file")} as before.${kept.length ? ` Written again since, left as they are: ${some(kept, 20)}.` : ""}`,
        ),
      ];
    }
    if (boardId && file !== undefined)
      return [text(await imported(api, boardId, { text: file, theme }, apply))];
    if (!boardId || !lines) throw new ToolRefusal("Give `board` and `lines`, or `undo`");
    const made = await api.send<DesignChangeResultDTO>(
      "POST",
      `${boardAt(boardId)}/design-changes`,
      { ...(await scopeOf(api, boardId, scope)), lines },
    );
    return [
      text(
        [
          made.id
            ? `${counted(made.files.length, "file")} changed. To take it back: undo ${made.id}`
            : "Nothing changed: no file holds these values, or none could take the tokens.",
          ...made.tokens.map(
            ({ token, uses, added }) =>
              `  ${token}: ${counted(uses, "use")}${added ? ", added to variables.css" : ""}`,
          ),
          ...made.skipped.map(({ path, why }) => `  ${path} left as it is: ${WHY[why]}`),
        ].join("\n"),
      ),
    ];
  },
});
