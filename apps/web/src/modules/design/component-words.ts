import type { ComponentDTO } from "@app/types/modules/design/dto";

/** `carte-photo` as a person reads it: « Carte photo ». */
export function calledOf(name: string): string {
  const words = name.replaceAll(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** `parts/bouton.html` is `bouton`. */
export const partName = (path: string) => path.replace(/^parts\//, "").replace(/\.html$/, "");

/** What one use of a component is given. */
export interface Use {
  settings: Readonly<Record<string, string>>;
  state: string;
  words: string;
}

const escaped = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** A use as a screen writes it, a default left out. */
export function writtenUse(component: ComponentDTO, { settings, state, words }: Use): string {
  const given = component.settings.flatMap(({ name, default: usual }) => {
    const value = settings[name];
    return value && value !== usual ? [` ${name}="${value}"`] : [];
  });
  if (state) given.push(` state="${state}"`);
  const tag = `cb-${component.name}`;
  return `<${tag}${given.join("")}>${component.words ? escaped(words.trim()) : ""}</${tag}>`;
}
