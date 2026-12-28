import { clearTestUser } from "../../helpers/auth-mock";
import { resetDb } from "../../helpers/db";
import {
  type IsolationSuite,
  signInSender,
  type TwoOrganizations,
  twoOrganizations,
} from "../../helpers/isolation";
import { plantedLibrary } from "../../helpers/library";
import { GET, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";

const app = createTestApp();

/**
 * The library is ours and the same for all (LIB-08): it holds no organization's row, so each side is
 * let in and answered alike, and an agent's link whatever its scope.
 */
export const libraryIsolation: IsolationSuite<TwoOrganizations> = {
  module: "library",
  async reset() {
    await resetDb();
    clearTestUser();
  },
  arrange: () => twoOrganizations(),
  cases: (["", "/bistrot"] as const).map((path) => ({
    operation: path ? "GET /api/v1/library/{id}" : "GET /api/v1/library",
    async send(world, sender) {
      await using _ = await plantedLibrary();
      await signInSender(world, sender);
      // Awaited here: the planted library goes as this function ends.
      return await GET(app, `/api/v1/library${path}`, withAuth());
    },
    expect: { confines: true },
  })),
};
