import "server-only";
import { cache } from "react";
import { readByLink } from "@/lib/api/server";

/** What a client's link opens, or none (PRP-19). Read once per request. */
export const getClientProposals = cache(
  async (token: string) =>
    (await readByLink("GET /api/v1/public/proposals", { token }))?.data ?? null,
);
