/** `versions`' share of the demo world (`docs/demo-world.md`, "Versions"), through its routes. */

import { expectOk } from "@app/tooling/accounts";
import { z } from "zod";
import { demoData } from "../demo-world";
import type { People } from "../seed";

/** A version holds the board as the seeds before it left it, its threads' screens included. */
export const after = ["comments"];

const VERSIONS = z.strictObject({ board: z.string(), named: z.array(z.string().min(1)).min(1) });

/** The board's state, named by its owner (HIS-03): the history's first lines. */
export async function seed(people: People): Promise<void> {
  const { owner } = people;
  const world = VERSIONS.parse(demoData("Versions"));
  const read = async <T>(path: string) =>
    ((await (await expectOk(owner.send("GET", path))).json()) as { data: T }).data;
  let boardId: string | null = null;
  for (const project of await read<{ id: string }[]>("/api/v1/projects")) {
    const boards = await read<{ id: string; name: string }[]>(
      `/api/v1/projects/${project.id}/boards`,
    );
    boardId = boards.find((one) => one.name === world.board)?.id ?? null;
    if (boardId) break;
  }
  if (!boardId) throw new Error(`"Versions": no board named ${world.board}`);
  for (const name of world.named)
    await expectOk(
      owner.send(
        "POST",
        `/api/v1/boards/${boardId}/versions`,
        { name },
        { "idempotency-key": crypto.randomUUID() },
      ),
    );
}
