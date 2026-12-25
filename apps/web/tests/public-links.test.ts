import { expect, test } from "bun:test";
import { getPublicBoard, getPublicPrototype } from "@/modules/boards/server";
import { getClientProposals } from "@/modules/proposals/server";
import { answerFetch } from "./helpers/fetch";

const LINKS = {
  "a board's": () => getPublicBoard("a-token", undefined),
  "a published prototype's": () => getPublicPrototype("a-token"),
  "a client's": () => getClientProposals("a-token"),
};

for (const [whose, read] of Object.entries(LINKS)) {
  const answering = (status: number) => answerFetch(async () => Response.json({}, { status }));

  test(`${whose} link taken back or mistyped opens nothing`, async () => {
    for (const status of [404, 400]) {
      answering(status);
      expect(await read()).toBeNull();
    }
  });

  test(`${whose} link is never said gone for a refusal of the rate or an API down`, async () => {
    for (const status of [429, 500, 503]) {
      answering(status);
      await expect(read()).rejects.toThrow("API unavailable");
    }
  });
}
