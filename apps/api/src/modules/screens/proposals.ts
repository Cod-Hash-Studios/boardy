import type { MixRecipe } from "@app/types/modules/proposals/inputs";
import { defineHook } from "../../common/hooks";
import type { Executor, Grant } from "../../db/tenant";

/** A screen of a board as it is now. */
export interface ScreenRead {
  boardId: string;
  screenId: string;
  html: string;
  /** The SHA-256s the screen's file goes by (`versionsOf`). */
  versions: readonly string[];
}

/** Where a client's page stands, and what it shows: another version once any of it changed. */
export interface ClientPage {
  organizationId: string;
  boardId: string;
  projectId: string;
  path: string;
  version: string;
}

/** What `screens` reads of the proposals behind them, which `proposals`, below this module, fills. */
export interface ProposalsOfScreens {
  /** A screen's file as a proposal of its board shows it; `null` for none that changes it. */
  page(grant: Grant, at: ScreenRead & { proposalId: string }): Promise<string | null>;
  /** The same of several proposals of its board mixed; `null` when one of them is none of it. */
  mix(grant: Grant, at: ScreenRead & { recipe: MixRecipe }): Promise<string | null>;
  /** The page a client's link still shows, by the ids its address signs (PRP-19); `null` for none. */
  clientPage(at: {
    linkId: string;
    proposalId: string;
    screenId: string;
  }): Promise<ClientPage | null>;
  /** The bytes proposals keep, their bases included: they count in the organization's bound. */
  bytes(grant: Grant, tx: Executor): Promise<number>;
}

export const proposalsHook = defineHook<ProposalsOfScreens>("screens.proposals");
