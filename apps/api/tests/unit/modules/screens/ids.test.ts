import { describe, expect, it } from "bun:test";
import fc from "fast-check";
import { applyEdits } from "../../../../src/modules/screens/edits";
import {
  fileIdsOf,
  heldIds,
  idsOf,
  keepIds,
  namesVersion,
  withIdAt,
  withoutIds,
} from "../../../../src/modules/screens/ids";
import { worked } from "../../../helpers/work";

/** `docs/decisions/0033`: an element's id, given on demand, kept, never moved to a guess. */

const CARDS = `<!doctype html><html><head><title>Offres</title></head><body><main>
<section><h2>Solo</h2><p>9 €</p><button class="cta">Choisir</button></section>
<section><h2>Équipe</h2><p>29 €</p><button class="cta">Choisir</button></section>
</main></body></html>`;

/** The place of the nth element a tag opens. */
function placeOf(html: string, tag: string, nth = 0): number {
  const tags = [...html.matchAll(/<([a-z][a-z0-9]*)/g)].map((match) => match[1]);
  return tags.flatMap((one, at) => (one === tag ? [at] : []))[nth] ?? -1;
}

function named(html: string, tag: string, nth = 0) {
  const given = withIdAt(html, placeOf(html, tag, nth));
  if (!given) throw new Error("no element named");
  return given;
}

describe("an id given", () => {
  it("is six letters or digits on the element alone, the rest byte for byte", () => {
    const { html, id } = named(CARDS, "button", 1);
    expect(id).toMatch(/^[a-z0-9]{6}$/);
    expect(html.replace(` data-cb-id="${id}"`, "")).toBe(CARDS);
    expect(idsOf(html)).toEqual([id]);
    expect(withoutIds(html)).toBe(CARDS);
  });

  it("is given once: named again, the element keeps its own", () => {
    const first = named(CARDS, "button");
    expect(named(first.html, "button")).toEqual(first);
  });

  it("names neither the document nor a place the file lacks", () => {
    expect(withIdAt(CARDS, 0)).toBeNull();
    expect(withIdAt(CARDS, 99)).toBeNull();
  });
});

describe("an id dropped by a write", () => {
  it("goes back to the same element, told from its twin by what surrounds it", () => {
    const { html, id } = named(CARDS, "button", 1);
    expect(keepIds(html, CARDS)).toEqual({ html, ids: [id] });
  });

  it("is lost where its element left and only its twin stays", () => {
    const { html } = named(CARDS, "button", 0);
    const without = CARDS.replace(/<section><h2>Solo.*?<\/section>/s, "");
    expect(keepIds(html, without)).toEqual({ html: without, ids: [] });
  });

  it("is lost where the words changed, or where two elements are alike", () => {
    const { html } = named(CARDS, "h2");
    expect(keepIds(html, CARDS.replace("Solo", "Seul")).ids).toEqual([]);
    const twice = CARDS.replace("<h2>Solo</h2>", "<h2>Solo</h2><h2>Solo</h2>");
    expect(keepIds(html, twice).ids).toEqual([]);
  });

  it("goes back though the page around it changed, a section added above", () => {
    const { html, id } = named(CARDS, "button", 1);
    const grown = CARDS.replace("<main>", "<main><section><h2>Gratuit</h2></section>");
    const kept = keepIds(html, grown);
    expect(kept.ids).toEqual([id]);
    expect(kept.html.indexOf(id)).toBeGreaterThan(kept.html.indexOf("Équipe"));
  });

  it("goes back among items their file leaves unclosed", () => {
    const list = "<body><ul><li>Un<li>Deux<li>Trois</ul><p>Fin</p></body>";
    const { html, id } = named(list, "li", 1);
    expect(html).toContain(`<li data-cb-id="${id}">Deux<li>Trois`);
    expect(keepIds(html, list)).toEqual({ html, ids: [id] });
  });
});

/** Read while the API answers everyone: what grows with the square of a file's size stops it. */
describe("a file of 2 MB written over one with ids", () => {
  it.each([
    ["nested without end", "<div>a ".repeat(280_000)],
    ["a list of as many items", `<h1>Un</h1><ul>${"<li>Deux</li>".repeat(150_000)}</ul>`],
  ])(
    "%s",
    (_what, html) => {
      const { answer, work } = worked(() => keepIds('<li data-cb-id="k3f9a2">Trois</li>', html));
      expect(answer).toEqual({ html, ids: [] });
      expect(work).toBeLessThan(20_000);
    },
    30_000,
  );
});

describe("what a row keeps of its file's ids", () => {
  const sha256 = "a".repeat(64);
  const many = (count: number) => Array.from({ length: count }, (_, at) => String(at));

  it("is bounded, every board's list reading it: past it the file alone says its ids", () => {
    const row = { fileSha256: sha256, fileIds: fileIdsOf(sha256, many(5000), many(5000)) };
    expect(heldIds(row)).toBeNull();
    expect(JSON.stringify(row.fileIds).length).toBeLessThan(10_000);
    expect(namesVersion(row, "4999")).toBe(true);
    expect(heldIds({ ...row, fileIds: fileIdsOf(sha256, ["k3f9a2"], []) })).toEqual(["k3f9a2"]);
  });
});

describe("an id a file brings", () => {
  it("given twice stays on the first, and one of another form names nothing", () => {
    const brought =
      '<p data-cb-id="k3f9a2">Un</p><p data-cb-id="k3f9a2">Deux</p><p data-cb-id="K">Trois</p>';
    expect(keepIds(null, brought)).toEqual({
      html: '<p data-cb-id="k3f9a2">Un</p><p>Deux</p><p>Trois</p>',
      ids: ["k3f9a2"],
    });
  });

  it("does not make its element foreign to words changed on a page served before it", () => {
    const page = "<body><p>Lire <a>la suite</a></p></body>";
    const { html } = named(page, "a");
    expect(applyEdits(html, [{ kind: "html", at: 1, html: "Lisez <a>la suite</a>" }])).toContain(
      "<p>Lisez <a>la suite</a></p>",
    );
  });
});

/**
 * Any page: sections told apart by their headings, whose leaves share few words, so twins abound.
 * `data-truth` says which element is which, and nothing of the server reads it.
 */
interface Leaf {
  truth: number;
  tag: string;
  words: string;
}
interface Section {
  title: string;
  leaves: Leaf[];
}

const pages = fc.array(
  fc.array(
    fc.record({
      tag: fc.constantFrom("button", "a", "p", "span"),
      words: fc.constantFrom("Choisir", "Voir", "Lire la suite", "9 €"),
    }),
    { minLength: 1, maxLength: 5 },
  ),
  { minLength: 1, maxLength: 5 },
);
const changes = fc.array(
  fc.record({
    kind: fc.constantFrom("remove", "move", "reword", "insert", "copy", "drop-section"),
    section: fc.nat(),
    leaf: fc.nat(),
    to: fc.nat(),
  }),
  { maxLength: 6 },
);
const referred = fc.array(fc.nat(), { maxLength: 6 });
type Of<T> = T extends fc.Arbitrary<infer V> ? V : never;

const render = (sections: readonly Section[], ids: ReadonlyMap<number, string> = new Map()) =>
  `<!doctype html><html><body><main>${sections
    .map(({ title, leaves }) => {
      const inside = leaves.map(({ truth, tag, words }) => {
        const id = ids.get(truth);
        return `<${tag} data-truth="${truth}"${id ? ` data-cb-id="${id}"` : ""}>${words}</${tag}>`;
      });
      return `<section><h2>${title}</h2>${inside.join("")}</section>`;
    })
    .join("")}</main></body></html>`;

/**
 * What the decision calls the same element: its tag, its words, where it stands. A copy put in the
 * place of what it copies is that element to anyone who reads the file.
 */
const sameness = (sections: readonly Section[]) =>
  new Map(
    sections.flatMap(({ title, leaves }) =>
      leaves.map((leaf) => [leaf.truth, `${leaf.tag} ${leaf.words} ${title}`] as const),
    ),
  );

/** The element each id is on. */
const bearers = (html: string) =>
  new Map(
    [...html.matchAll(/data-truth="(\d+)" data-cb-id="([a-z0-9]{6})"/g)].map((match) => [
      match[2] ?? "",
      Number(match[1]),
    ]),
  );

/** A page some of whose elements bear ids, and the page as someone wrote it again. */
function rewriting(page: Of<typeof pages>, made: Of<typeof changes>, named: Of<typeof referred>) {
  let truth = 0;
  const sections: Section[] = page.map((leaves, at) => ({
    title: `Section ${at}`,
    leaves: leaves.map((leaf) => ({ ...leaf, truth: truth++ })),
  }));
  let before = render(sections);
  for (const one of named) {
    const at = [...before.matchAll(/<([a-z][a-z0-9]*)/g)].findIndex((match) =>
      before.startsWith(` data-truth="${one % truth}"`, match.index + match[0].length),
    );
    before = withIdAt(before, at)?.html ?? before;
  }
  const after = sections.map((one) => ({ ...one, leaves: [...one.leaves] }));
  for (const { kind, section, leaf, to } of made) {
    const from = after[section % (after.length || 1)];
    const into = after[to % (after.length || 1)];
    if (!from || !into) continue;
    const at = leaf % (from.leaves.length || 1);
    const one = from.leaves[at];
    if (kind === "drop-section") after.splice(after.indexOf(from), 1);
    else if (kind === "insert")
      into.leaves.push({ truth: truth++, tag: "button", words: "Choisir" });
    else if (!one) continue;
    else if (kind === "remove") from.leaves.splice(at, 1);
    else if (kind === "move") into.leaves.push(...from.leaves.splice(at, 1));
    else if (kind === "copy") into.leaves.unshift({ ...one, truth: truth++ });
    else from.leaves[at] = { ...one, words: `Nouveau ${truth++}` };
  }
  return { before, sections, after };
}

describe("whatever the page and its rewriting", () => {
  it("a file rewritten with its ids keeps every reference", () => {
    fc.assert(
      fc.property(pages, changes, referred, (page, made, named) => {
        const { before, after } = rewriting(page, made, named);
        const ids = new Map([...bearers(before)].map(([id, truth]) => [truth, id]));
        const sent = render(after, ids);
        const kept = keepIds(before, sent);
        expect(kept.html.startsWith("<!doctype html>")).toBe(true);
        const there = after.flatMap((one) => one.leaves.map((leaf) => leaf.truth));
        for (const truth of there) {
          const id = ids.get(truth);
          if (id) expect(bearers(kept.html).get(id)).toBe(truth);
        }
      }),
      { numRuns: 500 },
    );
  });

  it("a file rewritten without them gives a reference to the one same element, or to none", () => {
    let givenBack = 0;
    let lost = 0;
    fc.assert(
      fc.property(pages, changes, referred, (page, made, named) => {
        const { before, sections, after } = rewriting(page, made, named);
        const sent = render(after);
        const kept = keepIds(before, sent);
        const were = bearers(before);
        const [then, now] = [sameness(sections), sameness(after)];
        const are = bearers(kept.html);
        for (const [id, truth] of are) {
          const same = now.get(truth) ?? "none now";
          expect(same).toBe(then.get(were.get(id) ?? -1) ?? "none then");
          expect([...then.values()].filter((one) => one === same)).toHaveLength(1);
          expect([...now.values()].filter((one) => one === same)).toHaveLength(1);
        }
        givenBack += are.size;
        lost += were.size - are.size;
        expect(withoutIds(kept.html)).toBe(sent);
      }),
      { numRuns: 500 },
    );
    // The property would hold of a server that gives nothing back, and mean little if none were lost.
    expect(givenBack).toBeGreaterThan(50);
    expect(lost).toBeGreaterThan(50);
  });
});
