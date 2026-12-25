import { describe, expect, it } from "bun:test";
import { Square } from "lucide-react";
import {
  type PaletteEntry,
  type PaletteKind,
  paletteGroups,
} from "@/modules/boards/components/palette-entries";

const entry = (label: string, hint?: string): PaletteEntry => ({
  id: label,
  label,
  hint,
  icon: Square,
  run: () => {},
});
const NONE: Record<PaletteKind, PaletteEntry[]> = {
  selection: [],
  screens: [],
  sections: [],
  drawings: [],
  pages: [],
  acts: [],
  elsewhere: [],
  boards: [],
};
const shown = (offered: Partial<typeof NONE>, typed: string) =>
  paletteGroups({ ...NONE, ...offered }, typed).map(({ kind, items }) => [
    kind,
    ...items.map(({ label }) => label),
  ]);

describe("the palette's answers", () => {
  it("offers every act, and the first of the rest, before a word is typed", () => {
    const screens = Array.from({ length: 9 }, (_, i) => entry(`Écran ${i}`));
    const offered = {
      selection: [entry("Grouper")],
      screens,
      sections: [entry("Achat")],
      acts: Array.from({ length: 20 }, (_, i) => entry(`Action ${i}`)),
      boards: [entry("Site")],
    };
    const [selection, first, acts, ...rest] = shown(offered, " ");
    expect(selection).toEqual(["selection", "Grouper"]);
    expect(first).toEqual(["screens", ...screens.slice(0, 5).map(({ label }) => label)]);
    expect(acts).toHaveLength(21);
    expect(rest).toEqual([]);
  });

  it("puts the name itself first, then what starts with the word, then what holds it", () => {
    const screens = ["Récapitulatif du panier", "Mini-paniers", "Panier vide", "Panier"];
    expect(shown({ screens: screens.map((name) => entry(name)) }, "panier")).toEqual([
      ["screens", "Panier", "Panier vide", "Récapitulatif du panier", "Mini-paniers"],
    ]);
  });

  it("takes case and accents aside, and the words in any order", () => {
    const screens = [entry("Réglages du compte"), entry("Compte"), entry("Accueil")];
    expect(shown({ screens }, "COMPTE reglages")).toEqual([["screens", "Réglages du compte"]]);
  });

  it("tells two of the same name by where they are", () => {
    const elsewhere = [entry("Accueil", "Version 1"), entry("Accueil", "Version 2")];
    const [found] = paletteGroups({ ...NONE, elsewhere }, "accueil 2");
    expect(found?.items.map(({ hint }) => hint)).toEqual(["Version 2"]);
  });

  it("puts the group that answers best first, but never what is read since before what was there", () => {
    const offered = {
      screens: [entry("Mon partage")],
      acts: [entry("Partager")],
      boards: [entry("Partager")],
    };
    expect(shown(offered, "partager").map(([kind]) => kind)).toEqual(["acts", "boards"]);
    expect(shown(offered, "partag").map(([kind]) => kind)).toEqual(["acts", "screens", "boards"]);
  });

  it("says nothing for what nothing answers", () => {
    expect(shown({ screens: [entry("Panier")] }, "zzz")).toEqual([]);
  });
});
