import { z } from "zod";

export const AUDIT_ENV = {
  /** The default year is a placeholder: set what your legal obligations require. */
  AUDIT_RETENTION_DAYS: z.coerce.number().int().positive().default(365),
};
