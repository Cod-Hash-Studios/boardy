/** `screens`' share of the demo world (`docs/demo-world.md`, "Screens"), through its routes. */

import { type AgentSession, expectOk } from "@app/tooling/accounts";
import { BOARD_LAYOUT } from "@app/types/modules/boards/layout";
import { z } from "zod";
import { demoData } from "../demo-world";
import type { People } from "../seed";

/** Its screens sit on the boards, pages, zones and sections `boards` seeds. */
export const after = ["boards", "agents"];

const frame = z.strictObject({ w: z.number().positive(), h: z.number().positive() });

const SCREENS = z.strictObject({
  board: z.string().min(1),
  variables: z.string(),
  parts: z.array(z.strictObject({ name: z.string().min(1), html: z.string().min(1) })),
  pages: z.array(
    z.strictObject({
      name: z.string().min(1),
      frame,
      count: z.int().positive().optional(),
      sections: z
        .array(z.strictObject({ name: z.string().min(1), count: z.int().positive() }))
        .optional(),
    }),
  ),
});

/** The screens a row holds before the next starts. */
const COLUMNS = 6;
const L = BOARD_LAYOUT;

interface Node {
  id: string;
  kind: "zone" | "section" | "object";
  parentId: string | null;
  name: string;
}

interface Laid {
  node: Node;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Where its own screens' first row starts: the top left of its first screen. */
  grid: { x: number; y: number };
}

async function json<T>(answer: Promise<Response>): Promise<T> {
  return ((await (await expectOk(answer)).json()) as { data: T }).data;
}

/** A grid of `count` frames in rows of `COLUMNS`, each with its name band above it. */
function gridOf(count: number, size: { w: number; h: number }) {
  if (count === 0) return { w: 0, h: 0 };
  const columns = Math.min(count, COLUMNS);
  const rows = Math.ceil(count / columns);
  return {
    w: columns * size.w + (columns - 1) * L.screenGap,
    h: rows * (L.nameBand + size.h) + (rows - 1) * L.rowGap,
  };
}

interface Measured {
  w: number;
  h: number;
  nested: { w: number; h: number };
  grid: { w: number; h: number };
}

/**
 * The page's zones and sections sized by `BOARD_LAYOUT`: a section's nested sections side by side
 * below its title band, its own screens' grid below them, its padding around; a zone wrapping its
 * sections with its padding; zones side by side, a zone gap apart. Absolute, so the batch writes
 * every place as it is.
 */
function layout(
  nodes: readonly Node[],
  counts: ReadonlyMap<string, number>,
  size: { w: number; h: number },
): Laid[] {
  const children = (id: string | null) =>
    nodes.filter((node) => node.parentId === id && node.kind !== "object");
  const padOf = (node: Node) => (node.kind === "zone" ? L.zonePadding : L.sectionPadding);
  const topOf = (node: Node) => (node.kind === "zone" ? L.zonePadding : L.titleBand);
  const measure = (node: Node): Measured => {
    const inner = children(node.id).map(measure);
    const nested = {
      w: inner.reduce((sum, box) => sum + box.w, 0) + L.sectionGap * Math.max(0, inner.length - 1),
      h: Math.max(0, ...inner.map((box) => box.h)),
    };
    const grid = gridOf(counts.get(node.name) ?? 0, size);
    const between = nested.h > 0 && grid.h > 0 ? L.sectionGap : 0;
    return {
      w: padOf(node) * 2 + Math.max(nested.w, grid.w, 1),
      h: topOf(node) + nested.h + between + grid.h + padOf(node),
      nested,
      grid,
    };
  };
  const laid: Laid[] = [];
  const place = (node: Node, x: number, y: number) => {
    const box = measure(node);
    const top = y + topOf(node);
    const between = box.nested.h > 0 && box.grid.h > 0 ? L.sectionGap : 0;
    laid.push({
      node,
      x,
      y,
      w: box.w,
      h: box.h,
      grid: { x: x + padOf(node), y: top + box.nested.h + between + L.nameBand },
    });
    let at = x + padOf(node);
    for (const child of children(node.id)) {
      place(child, at, top);
      at += measure(child).w + L.sectionGap;
    }
  };
  let x = 0;
  for (const zone of children(null)) {
    place(zone, x, 0);
    x += measure(zone).w + L.zoneGap;
  }
  return laid;
}

/** A placeholder screen: the project's look, the board's navigation, a link to the next. */
function placeholder(title: string, index: number, next: string | null): string {
  const link = next ? `<a href="${next}" class="next">Suivant</a>` : "";
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<link rel="stylesheet" href="fonts/inter.css">
<link rel="stylesheet" href="variables.css">
<style>
body { margin: 0; font-family: Inter, sans-serif; background: var(--pomelo-paper); color: var(--pomelo-ink); }
main { padding: 24px; }
.card { background: #fff; border-radius: var(--radius); padding: 20px; margin-top: 16px; }
.next { display: inline-block; margin-top: 24px; padding: 12px 20px; border-radius: 999px; background: var(--pomelo-orange); color: #fff; text-decoration: none; font-weight: 600; }
</style>
</head>
<body>
<boardy-part src="parts/nav.html"></boardy-part>
<main>
<h1>${title}</h1>
<p>Écran ${index + 1}</p>
<div class="card">Contenu à venir</div>
${link}
</main>
</body>
</html>
`;
}

/** `Fiche Pomelo` gives `fiche-pomelo`. */
const slug = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/**
 * A write as the folder's link makes it: past its budget (a burst of 500, then 10 a second), it
 * waits the `Retry-After` the API answers and sends the same request again, under the same key, so
 * no write is made twice; 20 tries or 10 minutes at most. The page's layout is the owner's.
 */
async function written(
  sender: Pick<AgentSession, "send">,
  method: "PUT" | "POST",
  path: string,
  body: Record<string, unknown>,
): Promise<void> {
  const key = crypto.randomUUID();
  const until = Date.now() + 10 * 60 * 1000;
  for (let attempt = 1; attempt <= 20 && Date.now() < until; attempt++) {
    const answer = await sender.send(method, path, body, { "idempotency-key": key });
    if (answer.status !== 429) {
      await expectOk(Promise.resolve(answer));
      return;
    }
    const wait = Number(answer.headers.get("retry-after") ?? "5");
    await Bun.sleep((Number.isFinite(wait) && wait > 0 ? wait : 5) * 1000);
  }
  throw new Error(`"Screens": ${method} ${path} was still throttled after 20 tries or 10 minutes`);
}

export async function seed({ owner, folder }: People): Promise<void> {
  if (!folder) throw new Error(`"Screens": the owner's folder link was not made (seeds/agents.ts)`);
  const world = SCREENS.parse(demoData("Screens"));
  const projects = await json<{ id: string; name: string }[]>(
    owner.send("GET", "/api/v1/projects"),
  );
  let board: { id: string; projectId: string } | undefined;
  for (const project of projects) {
    const boards = await json<{ id: string; name: string }[]>(
      owner.send("GET", `/api/v1/projects/${project.id}/boards`),
    );
    const found = boards.find((one) => one.name === world.board);
    if (found) board = { id: found.id, projectId: project.id };
  }
  if (!board) throw new Error(`"Screens": no board named ${world.board}`);
  await written(folder, "PUT", `/api/v1/projects/${board.projectId}/variables`, {
    css: world.variables,
  });
  for (const part of world.parts) {
    await written(folder, "PUT", `/api/v1/boards/${board.id}/parts/${part.name}`, {
      html: part.html,
    });
  }
  const tabs = await json<{ pages: { id: string; name: string }[] }>(
    owner.send("GET", `/api/v1/boards/${board.id}`),
  );
  for (const page of world.pages) {
    const tab = tabs.pages.find((one) => one.name === page.name);
    if (!tab) throw new Error(`"Screens": ${world.board} has no page ${page.name}`);
    const read = await json<{ nodes: Node[] }>(owner.send("GET", `/api/v1/pages/${tab.id}`));
    const counts = new Map((page.sections ?? []).map((one) => [one.name, one.count]));
    const laid = layout(read.nodes, counts, page.frame);
    if (laid.length > 0) {
      await written(owner, "POST", `/api/v1/pages/${tab.id}/changes`, {
        changes: laid.map((box) => ({
          op: "resize",
          id: box.node.id,
          x: box.x,
          y: box.y,
          w: box.w,
          h: box.h,
        })),
      });
    }
    // A section's screens in its grid; a page's own below its zones.
    const groups: {
      name: string;
      parentId: string | null;
      at: { x: number; y: number };
      count: number;
    }[] = (page.sections ?? []).map((section) => {
      const box = laid.find((one) => one.node.name === section.name);
      if (!box) throw new Error(`"Screens": ${page.name} has no section ${section.name}`);
      return { name: section.name, parentId: box.node.id, at: box.grid, count: section.count };
    });
    if (page.count) {
      const below = Math.max(0, ...laid.map((box) => box.y + box.h));
      groups.push({
        name: page.name,
        parentId: null,
        at: { x: 0, y: (below ? below + L.zoneGap : 0) + L.nameBand },
        count: page.count,
      });
    }
    for (const group of groups) {
      const paths = Array.from(
        { length: group.count },
        (_, i) => `${slug(group.name)}-${String(i + 1).padStart(2, "0")}.html`,
      );
      for (const [index, path] of paths.entries()) {
        const column = index % COLUMNS;
        const row = Math.floor(index / COLUMNS);
        await written(folder, "PUT", `/api/v1/boards/${board.id}/screens/${path}`, {
          html: placeholder(`${group.name} ${index + 1}`, index, paths[index + 1] ?? null),
          title: `${group.name} ${index + 1}`,
          pageId: tab.id,
          parentId: group.parentId,
          x: group.at.x + column * (page.frame.w + L.screenGap),
          y: group.at.y + row * (page.frame.h + L.rowGap + L.nameBand),
          w: page.frame.w,
          h: page.frame.h,
        });
      }
    }
  }
}
