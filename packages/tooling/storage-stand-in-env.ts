/** The stand-in store's fixed settings, free of Bun, so a Node-typed config reads them too. */

export const STAND_IN_STORE = {
  bucket: "app",
  accessKeyId: "stand-in",
  secretAccessKey: "stand-in-secret",
  region: "us-east-1",
} as const;

/** The `STORAGE_*` variables that point the API at a stand-in on `port`. */
export function standInStorageEnv(port: number): Record<string, string> {
  return {
    STORAGE_ENDPOINT: `http://127.0.0.1:${port}`,
    STORAGE_BUCKET: STAND_IN_STORE.bucket,
    STORAGE_ACCESS_KEY_ID: STAND_IN_STORE.accessKeyId,
    STORAGE_SECRET_ACCESS_KEY: STAND_IN_STORE.secretAccessKey,
    STORAGE_REGION: STAND_IN_STORE.region,
  };
}
