import { registry } from "@app/types";
import { SCREENS_STORAGE } from "../screens/storage";

/**
 * Each purpose is bounded in size and type, and the store refuses anything else before a
 * byte leaves. A module declares its purposes in its `storage.ts`, named `<module>.<what>`,
 * which becomes the key's second segment.
 */
export interface StorageRule {
  /** In bytes. */
  maxBytes: number;
  /** Lowercase, without parameters. */
  mediaTypes: readonly string[];
  /**
   * Production refuses to boot without a configured store (`./boot.ts`). Unset, it boots,
   * warns, and every store of this purpose fails `unavailable`.
   */
  required?: true;
  /**
   * The client sends the object itself through a presigned `PUT`. Each media type must be
   * one `readImage()` reads. Unset, `presignUpload()` and `confirmUpload()` refuse the purpose.
   */
  uploads?: true;
}

/** One line per module. A purpose two modules declare does not compile (`registry()`). */
export const STORAGE_RULES = registry("STORAGE_RULES", {
  screens: SCREENS_STORAGE,
}) satisfies Record<string, StorageRule>;

export type StoragePurpose = keyof typeof STORAGE_RULES;
