import { fileURLToPath } from "node:url";
import type { BrowserContext, Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { put, seedScreens } from "./seed-screens";

/**
 * The proofs of a run (PRO-07): the same file, opened as a tab of its own and run on the board,
 * scrolled by the same wheel, shows the same pixels, in a page that moves and in one in 3D.
 */

const CDN = "https://cdn.example.test";
const TAB = "https://agence.example.test";
const WINDOW = { width: 1280, height: 800 };
/** What the run's folded controls never cover. */
const SEEN = { x: 0, y: 0, width: 1280, height: 700 };
/** The outline of one block of the window, a pixel wide: under 0.5 % of what is seen. */
const EDGE_PIXELS = 2 * (WINDOW.width + WINDOW.height);

/** A section as an agency builds one: scrolled by Lenis, pinned, driven by the scroll, revealed as it comes. */
const SECTION = `<!doctype html><html><head><meta charset="utf-8"><title>Atelier</title>
<script src="${CDN}/lenis/dist/lenis.min.js"></script>
<style>
  *{box-sizing:border-box;margin:0}
  body{font:20px/1.4 sans-serif;background:#f6f1e7;color:#1d1a16}
  .hero{height:300vh}
  .pin{position:sticky;top:0;height:100vh;overflow:hidden;display:grid;place-items:center}
  .word{font-size:14vw;font-weight:800;letter-spacing:-.04em;will-change:transform}
  .disc{position:absolute;width:40vh;height:40vh;border-radius:50%;background:linear-gradient(120deg,#ff7a45,#5b3df5);mix-blend-mode:multiply}
  .band{display:flex;gap:40px;white-space:nowrap;padding:32px 0;background:#1d1a16;color:#f6f1e7;overflow:hidden}
  .band span{font-size:48px;animation:slide 9s linear infinite}
  @keyframes slide{to{transform:translateX(-100%)}}
  .cards{min-height:100vh;display:grid;grid-template-columns:repeat(3,1fr);gap:24px;padding:10vh 5vw}
  .card{height:60vh;border-radius:24px;background:#fff;padding:32px;opacity:0;transform:translateY(80px) rotate(3deg);transition:opacity .5s,transform .7s cubic-bezier(.2,.8,.2,1)}
  .card.in{opacity:1;transform:none}
  .card:nth-child(2){transition-delay:.1s}.card:nth-child(3){transition-delay:.2s}
  .grow{height:80vh;margin:10vh 5vw;background:#5b3df5;animation:grow linear both;animation-timeline:view()}
  @keyframes grow{from{clip-path:inset(30% 30% round 40px)}to{clip-path:inset(0 0 round 0)}}
</style></head><body>
<section class="hero"><div class="pin"><div class="disc"></div><h1 class="word">Atelier</h1></div></section>
<div class="band"><span>Bois tourné, laiton brossé, lin lavé</span><span>Bois tourné, laiton brossé, lin lavé</span></div>
<section class="cards"><div class="card">Table</div><div class="card">Lampe</div><div class="card">Banc</div></section>
<div class="grow"></div>
<script>
const lenis = new Lenis({ autoRaf: true });
const word = document.querySelector(".word"), disc = document.querySelector(".disc");
lenis.on("scroll", ({ scroll }) => {
  const done = Math.min(1, scroll / (innerHeight * 2));
  word.style.transform = "translateX(" + (1 - done) * 30 + "vw) scale(" + (1 + done) + ")";
  disc.style.transform = "translateY(" + (done - .5) * 60 + "vh) rotate(" + done * 180 + "deg)";
});
const seen = new IntersectionObserver((all) => all.forEach((one) => one.isIntersecting && one.target.classList.add("in")), { threshold: .3 });
document.querySelectorAll(".card").forEach((card) => seen.observe(card));
</script></body></html>`;

/** A model turned by the scroll, its texture held in its own file, as an export of Blender's is. */
const SCENE = `<!doctype html><html><head><meta charset="utf-8"><title>Cube</title>
<style>body{margin:0;height:300vh;background:#f6f1e7}canvas{position:fixed;inset:0}</style>
<script type="importmap">{"imports":{"three":"${CDN}/three/build/three.module.js","three/addons/":"${CDN}/three/examples/jsm/"}}</script>
</head><body><script type="module">
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setSize(innerWidth, innerHeight);
document.body.append(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, .1, 100);
camera.position.set(0, 1.4, 5);
camera.lookAt(0, 0, 0);
const { scene: model } = await new GLTFLoader().loadAsync("assets/cube.glb");
scene.add(model);
model.traverse((one) => { if (one.isMesh) document.body.dataset.texture = String(one.material.map?.image?.width ?? "none"); });
renderer.setAnimationLoop(() => {
  model.rotation.y = .5 + scrollY / 400;
  renderer.render(scene, camera);
});
</script></body></html>`;

/** Two colours in a chequer, two pixels a side. */
const CHEQUER = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAE0lEQVR42mOItv36/1oaAxADWQA0/AeRSmEqngAAAABJRU5ErkJggg==",
  "base64",
);

/** A cube of one mesh, its texture inside, in glTF's binary form (Khronos, "GLB File Format"). */
function cubeGlb(): Buffer {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (const axis of [0, 1, 2])
    for (const side of [-1, 1]) {
      const first = positions.length / 3;
      for (const [u, v] of [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ] as const) {
        const corner = [0, 0, 0];
        corner[axis] = side;
        corner[(axis + 1) % 3] = (u * 2 - 1) * side;
        corner[(axis + 2) % 3] = v * 2 - 1;
        positions.push(...corner);
        uvs.push(u, v);
      }
      indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
    }
  const parts = [
    Buffer.from(new Float32Array(positions).buffer),
    Buffer.from(new Float32Array(uvs).buffer),
    Buffer.from(new Uint16Array(indices).buffer),
    CHEQUER,
  ];
  let offset = 0;
  const bufferViews = parts.map((part) => {
    const view = { buffer: 0, byteOffset: offset, byteLength: part.length };
    offset += Math.ceil(part.length / 4) * 4;
    return view;
  });
  const padded = (part: Buffer, by: number) =>
    Buffer.concat([part, Buffer.alloc((4 - (part.length % 4)) % 4, by)]);
  const binary = Buffer.concat(parts.map((part) => padded(part, 0)));
  const count = positions.length / 3;
  const json = padded(
    Buffer.from(
      JSON.stringify({
        asset: { version: "2.0" },
        extensionsUsed: ["KHR_materials_unlit"],
        scene: 0,
        scenes: [{ nodes: [0] }],
        nodes: [{ mesh: 0 }],
        meshes: [
          { primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material: 0 }] },
        ],
        materials: [
          {
            pbrMetallicRoughness: { baseColorTexture: { index: 0 } },
            extensions: { KHR_materials_unlit: {} },
          },
        ],
        textures: [{ source: 0, sampler: 0 }],
        samplers: [{ magFilter: 9728 }],
        images: [{ bufferView: 3, mimeType: "image/png" }],
        accessors: [
          {
            bufferView: 0,
            componentType: 5126,
            count,
            type: "VEC3",
            min: [-1, -1, -1],
            max: [1, 1, 1],
          },
          { bufferView: 1, componentType: 5126, count, type: "VEC2" },
          { bufferView: 2, componentType: 5123, count: indices.length, type: "SCALAR" },
        ],
        bufferViews,
        buffers: [{ byteLength: binary.length }],
      }),
    ),
    0x20,
  );
  const u32 = (...values: number[]) => Buffer.from(new Uint32Array(values).buffer);
  return Buffer.concat([
    u32(0x46546c67, 2, 12 + 8 + json.length + 8 + binary.length),
    u32(json.length, 0x4e4f534a),
    json,
    u32(binary.length, 0x004e4942),
    binary,
  ]);
}

/** The libraries as a CDN serves them, out of what is installed here. */
async function serveLibraries(context: BrowserContext): Promise<void> {
  // Each names its entry in a folder of its package: `dist/`, `build/`.
  const roots = {
    lenis: new URL("..", import.meta.resolve("lenis")),
    three: new URL("..", import.meta.resolve("three")),
  };
  await context.route(`${CDN}/**`, (route) => {
    const [, name = "", ...rest] = new URL(route.request().url()).pathname.split("/");
    const root = roots[name as keyof typeof roots];
    return route.fulfill({
      path: fileURLToPath(new URL(rest.join("/"), root)),
      contentType: "text/javascript",
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
}

/** Its scroll come to rest, and what moves by the clock held at one instant, the scroll's left alone. */
const held = (html: Locator) =>
  html.evaluate(async () => {
    let [last, still] = [-1, 0];
    while (still < 20) {
      await new Promise(requestAnimationFrame);
      still = scrollY === last ? still + 1 : 0;
      last = scrollY;
    }
    for (const one of document.getAnimations()) {
      if (one instanceof CSSTransition) one.finish();
      else if (one.timeline === document.timeline) {
        one.pause();
        one.currentTime = 1234;
      }
    }
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    return Math.round(scrollY);
  });

/**
 * How many pixels of two pictures are not the same, and how many are far apart. Chrome smooths an
 * edge that falls at a fraction of a pixel a little otherwise in any frame than in a tab, a bare one
 * included: a line of pixels, each close to the other's.
 */
const pixelsApart = (page: Page, one: Buffer, other: Buffer) =>
  page.evaluate(
    async (pictures) => {
      const [a, b] = await Promise.all(
        pictures.map(async (picture) => {
          const image = await createImageBitmap(await (await fetch(picture)).blob());
          const drawn = new OffscreenCanvas(image.width, image.height).getContext("2d");
          drawn?.drawImage(image, 0, 0);
          return drawn?.getImageData(0, 0, image.width, image.height).data;
        }),
      );
      if (!a || !b || a.length !== b.length) throw new Error("two pictures of one size");
      const [other, far] = [new Set<number>(), new Set<number>()];
      a.forEach((value, at) => {
        const apart = Math.abs(value - (b[at] ?? 0));
        if (apart > 0) other.add(at >> 2);
        if (apart > 48) far.add(at >> 2);
      });
      return { other: other.size, far: far.size };
    },
    [one, other].map((picture) => `data:image/png;base64,${picture.toString("base64")}`),
  );

/** The same wheel in the tab and in the run, and the same pixels each time it rests. */
async function expectSame(tab: Page, run: Page, title: string, wheels: number[]): Promise<void> {
  const inTab = tab.locator("html");
  const inRun = run.frameLocator(`iframe[title="${title}"]`).locator("html");
  for (const wheel of wheels) {
    const seen = [];
    for (const [page, html] of [
      [tab, inTab],
      [run, inRun],
    ] as const) {
      await page.bringToFront();
      await page.mouse.move(640, 300);
      await page.mouse.wheel(0, wheel);
      seen.push({ at: await held(html), picture: await page.screenshot({ clip: SEEN }) });
    }
    const [plain, played] = seen;
    if (!plain || !played) throw new Error("two pictures are taken");
    expect(played.at).toBe(plain.at);
    const apart = await pixelsApart(tab, plain.picture, played.picture);
    if (apart.other > 0) {
      await test.info().attach("tab", { body: plain.picture, contentType: "image/png" });
      await test.info().attach("run", { body: played.picture, contentType: "image/png" });
    }
    expect(apart.far, `pixels far apart at ${plain.at}`).toBe(0);
    expect(apart.other, `pixels not the same at ${plain.at}`).toBeLessThan(EDGE_PIXELS);
  }
}

test("PRO-07: a section moved by the scroll shows on the board, pixel for pixel, what its own tab shows", async ({
  page,
  account,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize(WINDOW);
  await serveLibraries(page.context());
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  const { id } = await put(seeded.agent, `/api/v1/boards/${seeded.boardId}/screens/atelier.html`, {
    html: SECTION,
    title: "Atelier",
    pageId: seeded.pageId,
    x: 1000,
    y: 0,
    w: 1280,
    h: 800,
  });
  const tab = await page.context().newPage();
  await tab.setViewportSize(WINDOW);
  await tab.route(`${TAB}/`, (route) =>
    route.fulfill({ body: SECTION, contentType: "text/html; charset=utf-8" }),
  );
  await tab.goto(`${TAB}/`);
  await page.goto(`/fr/tableaux/${seeded.boardId}/jouer?screen=${id}&as=window`);
  await expectSame(tab, page, "Atelier", [0, 500, 700, 900, 700, 900]);
});

test("PRO-07: a three.js scene and its GLB model run on the board as in their own tab", async ({
  page,
  account,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize(WINDOW);
  await serveLibraries(page.context());
  const seeded = await seedScreens(page, account.organization?.id ?? "");
  const model = cubeGlb();
  await put(seeded.agent, `/api/v1/projects/${seeded.projectId}/assets/cube.glb`, {
    mediaType: "model/gltf-binary",
    data: model.toString("base64"),
  });
  const { id } = await put(seeded.agent, `/api/v1/boards/${seeded.boardId}/screens/cube.html`, {
    html: SCENE,
    title: "Cube",
    pageId: seeded.pageId,
    x: 1000,
    y: 0,
    w: 1280,
    h: 800,
  });
  const tab = await page.context().newPage();
  await tab.setViewportSize(WINDOW);
  await tab.route(`${TAB}/**`, (route) =>
    route.request().url().endsWith(".glb")
      ? route.fulfill({ body: model, contentType: "model/gltf-binary" })
      : route.fulfill({ body: SCENE, contentType: "text/html; charset=utf-8" }),
  );
  await tab.goto(`${TAB}/`);
  await page.goto(`/fr/tableaux/${seeded.boardId}/jouer?screen=${id}&as=window`);
  await expect(tab.locator("body")).toHaveAttribute("data-texture", "2");
  const body = page.frameLocator('iframe[title="Cube"]').locator("body");
  await expect(body).toHaveAttribute("data-texture", "2");
  await expectSame(tab, page, "Cube", [0, 300, 500]);
});
