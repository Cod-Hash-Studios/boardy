import { z } from "zod";

/** Declared here and nowhere else, listed by `config/env.ts`, and named in `.env.example`. */
export const STORAGE_ENV = {
  /**
   * An S3-compatible store: URL, bucket, credentials and region, all set or none. Unset,
   * every transfer fails `unavailable`. Production refuses to boot only when a purpose is `required`.
   */
  STORAGE_ENDPOINT: z.url().optional(),
  STORAGE_BUCKET: z.string().trim().min(3).max(63).optional(),
  STORAGE_ACCESS_KEY_ID: z.string().trim().min(1).optional(),
  STORAGE_SECRET_ACCESS_KEY: z.string().trim().min(1).optional(),
  STORAGE_REGION: z.string().trim().min(1).default("us-east-1"),
};
