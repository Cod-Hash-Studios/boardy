import { describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { peerPerTest } from "@app/testing/peer";
import { A_IM_HEADER, IF_NONE_MATCH_HEADER, IM_HEADER, ROWS_DELTA, rowsDiff } from "@app/types";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import { QueryClient } from "@tanstack/react-query";
import { setApiClient } from "../src/api-client";
import { ADDRESS_REFRESH_MS, boardQuery, boardsQuery } from "../src/modules/boards/queries";
import { proposalsQuery } from "../src/modules/proposals/queries";
import { playQuery } from "../src/modules/screens/queries";
import { createApiClient } from "../src/transport";

const peer = peerPerTest();

describe("a board left open", () => {
  it("reads its board, with the page open, its cards, its play and its proposals again before their signed addresses lapse", () => {
    expect(ADDRESS_REFRESH_MS).toBe((SCREEN_LIMITS.addressSeconds * 1000) / 2);
    for (const query of [
      boardQuery("org", "board"),
      boardsQuery("org", "project"),
      playQuery("org", "board"),
      proposalsQuery("org", "board"),
    ]) {
      expect(query.refetchInterval).toBe(ADDRESS_REFRESH_MS);
    }
  });

  it("asks its board again with the seal of the answer it holds, and keeps that answer, the same object, while the API sends none", async () => {
    let board = { id: "board", name: "Maquettes", seal: "s1" };
    const asked: (string | null)[] = [];
    const origin = await peer((request) => {
      const seal = request.headers.get(IF_NONE_MATCH_HEADER);
      asked.push(seal);
      // The API's own answer to a seal that still names the board: no body.
      return seal === `"${board.seal}"`
        ? new Response(null, { status: 304 })
        : Response.json({ data: board });
    });
    setApiClient(createApiClient({ url: (path) => `${origin}${path}`, timeoutMs: 5_000 }));
    const client = new QueryClient();
    const query = { ...boardQuery("org", "board"), staleTime: 0 };
    const first = await client.fetchQuery(query);
    expect(first).toEqual(board as never);
    // A realtime stream connecting, a change's echo: nothing changed, nothing came, nothing moved.
    const again = await client.fetchQuery(query);
    expect(again).toBe(first);
    expect(asked).toEqual([null, '"s1"']);
    // Changed since: the whole answer, held from then on.
    board = { id: "board", name: "Maquettes v2", seal: "s2" };
    const changed = await client.fetchQuery(query);
    expect(changed).toEqual(board as never);
    await client.fetchQuery(query);
    expect(asked).toEqual([null, '"s1"', '"s1"', '"s2"']);
  });

  it("lays what changed over the answer it holds, keeps the result only where it reads as its seal says, and reads the whole otherwise", async () => {
    // Sealed as the API seals: a digest of everything the answer says but its seal.
    const sealedAs = <T extends object>(answer: T) => ({
      ...answer,
      seal: createHash("sha256").update(JSON.stringify(answer)).digest("base64url").slice(0, 22),
    });
    const nodes = [
      { id: "a", x: 0 },
      { id: "b", x: 0 },
    ];
    const first = sealedAs({ id: "board", name: "Maquettes", page: { nodes, revision: 1 } });
    const second = sealedAs({
      id: "board",
      name: "Maquettes",
      page: { nodes: [{ id: "a", x: 9 }, nodes[1], { id: "c", x: 1 }], revision: 2 },
    });
    let answering: "whole" | "delta" | "a delta of something else" = "whole";
    const asked: { held: string | null; takes: string | null }[] = [];
    const origin = await peer((request) => {
      const held = request.headers.get(IF_NONE_MATCH_HEADER);
      asked.push({ held, takes: request.headers.get(A_IM_HEADER) });
      if (held === null) return Response.json({ data: answering === "whole" ? first : second });
      // The API's 226: what changed since the answer held, under the form's name.
      const told = answering === "delta" ? second : { ...second, name: "Un autre" };
      return new Response(JSON.stringify(rowsDiff({ data: first }, { data: told })), {
        status: 226,
        headers: { "content-type": "application/json", [IM_HEADER]: ROWS_DELTA },
      });
    });
    setApiClient(createApiClient({ url: (path) => `${origin}${path}`, timeoutMs: 5_000 }));
    const client = new QueryClient();
    const query = { ...boardQuery("org", "board"), staleTime: 0 };
    expect(await client.fetchQuery(query)).toEqual(first as never);
    answering = "delta";
    const rebuilt = await client.fetchQuery(query);
    // The answer whole, member for member and in the API's order, from two rows and a revision.
    expect(JSON.stringify(rebuilt)).toBe(JSON.stringify(second));
    expect(asked).toEqual([
      { held: null, takes: null },
      { held: `"${first.seal}"`, takes: ROWS_DELTA },
    ]);
    // A delta that rebuilds another answer than its seal says is not kept: the whole is asked,
    // with no word of what is held.
    client.setQueryData(query.queryKey, first as never);
    answering = "a delta of something else";
    expect(JSON.stringify(await client.fetchQuery(query))).toBe(JSON.stringify(second));
    expect(asked.slice(2)).toEqual([
      { held: `"${first.seal}"`, takes: ROWS_DELTA },
      { held: null, takes: null },
    ]);
  });
});
