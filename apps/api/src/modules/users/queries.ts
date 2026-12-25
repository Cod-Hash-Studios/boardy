import { eq } from "drizzle-orm";
import { one, oneOrNull } from "../../db/returning";
import { bumpRevision } from "../../db/revision";
import { user } from "../../db/schema/auth";
import { type Executor, executor, locked, unscoped } from "../../db/tenant";

export type ProfileRow = NonNullable<Awaited<ReturnType<typeof findProfileRow>>>;

const PROFILE = {
  id: user.id,
  name: user.name,
  email: user.email,
  image: user.image,
  emailVerified: user.emailVerified,
  role: user.role,
  locale: user.locale,
  createdAt: user.createdAt,
  revision: user.revision,
};

// `user` carries no organization: these statements are scoped to a person.
const own = (userId: string) => unscoped(user, eq(user.id, userId));

export async function findProfileRow(userId: string, tx: Executor = executor()) {
  return oneOrNull(tx.select(PROFILE).from(user).where(own(userId)).limit(1));
}

export async function lockProfileRow(userId: string, tx: Executor = executor()) {
  return oneOrNull(locked(user, tx.select(PROFILE).from(user).where(own(userId)).limit(1)));
}

/** The caller must hold the row locked. */
export async function renameProfileRow(userId: string, name: string, tx: Executor = executor()) {
  return one(
    tx
      .update(user)
      .set({ name, revision: bumpRevision(user.revision) })
      .where(own(userId))
      .returning(PROFILE),
    "the locked account was not renamed",
  );
}
