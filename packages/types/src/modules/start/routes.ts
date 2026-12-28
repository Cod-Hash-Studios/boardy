import { answers, inOrganization, NO_CONTENT, ofPerson, type Routes } from "../../route-entries";
import { currentStartSchema, startSchema } from "./dto";
import { againStartSchema, beginStartSchema, updateStartSchema } from "./inputs";

export const START_ROUTES = {
  "GET /api/v1/start": ofPerson(answers(currentStartSchema)),
  // One a person: begun again it answers the onboarding is done, so a retry is replayed by its key.
  "POST /api/v1/start": ofPerson(answers(startSchema, 201), {
    input: { json: beginStartSchema },
    contract: { idempotencyKey: "optional" },
  }),
  // STA-25: another one, in the organization the person has open. The one that went on is over.
  "POST /api/v1/start/again": inOrganization(answers(startSchema, 201), {
    input: { json: againStartSchema },
    contract: { idempotencyKey: "optional" },
  }),
  "PATCH /api/v1/start": ofPerson(answers(startSchema), { input: { json: updateStartSchema } }),
  // STA-16: ended or left for good, it never comes back.
  "DELETE /api/v1/start": ofPerson(NO_CONTENT),
} as const satisfies Routes;
