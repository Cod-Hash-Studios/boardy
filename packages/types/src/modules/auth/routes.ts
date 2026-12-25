import { answers, forAnyone, type Routes } from "../../route-entries";
import { publicConfigSchema } from "./dto";

/** Beside Better Auth's own `/api/auth/*`. */
export const AUTH_ROUTES = {
  // Read before anyone signs in.
  "GET /api/v1/config": forAnyone(answers(publicConfigSchema)),
} as const satisfies Routes;
