import type { PageNode, PageSnapshot, ScreenPlace } from "./page-store";

/**
 * A page of placeholder screens, the tests' and the bench's, at the product's size (500 screens, 660
 * sections), zones holding sections four levels deep.
 */

export const SCREEN_W = 393;
export const SCREEN_H = 852;
const PAD = 140;
const GAP = 90;
/** Sections per zone, level by level: 5, then 3 under each, 3 under each, the rest at level 4. */
const FAN = [5, 3, 3] as const;
const PER_ZONE = 165;

const ZONES = [
  "01 · Parcours client",
  "02 · Espace pro",
  "03 · Réglages et compte",
  "04 · États et erreurs",
];
const FLOWS = [
  "Inscription",
  "Commande",
  "Compte",
  "Tableau de bord",
  "Messagerie",
  "Catalogue",
  "Paiement",
  "Réglages",
];
const PAGES = [
  "Accueil",
  "Recherche",
  "Profil",
  "Réglages",
  "Paiement",
  "Suivi",
  "Favoris",
  "Messages",
  "Résumé",
  "Détail",
];

interface Draft {
  id: string;
  kind: "zone" | "section";
  depth: number;
  name: string;
  children: Draft[];
  screens: string[];
  w: number;
  h: number;
}

export interface PlaceholderOptions {
  screens: number;
  sections: number;
  /** The live screen's address; null leaves every screen on its still image. */
  screenUrl?: (id: string, index: number) => string | null;
  previewUrl?: (id: string, index: number) => string | null;
}

function zoneTree(zone: Draft, quota: number, next: () => string, sections: Draft[]): Draft[] {
  let level = [zone];
  let left = quota;
  const leaves: Draft[] = [];
  for (let depth = 1; depth <= 4 && left > 0; depth++) {
    const fan = FAN[depth - 1];
    const count = fan === undefined ? left : Math.min(left, level.length * fan);
    const made: Draft[] = [];
    for (let i = 0; i < count; i++) {
      const parent = level[i % level.length] as Draft;
      const id = next();
      const child: Draft = {
        id,
        kind: "section",
        depth,
        name: `${FLOWS[sections.length % FLOWS.length]} · section ${sections.length + 1}`,
        children: [],
        screens: [],
        w: 0,
        h: 0,
      };
      parent.children.push(child);
      sections.push(child);
      made.push(child);
    }
    left -= count;
    for (const parent of level)
      if (parent.children.length === 0 && parent.kind === "section") leaves.push(parent);
    level = made;
  }
  leaves.push(...level);
  return leaves;
}

/** Sizes bottom-up: screens in a row, children in rows of a near-square grid. */
function measure(draft: Draft): void {
  for (const child of draft.children) measure(child);
  const items = [
    ...draft.children.map((c) => [c.w, c.h] as const),
    ...draft.screens.map(() => [SCREEN_W, SCREEN_H] as const),
  ];
  const cols = Math.max(1, Math.ceil(Math.sqrt(items.length)));
  let w = 0;
  let h = 0;
  for (let row = 0; row * cols < items.length; row++) {
    const slice = items.slice(row * cols, row * cols + cols);
    w = Math.max(w, slice.reduce((sum, [iw]) => sum + iw, 0) + GAP * (slice.length - 1));
    h += Math.max(...slice.map(([, ih]) => ih)) + (row > 0 ? GAP : 0);
  }
  draft.w = w + PAD * 2;
  draft.h = h + PAD * 2;
}

export function placeholderPage(options: PlaceholderOptions, pageId = "bench-page"): PageSnapshot {
  let serial = 0;
  const next = () => `n${(++serial).toString(36)}`;
  const zoneCount = Math.max(1, Math.ceil(options.sections / PER_ZONE));
  const zones: Draft[] = [];
  const sections: Draft[] = [];
  const leaves: Draft[] = [];
  for (let z = 0; z < zoneCount; z++) {
    const zone: Draft = {
      id: next(),
      kind: "zone",
      depth: 0,
      name: ZONES[z % ZONES.length] ?? "Zone",
      children: [],
      screens: [],
      w: 0,
      h: 0,
    };
    const quota =
      Math.floor(options.sections / zoneCount) + (z < options.sections % zoneCount ? 1 : 0);
    leaves.push(...zoneTree(zone, quota, next, sections));
    zones.push(zone);
  }
  const screenIds = Array.from({ length: options.screens }, () => next());
  screenIds.forEach((id, i) => {
    leaves[i % leaves.length]?.screens.push(id);
  });

  const nodes = new Map<string, PageNode>();
  const screens = new Map<string, ScreenPlace>();
  let index = 0;
  const place = (draft: Draft, parentId: string | null, x: number, y: number): void => {
    nodes.set(draft.id, {
      id: draft.id,
      kind: draft.kind,
      parentId,
      depth: draft.depth,
      name: draft.name,
      x,
      y,
      w: draft.w,
      h: draft.h,
      object: null,
    });
    const items: { w: number; h: number; put: (x: number, y: number) => void }[] = [
      ...draft.children.map((child) => ({
        w: child.w,
        h: child.h,
        put: (cx: number, cy: number) => place(child, draft.id, cx, cy),
      })),
      ...draft.screens.map((id) => ({
        w: SCREEN_W,
        h: SCREEN_H,
        put: (sx: number, sy: number) => {
          const i = index++;
          const name = `${PAGES[i % PAGES.length]} · ${String((i % 40) + 1).padStart(2, "0")}`;
          screens.set(id, {
            id,
            parentId: draft.id,
            name,
            x: sx,
            y: sy,
            w: SCREEN_W,
            h: SCREEN_H,
            url: options.screenUrl?.(id, i) ?? null,
            previewUrl: options.previewUrl?.(id, i) ?? null,
            version: "1",
            previewVersion: options.previewUrl ? "1" : null,
            byAgent: false,
          });
        },
      })),
    ];
    const cols = Math.max(1, Math.ceil(Math.sqrt(items.length)));
    let rowY = y + PAD;
    for (let row = 0; row * cols < items.length; row++) {
      const slice = items.slice(row * cols, row * cols + cols);
      let cx = x + PAD;
      for (const item of slice) {
        item.put(cx, rowY);
        cx += item.w + GAP;
      }
      rowY += Math.max(...slice.map((item) => item.h)) + GAP;
    }
  };
  let zx = 0;
  for (const zone of zones) {
    measure(zone);
    place(zone, null, zx, 0);
    zx += zone.w + 900;
  }
  return { pageId, revision: 0, nodes, screens };
}
