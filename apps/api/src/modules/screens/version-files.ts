import { defineHook } from "../../common/hooks";
import type { Grant } from "../../db/tenant";
import type { ObjectKey } from "../storage";

/** The files a version of a board holds, by their paths. */
export interface VersionFiles {
  screens: ReadonlyMap<string, { fileKey: ObjectKey; sha256: string }>;
  /** `null` for one made before parts were kept: the board's own of now stand in. */
  parts: ReadonlyMap<string, { fileKey: ObjectKey; sizeBytes: number }> | null;
}

/** What `versions`, below this module, fills: a version's files while it is kept, else `null`. */
export const versionFilesHook =
  defineHook<(grant: Grant, versionId: string) => Promise<VersionFiles | null>>("screens.versions");
