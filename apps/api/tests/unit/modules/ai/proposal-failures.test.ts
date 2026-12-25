import { describe, expect, it } from "bun:test";
import { AI_FAILURES, AI_PROPOSAL_FAILURES } from "@app/types/modules/ai/enums";
import type { Grant } from "../../../../src/db/tenant";
import type { settleProposalRow } from "../../../../src/modules/ai/queries";

describe("a proposal's failure", () => {
  it("is one of the AI's failures, or its subject gone", () => {
    expect(AI_PROPOSAL_FAILURES).toEqual([...AI_FAILURES, "subject_gone"]);
  });

  it("names no other reason", () => {
    // Never run: the compiler is the test.
    const settle = (write: typeof settleProposalRow, grant: Grant) => [
      write(grant, "id", { status: "failed", reason: "subject_gone" }),
      // @ts-expect-error a failure no list holds
      write(grant, "id", { status: "failed", reason: "tired" }),
    ];
    expect(typeof settle).toBe("function");
  });
});
