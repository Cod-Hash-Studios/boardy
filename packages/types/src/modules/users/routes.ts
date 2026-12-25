import { answers, ofPerson, type Routes } from "../../route-entries";
import { userProfileSchema } from "./dto";
import { renameAccountSchema } from "./inputs";

export const USERS_ROUTES = {
  "GET /api/v1/me": ofPerson(answers(userProfileSchema), { contract: { etag: true } }),
  "PATCH /api/v1/me": ofPerson(answers(userProfileSchema), {
    input: { json: renameAccountSchema },
    contract: { ifMatch: true },
  }),
} as const satisfies Routes;
