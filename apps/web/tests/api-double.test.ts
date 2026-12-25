import { describe, expect, it } from "bun:test";
import { api } from "@app/data/api-client";
import { installApi } from "./helpers/api";

describe("the API stand-in", () => {
  it("names the route a call reached", async () => {
    const organization = {
      id: "0b6f1c8e-6d3f-4f7a-9a51-2a1e8c0f3b10",
      name: "Acme",
      slug: "acme",
      logo: null,
      revision: 2,
    };
    const calls = installApi({
      "PATCH /api/v1/organization": () => ({ data: { data: organization } }),
    });
    expect(await api.patch("/api/v1/organization", {})).toEqual({
      data: { data: organization },
      error: null,
    });
    expect(calls.map(({ route, path }) => [route, path])).toEqual([
      ["PATCH /api/v1/organization", "/api/v1/organization"],
    ]);
  });

  it("reads a path parameter as one segment", async () => {
    const calls = installApi({ "DELETE /api/v1/devices/{installationId}": () => ({ data: null }) });
    expect(await api.delete("/api/v1/devices/0b0c8f8e")).toEqual({
      data: null,
      error: null,
    });
    expect(calls.map(({ route, path }) => [route, path])).toEqual([
      ["DELETE /api/v1/devices/{installationId}", "/api/v1/devices/0b0c8f8e"],
    ]);
  });

  it("refuses a route of the map the test did not answer", async () => {
    installApi({ "GET /api/v1/me": () => ({ error: { message: "x" } }) });
    await expect(api.get("/api/v1/audit")).rejects.toThrow(
      "Unanswered API call in a test: GET /api/v1/audit",
    );
  });

  it("refuses a path no route of the map holds", async () => {
    installApi({});
    await expect(api.get("/api/v1/nowhere")).rejects.toThrow(/no operation of API_ROUTES/);
    await expect(api.post("/api/v1/me", {})).rejects.toThrow(/no operation of API_ROUTES/);
  });
});
