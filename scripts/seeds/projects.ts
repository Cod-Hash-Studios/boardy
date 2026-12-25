/** `projects`' share of the demo world (`docs/demo-world.md`, "Projects"), through its routes. */

import { expectOk } from "@app/tooling/accounts";
import { SHARE_ACCESS } from "@app/types/modules/access/enums";
import { hexColorSchema } from "@app/types/modules/projects/dto";
import { z } from "zod";
import { demoData } from "../demo-world";
import type { People } from "../seed";

const PROJECTS = z.strictObject({
  projects: z.array(
    z.strictObject({
      name: z.string().min(2),
      logo: z.strictObject({ color: hexColorSchema }),
    }),
  ),
  guest: z.strictObject({
    email: z.email(),
    name: z.string().min(2),
    project: z.string(),
    access: z.enum(SHARE_ACCESS),
  }),
});

export async function seed({ owner }: People): Promise<void> {
  const world = PROJECTS.parse(demoData("Projects"));
  const made = new Map<string, string>();
  for (const project of world.projects) {
    const answer = (await (
      await expectOk(owner.send("POST", "/api/v1/projects", project))
    ).json()) as {
      data: { id: string };
    };
    made.set(project.name, answer.data.id);
  }
  const shared = made.get(world.guest.project);
  if (!shared) throw new Error(`"Projects": no project named ${world.guest.project}`);
  await expectOk(
    owner.send("POST", "/api/v1/shares", {
      target: { kind: "project", id: shared },
      email: world.guest.email,
      access: world.guest.access,
    }),
  );
}
