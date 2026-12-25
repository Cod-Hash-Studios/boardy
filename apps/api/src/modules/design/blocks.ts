import type { DesignBlockDTO } from "@app/types/modules/design/dto";
import { DESIGN_LIMITS } from "@app/types/modules/design/limits";
import { type Look, lookedLike } from "./components";

/** An element still open while a file is read. */
interface Open {
  /** `span.f-cta`: its tag and classes, one way of writing what it says. */
  written: string;
  text: string;
  children: string[];
  /** The elements it holds, itself included. */
  size: number;
}

interface Seen {
  name: string;
  size: number;
  uses: number;
  files: Set<string>;
  ways: Set<string>;
  /** What holds it, each time. */
  holders: string[];
}

/** An element said again, a word at least and no sentence. */
const LABEL = /\p{L}{2}/u;
const LABEL_LENGTH = 40;
/** The page's own frame, which repeats in every file. */
const PAGE = new Set(["html", "head", "body", "link", "meta", "br"]);
/** What holds text nobody reads. */
const SILENT = new Set(["script", "style", "title", "template"]);
/** The elements a structure holds before it is worth a component. */
const BLOCK_SIZE = 3;

/**
 * What the files draw again and again: the same words in the same kind of element, however each
 * writes it, and the same structure of tags and classes. Only the outermost of a repeated structure
 * is told, never each piece of it. A component used is drawn once already. Each block is told with
 * the part it is, when one of `looks` has its classes, or with a name for the part it could be.
 */
export function blocksOf(
  files: ReadonlyMap<string, string>,
  looks: readonly Look[] = [],
): DesignBlockDTO[] {
  const labels = new Map<string, Seen>();
  const shapes = new Map<string, Seen>();
  const see = (among: Map<string, Seen>, key: string, name: string, size: number) => {
    const seen = among.get(key) ?? {
      name,
      size,
      uses: 0,
      files: new Set(),
      ways: new Set(),
      holders: [],
    };
    seen.uses++;
    among.set(key, seen);
    return seen;
  };
  for (const [path, html] of files) {
    const open: Open[] = [];
    let hidden = 0;
    const close = () => {
      const one = open.pop();
      if (!one) return;
      const shape = Bun.hash(`${one.written}(${one.children.join()})`).toString(36);
      const holder = open.at(-1);
      if (holder) {
        holder.children.push(shape);
        holder.size += one.size;
      }
      if (one.written.startsWith("cb-")) return;
      const label = one.text.replace(/\s+/g, " ").trim();
      if (label.length <= LABEL_LENGTH && LABEL.test(label)) {
        const seen = see(labels, label, label, one.size);
        seen.files.add(path);
        seen.ways.add(one.written);
      }
      if (one.size < BLOCK_SIZE) return;
      const seen = see(shapes, shape, one.written, one.size);
      seen.files.add(path);
      seen.ways.add(one.written);
      for (const child of one.children) shapes.get(child)?.holders.push(shape);
    };
    new HTMLRewriter()
      .on("*", {
        element(element) {
          const tag = element.tagName;
          if (hidden > 0 || PAGE.has(tag)) return;
          if (SILENT.has(tag)) {
            hidden++;
            element.onEndTag(() => {
              hidden--;
            });
            return;
          }
          const classes = (element.getAttribute("class") ?? "").trim().split(/\s+/).sort();
          const one: Open = {
            written: [tag, ...classes.filter(Boolean)].join("."),
            text: "",
            children: [],
            size: 1,
          };
          if (!element.canHaveContent || element.selfClosing) {
            open.push(one);
            close();
            return;
          }
          open.push(one);
          // A drawing is one thing, whatever its strokes.
          if (tag === "svg") hidden++;
          element.onEndTag(() => {
            if (tag === "svg") hidden--;
            close();
          });
        },
        text(chunk) {
          const one = open.at(-1);
          if (one && hidden === 0 && one.text.length <= LABEL_LENGTH) one.text += chunk.text;
        },
      })
      .transform(html);
  }
  const repeated = ({ uses }: Seen) => uses >= DESIGN_LIMITS.blockUses;
  const outermost = (seen: Seen) =>
    seen.holders.filter((holder) => {
      const held = shapes.get(holder);
      return held !== undefined && repeated(held);
    }).length < seen.uses;
  const told = [
    ...[...labels.values()].filter((seen) => repeated(seen) && seen.files.size > 1),
    ...[...shapes.values()].filter((seen) => repeated(seen) && outermost(seen)),
  ];
  const taken = new Set([...files.keys(), ...looks.map((look) => look.path)]);
  return told
    .sort((a, b) => b.ways.size - a.ways.size || b.uses * b.size - a.uses * a.size)
    .slice(0, DESIGN_LIMITS.blocks)
    .map((seen) => {
      const ways = [...seen.ways].sort();
      const files = [...seen.files].sort();
      const known = ways
        .map((way) => lookedLike(way.split(".").slice(1), looks))
        .find((path) => path !== null);
      return {
        name: seen.name,
        uses: seen.uses,
        ways,
        files,
        component: known ?? free(calledOf(ways)),
        known: known !== undefined,
      };
    });

  function free(name: string): string {
    let path = `parts/${name}.html`;
    for (let n = 2; taken.has(path); n++) path = `parts/${name}-${n}.html`;
    taken.add(path);
    return path;
  }
}

/** What a part is called after the ways its block is written: a class of one, else its tag. */
function calledOf(ways: readonly string[]): string {
  const [tag = "", name] = (ways.find((way) => way.includes(".")) ?? ways[0] ?? "").split(".");
  const called = (name ?? tag).toLowerCase().replace(/[^a-z0-9_-]+/g, "-");
  return called.replace(/^[-_]+/, "").slice(0, 40) || "bloc";
}
