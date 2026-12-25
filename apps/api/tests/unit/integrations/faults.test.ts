import { describe, expect, it } from "bun:test";
import type { DrawnFault } from "@app/types/modules/boards/enums";
import { browserInstalled, drawMeasured } from "../../../src/integrations/headless-browser";

const fault = (kind: DrawnFault, ...named: string[]) => ({ kind, named, count: named.length });

/** What a drawing of `body` finds wrong in it, on a phone's width. */
const faultsIn = async (body: string, css = "") => {
  const { faults } = await drawMeasured({
    url: "https://screens.invalid/a.html",
    serve: async () => ({
      status: 200,
      body: new TextEncoder().encode(
        `<!doctype html><html><style>*{box-sizing:border-box}body{margin:0;font:16px/1.4 sans-serif}${css}</style><body>${body}</body></html>`,
      ),
      headers: { "Content-Type": "text/html; charset=utf-8" },
    }),
    width: 390,
    floor: 844,
    max: 16_000,
    scaleFor: () => 0.2,
  });
  return faults;
};

describe.skipIf(!browserInstalled())("BRD-66: what a drawing finds wrong in a page", () => {
  it.each([
    [
      "a block",
      '<main><section><div style="width:430px"><p>Large</p></div><p>Étroit</p></section></main>',
    ],
    ["a word longer than its line", `<p>${"Large".repeat(20)}</p>`],
  ])("what makes a page wider than its frame: %s", async (_, body) => {
    const [wide, ...others] = await faultsIn(body);
    expect(wide).toMatchObject({ kind: "too_wide", count: 1 });
    expect(wide?.named[0]).toStartWith("Large");
    expect(others).toEqual([]);
    expect(await faultsIn(body, "body{overflow-x:hidden}")).toEqual([]);
  });

  it.each([
    [
      "cut by its own box",
      '<p style="width:90px;white-space:nowrap;overflow:hidden">Commander maintenant</p>',
    ],
    [
      "cut under its box",
      '<p style="width:120px;height:22px;overflow:hidden">Commander maintenant pour ce soir</p>',
    ],
    [
      "out of its button",
      '<button style="width:80px;height:40px;white-space:nowrap;background:#111;color:#fff">Commander maintenant</button>',
    ],
    [
      "out of its link, in a part of it",
      '<a href="b.html" style="display:flex;width:80px;height:40px;background:#111;color:#fff"><span style="white-space:nowrap">Commander maintenant</span></a>',
    ],
  ])("a text %s", async (_, body) => {
    const [unfit, ...others] = await faultsIn(body);
    expect(unfit).toMatchObject({ kind: "text_unfit", count: 1 });
    expect(unfit?.named[0]).toStartWith("Commander maintenant");
    expect(others).toEqual([]);
  });

  it("texts drawn over one another", async () => {
    const found = await faultsIn(
      '<h1 style="margin:0">Nos plats</h1><p style="margin:-30px 0 0">Livrés chauds</p>',
    );
    expect(found).toEqual([fault("texts_overlap", "Nos plats", "Livrés chauds")]);
  });

  it("a target too small beside another", async () => {
    const icon = (name: string) =>
      `<button aria-label="${name}" style="width:16px;height:16px;padding:0;border:0">+</button>`;
    const found = await faultsIn(`<div style="display:flex">${icon("Plus")}${icon("Moins")}</div>`);
    expect(found).toEqual([fault("small_target", "Plus", "Moins")]);
  });

  it("names the first few and counts the others", async () => {
    const cut = (at: number) =>
      `<p style="width:60px;white-space:nowrap;overflow:hidden">Un texte trop long ${at}</p>`;
    const [unfit] = await faultsIn([1, 2, 3, 4, 5].map(cut).join(""));
    expect([unfit?.named.length, unfit?.count]).toEqual([3, 5]);
  });

  it("by words the database keeps, no letter of them cut in two", async () => {
    const cut = (label: string) =>
      `<p aria-label="${label}" style="width:60px;white-space:nowrap;overflow:hidden">Un texte trop long</p>`;
    const [unfit] = await faultsIn(
      `${cut(`${"a".repeat(47)}🍜 et la suite`)}${cut("b")}<script>document.querySelector("p:last-of-type").setAttribute("aria-label", "Du\\0riz\\ud83c")</script>`,
    );
    expect(unfit?.named).toEqual([`${"a".repeat(47)}🍜`, "Du riz\ufffd"]);
  });

  it("nothing in what is made on purpose", async () => {
    const page = [
      // Ended by « … », kept to two lines, for a screen reader alone.
      '<p style="width:90px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">Commander maintenant</p>',
      '<p style="width:120px;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden">Commander maintenant pour ce soir ou demain midi</p>',
      '<span style="position:absolute;width:1px;height:1px;overflow:hidden;white-space:nowrap">Fermer la fenêtre</span>',
      // A row of cards the finger pushes, cut at the frame's edge.
      `<div style="overflow:hidden"><div style="display:flex;width:900px">${'<article style="width:300px"><h3>Un plat du jour</h3></article>'.repeat(3)}</div></div>`,
      // Tight lines, a number faint and large behind a title, a bar over what scrolls under it.
      '<h2 style="font-size:40px;line-height:.9;margin:0">Un titre serré sur deux lignes</h2>',
      '<div style="position:relative;height:80px"><b style="position:absolute;font-size:90px;line-height:80px;opacity:.1">01</b><p style="position:relative;margin:0;padding-top:30px">Choisir</p></div>',
      '<div style="position:relative;height:60px"><p style="margin:0">Dessous la barre</p><nav style="position:absolute;inset:0;background:#fff">Accueil</nav></div>',
      // A link in its sentence, a small one alone, a hidden panel, words told twice for an effect.
      '<p>Lis <a href="cgv.html">nos conditions</a> avant.</p>',
      '<p style="margin:60px 0"><button aria-label="Fermer" style="width:16px;height:16px;padding:0;border:0"></button></p>',
      // A link the keyboard alone shows, the pointer's own handle beside a button that does the same.
      '<a href="#suite" style="position:absolute;top:-20px;left:0;height:16px">Aller au contenu</a><a href="#suite" style="position:absolute;clip-path:inset(50%);width:12px;height:12px">Aller au menu</a>',
      '<div style="display:flex"><button tabindex="-1" aria-label="Élargir" style="width:6px;height:40px;padding:0;border:0"></button><button style="width:40px;height:40px">×</button></div>',
      '<div style="opacity:0"><p style="width:60px;white-space:nowrap;overflow:hidden">Un panneau fermé</p></div>',
      '<div style="position:relative;height:24px"><i style="position:absolute">Écho</i><i style="position:absolute">Écho</i></div>',
    ].join("");
    expect(await faultsIn(page)).toEqual([]);
  });

  it("none in a page whose script keeps it from being read, and no more than a few words of any", async () => {
    const cut = '<p style="width:40px;white-space:nowrap;overflow:hidden">Un texte coupé</p>';
    const forged = (script: string) => faultsIn(`${cut}<script>${script}</script>`);
    expect(await forged("Range.prototype.getClientRects = () => { throw 1 }")).toEqual([]);
    expect(await forged('String.prototype.slice = () => "x\\n".repeat(1e5)')).toEqual([
      fault("text_unfit", "x ".repeat(24)),
    ]);
  });
});
