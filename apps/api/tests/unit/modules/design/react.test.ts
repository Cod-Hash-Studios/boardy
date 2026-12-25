import { describe, expect, it } from "bun:test";
import { AppError } from "../../../../src/common/errors";
import { type CodeSource, reactOf } from "../../../../src/modules/design/react";
import { themeCss, tokensJson } from "../../../../src/modules/design/tailwind";
import { tokensOf } from "../../../../src/modules/design/tokens";
import { worked } from "../../../helpers/work";

const SHEET = `:root {
  --papier: #f2f1ef;
  --encre: #141414;
  --text-18: 18px;
  --radius-bouton: 13px;
  --space-8: 8px;
  --font-titre: "Outfit", sans-serif;
  --bouton: var(--encre);
}
[data-theme="dark"] { --papier: #101010 }`;

const BUTTON = `<script type="application/json" data-cb-component>
{"settings":{"variante":{"values":["principal","discret"],"default":"principal"},"plein-ecran":{"values":["true","false"]}},"states":["hover","loading"],
"code":{"file":"src/components/ui/button.tsx","name":"Button"}}
</script>
<style>.bouton{background:var(--encre);border-radius:13px}.bouton[data-variante="discret"]{background:none}
.bouton:hover,.bouton[data-state="hover"]{opacity:.9}</style>
<button class="bouton"><slot name="icone"></slot><slot>Envoyer</slot></button>`;

const codeOf = (html: string, more: Partial<CodeSource> = {}) =>
  reactOf({
    path: "home.html",
    html,
    css: SHEET,
    parts: new Map([["parts/bouton.html", BUTTON]]),
    ...more,
  });

const bodyOf = (html: string) => codeOf(`<body>${html}</body>`).react;

function attempt<T>(read: () => T): T | null {
  try {
    return read();
  } catch (error) {
    if (error instanceof AppError) return null;
    throw error;
  }
}

interface Drawn {
  type: unknown;
  props: Record<string, unknown>;
  children: unknown[];
}
/** The code run as a browser would, with nothing to draw it: what it makes, and what it did besides. */
function run(code: string): { drawn: Drawn; ran: unknown } {
  const { react } = { react: code };
  const js = new Bun.Transpiler({
    loader: "tsx",
    tsconfig: { compilerOptions: { jsx: "react", jsxFactory: "h", jsxFragmentFactory: "F" } },
  })
    .transformSync(react)
    .replace(/^import .*$/gm, "")
    .replace(/export default function (\w+)/, "return function $1");
  const world: { ran?: unknown } = {};
  const h = (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) => ({
    type,
    props: props ?? {},
    children,
  });
  const names = [...new Set([...react.matchAll(/<([A-Z]\w*)/g)].map((match) => match[1] ?? ""))];
  const make = new Function("h", "F", "world", "alert", ...names, js);
  const alert = (what: unknown) => {
    world.ran = what ?? true;
  };
  return { drawn: make(h, "F", world, alert, ...names)(), ran: world.ran };
}
const wordsOf = (one: unknown): string =>
  typeof one === "string"
    ? one
    : typeof one === "object" && one !== null && "children" in one
      ? (one as Drawn).children.map(wordsOf).join("")
      : "";

describe("DSG-14: a file as React and Tailwind", () => {
  it("writes a screen as a component, its tokens as the theme's classes", () => {
    const { react, css, components } = codeOf(`<!doctype html><html><head>
<link rel="stylesheet" href="variables.css">
<style>
body{background:var(--papier);margin:0;padding:96px 24px 0}
h1{font-size:18px;color:#141414;font-family:var(--font-titre)}
@media (max-width: 600px){h1{font-size:14px}}
</style></head><body><h1>Le pain <b>chaud</b></h1><cb-bouton variante="discret" plein-ecran="true">Commander<svg slot="icone" viewBox="0 0 8 8"><path d="M0 0" stroke-width="2"/></svg></cb-bouton></body></html>`);
    expect(react).toBe(`import { Button } from "@/components/ui/button";

export default function Home() {
  return (
    <div className="bg-papier m-0 pt-24 pb-0 px-6">
      <h1 className="text-18 text-encre font-titre max-[600px]:text-[14px]">Le pain <b>chaud</b></h1>
      <Button variante="discret" pleinEcran icone={<svg viewBox="0 0 8 8"><path d="M0 0" strokeWidth="2" /></svg>}>Commander</Button>
    </div>
  );
}
`);
    expect(css).toBe("");
    expect(components).toEqual([
      {
        path: "parts/bouton.html",
        name: "Button",
        code: { file: "src/components/ui/button.tsx", name: "Button" },
      },
    ]);
  });

  it("writes a component with its settings as props, and its styles as their variants", () => {
    expect(
      codeOf(BUTTON, { path: "parts/bouton.html" }).react,
    ).toBe(`import type { ComponentProps, ReactNode } from "react";

export function Bouton({ variante = "principal", pleinEcran, state, icone, children, className, ...props }: { variante?: "principal" | "discret"; pleinEcran?: boolean; state?: "loading"; icone?: ReactNode; children?: ReactNode } & Omit<ComponentProps<"button">, "variante" | "pleinEcran" | "state" | "icone" | "children">) {
  return (
    <button data-variante={variante} data-plein-ecran={pleinEcran} data-state={state} className={["bg-encre rounded-bouton data-[variante=discret]:bg-transparent data-[variante=discret]:bg-none hover:opacity-90", className].join(" ")} {...props}>
      {icone}
      {children ?? <>Envoyer</>}
    </button>
  );
}
`);
  });

  it("writes one element alone, and what no class says as CSS beside it", () => {
    const html = `<body><style>.a{animation:tourne 1s}.a + .b{color:red}@keyframes tourne{to{rotate:1turn}}.c > .d{gap:8px}</style><p class="a x">Un</p><p class="b">Deux</p></body>`;
    const { react, css, html: own } = codeOf(html, { at: 2 });
    expect(own).toBe('<p class="a x">Un</p>');
    expect(react).toBe('<p className="a [animation:tourne_1s]">Un</p>\n');
    expect(css).toBe(
      ".a + .b {\n  color: red;\n}\n@keyframes tourne { to {\n  rotate: 1turn;\n}}\n",
    );
    expect(() => codeOf(html, { at: 40 })).toThrow("no element 40");
  });

  it("keeps the last word of a cascade, and a value no token holds", () => {
    const { react } = codeOf(
      `<body><style>.b{padding:4px;color:red}.b.c{padding-top:10px}</style><p class="c b" style="color:var(--papier)">a</p></body>`,
    );
    expect(react).toContain('<p className="pb-1 px-1 pt-2.5 text-papier">a</p>');
    expect(
      bodyOf(
        `<style>.d{border:1px solid #ddd;border-top:0;margin:-8px auto 7px;width:40px;height:40px}</style><i class="d">a</i>`,
      ),
    ).toContain(
      '<i className="border-[#ddd] border-r border-b border-l border-t-0 -mt-2 mb-[7px] mx-auto size-10">a</i>',
    );
  });

  it("drops what a state says and a stronger rule says always", () => {
    const code = bodyOf(
      `<style>a:hover{color:#444;opacity:.5}</style><a style="color:#141414">a</a><a>b</a>`,
    );
    expect(code).toContain('<a className="text-encre hover:opacity-50">a</a>');
    expect(code).toContain('<a className="hover:text-[#444] hover:opacity-50">b</a>');
  });

  it("names a component nobody placed in the repository, and imports nothing for it", () => {
    const { react, components } = codeOf(
      `<body><boardy-part src="parts/nav-bar.html"></boardy-part></body>`,
    );
    expect(react).toContain("// NavBar: parts/nav-bar.html, no file of the repository");
    expect(react).toContain("<NavBar />");
    expect(components[0]?.code).toBe(null);
  });
});

describe("DSG-15: a screen's HTML is not to be trusted", () => {
  const HOSTILE = [
    "{alert(1)}",
    `\${alert(1)}`,
    `\`\${alert(1)}\``,
    '"} onClick={alert(1)} x={"',
    "*/ alert(1) /*",
    "// alert(1)",
    '\\"}{alert(1)}',
    "</div>{alert(1)}<div>",
    "\u2028alert(1)\u2029",
    "'];alert(1);['",
  ];

  it("writes texts and values as they are said, whatever they hold", () => {
    for (const said of HOSTILE) {
      const text = said.replaceAll("<", "&lt;").replaceAll(">", "&gt;");
      const value = text.replaceAll('"', "&quot;");
      const code = bodyOf(
        `<p title="${value}" class="${value}" style="content:${value}" id="${value}" data-x="${value}">${text}</p><pre>${text}</pre><textarea>${text}</textarea><cb-bouton variante="${value}" title="${value}">${text}</cb-bouton>`,
      );
      const { drawn, ran } = run(code);
      expect({ said, ran }).toEqual({ said, ran: undefined });
      const [p, pre, area, button] = drawn.children as Drawn[];
      expect(wordsOf(p)).toBe(said);
      expect(p?.props.title).toBe(said);
      expect(p?.props["data-x"]).toBe(said);
      expect(wordsOf(pre)).toBe(said);
      expect(area?.props.defaultValue).toBe(said);
      expect(wordsOf(button)).toBe(said);
      expect(button?.props.title).toBe(said);
      expect(button?.props.variante).toBe(undefined);
    }
  });

  it("holds in a class, a style, a name or a comment nothing that ends it", () => {
    let read = 0;
    for (const said of HOSTILE) {
      const bare = said.replaceAll('"', "");
      for (const html of [
        `<style>.a{content:"${bare}";width:${said}}</style><p class="a">x</p>`,
        `<p ${said}="1">x</p>`,
        `<x${said}>y</x${said}>`,
        `<boardy-part src="parts/${bare}.html"></boardy-part>`,
        `<style>.a${said}{color:red}@media ${said}{.a{color:red}}</style><p class="a">x</p>`,
      ]) {
        // One no two readers agree on is refused, never guessed.
        const code = attempt(() => codeOf(`<body>${html}</body>`));
        if (!code) continue;
        read += 1;
        expect({ html, ran: run(code.react).ran }).toEqual({ html, ran: undefined });
        expect(code.components).toEqual([]);
      }
    }
    expect(read).toBeGreaterThan(30);
  });

  it("leaves out what runs", () => {
    const code = bodyOf(
      `<script>alert(1)</script><a href="java&#115;cript:alert(1)" onclick="alert(1)">a</a><a href=" java\tscript:alert(1)">b</a><a href="cart.html">c</a><iframe srcdoc="<script>alert(1)</script>" src="data:text/html,x"></iframe><object data="x.swf"></object><img src="data:image/png;base64,AA" onerror="alert(1)">`,
    );
    expect(code).not.toMatch(/script|alert|srcdoc|object|text\/html/i);
    expect(code).toContain('<a href="cart.html">c</a>');
    expect(code).toContain('<img src="data:image/png;base64,AA" />');
  });

  /** The props of every element drawn, in one list, those given to a slot too. */
  const propsOf = (one: unknown): [string, unknown][] => {
    if (Array.isArray(one)) return one.flatMap(propsOf);
    if (typeof one !== "object" || one === null || !("props" in one)) return [];
    const { props, children } = one as Drawn;
    return [
      ...Object.entries(props).flatMap(([name, value]): [string, unknown][] => [
        [name, value],
        ...propsOf(value),
      ]),
      ...propsOf(children),
    ];
  };
  /** What a browser would run of the code: read from what it draws, never from its text. */
  const runsOf = (html: string, more: Partial<CodeSource> = {}) =>
    propsOf(run(codeOf(`<body>${html}</body>`, more).react).drawn).filter(([name, value]) => {
      if (/^on|^srcdoc$|innerhtml$/i.test(name)) return true;
      if (typeof value !== "string" || /^(title|data-)/.test(name)) return false;
      return value
        .split(/[\s;,]+/)
        .concat(value)
        .some((said) =>
          /^(javascript|vbscript|data:text)/.test(URL.parse(said, "https://a.b")?.href ?? ""),
        );
    });

  const RUNNING = [
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    "&#x6a;avascript:alert(1)",
    "&#X6A;avascript:alert(1)",
    "&#x0000006a;avascript:alert(1)",
    `&#x${"0".repeat(400)}6a;avascript:alert(1)`,
    "&#0000000106;avascript:alert(1)",
    "java&Tab;script:alert(1)",
    "java&#x0000000a;script:alert(1)",
    "&#1;javascript:alert(1)",
    "javascript&colon;alert(1)",
    "javascript&#x000000003a;alert(1)",
    "vbscript:alert(1)",
    "data:text/html,x",
    // No scheme it knows, so none it can answer for.
    "view-source:javascript:alert(1)",
    "java&unknown;script:alert(1)",
    "&constructor;:alert(1)",
    "1:x",
  ];
  const OPENING = [
    "page.html",
    "/ok?x=a:b",
    "#a:b",
    "?a:b",
    "./12:30.html",
    "//a.b:80/c",
    "https://a.b/c",
    "HTTP://a.b/c",
    "mailto:a@b.c",
    "tel:+331",
    "",
  ];

  it("leaves out an address that runs, however its scheme is written", () => {
    for (const said of RUNNING) {
      expect({ said, runs: runsOf(`<a href="${said}">x</a>`) }).toEqual({ said, runs: [] });
      expect(bodyOf(`<a href="${said}">x</a>`)).toContain("<a>x</a>");
    }
    for (const said of OPENING)
      expect(bodyOf(`<a href="${said}">x</a>`)).toContain(`<a href="${said}">x</a>`);
  });

  it("holds each address of a list to the same, and each an animation gives", () => {
    for (const said of RUNNING.filter((one) => one !== "1:x"))
      for (const html of [
        `<a href="/x" ping="/a ${said}">x</a>`,
        `<img src="a.png" srcset="a.png 1x, ${said} 2x">`,
        `<img src="a.png" srcset="a.png 1x,${said}">`,
        ...["to", "from", "by"].map(
          (name) => `<svg><a><animate attributeName="href" ${name}="${said}"/></a></svg>`,
        ),
        `<svg><a><set attributeName="href" to="${said}"/></a></svg>`,
        `<svg><a><animate attributeName="xlink:href" values="/a;${said}"/></a></svg>`,
        `<svg><a xlink:href="${said}"><use href="${said}"/></a></svg>`,
        `<table background="${said}"><tr><td>x</td></tr></table>`,
        `<img longdesc="${said}" src="a.png">`,
        `<form action="${said}"><button formaction="${said}">x</button></form>`,
      ])
        expect({ html, runs: runsOf(html) }).toEqual({ html, runs: [] });
    const kept = bodyOf(
      `<img srcset="a.png 1x, data:image/png;base64,AA== 2x"><a ping="/a https://b.c/d">x</a><svg><path><animate attributeName="d" values="M0 0;M1 1" from="0" to="1"/></path></svg>`,
    );
    expect(kept).toContain('srcSet="a.png 1x, data:image/png;base64,AA== 2x"');
    expect(kept).toContain('ping="/a https://b.c/d"');
    expect(kept).toContain('<animate attributeName="d" values="M0 0;M1 1" from="0" to="1" />');
  });

  it("takes an image written in an address where one is shown, never where it is opened", () => {
    const image = "data:image/svg+xml,<svg onload='alert(1)'>".replaceAll("<", "&lt;");
    for (const tag of ["iframe", "frame", "a", "area", "form", "use", "input"])
      for (const name of ["src", "href", "action", "formaction"]) {
        const code = bodyOf(`<${tag} ${name}="${image}"></${tag}>`);
        const shows = tag === "input" && !name.endsWith("action");
        expect({ tag, name, kept: code.includes("data:") }).toEqual({ tag, name, kept: shows });
      }
    for (const html of [`<img src="${image}">`, `<svg><image href="${image}"/></svg>`])
      expect(bodyOf(html)).toContain("data:image/svg+xml");
  });

  it("judges an attribute by the name React would read, whatever cuts it", () => {
    for (const name of [
      "src-doc",
      "src:doc",
      "o-nclick",
      "on-click",
      "inner-h-t-m-l",
      "inner-HTML",
      "dangerously-set-inner-h-t-m-l",
    ]) {
      const html = `<iframe ${name}="<b onclick=alert(1)>x</b>"></iframe>`.replace("<b", "&lt;b");
      expect({ name, runs: runsOf(html) }).toEqual({ name, runs: [] });
      expect(bodyOf(html)).not.toContain("alert");
    }
    for (const name of ["h-ref", "xlink-href", "form-action", "s-rc", "src-set", "act-ion"])
      expect({ name, runs: runsOf(`<a ${name}="javascript:alert(1)">x</a>`) }).toEqual({
        name,
        runs: [],
      });
    expect(runsOf(`<svg><a><set attribute-name="onclick" to="alert(1)"/></a></svg>`)).toEqual([]);
    expect(bodyOf(`<svg><a><set attributeName="class" to="on"/></a></svg>`)).toContain("<set");
    expect(
      bodyOf(`<svg><a><set attributeName="&#111;nclick" to="alert(1)"/></a></svg>`),
    ).not.toContain("<set");
    expect(bodyOf(`<p class-name="x" child-ren="y">z</p>`)).toContain("<p>z</p>");
  });

  it("leaves out of a use what it leaves out of a page", () => {
    const code = bodyOf(
      `<cb-bouton><script slot="icone">alert(1)</script><style slot="icone">b{}</style>x</cb-bouton><cb-bouton><script slot="icone">alert(1)</script><b slot="icone">y</b>z</cb-bouton>`,
    );
    expect(code).not.toMatch(/script|alert|style/);
    expect(code).toContain("<Button>x</Button>");
    expect(code).toContain("<Button icone={<b>y</b>}>z</Button>");

    const runs = { values: ["alert(1)"] };
    const link = `<script type="application/json" data-cb-component>${JSON.stringify({
      settings: {
        href: { values: ["/a", "javascript:alert(1)"] },
        to: { values: ["javascript:alert(1)"] },
        "on-click": runs,
        "src-doc": runs,
        onglet: { values: ["prix"] },
        style: { values: ["12:30"] },
      },
    })}</script><a><slot></slot></a>`;
    const parts = new Map([["parts/lien.html", link]]);
    const used = `<cb-lien href="javascript:alert(1)" to="javascript:alert(1)" on-click="alert(1)" src-doc="alert(1)" onglet="prix" style="12:30">x</cb-lien><cb-lien href="/a">y</cb-lien>`;
    const { react } = codeOf(`<body>${used}</body>`, { parts });
    expect(react).toContain('<Lien onglet="prix" styleProp="12:30">x</Lien>');
    expect(react).toContain('<Lien href="/a">y</Lien>');
  });

  it("names a prop by what a name can be, and each once", () => {
    const ran = "x }) { ran(document.domain); return null } function Y(props) { var className; //";
    const carte = `<div class="c"><slot name="${ran}"></slot><slot name="pied-bas"></slot></div>`;
    expect(codeOf(carte, { path: "parts/carte.html" }).react).not.toContain("ran(");
    const used = `<cb-carte><b slot="${ran}">a</b><b slot="pied-bas">b</b><b slot="pied--bas">c</b></cb-carte>`;
    const { react } = codeOf(`<body>${used}</body>`, {
      parts: new Map([["parts/carte.html", carte]]),
    });
    expect(react).toContain("<Carte piedBas={<><b>b</b><b>c</b></>} />");
    expect(react).not.toContain("ran(");

    const twice = `<script type="application/json" data-cb-component>${JSON.stringify({
      settings: { "x-y": { values: ["v"] }, "x--y": { values: ["w"] }, "a-": { values: ["v"] } },
    })}</script><b><slot></slot></b>`;
    const own = codeOf(twice, { path: "parts/z.html" }).react;
    expect(own.match(/xY\?:/g)).toHaveLength(1);
    expect(() => new Bun.Transpiler({ loader: "tsx" }).transformSync(own)).not.toThrow();
  });

  it("hands a component no address that runs, whatever its setting is called", () => {
    const lien = `<script type="application/json" data-cb-component>${JSON.stringify({
      settings: { url: { values: ["javascript:alert(1)", "java\tscript:alert(1)", "/a"] } },
    })}</script><a><slot></slot></a>`;
    const parts = new Map([["parts/lien.html", lien]]);
    for (const url of ["javascript:alert(1)", "java\tscript:alert(1)"])
      expect(codeOf(`<body><cb-lien url="${url}">x</cb-lien></body>`, { parts }).react).toContain(
        "<Lien>x</Lien>",
      );
    expect(codeOf('<body><cb-lien url="/a">x</cb-lien></body>', { parts }).react).toContain(
      '<Lien url="/a">x</Lien>',
    );
  });

  it("writes in the CSS beside it no rule another tool would run", () => {
    const { css } = codeOf(
      `<body><style>@plugin "pkg" { a: b }\n@config "x" { a: b }\n@supports (gap: 1px) { .b { gap: 1px } }</style><p class="b">x</p></body>`,
    );
    expect(css).toContain("@supports");
    expect(css).not.toMatch(/@(plugin|config)/);
  });

  it("refuses a file it reads two ways, and one written to be slow", () => {
    const slow = `<style>${".a .a .a .a .a .b{color:red}".repeat(400)}</style>${'<i class="a">'.repeat(400)}<b class="b">`;
    const { work } = worked(() => {
      expect(() => bodyOf(slow.replace(".b{", ".c .b{"))).not.toThrow();
      expect(() => bodyOf(slow.replaceAll(".a .a .a", ".z .a .a"))).toThrow("too large");
    });
    expect(work).toBeLessThan(5000);
  });
});

describe("DSG-14: the tokens' files", () => {
  const tokens = tokensOf(SHEET);

  it("writes a Tailwind theme, each token under the name its classes end with", () => {
    expect(themeCss(SHEET, tokens)).toBe(`@theme {
  --color-papier: #f2f1ef;
  --color-encre: #141414;
  --text-18: 18px;
  --radius-bouton: 13px;
  --spacing-space-8: 8px;
  --font-titre: "Outfit", sans-serif;
  --color-bouton: var(--color-encre);
}

[data-theme="dark"] {
  --color-papier: #101010;
}
`);
  });

  it("leaves out a value that would take in those after it", () => {
    for (const value of ["[", "({)"]) {
      const sheet = `:root{--a:${value}\n}`;
      expect([value, tokensOf(sheet).length, themeCss(sheet, tokensOf(sheet))]).toEqual([
        value,
        1,
        "\n",
      ]);
    }
  });

  it("writes them as data, with their themes", () => {
    expect(JSON.parse(tokensJson(tokens)).papier).toEqual({
      kind: "color",
      value: "#f2f1ef",
      themes: { dark: "#101010" },
    });
  });
});
