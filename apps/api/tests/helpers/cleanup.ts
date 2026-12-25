import { join } from "node:path";
import { filesIn } from "@app/testing/files";
import { API_ROOT } from "./paths";

/** A module's part of `jobs/cleanup.test.ts`, in a `<module>.cleanup.ts` file found by its suffix. */
export interface CleanupShare {
  seed(organization: { id: string }): Promise<void>;
  /** `<count> <label>`, as `runTasks()` reports. */
  counts: readonly string[];
  /** Asserts what the run spared and that it removed the rest. */
  spared(): Promise<void>;
}

/** Each `*.cleanup.ts` file's `*_CLEANUP` export. */
export async function cleanupShares(): Promise<CleanupShare[]> {
  const shares: CleanupShare[] = [];
  // A product may have no expiring rows.
  for (const file of await filesIn("tests/**/*.cleanup.ts", { cwd: API_ROOT, allowEmpty: true })) {
    const exported = (await import(join(API_ROOT, file))) as Record<string, unknown>;
    for (const [name, share] of Object.entries(exported))
      if (name.endsWith("_CLEANUP")) shares.push(share as CleanupShare);
  }
  return shares;
}
