import { DAY } from "@app/utils/time";
import { env } from "../config/env";
import { usedDesktopSince } from "../modules/auth";
import { enc } from "./tool";

/** Not used for longer than this, the app is no longer where its person works. */
const APP_SEEN_DAYS = 30;

/**
 * The addresses an agent gives its person (AGT-19), by the one that opens where they work: their
 * desktop app, through a page of ours that hands it over (`docs/desktop.md`, "Links"), since a
 * conversation opens an address in https alone; else the board in the browser. They hold the ids the
 * agent has and nothing more: what they open asks who is there.
 */
export async function addressesFor(person: string) {
  const hasApp = await usedDesktopSince(person, new Date(Date.now() - APP_SEEN_DAYS * DAY));
  const base = `${env.authOrigin}/${hasApp ? "open" : "boards"}`;
  return (boardId: string, page?: string) => {
    const query = page ? `?page=${enc(page)}` : "";
    return `${base}/${boardId}${query}`;
  };
}

/** The line that gives a board's, or a page's; the guide says how one screen's or the prototype's is made of it. */
export async function givenTo(person: string, boardId: string, page?: string): Promise<string> {
  return `Link: ${(await addressesFor(person))(boardId, page)}`;
}
