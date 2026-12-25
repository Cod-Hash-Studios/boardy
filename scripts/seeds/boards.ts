/** `boards`' share of the demo world (`docs/demo-world.md`, "Boards"), through its routes. */

import { expectOk } from "@app/tooling/accounts";
import { BOARD_LIMITS } from "@app/types/modules/boards/limits";
import { z } from "zod";
import { demoData } from "../demo-world";
import type { People } from "../seed";

/** Its boards live in the projects `projects` seeds. */
export const after = ["projects"];

interface Section {
  name: string;
  sections?: Section[];
}

const SECTION: z.ZodType<Section> = z.lazy(() =>
  z.strictObject({ name: z.string().min(1), sections: z.array(SECTION).optional() }),
);

const BOARDS = z.strictObject({
  boards: z.array(
    z.strictObject({
      project: z.string(),
      name: z.string().min(BOARD_LIMITS.nameMin),
      pages: z
        .array(
          z.strictObject({
            name: z.string().min(1),
            zones: z
              .array(z.strictObject({ name: z.string().min(1), sections: z.array(SECTION) }))
              .optional(),
          }),
        )
        .min(1)
        .optional(),
    }),
  ),
});

const LEAF = { w: 360, h: 640 };
const PAD = 40;
const TITLE = 60;

interface Box {
  name: string;
  w: number;
  h: number;
  children: Box[];
}

/** A section's size: its own, or what it holds side by side with room around them. */
function measure(section: Section): Box {
  const children = (section.sections ?? []).map(measure);
  if (children.length === 0) return { name: section.name, ...LEAF, children };
  return {
    name: section.name,
    w: children.reduce((sum, child) => sum + child.w, 0) + PAD * (children.length + 1),
    h: Math.max(...children.map((child) => child.h)) + TITLE + PAD,
    children,
  };
}

/** The batch drawing a box and what it holds, each in the one before (BRD-03). */
function draw(box: Box, at: { x: number; y: number }, parentId: string | null, changes: unknown[]) {
  const id = crypto.randomUUID();
  changes.push({
    op: "create",
    id,
    kind: parentId === null ? "zone" : "section",
    parentId,
    name: box.name,
    x: at.x,
    y: at.y,
    w: box.w,
    h: box.h,
  });
  let x = at.x + PAD;
  for (const child of box.children) {
    draw(child, { x, y: at.y + TITLE }, id, changes);
    x += child.w + PAD;
  }
}

async function json<T>(answer: Promise<Response>): Promise<T> {
  return ((await (await expectOk(answer)).json()) as { data: T }).data;
}

export async function seed({ owner }: People): Promise<void> {
  const world = BOARDS.parse(demoData("Boards"));
  const projects = await json<{ id: string; name: string }[]>(
    owner.send("GET", "/api/v1/projects"),
  );
  const idOf = new Map(projects.map((project) => [project.name, project.id]));
  for (const board of world.boards) {
    const projectId = idOf.get(board.project);
    if (!projectId) throw new Error(`"Boards": no project named ${board.project}`);
    const made = await json<{ id: string; page: { id: string; revision: number } }>(
      owner.send("POST", `/api/v1/projects/${projectId}/boards`, { name: board.name }),
    );
    const [first, ...others] = board.pages ?? [];
    if (!first) continue;
    await expectOk(
      owner.send(
        "PATCH",
        `/api/v1/pages/${made.page.id}`,
        { name: first.name },
        {
          "if-match": `"${made.page.revision}"`,
        },
      ),
    );
    const pageIds = [made.page.id];
    for (const [index, page] of others.entries()) {
      const added = await json<{ id: string }>(
        owner.send("POST", `/api/v1/boards/${made.id}/pages`, {
          name: page.name,
          position: index + 1,
        }),
      );
      pageIds.push(added.id);
    }
    for (const [index, page] of (board.pages ?? []).entries()) {
      const changes: unknown[] = [];
      let x = 0;
      for (const zone of page.zones ?? []) {
        const box = measure(zone);
        draw(box, { x, y: 0 }, null, changes);
        x += box.w + PAD * 4;
      }
      if (changes.length === 0) continue;
      await expectOk(
        owner.send(
          "POST",
          `/api/v1/pages/${pageIds[index]}/changes`,
          { changes },
          {
            "idempotency-key": crypto.randomUUID(),
          },
        ),
      );
    }
  }
}
