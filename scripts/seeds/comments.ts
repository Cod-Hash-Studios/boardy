/** `comments`' share of the demo world (`docs/demo-world.md`, "Comments"), through its routes. */

import { expectOk } from "@app/tooling/accounts";
import { z } from "zod";
import { demoData } from "../demo-world";
import type { People } from "../seed";

/** The screens' seed writes what a thread is pinned on. */
export const after = ["screens"];

const WRITER = z.enum(["owner", "admin", "member"]);

const COMMENTS = z.strictObject({
  board: z.string(),
  threads: z
    .array(
      z.strictObject({
        screen: z.string(),
        x: z.number().min(0).max(1),
        y: z.number().min(0).max(1),
        /** The first opens the thread, the others answer it in order. */
        remarks: z.array(z.strictObject({ by: WRITER, body: z.string().min(1) })).min(1),
        /** Handed by the owner to their synced folder (CMT-04). */
        handed: z.boolean().optional(),
        resolved: z.boolean().optional(),
      }),
    )
    .min(1),
});

/**
 * The board's threads, each pinned and answered by the person its remark names, as their session;
 * one handed to the owner's synced folder, which reads it at its next pass.
 */
export async function seed(people: People): Promise<void> {
  const { owner } = people;
  const world = COMMENTS.parse(demoData("Comments"));
  const read = async <T>(path: string) =>
    ((await (await expectOk(owner.send("GET", path))).json()) as { data: T }).data;
  const key = () => ({ "idempotency-key": crypto.randomUUID() });

  let boardId: string | null = null;
  for (const project of await read<{ id: string }[]>("/api/v1/projects")) {
    const boards = await read<{ id: string; name: string }[]>(
      `/api/v1/projects/${project.id}/boards`,
    );
    boardId = boards.find((one) => one.name === world.board)?.id ?? null;
    if (boardId) break;
  }
  if (!boardId) throw new Error(`"Comments": no board named ${world.board}`);
  const board = await read<{ page: { screens: { id: string; title: string }[] } }>(
    `/api/v1/boards/${boardId}`,
  );
  const links = await read<{ id: string; isOwn: boolean }[]>("/api/v1/agent-links");
  const folder = links.find((link) => link.isOwn)?.id ?? null;

  for (const thread of world.threads) {
    const screen = board.page.screens.find((one) => one.title === thread.screen);
    if (!screen) throw new Error(`"Comments": no screen titled ${thread.screen}`);
    const [first, ...answers] = thread.remarks;
    if (!first) continue;
    const made = (
      (await (
        await expectOk(
          people[first.by].send(
            "POST",
            `/api/v1/screens/${screen.id}/threads`,
            { x: thread.x, y: thread.y, body: first.body },
            key(),
          ),
        )
      ).json()) as { data: { id: string } }
    ).data;
    for (const answer of answers)
      await expectOk(
        people[answer.by].send(
          "POST",
          `/api/v1/threads/${made.id}/comments`,
          { body: answer.body },
          key(),
        ),
      );
    if (thread.handed) {
      if (!folder) throw new Error(`"Comments": the owner holds no agent link to hand a thread to`);
      await expectOk(
        owner.send("POST", `/api/v1/threads/${made.id}/hand`, { agentLinkId: folder }),
      );
    }
    if (thread.resolved) await expectOk(owner.send("POST", `/api/v1/threads/${made.id}/resolve`));
  }
}
