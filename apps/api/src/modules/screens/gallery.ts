import type { ComponentSpecDTO } from "@app/types/modules/design/dto";
import { withOwnFonts } from "./html";
import { componentNamed, describedPart, resolveParts } from "./parts";

/**
 * A component shown with each of its settings' values and states, side by side (DSG-09): a page of
 * the screens' origin like any other, so the part's own code runs where a screen's does, never in
 * the app. It uses the component as a screen would, and nothing of it is stored.
 */

/** `~bouton.html`: a name no screen can bear, beside them so the part's own addresses hold. */
export const galleryPathOf = (part: string): string | null => {
  const name = componentNamed(part);
  return name && `~${name}.html`;
};

export const galleryPart = (path: string): string | null => {
  const part = `parts/${path.slice(1)}`;
  return path.startsWith("~") && galleryPathOf(part) === path ? part : null;
};

interface Cell {
  setting?: { name: string; value: string };
  state?: string;
}

/** The first setting's values each at rest and in every state, then the others' values at rest. */
function rowsOf({ settings, states }: ComponentSpecDTO): Cell[][] {
  const across = (setting?: Cell["setting"]): Cell[] => [
    { setting },
    ...states.map((state) => ({ setting, state })),
  ];
  const [first, ...others] = Object.entries(settings);
  return [
    ...(first ? first[1].values.map((value) => across({ name: first[0], value })) : [across()]),
    ...others.flatMap(([name, { values }]) =>
      values.map((value) => [{ setting: { name, value } }]),
    ),
  ];
}

/** As tall as what it shows, and its first cell's own size: said to the app, which sizes its frame by them. */
const SIZE_SCRIPT = `<script>(()=>{const b=document.body,c=b.querySelector(".cb-gallery-cell"),o=new ResizeObserver(()=>parent.postMessage({boardyGallery:b.offsetHeight,boardyCell:[c.offsetWidth,c.offsetHeight]},"*"));o.observe(b);o.observe(c)})()</script>`;

/** At `#alone`, the component at rest and nothing else, in the middle: what a list draws small. */
const STYLE = `<style>
:where(html){background:#fff}
body{margin:0;padding:32px;box-sizing:border-box}
.cb-gallery-row{display:flex;flex-wrap:wrap;align-items:flex-end;gap:24px 32px}
.cb-gallery-row+.cb-gallery-row{margin-top:32px}
.cb-gallery-cell{display:flex;flex-direction:column;align-items:flex-start;gap:10px;min-width:0;max-width:100%}
.cb-gallery-cell:only-child{flex:1}
.cb-gallery-cell>:last-child:not(:only-child){max-width:100%}
.cb-gallery-name{all:revert;font:12px/16px system-ui,sans-serif;color:#6b6b6b}
:where(html:has(>body:target)){background:#f2f1ee}
html:has(>body:target){overflow:hidden}
body:target{display:grid;place-items:safe center;min-height:100vh}
body:target :is(.cb-gallery-row+.cb-gallery-row,.cb-gallery-cell+.cb-gallery-cell,.cb-gallery-name){display:none}
body:target .cb-gallery-cell{flex:none;width:max-content;max-width:calc(100vw - 64px)}
</style>`;

export function galleryPage(part: string, parts: ReadonlyMap<string, string>): string {
  const { spec, bare } = describedPart(parts.get(part) ?? "");
  const name = componentNamed(part) ?? "";
  const words = bare ? name.charAt(0).toUpperCase() + name.slice(1).replaceAll("-", " ") : "";
  const cell = ({ setting, state }: Cell) => {
    const said = [setting?.value, state].filter(Boolean).join(", ");
    const given = [
      ...(setting ? [` ${setting.name}="${setting.value}"`] : []),
      ...(state ? [` state="${state}"`] : []),
    ].join("");
    return `<div class="cb-gallery-cell">${said ? `<span class="cb-gallery-name">${said}</span>` : ""}<cb-${name}${given}>${words}</cb-${name}></div>`;
  };
  const rows = rowsOf(spec ?? { settings: {}, states: [] })
    .map((cells) => `<div class="cb-gallery-row">${cells.map(cell).join("")}</div>`)
    .join("");
  const page = `<!doctype html><html><head><meta charset="utf-8"><title>${name}</title><link rel="stylesheet" href="variables.css">${STYLE}</head><body id="alone">${rows}${SIZE_SCRIPT}</body></html>`;
  return withOwnFonts(resolveParts(page, parts));
}
