import { describe, expect, it } from "bun:test";
import type { ApiError } from "@app/types";
import { Hono } from "hono";
import { z } from "zod";
import { errorHandler } from "../../../src/common/error-handler";
import { validate } from "../../../src/common/validator";
import { expectFail } from "../../helpers/assertions";
import { GET, POST } from "../../helpers/request";

/**
 * Belongs to no module, so deleting the example module keeps this test. The fields give one
 * root-level issue and one nested one, which the second test reads.
 */
const schema = z.object({
  title: z.string().min(1),
  tags: z.array(z.string().min(2)).optional(),
});

const app = new Hono();
app.onError(errorHandler);
app.post("/probe", validate("json", schema), (c) => c.json({ ok: true }));
app.get(
  "/probe/:id",
  validate("param", z.object({ id: z.uuid() })),
  validate("query", z.object({ "a/b~c": z.literal("1") })),
  (c) => c.json({ ok: true }),
);

describe("validate()", () => {
  it("passes valid bodies through", async () => {
    const { status, json } = await POST(app, "/probe", { title: "ok" });
    expect(status).toBe(200);
    expect(json).toEqual({ ok: true });
  });

  it("answers invalid bodies with an ApiError carrying field issues", async () => {
    const { status, json } = await POST<ApiError>(app, "/probe", { title: "", tags: ["a"] });
    expect(status).toBe(400);
    expectFail(json, "VALIDATION_ERROR");
    expect(json.detail).toBe("Validation failed");
    expect(json.issues?.map(({ in: at, pointer }) => ({ in: at, pointer }))).toEqual([
      { in: "body", pointer: "/title" },
      { in: "body", pointer: "/tags/0" },
    ]);
    for (const issue of json.issues ?? []) expect(typeof issue.message).toBe("string");
  });

  it("says where each issue is: the path, the query, as JSON pointers escaped per RFC 6901", async () => {
    const path = await GET<ApiError>(app, "/probe/not-a-uuid?a%2Fb~c=1");
    expect(path.json.issues?.map(({ in: at, pointer }) => ({ in: at, pointer }))).toEqual([
      { in: "path", pointer: "/id" },
    ]);
    const query = await GET<ApiError>(app, `/probe/${crypto.randomUUID()}`);
    expect(query.json.issues?.map(({ in: at, pointer }) => ({ in: at, pointer }))).toEqual([
      { in: "query", pointer: "/a~1b~0c" },
    ]);
  });

  it("does not leak the raw Zod error shape", async () => {
    const { json } = await POST<Record<string, unknown>>(app, "/probe", {});
    expect(json).not.toHaveProperty("success");
    expect(json).not.toHaveProperty("error");
  });
});
