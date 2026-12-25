import { insertTestAgentLink } from "./factories";
import { keyed, PUT } from "./request";

const card = (name: string) =>
  `<article class="card"><img src="assets/a.png"><h2>${name}</h2><p>12 €</p></article>`;

const page = (title: string, css: string, body: string) =>
  `<!doctype html>
<html><head><meta charset="utf-8"><title>${title}</title>
<style>${css}</style></head>
<body><boardy-part src="parts/nav.html"></boardy-part>${body}</body></html>`;

/** A shop's two screens and their part, drawn apart: the same things, each written its own way. */
export const SHOP: ReadonlyMap<string, string> = new Map([
  [
    "home.html",
    page(
      "Accueil",
      `body{color:#10241B;font-size:15px}
h1{font:700 28px/1.1 Inter}
.btn{background:#10241b;color:#fff;border-radius:999px;font-size:14px}
.card{box-shadow:0 4px 12px rgba(16,36,27,.2)}`,
      `<h1>Le marché</h1><a class="btn">Demander une démo</a>${card("Pain")}${card("Lait")}`,
    ),
  ],
  [
    "cart.html",
    page(
      "Panier",
      `body{color:#0e2219;font-size:15px}
h1{font-size:30px;color:#d9480f}
.cta{background:rgb(16,36,27);color:white;border-radius:999px;font-size:14px}`,
      `<h1>Panier</h1><a class="wide cta">Demander
une démo</a>${card("Beurre")}<i style="border-radius:3px;background:#5f3dc4"></i>`,
    ),
  ],
  [
    "parts/nav.html",
    `<nav style="color:#10241b"><button style="background:#ffffff;border-radius:999px;font-size:15px">Demander une démo</button><svg stroke="#1971c2"></svg><b style="font-size:19px">Pomelo</b></nav>`,
  ],
]);

/** The shop on a board, written by a link of `userId` on its project, which is answered. */
export async function shopOn(
  app: Parameters<typeof PUT>[0],
  userId: string,
  organizationId: string,
  { boardId, projectId }: { boardId: string; projectId: string },
) {
  const link = await insertTestAgentLink(userId, organizationId, { projects: [projectId] });
  for (const [path, html] of [...SHOP].reverse()) {
    const at = path.startsWith("parts/") ? path : `screens/${path}`;
    const { status } = await PUT(app, `/api/v1/boards/${boardId}/${at}`, { html }, keyed(link));
    if (status !== 200) throw new Error(`${path} answered ${status}`);
  }
  return link;
}

/** The shop's near blacks made one token. */
export const INK_LINE = {
  token: "--ink",
  value: "#10241b",
  from: ["#0e2219"],
} as const;
