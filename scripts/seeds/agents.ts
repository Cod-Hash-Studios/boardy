/** `agents`' share of the demo world (`docs/demo-world.md`, "Agents"), through its routes. */

import { agentSession, expectOk } from "@app/tooling/accounts";
import { AGENT_LINK_KINDS_MADE } from "@app/types/modules/agents/enums";
import { z } from "zod";
import { demoData } from "../demo-world";
import type { People } from "../seed";

/** The boards' seed reads the projects; this one reads both. */
export const after = ["boards"];

const AGENTS = z.strictObject({
  folder: z.strictObject({
    name: z.string().min(2),
    kind: z.enum(AGENT_LINK_KINDS_MADE),
    project: z.string(),
  }),
});

/**
 * The owner's synced folder, made as their session (AGT-02), every capability but `invite`, scoped
 * to its project. Its secret, answered once, is kept in `people.folder` for `screens`, which writes
 * through it: never written to disk nor printed.
 */
export async function seed(people: People): Promise<void> {
  const { owner } = people;
  const world = AGENTS.parse(demoData("Agents"));
  const projects = (
    (await (await expectOk(owner.send("GET", "/api/v1/projects"))).json()) as {
      data: { id: string; name: string }[];
    }
  ).data;
  const project = projects.find((one) => one.name === world.folder.project);
  if (!project) throw new Error(`"Agents": no project named ${world.folder.project}`);
  const made = (
    (await (
      await expectOk(
        owner.send(
          "POST",
          "/api/v1/agent-links",
          {
            kind: world.folder.kind,
            name: world.folder.name,
            scope: [{ kind: "project", id: project.id }],
          },
          { "idempotency-key": crypto.randomUUID() },
        ),
      )
    ).json()) as { data: { id: string; secret: string } }
  ).data;
  people.folder = agentSession(people.origin, made.id, made.secret);
}
