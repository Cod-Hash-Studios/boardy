import type { ComponentSpecDTO, RepositoryFileDTO } from "@app/types/modules/design/dto";
import { isWhole, partNameSchema } from "@app/types/modules/screens/inputs";
import { AppError } from "../../common/errors";
import { componentNamed, describedPart, elementsOf, tagsOf } from "../screens";
import {
  budget,
  matcherOf,
  NATIVE_STATES,
  type Rule,
  type Spend,
  type Styled,
  sheetOf,
  writtenCss,
} from "./cascade";
import { declarationsIn } from "./css";
import { Look, type Naming, namingOf, plain, renamed } from "./tailwind";
import { themesOf, tokensOf } from "./tokens";

/**
 * A file as the React a developer keeps (DSG-14). A screen's HTML is whatever its author wrote: each
 * name is checked against what JSX takes, each text and value is written as one, and what would run
 * (a script, an `on…`, a `javascript:` address) is left out.
 */

type Tag = ReturnType<typeof tagsOf>[number];

interface Node extends Styled {
  at: number;
  source: Tag;
  parent: Node | null;
  inside: (Node | string)[];
}

export interface CodeSource {
  path: string;
  html: string;
  /** The element asked for, as `data-cb-at` counts them; the whole file without. */
  at?: number | undefined;
  /** The project's `variables.css`. */
  css: string;
  /** The board's parts, by path. */
  parts: ReadonlyMap<string, string>;
}

export interface CodeComponent {
  /** `parts/bouton.html` */
  path: string;
  /** What the code calls it. */
  name: string;
  /** Where the project's repository holds it, `null` when nobody said. */
  code: RepositoryFileDTO | null;
}

const refused = (message: string) => new AppError(message, "VALIDATION_ERROR");

const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
  colon: ":",
  Tab: "\t",
  NewLine: "\n",
};
/** What an attribute's value says once its entities are read, however many zeros begin a number. */
const decoded = (value: string) =>
  value.replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));?/gi, (all, hex, digits, name) => {
    if (name) return Object.hasOwn(ENTITIES, name) ? (ENTITIES[name] ?? all) : all;
    const code = Number.parseInt(hex ?? digits, hex ? 16 : 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });

/** Line ends to JavaScript alone, which JSX trims. */
const unlined = (text: string) =>
  text.replaceAll("\u2028", "&#8232;").replaceAll("\u2029", "&#8233;");

/** Text between tags: JSX reads HTML's entities, and its own two braces are written as such. */
const textOf = (text: string) =>
  unlined(text)
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("{", "&#123;")
    .replaceAll("}", "&#125;")
    .replace(/[ \t\n\r\f]+/g, " ");
/** A value between two quotes, which nothing but a quote closes in JSX. */
const quoted = (value: string) =>
  `"${unlined(value)
    .replaceAll('"', "&quot;")
    .replace(/[\r\n]+/g, " ")}"`;
/** Classes made here: an ampersand in one is no entity. */
const classNamed = (classes: string) => `className=${quoted(classes.replaceAll("&", "&amp;"))}`;
const string = (value: string) => JSON.stringify(value);

/** The words between two tags, its comments and its stray closing tags aside. */
function wordsIn(text: string): string {
  let words = "";
  let from = 0;
  while (from < text.length) {
    const at = text.indexOf("<", from);
    if (at === -1) break;
    words += text.slice(from, at);
    const comment = text.startsWith("<!--", at);
    if (!comment && !/^<[/!?]/.test(text.slice(at, at + 2))) {
      words += "<";
      from = at + 1;
      continue;
    }
    const end = text.indexOf(comment ? "-->" : ">", at + (comment ? 4 : 1));
    // Never closed, it holds the rest.
    if (end === -1) return words;
    from = end + (comment ? 3 : 1);
  }
  return words + text.slice(from);
}

/** A file's elements, each with what stands in it, in the places a browser gives them. */
function treeOf(html: string): { nodes: Node[]; roots: (Node | string)[] } {
  const tags = tagsOf(html);
  const { elements } = elementsOf(html);
  // Two readings of a malformed file that differ name no place for sure.
  if (tags.length !== elements.length || tags.some((tag, i) => tag.name !== elements[i]?.tag))
    throw refused("This file's HTML is malformed: a tag or a quote is left open");
  const nodes: Node[] = [];
  for (const [at, source] of tags.entries()) {
    const said = new Map<string, string>();
    for (const { name, value } of source.attributes) if (!said.has(name)) said.set(name, value);
    const holder = elements[at]?.parent;
    nodes.push({
      at,
      source,
      tag: source.name,
      id: said.get("id") ?? "",
      classes: new Set((said.get("class") ?? "").split(/\s+/).filter(Boolean)),
      attributes: said,
      parent: holder === null || holder === undefined ? null : (nodes[holder] ?? null),
      bears: false,
      inside: [],
    });
  }
  const held = new Map<Node | null, Node[]>();
  for (const node of nodes) {
    const siblings = held.get(node.parent);
    if (siblings) siblings.push(node);
    else held.set(node.parent, [node]);
  }
  /** What stands from one place to another, the elements among it in theirs. */
  const fill = (children: readonly Node[], from: number, to: number): (Node | string)[] => {
    const inside: (Node | string)[] = [];
    let at = from;
    const say = (end: number) => {
      const words = wordsIn(html.slice(at, Math.max(at, end)));
      if (words) inside.push(words);
    };
    for (const [index, child] of children.entries()) {
      const { source } = child;
      say(source.at);
      inside.push(child);
      const next = Math.min(to, children[index + 1]?.source.at ?? to);
      const holds = !EMPTY.has(child.tag) && !source.alone;
      const past = Math.min(next, source.closing?.end ?? (holds ? next : source.end));
      if (holds)
        child.inside = fill(
          held.get(child) ?? [],
          source.end,
          Math.min(past, source.closing?.at ?? past),
        );
      at = past;
    }
    say(to);
    return inside;
  };
  return { nodes, roots: fill(held.get(null) ?? [], 0, html.length) };
}

/** What HTML folds away; a no-break space is a word. */
const BLANK = /^[ \t\n\r\f]*$/;
const EMPTY = new Set("area base br col embed hr img input link meta source track wbr".split(" "));
/** What runs, loads or describes the page rather than shows in it. */
const LEFT = new Set(
  "head script style link meta base template noscript object embed title".split(" "),
);
const INLINE = new Set(
  "a abbr b button cite code em i img input kbd label mark q s small span strong sub sup time u svg select".split(
    " ",
  ),
);
const KEPT_BLANKS = new Set(["pre", "textarea"]);

/** Attributes React spells its own way. */
const SPELLED: ReadonlyMap<string, string> = new Map(
  "htmlFor tabIndex readOnly maxLength minLength colSpan rowSpan autoComplete autoFocus autoPlay playsInline srcSet crossOrigin referrerPolicy inputMode enterKeyHint contentEditable spellCheck dateTime noValidate encType acceptCharset formNoValidate useMap isMap frameBorder allowFullScreen hrefLang httpEquiv charSet viewBox preserveAspectRatio gradientUnits gradientTransform patternUnits patternContentUnits patternTransform clipPathUnits maskUnits maskContentUnits markerWidth markerHeight markerUnits refX refY spreadMethod stdDeviation baseFrequency numOctaves primitiveUnits filterUnits tableValues textLength startOffset pathLength attributeName repeatCount fetchPriority popoverTarget"
    .split(" ")
    .map((name): [string, string] => [name === "htmlFor" ? "for" : name.toLowerCase(), name]),
);
const SPELLED_TAGS: ReadonlyMap<string, string> = new Map(
  "linearGradient radialGradient clipPath foreignObject textPath feGaussianBlur feOffset feBlend feColorMatrix feComposite feFlood feMerge feMergeNode feDropShadow feTurbulence feDisplacementMap animateTransform animateMotion"
    .split(" ")
    .map((name): [string, string] => [name.toLowerCase(), name]),
);
/** Present or not, whatever they are worth. */
const SWITCHES = new Set(
  "disabled readonly required multiple autofocus autoplay controls loop muted playsinline hidden open novalidate allowfullscreen inert checked selected default reversed async defer itemscope formnovalidate".split(
    " ",
  ),
);
/** Attributes that hold an address, several, or what an animation makes of one: by their bare names. */
const ADDRESSES = new Set(
  "href xlinkhref src action formaction poster cite data background longdesc manifest codebase xmlbase".split(
    " ",
  ),
);
const LISTS = new Set(["srcset", "imagesrcset", "ping"]);
const ANIMATED = new Set(["to", "from", "by", "values"]);
/** What writes a page of its own from a value. */
const WRITES = /^(?:srcdoc|(?:inner|outer)html|dangerouslysetinnerhtml)$/;
/** A handler, and what the code writes itself or React keeps. */
const REFUSED = /^(?:on.*|children|class|classname|style|slot|key|ref|is|xmlns.*|nonce)$/;
/** A name as React hears it: `src-doc` is its `srcDoc`. */
const bare = (name: string) => name.replace(/[-_:]+/g, "").toLowerCase();
/** What draws the file it is given, and by which of its addresses. */
const SHOWS = new Set("img image feimage video audio source track input".split(" "));
const SHOWN = new Set("src srcset poster href xlinkhref".split(" "));
const PAINTS = new Set(["fill", "stroke", "stop-color", "flood-color", "color"]);

const OPENS = new Set(["http", "https", "mailto", "tel", "sms", "blob"]);
/** An address as a browser reads it. */
const addressed = (said: string) =>
  // biome-ignore lint/suspicious/noControlCharactersInRegex: a browser drops them from a scheme.
  said.replace(/[\u0000-\u0020\u007f-\u00a0]+/g, "");
const RUNS = /^(?:javascript|vbscript|data):/i;

/** An address that opens or loads, never one that runs: its scheme is known, or it has none. */
function opens(said: string, shows: boolean): boolean {
  const address = addressed(said);
  const scheme = /^([^/?#:]*):/.exec(address)?.[1]?.toLowerCase();
  if (scheme === undefined || OPENS.has(scheme)) return true;
  return shows && /^data:(?:image|video|audio|font)\//i.test(address);
}

/** Whether an attribute may stand in the code: it runs nothing, and its addresses open. */
function harmless(name: string, value: string, tag: string): boolean {
  const heard = bare(name);
  if (REFUSED.test(heard) || WRITES.test(heard)) return false;
  const said = decoded(value);
  const shows = SHOWS.has(tag) && SHOWN.has(heard);
  if (ADDRESSES.has(heard)) return opens(said, shows);
  if (LISTS.has(heard))
    return said.split(/\s+/).every((one) => opens(one.replace(/^,+/, ""), shows));
  if (ANIMATED.has(heard)) return said.split(";").every((one) => opens(one, false));
  return true;
}

/**
 * The same of a setting handed to a component, which may hand it to an element of its own, an
 * address under whatever name. `onglet` is a setting like another: React runs no handler said in
 * words.
 */
function handed(prop: string, value: string): boolean {
  const heard = bare(prop);
  if (/^on[A-Z]/.test(prop) || WRITES.test(heard) || RUNS.test(addressed(decoded(value))))
    return false;
  if (LISTS.has(heard)) return harmless(prop, value, "");
  return !(ADDRESSES.has(heard) || heard === "to") || opens(decoded(value), false);
}

const camel = (name: string) =>
  name.replace(/[-_:]+([a-z0-9])/gi, (_, letter: string) => letter.toUpperCase());

/** Names a prop cannot bear: React's own, the code's here, and JavaScript's. */
const RESERVED = new Set(
  "children key ref className class style props state arguments await break case catch const continue debugger default delete do else enum eval export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield".split(
    " ",
  ),
);
const propOf = (setting: string) => {
  const name = camel(setting);
  return RESERVED.has(name) ? `${name}Prop` : name;
};
/** What a prop can be called: a name goes into the code as it is, whatever its author wrote. */
const NAME = /^[a-zA-Z_]\w*$/;

/** What each setting is called; one no prop can bear the name of, or another bears, is left out. */
function propsOf(spec: ComponentSpecDTO | null): ReadonlyMap<string, string> {
  const props = new Map<string, string>();
  for (const setting of Object.keys(spec?.settings ?? {})) {
    const prop = propOf(setting);
    if (NAME.test(prop) && ![...props.values()].includes(prop)) props.set(setting, prop);
  }
  return props;
}

/** What a slot is called beside them, `null` for one no prop can bear the name of. */
function slotOf(slot: string, props: ReadonlyMap<string, string>): string | null {
  const taken = new Set(props.values());
  let name = propOf(slot);
  while (taken.has(name)) name = `${name}Slot`;
  return NAME.test(name) ? name : null;
}
const isSwitch = (values: readonly string[]) =>
  values.every((value) => value === "true" || value === "false");

/** `nav-bar` is `NavBar`. */
function pascal(name: string): string {
  const said = name
    .split(/[^a-zA-Z0-9]+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join("");
  return /^[A-Z]/.test(said) ? said : `Part${said}`;
}

/** Where the code imports a repository's file from: `@/`, as Next.js names what stands in `src`. */
const importedFrom = ({ file, from }: RepositoryFileDTO) =>
  from ?? `@/${file.replace(/^src\//, "").replace(/(\/index)?\.[a-z]+$/, "")}`;

export interface Code {
  react: string;
  /** What no class says: animations, neighbours, conditions. Empty for none. */
  css: string;
  /** The HTML it was read from. */
  html: string;
  components: CodeComponent[];
}

export function reactOf({ path, html, at, css, parts }: CodeSource): Code {
  const isPart = path.startsWith("parts/");
  const { nodes, roots } = treeOf(html);
  const spend = budget();
  spend(nodes.length * 10);
  const asked = at === undefined ? null : nodes[at];
  if (asked === undefined) throw refused(`The file has no element ${at}`);
  const own = isPart ? describedPart(html) : null;
  const tokens = tokensOf(css);
  const naming = namingOf(tokens);
  const body = nodes.find((node) => node.tag === "body");
  const top = body ? [body] : roots;
  const shown = top.filter((one) =>
    typeof one === "string" ? !BLANK.test(one) : !LEFT.has(one.tag),
  );
  const [first] = shown;
  // An element taken alone has no props to write its settings from.
  const root = isPart && !asked && shown.length === 1 && typeof first === "object" ? first : null;
  if (root) root.bears = true;

  const settings = new Set(
    own?.spec && root
      ? [...Object.keys(own.spec.settings), "state"].map((name) => `data-${name}`)
      : [],
  );
  const written = nodes.flatMap(({ source }) =>
    source.raw === undefined ? [] : declarationsIn(source.raw),
  );
  const given = declarationsIn(css).filter(
    (one) => !(one.property.startsWith("--") && themesOf(one).length > 0),
  );
  const { rules, kept } = sheetOf([...given, ...written], settings, plain);
  const find = matcherOf(rules, spend);
  const names = new Set(kept.flatMap(({ within }) => within.flatMap(classesIn)));
  // Its classes are Tailwind's own already, which no rule of the file says.
  const utilities = nodes.some(
    ({ tag, attributes }) =>
      (tag === "script" || tag === "link") &&
      /tailwind/i.test(`${attributes.get("src") ?? ""}${attributes.get("href") ?? ""}`),
  );

  const props = propsOf(own?.spec ?? null);
  const writer = new Writer({
    naming,
    find,
    spend,
    names,
    utilities,
    parts,
    isPart,
    root,
    spec: own?.spec ?? null,
    props,
  });
  const component = pascal(path.slice(isPart ? "parts/".length : 0).replace(/\.html$/, ""));
  writer.reserve(component);
  const drawn = writer.children(asked ? [asked] : shown, null, false);
  const one = drawn.length === 1 && drawn[0]?.lone;
  const lines = one
    ? drawn.flatMap((piece) => piece.lines)
    : ["<>", ...drawn.flatMap(({ lines }) => lines.map(indented)), "</>"];

  const { components } = writer;
  const imports = writer.imports();
  const react = asked
    ? [...imports, ...(imports.length ? [""] : []), ...lines]
    : wrapped(component, lines, imports, {
        spec: own?.spec ?? null,
        props,
        slots: own?.slots ?? [],
        bearing: writer.bearing,
        page: !isPart,
      });
  const text = react.join("\n");
  const used = kept.filter(({ within, declarations }) => {
    const named = within.flatMap(classesIn);
    if (named.length) return named.some((name) => writer.classes.has(name));
    const frames = /^@(?:-webkit-)?keyframes\s+([\w-]+)/i.exec(within[0] ?? "")?.[1];
    if (frames) {
      spend(1 + (text.length >> 10));
      return text.includes(frames);
    }
    return !asked && declarations.length > 0;
  });
  return {
    react: `${text}\n`,
    css: used.length ? `${writtenCss(used, (value) => renamed(value, naming))}\n` : "",
    html: asked ? html.slice(asked.source.at, asked.source.closing?.end ?? asked.source.end) : html,
    components,
  };
}

const classesIn = (selector: string) =>
  selector.startsWith("@")
    ? []
    : [...selector.matchAll(/\.([\w-]+)/g)].map((match) => match[1] ?? "");
const indented = (line: string) => `  ${line}`;

/** A component of a file, told as a function with its props. */
function wrapped(
  name: string,
  lines: readonly string[],
  imports: readonly string[],
  {
    spec,
    props,
    slots,
    bearing,
    page,
  }: {
    spec: ComponentSpecDTO | null;
    props: ReadonlyMap<string, string>;
    slots: readonly string[];
    bearing: string | null;
    page: boolean;
  },
): string[] {
  const head = page ? `export default function ${name}` : `export function ${name}`;
  const taken: string[] = [];
  const typed: string[] = [];
  const own: string[] = [];
  for (const [setting, { values, default: value }] of Object.entries(spec?.settings ?? {})) {
    const prop = props.get(setting);
    if (!prop) continue;
    const on = isSwitch(values);
    own.push(prop);
    taken.push(value === undefined ? prop : `${prop} = ${on ? value : string(value)}`);
    typed.push(`${prop}?: ${on ? "boolean" : values.map(string).join(" | ")}`);
  }
  const states = (spec?.states ?? []).filter((state) => !NATIVE_STATES.has(state));
  if (states.length && bearing) {
    own.push("state");
    taken.push("state");
    typed.push(`state?: ${states.map(string).join(" | ")}`);
  }
  const nodes = [
    ...new Set(slots.flatMap((slot) => (slot ? (slotOf(slot, props) ?? []) : "children"))),
  ];
  for (const slot of nodes) {
    own.push(slot);
    taken.push(slot);
    typed.push(`${slot}?: ReactNode`);
  }
  if (bearing) taken.push("className", "...props");
  const more = bearing
    ? own.length
      ? [`Omit<ComponentProps<${bearing}>, ${own.map(string).join(" | ")}>`]
      : [`ComponentProps<${bearing}>`]
    : [];
  const types = [...(bearing ? ["ComponentProps"] : []), ...(nodes.length ? ["ReactNode"] : [])];
  const shape = [...(typed.length ? [`{ ${typed.join("; ")} }`] : []), ...more].join(" & ");
  return [
    ...(types.length ? [`import type { ${types.join(", ")} } from "react";`] : []),
    ...imports,
    ...(types.length || imports.length ? [""] : []),
    taken.length ? `${head}({ ${taken.join(", ")} }: ${shape}) {` : `${head}() {`,
    "  return (",
    ...lines.map((line) => `    ${line}`),
    "  );",
    "}",
  ];
}

interface Piece {
  lines: string[];
  /** One element: it needs no fragment around it. */
  lone: boolean;
}

/** What every element of a file is written from. */
interface WriterSource {
  naming: Naming;
  find: (element: Styled) => Rule[];
  spend: Spend;
  names: ReadonlySet<string>;
  utilities: boolean;
  parts: ReadonlyMap<string, string>;
  /** Its slots are props. */
  isPart: boolean;
  root: Node | null;
  spec: ComponentSpecDTO | null;
  props: ReadonlyMap<string, string>;
}

/** What a part declares, as its uses are written from it. */
interface Described {
  spec: ComponentSpecDTO | null;
  props: ReadonlyMap<string, string>;
}

class Writer {
  readonly components: CodeComponent[] = [];
  /** The classes it left on an element, for the CSS that names them. */
  readonly classes = new Set<string>();
  /** What the component's element is, for its props' type; `null` when none bears them. */
  bearing: string | null = null;
  readonly #names = new Set<string>();
  readonly #from: WriterSource;
  readonly #described = new Map<string, Described>();
  readonly #called = new Map<string, string>();

  constructor(from: WriterSource) {
    this.#from = from;
  }

  reserve(name: string): void {
    this.#names.add(name);
  }

  imports(): string[] {
    const known = new Map<string, string[]>();
    for (const { name, code } of this.components) {
      if (!code) continue;
      const from = importedFrom(code);
      const said = code.name === name ? name : `${code.name} as ${name}`;
      known.set(from, [...(known.get(from) ?? []), said]);
    }
    return [
      ...[...known].map(([from, names]) => `import { ${names.join(", ")} } from ${string(from)};`),
      ...this.components
        .filter(({ code }) => !code)
        .map(({ name, path }) => `// ${name}: ${path}, no file of the repository is known for it`),
    ];
  }

  /** What stands in an element, one piece a line, or all on one where words are among it. */
  children(inside: readonly (Node | string)[], holder: Node | null, lays: boolean): Piece[] {
    const kept = inside.filter((one) => typeof one === "string" || !this.#left(one));
    const words = kept.some((one) => typeof one === "string" && !BLANK.test(one));
    if (words) {
      const line = kept
        .map((one, index) => {
          if (typeof one !== "string") return this.#element(one, true).join("");
          const text = textOf(one);
          // The blanks at an element's edges show nothing.
          const from = index === 0 ? text.replace(/^ /, "") : text;
          return index === kept.length - 1 ? from.replace(/ $/, "") : from;
        })
        .join("");
      return [{ lines: [line], lone: false }];
    }
    return kept.flatMap((one, index): Piece[] => {
      if (typeof one !== "string")
        return [{ lines: this.#element(one, false), lone: !this.#isSlot(one) }];
      const [before, after] = [kept[index - 1], kept[index + 1]];
      const parted =
        !lays &&
        holder !== null &&
        typeof before === "object" &&
        typeof after === "object" &&
        INLINE.has(before.tag) &&
        INLINE.has(after.tag);
      return parted ? [{ lines: ['{" "}'], lone: false }] : [];
    });
  }

  #left(node: Node): boolean {
    if (node.tag === "title" && node.parent && within(node, "svg")) return false;
    // An animation that would write a handler.
    for (const [name, value] of node.attributes)
      if (bare(name) === "attributename" && /^on/i.test(decoded(value).trim())) return true;
    return LEFT.has(node.tag) || (node.tag === "boardy-part" && partOf(node) === null);
  }

  #isSlot = (node: Node) => node.tag === "slot" && this.#from.isPart;

  #element(node: Node, inline: boolean): string[] {
    if (this.#isSlot(node)) return this.#slot(node);
    const part = partOf(node);
    if (part) return this.#use(node, part, inline);
    const { classes, style, lays } = this.#look(node);
    const tag = tagNamed(node);
    const attributes = this.#attributes(node);
    const bears = node.bears && node === this.#from.root;
    if (bears) this.bearing = string(tag);
    const said = [
      ...this.#bearing(classes, bears),
      ...style,
      ...attributes,
      ...(bears ? ["{...props}"] : []),
    ];
    if (node.tag === "textarea") {
      const value = node.inside.filter((one) => typeof one === "string").join("");
      return [
        `${opened(tag, [...said, ...(value ? [`defaultValue={${string(decoded(value))}}`] : [])])} />`,
      ];
    }
    if (KEPT_BLANKS.has(node.tag) && node.inside.every((one) => typeof one === "string"))
      return [`${opened(tag, said)}>{${string(decoded(node.inside.join("")))}}</${tag}>`];
    return this.#closed(opened(tag, said), tag, this.children(node.inside, node, lays), inline);
  }

  #closed(head: string, tag: string, pieces: readonly Piece[], inline: boolean): string[] {
    const lines = pieces.flatMap((piece) => piece.lines);
    if (lines.length === 0) return [`${head} />`];
    // Each line is set in once more at every level around it.
    this.#from.spend(lines.length);
    const short = lines.length === 1 && pieces[0]?.lone === false;
    return inline || short
      ? [`${head}>${lines.join("")}</${tag}>`]
      : [`${head}>`, ...lines.map(indented), `</${tag}>`];
  }

  /** The component's element says its settings, and takes what its use adds. */
  #bearing(classes: readonly string[], bears: boolean): string[] {
    const said = classes.join(" ");
    if (!bears) return said ? [classNamed(said)] : [];
    const { spec } = this.#from;
    const states = (spec?.states ?? []).some((state) => !NATIVE_STATES.has(state));
    return [
      ...[...this.#from.props].map(([name, prop]) => `data-${name}={${prop}}`),
      ...(states ? ["data-state={state}"] : []),
      said ? `className={[${string(said)}, className].join(" ")}` : "className={className}",
    ];
  }

  #slot(node: Node): string[] {
    const name = node.attributes.get("name")?.trim() ?? "";
    const prop = name ? slotOf(name, this.#from.props) : "children";
    if (!prop) return [];
    const held = this.children(node.inside, node, false).flatMap(({ lines }) => lines);
    return held.length ? [`{${prop} ?? <>${held.join("")}</>}`] : [`{${prop}}`];
  }

  /** A part used, as its component with its props. */
  #use(node: Node, path: string, inline: boolean): string[] {
    const { spec, props: names } = this.#part(path);
    const name = this.#nameOf(path, spec);
    const { classes, style, lays } = this.#look(node);
    const props: string[] = [];
    for (const [setting, prop] of names) {
      const values = spec?.settings[setting]?.values ?? [];
      const value = node.attributes.get(setting);
      if (value === undefined || !values.includes(value) || !handed(prop, value)) continue;
      if (isSwitch(values)) props.push(value === "true" ? prop : `${prop}={false}`);
      else props.push(`${prop}=${quoted(value)}`);
    }
    const state = node.attributes.get("state") ?? "";
    if (spec?.states.includes(state) && !NATIVE_STATES.has(state))
      props.push(`state=${quoted(state)}`);
    /** What each of its slots is given, by the prop that holds it. */
    const slotted = new Map<string, Node[]>();
    const inside = node.inside.filter((one) => {
      const slot = typeof one === "string" ? "" : (one.attributes.get("slot")?.trim() ?? "");
      if (typeof one === "string" || !slot) return true;
      const prop = slotOf(slot, names);
      if (!prop || !handed(prop, "") || this.#left(one)) return false;
      const given = slotted.get(prop);
      if (given) given.push(one);
      else slotted.set(prop, [one]);
      return false;
    });
    for (const [prop, given] of slotted) {
      const [first] = given;
      const lone = given.length === 1 && first !== undefined && !this.#isSlot(first);
      const said = given.map((one) => this.#element(one, true).join("")).join("");
      props.push(`${prop}={${lone ? said : `<>${said}</>`}}`);
    }
    const settings = new Set([...Object.keys(spec?.settings ?? {}), "state", "src"]);
    const placed = this.#attributes(
      node,
      (attribute) => !settings.has(attribute) && PLACED.test(attribute),
    );
    const said = [
      ...props,
      ...(classes.length ? [classNamed(classes.join(" "))] : []),
      ...style,
      ...placed,
    ];
    if (node === this.#from.root) {
      this.bearing = `typeof ${name}`;
      said.push("{...props}");
    }
    return this.#closed(opened(name, said), name, this.children(inside, node, lays), inline);
  }

  #part(path: string): Described {
    const held = this.#described.get(path);
    if (held) return held;
    const { spec } = describedPart(this.#from.parts.get(path) ?? "");
    const read = { spec, props: propsOf(spec) };
    this.#described.set(path, read);
    return read;
  }

  #nameOf(path: string, spec: ComponentSpecDTO | null): string {
    const held = this.#called.get(path);
    if (held) return held;
    const code = spec?.code ?? null;
    let name = code?.name ?? pascal(path.slice("parts/".length, -".html".length));
    for (let more = 2; this.#names.has(name); more++) {
      this.#from.spend();
      name = `${name.replace(/\d+$/, "")}${more}`;
    }
    this.#names.add(name);
    this.#called.set(path, name);
    this.components.push({ path, name, code });
    return name;
  }

  #look(node: Node): { classes: string[]; style: string[]; lays: boolean } {
    const { naming, find, names, spend, utilities } = this.#from;
    const looks = new Map<string, Look>([["", new Look(naming, spend)]]);
    const say = (variant: string, property: string, value: string) => {
      const look = looks.get(variant) ?? new Look(naming, spend);
      look.add(property, value);
      looks.set(variant, look);
      if (variant) return;
      spend(looks.size - 1);
      for (const [other, weaker] of looks) if (other) weaker.yield(property, value);
    };
    for (const { variant, declarations } of find(node))
      for (const { property, value } of declarations) say(variant, property, value);
    const inline = decoded(node.attributes.get("style") ?? "");
    for (const { property, value } of declarationsIn(inline, 0, true)) say("", property, value);
    const kept = [...node.classes]
      .map(decoded)
      .filter((name) => /^[^\s"'`<>{}\\]+$/.test(name) && (utilities || names.has(name)));
    for (const name of kept) this.classes.add(name);
    const classes = [...kept];
    const style: string[] = [];
    for (const [variant, look] of looks) {
      const said = look.written();
      classes.push(...said.classes.map((name) => `${variant}${name}`));
      for (const [property, value] of said.style)
        if (/^-{0,2}[a-z][\w-]*$/i.test(property) && isWhole(value))
          style.push(
            `${string(property.startsWith("--") ? property : camel(property))}: ${string(value)}`,
          );
    }
    return {
      classes,
      style: style.length ? [`style={{ ${style.join(", ")} }}`] : [],
      lays: looks.get("")?.lays ?? false,
    };
  }

  /** An element's attributes as props: those that run, and those only Boardy reads, left out. */
  #attributes(node: Node, wanted: (name: string) => boolean = () => true): string[] {
    const { naming, spend } = this.#from;
    const { bears } = node;
    return [...node.attributes].flatMap(([name, value]) => {
      if (!/^[a-z][a-z0-9:-]*$/.test(name) || !wanted(name)) return [];
      if (name.startsWith("data-cb-")) return [];
      if (
        bears &&
        name.startsWith("data-") &&
        Object.hasOwn(this.#from.spec?.settings ?? {}, name.slice(5))
      )
        return [];
      if (/^(data|aria)-/.test(name)) return [`${name}=${quoted(value)}`];
      if (!harmless(name, value, node.tag)) return [];
      const field = node.tag === "input" || node.tag === "select";
      if (name === "checked" && field) return ["defaultChecked"];
      if (name === "selected") return [];
      if (
        name === "value" &&
        node.tag === "input" &&
        !/^(checkbox|radio|submit|button|hidden)$/.test(node.attributes.get("type") ?? "")
      )
        return [`defaultValue=${quoted(value)}`];
      const prop = SPELLED.get(name) ?? camel(name);
      if (SWITCHES.has(name)) return [prop];
      if (/^(tabindex|colspan|rowspan|maxlength|minlength|rows|cols|size|span|start)$/.test(name))
        return /^-?\d{1,6}$/.test(value) ? [`${prop}={${Number(value)}}`] : [];
      return [`${prop}=${quoted(PAINTS.has(name) ? painted(value, naming, spend) : value)}`];
    });
  }
}

/** What places a use in its page, handed to the component's own element. */
const PLACED = /^(id|title|hidden|lang|dir|role|tabindex|href|target|(data|aria)-.+)$/;

/** An SVG's own colour, by the token that says it. */
function painted(value: string, naming: Naming, spend: Spend): string {
  const look = new Look(naming, spend);
  look.add("fill", value);
  const [said = ""] = look.written().classes;
  const name = /^fill-([\w-]+)$/.exec(said)?.[1];
  return name && [...naming.called.values()].includes(`--color-${name}`)
    ? `var(--color-${name})`
    : renamed(value, naming);
}

const opened = (tag: string, said: readonly string[]) => `<${[tag, ...said].join(" ")}`;

/** The part an element shows, `null` for an element of the page's own. */
function partOf({ tag, attributes }: Node): string | null {
  const path =
    tag === "boardy-part"
      ? (attributes.get("src") ?? "")
      : tag.startsWith("cb-")
        ? `parts/${tag.slice(3)}.html`
        : "";
  const name = path.startsWith("parts/") ? path.slice("parts/".length) : "";
  if (!partNameSchema.safeParse(name).success) return null;
  return tag === "boardy-part" || componentNamed(path) ? path : null;
}

/** An element's name as JSX takes it; one no page knows is a plain block. */
function tagNamed({ tag }: Node): string {
  if (tag === "body" || tag === "html" || !/^[a-z][a-z0-9]*$/.test(tag)) return "div";
  return SPELLED_TAGS.get(tag) ?? tag;
}

function within(node: Node, tag: string): boolean {
  for (let one = node.parent; one; one = one.parent) if (one.tag === tag) return true;
  return false;
}
