import { membershipsOf } from "../organizations";
// The real instance: the job runs outside a request, which the tests' stand-in for `./instance` does not serve.
import { auth } from "./config";
import { findAccountByEmail, insertReviewAccount, reviewAccountAt } from "./queries";

/** Makes only what is missing. A person's account at the address is refused, never flagged. */
export async function ensureReviewAccount(email: string): Promise<string> {
  const address = email.toLowerCase();
  let id = await reviewAccountAt(address);
  if (!id) {
    if (await findAccountByEmail(address))
      throw new Error(
        `an account at ${address} was not made by this job: choose another REVIEW_ACCOUNT_EMAIL`,
      );
    id = await insertReviewAccount(address);
    if (!id) throw new Error(`the review account at ${address} was not inserted`);
  }
  if (!(await membershipsOf(id)).any)
    await auth.api.createOrganization({
      body: { name: "App Review", slug: `app-review-${id.slice(0, 8)}`, userId: id },
    });
  return id;
}
