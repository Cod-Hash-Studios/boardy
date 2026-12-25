import type { DesignSkip } from "@app/types/modules/design/enums";
import type { DesignLine } from "@app/types/modules/design/inputs";
import { clipped } from "../../common/clipped";
import { AppError, issueAt } from "../../common/errors";
import type { Sources } from "../screens";
import { withLacking } from "./bring";
import { declarationsIn, declarationsOf, namedIn } from "./css";
import { type Edit, linkEdit, loadsSheet, taking, tokenEdits } from "./rewrite";
import { type SheetToken, tokensOf, type Worth, worthNamed, worthOf, writtenOf } from "./tokens";

const refused = (message: string) => new AppError(message, "CONFLICT");
const unread = (path: (string | number)[], message: string) =>
  new AppError(message, "VALIDATION_ERROR", { issues: [issueAt("body", path, message)] });

/** What a change does, worked out from the files alone. */
export interface Plan {
  /** Each file to rewrite, its edits in order. */
  files: Map<string, Edit[]>;
  skipped: { path: string; why: DesignSkip }[];
  tokens: { token: string; uses: number; added: boolean }[];
  /** The sheet with its new tokens; none is added while no file takes one. */
  sheet: string | undefined;
}

/** A line of a survey, its value read. */
interface Line extends Worth {
  token: string;
  value: string;
  /** Every value it takes, its own first, as `taking` says them. */
  takes: string[];
}

function read(lines: readonly DesignLine[]): Line[] {
  return lines.map(({ token, value, from }, index) => {
    const worth = worthNamed(token, value);
    if (!worth)
      throw unread(
        ["lines", index, "value"],
        "An opaque colour, or a length in px whose name says it is a text's (`--text-15`) or a corner's (`--radius-8`)",
      );
    const others = from.map((one, at) => {
      const key = worthOf(worth.kind, one);
      if (key === null)
        throw unread(["lines", index, "from", at], `No opaque value of the kind of ${token}`);
      return taking(worth.kind, key);
    });
    return { token, value, ...worth, takes: [taking(worth.kind, worth.key), ...others] };
  });
}

/** The lines as the files are read by: each value taken, and its token. */
function takenBy(lines: readonly Line[]): Map<string, string> {
  const tokens = new Map<string, string>();
  for (const [index, { token, takes }] of lines.entries()) {
    for (const one of takes) {
      const held = tokens.get(one);
      if (held !== undefined && held !== token)
        throw unread(["lines", index, "from"], `${one} goes to ${held} already`);
      tokens.set(one, token);
    }
  }
  return tokens;
}

/** The custom properties a text gives a value: by a declaration, or by a script that holds the name as a text. */
const givenIn = (text: string) =>
  new Set([...text.matchAll(/(?<![\w-])--[\w-]+(?=\s*:|["'`])/g)].map(([name]) => name));

/** What a token added is called. */
const PLAIN = /^--[a-z][a-z0-9-]*$/;

/** The lines' tokens the sheet lacks, each with its value; a name held for another value is refused. */
function newTokens(
  lines: readonly Line[],
  held: readonly SheetToken[],
  used: ReadonlySet<string>,
): SheetToken[] {
  const added = new Map<string, SheetToken>();
  const sheet = new Map(held.map((token) => [token.name, token]));
  const worths = new Map<string, string>();
  for (const [index, { kind, key, token, value }] of lines.entries()) {
    const other = worths.get(token);
    if (other !== undefined && other !== taking(kind, key))
      throw refused(`${token} is given two values`);
    worths.set(token, taking(kind, key));
    const known = sheet.get(token);
    if (known) {
      if (Object.keys(known.themes).length > 0)
        throw refused(`${token} changes with the theme: it stands for no value written in full`);
      if (known.local)
        throw refused(`${token} changes with the window or the place: it stands for no value`);
      if (worthOf(kind, known.value) !== key)
        throw refused(`${token} is ${clipped(known.value)} in variables.css, not ${value}`);
    } else if (!PLAIN.test(token))
      throw unread(
        ["lines", index, "token"],
        `${token} is no token of variables.css: a new one is named like --green-700`,
      );
    else if (used.has(token))
      throw refused(`${token} is a name the files use already: choose another`);
    else added.set(token, { name: token, value: writtenOf(kind, key), themes: {}, local: false });
  }
  return [...added.values()];
}

/** A sheet of custom properties alone, which changes nothing in a screen that names none. */
const onlyTokens = (css: string) =>
  declarationsIn(css).every((one) => one.property.startsWith("--")) && !/@(?!media\b)/.test(css);

/** The custom properties a file names, and those it gives a value. */
interface Names {
  named: ReadonlySet<string>;
  given: ReadonlySet<string>;
}

/** Why a screen cannot name a token and look the same, `null` when it can. */
function barred(
  html: string,
  shown: readonly Names[],
  tokens: ReadonlySet<string>,
  sheet: { onlyTokens: boolean; names: readonly string[] },
): DesignSkip | null {
  if ([...tokens].some((name) => shown.some(({ given }) => given.has(name)))) return "own_name";
  if (loadsSheet(html)) return null;
  if (!linkEdit(html)) return "no_head";
  if (!sheet.onlyTokens) return "sheet_rules";
  // A name waiting for a value would find the sheet's.
  return sheet.names.some((name) => shown.some(({ named }) => named.has(name))) ? "own_name" : null;
}

/**
 * Lines of a survey put in the files read (DSG-02): each value they name, given its token, in every
 * file that shows its tokens as the sheet writes them. A part is changed only when every screen
 * showing it is held here and can; whatever cannot is left whole, and said.
 */
export function planOf(
  {
    files,
    screens,
    beyond,
    sheet,
  }: Pick<Sources, "files" | "sheet"> & {
    screens: readonly { path: string; parts: readonly string[] }[];
    beyond: readonly { parts: readonly string[] }[];
  },
  asked: readonly DesignLine[],
): Plan {
  const lines = read(asked);
  const taken = takenBy(lines);
  const css = sheet?.text ?? "";
  const held = tokensOf(css);
  const texts = new Map([...files].map(([path, file]) => [path, file.text]));
  const said = new Map(
    [...texts].map(([path, text]): [string, Names] => [
      path,
      { named: namedIn(text), given: givenIn(text) },
    ]),
  );
  const used = new Set([...namedIn(css), ...[...said.values()].flatMap((one) => [...one.named])]);
  const added = newTokens(lines, held, used);
  const names = new Set(lines.map((line) => line.token));
  const textOf = (path: string) => texts.get(path) ?? "";
  const rules = { onlyTokens: onlyTokens(css), names: held.map((one) => one.name) };
  const bars = new Map(
    screens.map(({ path, parts }) => [
      path,
      barred(
        textOf(path),
        [path, ...parts].flatMap((one) => said.get(one) ?? []),
        names,
        rules,
      ),
    ]),
  );
  const elsewhere = new Set(beyond.flatMap((row) => row.parts));
  const barOf = (path: string): DesignSkip | null => {
    if (bars.has(path)) return bars.get(path) ?? null;
    const showing = screens.filter((row) => row.parts.includes(path));
    return elsewhere.has(path) || showing.some((row) => bars.get(row.path))
      ? "shown_elsewhere"
      : null;
  };

  const planned = new Map<string, Edit[]>();
  const skipped: Plan["skipped"] = [];
  for (const [path, html] of texts) {
    const edits = tokenEdits(html, taken);
    if (edits.length === 0) continue;
    const why = barOf(path);
    if (why) skipped.push({ path, why });
    else planned.set(path, edits);
  }
  const uses = [...planned.values()].flat();
  for (const { path, parts } of screens) {
    const html = textOf(path);
    if (!planned.has(path) && !parts.some((part) => planned.has(part))) continue;
    const link = loadsSheet(html) ? null : linkEdit(html);
    if (link)
      planned.set(
        path,
        [link, ...(planned.get(path) ?? [])].sort((a, b) => a.at - b.at),
      );
  }
  return {
    files: planned,
    skipped,
    tokens: [...names].map((token) => ({
      token,
      uses: uses.filter((edit) => edit.now === `var(${token})`).length,
      added: planned.size > 0 && added.some(({ name }) => name === token),
    })),
    sheet: planned.size > 0 && added.length > 0 ? withLacking(css, added) : undefined,
  };
}

/** The names a file's declarations ask the sheet for. */
export const askedBy = (html: string): ReadonlySet<string> =>
  new Set(declarationsOf(html).flatMap(({ value }) => [...namedIn(value)]));
