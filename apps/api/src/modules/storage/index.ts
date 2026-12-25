/**
 * The storage door (`./service.ts`). Nothing else reaches `integrations/object-storage`.
 * `@public` marks what a product's modules call, kept while no module calls it yet.
 */
export { answeredAsTheApi } from "./answers";
export { checkStorage } from "./boot";
export { readImage } from "./images";
export type {
  /** @public */
  ObjectKey,
} from "./keys";
export type {
  StoragePurpose,
  /** @public */
  StorageRule,
} from "./rules";
export {
  createStorage,
  /** @public */
  type DeclaredUpload,
  PARTS_WINDOW_SECONDS,
  /** @public */
  replaceProcessStore,
  /** @public */
  SIGNED_URL_MAX_SECONDS,
  /** @public */
  type Storage,
  StorageFailed,
  StorageRefused,
  /** @public */
  storage,
} from "./service";
