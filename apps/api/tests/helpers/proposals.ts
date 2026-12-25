import { type AiProposalValue, aiText } from "@app/types";
import { aiProposals } from "../../src/db/schema";
import { db } from "./db";

/** A summary (not sensitive) and a status (sensitive), as a job leaves them. */
export const PROPOSED_VALUES: AiProposalValue[] = [
  {
    field: "summary",
    value: [aiText("The offsite moves to Lyon.")],
    source: { kind: "text", material: "body", start: 12, end: 25 },
    sensitive: false,
  },
  { field: "status", value: aiText("published"), source: null, sensitive: true },
];

export async function insertTestProposal(
  organizationId: string,
  of: { task: string; subjectType: string; subjectId: string },
  status: "requested" | "proposed" | "declined" = "proposed",
): Promise<string> {
  const [row] = await db
    .insert(aiProposals)
    .values({
      organizationId,
      ...of,
      status,
      ...(status === "proposed" && {
        values: PROPOSED_VALUES,
        promptVersion: 2,
        policyVersion: 1,
        subjectRevision: 1,
      }),
      ...(status === "declined" && {
        reason: "no_content",
        promptVersion: 2,
        policyVersion: 1,
        subjectRevision: 1,
      }),
    })
    .returning({ id: aiProposals.id });
  if (!row) throw new Error("the proposal is written");
  return row.id;
}
