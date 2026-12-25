import type {
  ComponentDetailDTO,
  ComponentSpecDTO,
  RepositoryFileDTO,
} from "@app/types/modules/design/dto";
import type { ComponentChangeInput } from "@app/types/modules/design/inputs";
import { AppError } from "../../common/errors";
import {
  assertUnlocked,
  describedPart,
  elementsOf,
  isComponent,
  stretchOf,
  tagsOf,
} from "../screens";
import type { Edit } from "./rewrite";

/** A component set in one place or everywhere (DSG-12): the texts of its files put in place of others. */

type Tag = ReturnType<typeof tagsOf>[number];
type Given = Pick<ComponentDetailDTO["uses"][number], "at" | "settings" | "state" | "words">;
type Here = Extract<ComponentChangeInput, { where: "here" }>;

const refused = (message: string) => new AppError(message, "VALIDATION_ERROR");

const ENTITIES: Readonly<Record<string, string>> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
};
const KNOWN = /&(?:amp|lt|gt|quot|#39);/g;
const escaped = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** The words a use holds, `null` when it holds more than words, or some this cannot write again. */
function wordsOf(html: string, tag: Tag): string | null {
  if (!tag.closing) return null;
  const inside = html.slice(tag.end, tag.closing.at);
  if (inside.includes("<") || inside.replaceAll(KNOWN, "").includes("&")) return null;
  return inside.replaceAll(KNOWN, (entity) => ENTITIES[entity] ?? entity);
}

/** Each tag of a component in a file, with its place among the file's elements, as an edit names it. */
function tagsNaming(html: string, component: string): { at: number; tag: Tag }[] {
  const name = `cb-${component}`;
  if (!html.toLowerCase().includes(`<${name}`)) return [];
  const tags = tagsOf(html).filter((tag) => tag.name === name);
  const places = elementsOf(html).elements.filter((one) => one.tag === name);
  // Two readings of a malformed file that differ name no place for sure.
  if (tags.length !== places.length) return [];
  return tags.flatMap((tag, index) => {
    const place = places[index];
    return place ? [{ at: place.at, tag }] : [];
  });
}

/** What each use of a component in a file is given, among what the component declares. */
export function usesIn(html: string, component: string, spec: ComponentSpecDTO | null): Given[] {
  const settings = spec?.settings ?? {};
  return tagsNaming(html, component).map(({ at, tag }) => {
    const said = new Map(tag.attributes.map((one) => [one.name, one.value]));
    return {
      at,
      settings: Object.fromEntries(
        Object.keys(settings).flatMap((name) => {
          const value = said.get(name);
          return value !== undefined && settings[name]?.values.includes(value)
            ? [[name, value]]
            : [];
        }),
      ),
      state: spec?.states.find((state) => state === said.get("state")) ?? null,
      words: wordsOf(html, tag),
    };
  });
}

/** Refuses a setting, or a value of one, the component does not declare. */
function assertDeclared(
  spec: ComponentSpecDTO | null,
  given: Readonly<Record<string, string | null>>,
) {
  const settings = spec?.settings ?? {};
  for (const [name, value] of Object.entries(given)) {
    const setting = Object.hasOwn(settings, name) ? settings[name] : undefined;
    if (!setting) throw refused(`The component has no setting ${name}`);
    if (value !== null && !setting.values.includes(value))
      throw refused(`${name} takes one of: ${setting.values.join(", ")}`);
  }
}

/** One use alone given other settings, another state or other words, its other attributes as they were. */
export function hereEdits(
  html: string,
  component: string,
  spec: ComponentSpecDTO | null,
  { at, settings, state, words }: Here,
): Edit[] {
  const tag = tagsNaming(html, component).find((one) => one.at === at)?.tag;
  if (!tag) throw refused(`Element ${at} is no use of the component`);
  assertUnlocked(html, at);
  assertDeclared(spec, settings);
  if (state && !spec?.states.includes(state)) throw refused(`The component has no state ${state}`);
  const given = new Map(Object.entries(settings));
  if (state !== undefined) given.set("state", state);
  let added = "";
  const edits: Edit[] = [];
  // `ton="vif"title="Oui"`: with nothing between them, what follows would join what stands before.
  const parted = (end: number) => (/^[\s/>]/.test(html.slice(end, end + 1)) ? "" : " ");
  for (const [name, value] of given) {
    const written = value === null ? "" : ` ${name}="${value}"`;
    const held = tag.attributes.filter((one) => one.name === name);
    if (held.length === 0) added += written;
    for (const [index, { start, end }] of held.entries())
      edits.push({
        at: start,
        was: html.slice(start, end),
        now: `${index === 0 ? written : ""}${parted(end)}`,
      });
  }
  // First of those at its place: the text one replaces there starts where this one is put.
  if (added) edits.unshift({ at: tag.at + 1 + tag.name.length, was: "", now: added });
  if (words !== undefined) {
    if (wordsOf(html, tag) === null || !tag.closing)
      throw refused(`Element ${at} holds more than words`);
    edits.push({
      at: tag.end,
      was: html.slice(tag.end, tag.closing.at),
      now: escaped(words),
    });
  }
  return edits.filter((edit) => edit.was !== edit.now).sort((a, b) => a.at - b.at);
}

/** The values the component's settings take where a use says none: what every such use follows. */
export function defaultEdits(
  html: string,
  settings: Readonly<Record<string, string | null>>,
): Edit[] {
  const { spec } = describedPart(html);
  assertDeclared(spec, settings);
  if (
    Object.entries(settings).every(
      ([name, value]) => spec?.settings[name]?.default === (value ?? undefined),
    )
  )
    return [];
  const [declared] = tagsOf(html);
  if (!declared?.closing) throw refused("The component declares no setting");
  const was = html.slice(declared.end, declared.closing.at);
  const said = JSON.parse(was);
  for (const [name, value] of Object.entries(settings)) {
    if (value === null) delete said.settings[name].default;
    else said.settings[name].default = value;
  }
  return [{ at: declared.end, was, now: declaration(said) }];
}

/** Written in a script, which a closing tag in a string would end. */
const declaration = (said: unknown) =>
  `\n${JSON.stringify(said, null, 2).replaceAll("<", "\\u003c")}\n`;

/** Where the project's repository holds the component, said in its file (DSG-16). */
export function codeEdits(html: string, code: RepositoryFileDTO | null): Edit[] {
  if (!isComponent(html)) {
    const now = `<script type="application/json" data-cb-component>${declaration({ code })}</script>\n`;
    return code ? [{ at: 0, was: "", now }] : [];
  }
  const { spec } = describedPart(html);
  const [declared] = tagsOf(html);
  if (!spec || !declared?.closing) throw refused("The component's settings are not read");
  const held = spec.code;
  if (held?.file === code?.file && held?.name === code?.name && held?.from === code?.from)
    return [];
  const was = html.slice(declared.end, declared.closing.at);
  const { code: _, ...said } = JSON.parse(was);
  return [{ at: declared.end, was, now: declaration(code ? { ...said, code } : said) }];
}

/** A file written again, told as the one stretch that differs: what the undo keeps. */
export const stretchEdit = (was: string, now: string): Edit[] =>
  was === now ? [] : [stretchOf(was, now)];
