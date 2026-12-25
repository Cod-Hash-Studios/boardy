import type { DesignKind } from "@app/types/modules/design/enums";
import { replacedName } from "@app/types/modules/design/inputs";
import { tagsOf } from "../screens";
import { valuesOf } from "./values";

/** One text of a file put in place of another; `at` is its place in the file as it was. */
export interface Edit {
  at: number;
  was: string;
  now: string;
}

/** Each value a survey gathers read through a name of its own, itself while nothing says otherwise. */
export const throughNames = (html: string): string =>
  edited(
    html,
    valuesOf(html).flatMap(({ kind, key, alpha, start, end }) => {
      const was = html.slice(start, end);
      return alpha < 1 ? [] : [{ at: start, was, now: `var(${replacedName(kind, key)}, ${was})` }];
    }),
  );

/** How a line names what it takes: a length and a colour never meet. */
export const taking = (kind: DesignKind, key: string) => `${kind} ${key}`;

/** Each value a line takes, given its token. One with an opacity stays: no token says it. */
export function tokenEdits(html: string, tokens: ReadonlyMap<string, string>): Edit[] {
  return valuesOf(html).flatMap(({ kind, key, alpha, start, end }) => {
    const token = tokens.get(taking(kind, key));
    return token === undefined || alpha < 1
      ? []
      : [{ at: start, was: html.slice(start, end), now: `var(${token})` }];
  });
}

const SHEET = /^(\.\/)?variables\.css([?#].*)?$/;
const LINK = `<link rel="stylesheet" href="variables.css">`;

/** Whether a screen loads the project's sheet, for whatever window shows it. */
export const loadsSheet = (html: string): boolean =>
  tagsOf(html).some(({ name, attributes }) => {
    const said = new Map(attributes.map((one) => [one.name, one.value.trim()]));
    return (
      name === "link" &&
      said.get("rel")?.toLowerCase() === "stylesheet" &&
      SHEET.test(said.get("href") ?? "") &&
      !said.get("media")
    );
  });

/** The sheet loaded before any style of the screen's own, which so keeps the last word. */
export function linkEdit(html: string): Edit | null {
  const head = tagsOf(html).find((tag) => tag.name === "head");
  return head ? { at: head.end, was: "", now: LINK } : null;
}

export const isLink = (edit: Edit) => edit.now === LINK;

/** The file with its edits made, given in the order of their places. */
export function edited(html: string, edits: readonly Edit[]): string {
  let from = 0;
  let text = "";
  for (const { at, was, now } of edits) {
    // Written over one another, they would lose the text between.
    if (at < from) throw new Error("A file's edits are given out of order");
    text += html.slice(from, at) + now;
    from = at + was.length;
  }
  return text + html.slice(from);
}

/** The file as it was before `edits`, but for those `kept`. */
export function unedited(
  html: string,
  edits: readonly Edit[],
  kept: (edit: Edit) => boolean = () => false,
): string {
  let shift = 0;
  const back = edits.flatMap((edit) => {
    const at = edit.at + shift;
    shift += edit.now.length - edit.was.length;
    return kept(edit) ? [] : [{ at, was: edit.now, now: edit.was }];
  });
  return edited(html, back);
}
