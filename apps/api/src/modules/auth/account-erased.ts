import { defineHook } from "../../common/hooks";
import type { Tx } from "../../db/tenant";

/** What a product keeps of a person outside this database goes with their account, by a job of `tx`. */
export const accountErasedHook =
  defineHook<(userId: string, tx: Tx) => Promise<void>>("auth.accountErased");
