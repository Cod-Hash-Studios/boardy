import { describe, expect, it } from "bun:test";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import {
  faultsOf,
  includesWithin,
  PAGE_BOUNDS,
  partsOf,
  passesBounds,
  readParts,
  resolveParts,
} from "../../../../src/modules/screens/parts";
import { worked } from "../../../helpers/work";

const declared = (spec: object) =>
  `<script type="application/json" data-cb-component>${JSON.stringify(spec)}</script>`;

const BOUTON = `${declared({
  settings: {
    variante: { values: ["principal", "discret"], default: "principal" },
    taille: { values: ["petit", "grand"] },
  },
  states: ["hover", "disabled"],
})}
<style>.bouton{color:red}</style>
<button class="bouton"><slot name="icone"></slot><slot>Envoyer</slot></button>`;

const parts = new Map([
  ["parts/bouton.html", BOUTON],
  ["parts/nav.html", "<nav><cb-bouton taille=grand>Entrer</cb-bouton></nav>"],
  ["parts/plat.html", '<p>Plat</p><slot name="a">b</slot>'],
  [
    "parts/carte.html",
    `${declared({})}<article><h2><slot name="titre">Sans titre</slot></h2><slot></slot></article>`,
  ],
  [
    "parts/appel.html",
    `${declared({ settings: { ton: { values: ["vif"], default: "vif" } } })}<cb-bouton class="appel" variante="discret"><i slot="icone"><slot name="signe">*</slot></i><slot></slot></cb-bouton>`,
  ],
]);
const STYLE = "<style>.bouton{color:red}</style>";
/** What a page writes for its body, its components' styles in its head. */
const shown = (body: string, from: ReadonlyMap<string, string> = parts) => {
  const page = resolveParts(`<html><head></head><body>${body}</body></html>`, from);
  const [, head, out] = /^<html><head>(.*)<\/head><body>(.*)<\/body><\/html>$/s.exec(page) ?? [];
  return { head, out };
};

describe("a component used in a page", () => {
  it.each([
    [
      "its settings are written on its element, and its words in its slot",
      '<cb-bouton variante="discret">Demander une démo</cb-bouton>',
      '<button data-variante="discret" class="bouton">Demander une démo</button>',
    ],
    [
      "a setting left out takes its default, a slot left empty what it holds",
      "<cb-bouton> </cb-bouton>",
      '<button data-variante="principal" class="bouton">Envoyer</button>',
    ],
    [
      "it is written alone",
      "<cb-bouton/>",
      '<button data-variante="principal" class="bouton">Envoyer</button>',
    ],
    [
      "a child goes to the slot it names, the rest to the other",
      '<cb-bouton>Aller <svg slot="icone"><path d="M0"/></svg>là</cb-bouton>',
      '<button data-variante="principal" class="bouton"><svg slot="icone"><path d="M0"/></svg>Aller là</button>',
    ],
    [
      "a slot named deeper than its own children is no slot of its",
      '<cb-bouton><b><i slot="icone">a</i></b></cb-bouton>',
      '<button data-variante="principal" class="bouton"><b><i slot="icone">a</i></b></button>',
    ],
    [
      "its class, its style and its place stand beside its element's own",
      '<cb-bouton class="large" style="left:2px" data-cb-at="4" id="b" href="a.html">A</cb-bouton>',
      '<button data-variante="principal" class="bouton large" style="left:2px" data-cb-at="4" id="b" href="a.html">A</button>',
    ],
    [
      "a value holds no quote that ends it",
      `<cb-bouton title='a "b"'>A</cb-bouton>`,
      '<button data-variante="principal" title="a &quot;b&quot;" class="bouton">A</button>',
    ],
    [
      "a state shows",
      '<cb-bouton state="hover">A</cb-bouton>',
      '<button data-variante="principal" data-state="hover" class="bouton">A</button>',
    ],
    [
      "a component is given to another, in the page",
      '<cb-carte><b slot="titre">T</b><cb-bouton>A</cb-bouton><cb-carte>B</cb-carte></cb-carte>',
      '<article><h2><b slot="titre">T</b></h2><button data-variante="principal" class="bouton">A</button><article><h2>Sans titre</h2>B</article></article>',
    ],
    [
      "one made of another hands it what it is given",
      '<cb-appel id="x"><u slot="signe">!</u>Oui</cb-appel>',
      '<button data-variante="discret" class="bouton appel" data-ton="vif" id="x"><i slot="icone"><u slot="signe">!</u></i>Oui</button>',
    ],
    [
      "a part with no settings is one too",
      '<cb-plat><i slot="a">c</i></cb-plat>',
      '<p>Plat</p><i slot="a">c</i>',
    ],
    [
      "an include it is given is the page's",
      '<cb-carte><boardy-part src="parts/plat.html"/></cb-carte>',
      '<article><h2>Sans titre</h2><boardy-part src="parts/plat.html"><p>Plat</p><slot name="a">b</slot></boardy-part></article>',
    ],
    [
      "one the board lacks is an empty mark",
      '<cb-rien data-cb-at="3">A</cb-rien>',
      '<cb-rien data-cb-at="3" data-missing="parts/rien.html"></cb-rien>',
    ],
  ])("%s", (_, written, out) => {
    expect(shown(written).out).toBe(out);
  });

  it("writes its styles once, before the page's own", () => {
    const page = `<html><head><meta charset="utf-8"><style>a{}</style></head><body>${"<cb-bouton></cb-bouton>".repeat(3)}</body></html>`;
    expect(resolveParts(page, parts)).toStartWith(
      `<html><head><meta charset="utf-8">${STYLE}<style>a{}</style></head>`,
    );
    expect(resolveParts("<!doctype html><cb-bouton/>", parts)).toStartWith(
      `<!doctype html>${STYLE}`,
    );
  });

  it("is shown by the parts a page includes, and included as any part", () => {
    expect(shown('<boardy-part src="parts/nav.html"/>')).toEqual({
      head: STYLE,
      out: '<boardy-part src="parts/nav.html"><nav><button data-variante="principal" data-taille="grand" class="bouton">Entrer</button></nav></boardy-part>',
    });
    expect(shown('<boardy-part src="parts/bouton.html"/>').out).toBe(
      '<boardy-part src="parts/bouton.html"><button data-variante="principal" class="bouton">Envoyer</button></boardy-part>',
    );
  });

  it.each([
    "<!-- <cb-bouton>A</cb-bouton> -->",
    "<script>const a = '<cb-bouton>A</cb-bouton>';</script>",
    "<textarea><cb-bouton>A</cb-bouton></textarea>",
    "<cb->A</cb->",
    "<cb-bouton",
  ])("%s is left as written", (written) => {
    expect(resolveParts(written, parts)).toBe(written);
    expect(partsOf(written)).toEqual([]);
  });

  it("DSG-16: is included as it was, one that says only where a repository holds it", () => {
    const code = declared({ code: { file: "ui/nav.tsx", name: "Nav" } });
    const plain = "<style>a{color:red}</style><a>Un</a><a>Deux</a>";
    const page = `<head><style>a{color:blue}</style></head><boardy-part src="parts/lien.html"></boardy-part>`;
    const shown = (text: string) => resolveParts(page, new Map([["parts/lien.html", text]]));
    expect(shown(code + plain)).toBe(shown(plain).replace(plain, code + plain));
    expect(faultsOf("parts/lien.html", code + plain, new Map())).toEqual([]);
  });

  it("names its parts among the page's, in order", () => {
    expect(
      partsOf('<cb-bouton/><boardy-part src="parts/nav.html"/><cb-carte></cb-carte><cb-bouton/>'),
    ).toEqual(["parts/bouton.html", "parts/nav.html", "parts/carte.html"]);
  });
});

describe("a page kept from growing without end", () => {
  const chain = (length: number) =>
    new Map(
      Array.from({ length }, (_, i) => [
        `parts/n${i}.html`,
        `<div>${i}<cb-n${i + 1}></cb-n${i + 1}></div>`,
      ]),
    );

  it("four files deep, and no more", () => {
    const { out } = shown("<cb-n0></cb-n0>", chain(6));
    expect(out).toBe(
      '<div>0<div>1<div>2<div>3<cb-n4 data-refused="parts/n4.html"></cb-n4></div></div></div></div>',
    );
    expect(faultsOf("a.html", "<cb-n0/>", chain(6))).toEqual([
      { component: "parts/n4.html", fault: "too_deep" },
    ]);
  });

  it("never in itself, by itself or by another", () => {
    const loop = new Map([
      ["parts/a.html", "<p>a<cb-b></cb-b></p>"],
      ["parts/b.html", "<p>b<cb-a></cb-a></p>"],
    ]);
    expect(shown("<cb-a></cb-a>", loop).out).toBe(
      '<p>a<p>b<cb-a data-refused="parts/a.html"></cb-a></p></p>',
    );
    expect(faultsOf("parts/b.html", loop.get("parts/b.html") ?? "", loop)).toEqual([
      { component: "parts/b.html", fault: "inside_itself" },
    ]);
    expect(shown('<boardy-part src="parts/a.html"/>', loop).out).toContain("data-refused");
  });

  it("stops at its number and its size, whatever its components use", () => {
    const wide = new Map(
      ["a", "b", "c", "d"].map((name, i, all) => [
        `parts/${name}.html`,
        `<p>${`<cb-${all[i + 1] ?? "none"}></cb-${all[i + 1] ?? "none"}>`.repeat(200)}</p>`,
      ]),
    );
    const html = "<cb-a></cb-a>".repeat(200);
    // 200 components in the page: its number passes the bounds only by what they use.
    expect(includesWithin(html, () => 0).past).toBe(false);
    expect(passesBounds(html, wide)).toBe(true);
    const served = resolveParts(html, wide);
    expect(served.length).toBeLessThan(200_000);
    expect(served.split("the parts from here on are left out").length - 1).toBe(1);

    const heavy = new Map([
      ["parts/a.html", "<cb-b></cb-b>".repeat(100)],
      ["parts/b.html", `<p>${"x".repeat(SCREEN_LIMITS.partBytes - 7)}</p>`],
    ]);
    expect(passesBounds("<cb-a/>", heavy)).toBe(true);
    expect(resolveParts("<cb-a/>", heavy).length).toBeLessThan(PAGE_BOUNDS.bytes + 200_000);
  });

  it("one attribute written again and again on a component's tag counts once, the first", () => {
    const plain = new Map([["parts/x.html", `<div ${"a ".repeat(60_000)}></div>`]]);
    const { answer: out, work } = worked(() =>
      resolveParts(`<cb-x class="un" ${"class=deux ".repeat(60_000)}></cb-x>`, plain),
    );
    expect(out.slice(0, 18)).toBe('<div class="un" a ');
    expect(out.includes("deux")).toBe(false);
    expect(work).toBeLessThan(4000);
  });

  it("the styles of its components find their place without the page held whole", () => {
    const part = `<style>a{}</style><div>${"<a>".repeat(166_000)}</div>`;
    Bun.gc(true);
    const before = process.memoryUsage().rss;
    const out = resolveParts("<cb-x></cb-x>".repeat(16), new Map([["parts/x.html", part]]));
    expect(out.slice(0, 26)).toBe("<style>a{}</style><div><a>");
    expect(process.memoryUsage().rss - before).toBeLessThan(300_000_000);
  });

  it("what is given to a component is written once, however many slots ask for it", () => {
    const twice = new Map([["parts/a.html", "<p><slot></slot><slot></slot></p>"]]);
    const nested = `${"<cb-a>".repeat(60)}x${"</cb-a>".repeat(60)}`;
    expect(shown(nested, twice).out?.match(/x/g)).toHaveLength(1);
  });

  it.each([
    ["left open", "<cb-a>"],
    ["closed by nothing", "<cb-a "],
    ["closed alone", "</cb-a>"],
    ["one in another", "<cb-a><i>"],
    ["a slot", '<cb-a><i slot="x">'],
    ["a quote", '<cb-a x="'],
  ])("is read in a time that grows as its size: %s", (_, opening) => {
    const elapsed = (bytes: number) => {
      const text = opening.repeat(Math.ceil(bytes / opening.length));
      return worked(() => resolveParts(text, new Map([["parts/a.html", text]]))).work;
    };
    elapsed(20_000);
    const small = Math.min(...[1, 2, 3].map(() => elapsed(30_000)));
    expect(elapsed(480_000)).toBeLessThan(100 * Math.max(small, 1));
  });
});

describe("a component given many things", () => {
  const many = (count: number, one: (index: number) => string) =>
    Array.from({ length: count }, (_, index) => one(index)).join("");
  it.each([
    [
      "attributes, on an element that has as many",
      (count: number) => [
        `<cb-a${many(count, (i) => ` data-a${i}`)}></cb-a>`,
        `<p${many(count, (i) => ` data-b${i}`)}></p>`,
      ],
    ],
    [
      "slots, of a component that has as many others",
      (count: number) => [
        `<cb-a>${many(count, (i) => `<i slot="a${i}"></i>`)}</cb-a>`,
        `<p>${many(count, (i) => `<slot name="b${i}"></slot>`)}</p>`,
      ],
    ],
    [
      "children for one slot",
      (count: number) => [
        `<cb-a>${"<i slot=a></i>".repeat(count)}</cb-a>`,
        "<p><slot name=a></slot></p>",
      ],
    ],
  ])("is written in a time that grows as they do: %s", (_, written) => {
    const elapsed = (count: number) => {
      const [html = "", part = ""] = written(count);
      return worked(() => faultsOf("a.html", html, new Map([["parts/a.html", part]]))).work;
    };
    elapsed(1000);
    const small = Math.min(...[1, 2, 3].map(() => elapsed(1000)));
    expect(elapsed(25_000)).toBeLessThan(150 * Math.max(small, 1));
  });
});

describe("what a file is told of its components", () => {
  it("is a line, however long what it wrote is", () => {
    const [told] = faultsOf("a.html", `<cb-bouton variante="${"x".repeat(9000)}"/>`, parts);
    expect(told?.fault).toBe("unknown_value");
    expect(told?.value?.length).toBe(80);
  });

  it.each([
    ['<cb-bouton variante="vert"/>', "unknown_value", "variante", ["principal", "discret"]],
    ['<cb-bouton couleur="vert"/>', "unknown_setting", "couleur", ["variante", "taille"]],
    ['<cb-bouton state="focus"/>', "unknown_state", undefined, ["hover", "disabled"]],
    ['<cb-bouton><i slot="fin">a</i></cb-bouton>', "unknown_slot", "fin", ["icone"]],
    ["<cb-plat>Mots</cb-plat>", "no_slot", undefined, undefined],
    ["<cb-rien/>", "missing", undefined, undefined],
    ["<cb-bouton>A", "unclosed", undefined, undefined],
  ])("%s", (html, fault, name, takes) => {
    const [told, ...others] = faultsOf("a.html", html, parts);
    expect(others).toEqual([]);
    expect(told?.fault).toBe(fault as "missing");
    expect(told?.name).toBe(name);
    expect(told?.takes).toEqual(takes);
  });

  describe("a value its component lets a screen show once", () => {
    const once = new Map([
      [
        "parts/bouton.html",
        BOUTON.replace('"default":"principal"', '"default":"principal","once":["principal"]'),
      ],
      ["parts/nav.html", "<nav><cb-bouton>Entrer</cb-bouton></nav>"],
      ["parts/appel.html", parts.get("parts/appel.html") ?? ""],
    ]);
    const again = {
      component: "parts/bouton.html",
      fault: "repeated" as const,
      name: "variante",
      value: "principal",
    };
    it.each([
      ["twice in the file", "<cb-bouton/><p><cb-bouton variante=principal>B</cb-bouton></p>"],
      ["thrice, told once", "<cb-bouton/><cb-bouton/><cb-bouton/>"],
      [
        "once there, once in a part it includes",
        '<boardy-part src="parts/nav.html"></boardy-part><cb-bouton/>',
      ],
    ])("is told shown again: %s", (_, html) => {
      expect(faultsOf("a.html", html, once)).toEqual([again]);
    });
    it.each([
      ["once", "<cb-bouton/>"],
      [
        "once, beside the others",
        "<cb-bouton/><cb-bouton variante='discret'/><cb-appel/><cb-appel/>",
      ],
    ])("is told nothing: %s", (_, html) => {
      expect(faultsOf("a.html", html, once)).toEqual([]);
    });
    it("is one of the setting's values, or the settings are not read", () => {
      const other = BOUTON.replace('"default":"principal"', '"once":["vert"]');
      expect(faultsOf("parts/bouton.html", other, new Map())).toEqual([
        { component: "parts/bouton.html", fault: "unreadable" },
      ]);
    });
  });

  it("a value not declared shows the default", () => {
    expect(shown('<cb-bouton variante="vert">A</cb-bouton>').out).toBe(
      '<button data-variante="principal" class="bouton">A</button>',
    );
  });

  it("a component's own file: its settings read, its one element", () => {
    const fault = (html: string) => faultsOf("parts/x.html", html, parts).map((one) => one.fault);
    expect(fault(BOUTON)).toEqual([]);
    expect(fault("<script data-cb-component>{</script><p></p>")).toEqual(["unreadable"]);
    expect(
      fault(`${declared({ settings: { a: { values: ["b"], default: "c" } } })}<p></p>`),
    ).toEqual(["unreadable"]);
    expect(fault(`${declared({})}<p></p><p></p>`)).toEqual(["root"]);
    expect(fault(`${declared({})}Mots`)).toEqual(["root"]);
    expect(fault("<p></p><p></p>")).toEqual([]);
  });

  it("nothing of what another file asks", () => {
    const odd = new Map([...parts, ["parts/a.html", '<p><cb-bouton couleur="x"/></p>']]);
    expect(faultsOf("a.html", "<cb-a/>", odd)).toEqual([]);
  });
});

describe("the parts read for a page", () => {
  it("are those it names, then those their files use, each once", async () => {
    const asked: string[][] = [];
    const texts = await readParts(
      '<cb-appel/><boardy-part src="parts/nav.html"/>',
      async (paths) => {
        asked.push(paths);
        return paths.map((path) => ({ path, sizeBytes: 10 }));
      },
      async ({ path }) => parts.get(path) ?? "",
    );
    expect(asked).toEqual([["parts/appel.html", "parts/nav.html"], ["parts/bouton.html"]]);
    expect([...texts.keys()]).toEqual(["parts/appel.html", "parts/nav.html", "parts/bouton.html"]);
  });
});
