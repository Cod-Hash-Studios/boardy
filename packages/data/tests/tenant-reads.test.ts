import { afterAll, afterEach, describe, expect, it } from "bun:test";
import { ORGANIZATION_HEADER } from "@app/types";
import { dehydrate, QueryClient } from "@tanstack/react-query";
import { type ApiClientError, ApiRequestError, setApiClient } from "../src/api-client";
import { auditKeys } from "../src/modules/audit/keys";
import { auditListInput, auditListQuery } from "../src/modules/audit/queries";
import { createApiClient } from "../src/transport";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

/**
 * As the API's own `modules/auth/context.ts`: a request is answered in the organization it names, to
 * its members alone, and one naming none in the one the session holds.
 */
const held = B;
const members = new Set([A, B]);
const named: (string | null)[] = [];
const api = Bun.serve({
  port: 0,
  fetch(request) {
    const organization = request.headers.get(ORGANIZATION_HEADER);
    named.push(organization);
    if (organization && !members.has(organization))
      return Response.json(
        { status: 403, code: "NO_ACTIVE_ORGANIZATION", detail: "Not a member" },
        { status: 403 },
      );
    return Response.json({
      data: [{ action: `an entry of ${organization ?? held}` }],
      page: { nextCursor: null },
    });
  },
});
afterAll(() => api.stop(true));
afterEach(() => {
  members.add(A);
  named.length = 0;
});

// A platform read, so the test outlives the example module.
const input = auditListInput();

describe("a read names the organization its key carries", () => {
  it("so what is stored under an organization's key is its own, whichever the session holds", async () => {
    // As the web server's client: no organization shown, the session in each call's headers.
    setApiClient(createApiClient({ url: (path) => `${api.url.origin}${path}`, timeoutMs: 5_000 }));
    const queryClient = new QueryClient();
    await queryClient.prefetchInfiniteQuery(
      auditListQuery(A, input, { headers: { cookie: "session=1" } }),
    );

    expect(named).toEqual([A]);
    expect(JSON.stringify(queryClient.getQueryData(auditKeys.list(A, input)))).toContain(
      `an entry of ${A}`,
    );
  });

  it("so a server prefetch for a person removed meanwhile stores nothing under its key", async () => {
    setApiClient(createApiClient({ url: (path) => `${api.url.origin}${path}`, timeoutMs: 5_000 }));
    members.delete(A);
    const queryClient = new QueryClient();
    await queryClient.prefetchInfiniteQuery(
      auditListQuery(A, input, { headers: { cookie: "session=1" } }),
    );

    // What `prefetch()` dehydrates: nothing, so the browser reads again and leaves the organization.
    expect(dehydrate(queryClient).queries).toEqual([]);
    const { error } = queryClient.getQueryState(auditKeys.list(A, input)) ?? {};
    expect(error).toBeInstanceOf(ApiRequestError);
    expect(error).toMatchObject({ status: 403, code: "NO_ACTIVE_ORGANIZATION" });
  });

  it("so a browser read of an organization no longer theirs is refused, and says which to the app", async () => {
    const refused: ApiClientError[] = [];
    const gone: string[] = [];
    const client = createApiClient({
      url: (path) => `${api.url.origin}${path}`,
      timeoutMs: 5_000,
      onError: (error) => refused.push(error),
    });
    client.showOrganization(B);
    client.onOrganizationGone((organizationId) => gone.push(organizationId));
    setApiClient(client);
    members.delete(A);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await queryClient.prefetchInfiniteQuery(auditListQuery(A, input));

    expect(named).toEqual([A]);
    expect(queryClient.getQueryData(auditKeys.list(A, input))).toBeUndefined();
    expect(refused).toMatchObject([{ status: 403, code: "NO_ACTIVE_ORGANIZATION" }]);
    expect(gone).toEqual([A]);
  });
});
