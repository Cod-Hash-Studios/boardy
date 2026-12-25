import { describe, expect, it } from "bun:test";
import { readAdminStatsParams } from "../src/modules/stats/queries";
import {
  adminUsersFilters,
  adminUsersRequest,
  readAdminUsersParams,
} from "../src/modules/users/queries";
import { firstParam, pageParam } from "../src/params";

describe("reading a view from the URL", () => {
  it("takes the first value of a repeated parameter, as the browser does", () => {
    expect(firstParam(["2", "3"])).toBe("2");
    expect(firstParam("2")).toBe("2");
    expect(firstParam(null)).toBeNull();
    expect(firstParam(undefined)).toBeNull();
  });

  it("accepts a positive integer page, clamped, and nothing else", () => {
    expect(pageParam("3")).toBe(3);
    expect(pageParam("9999", 1000)).toBe(1000);
    for (const junk of ["0", "-1", "1.5", "abc", "", null]) expect(pageParam(junk)).toBeUndefined();
  });

  it("reads the admin search and page the same on both sides", () => {
    expect(readAdminUsersParams({ search: ["  ann ", "bob"], page: "2" })).toEqual({
      search: "ann",
      page: 2,
    });
    expect(readAdminUsersParams({ search: "   ", page: "zero" })).toEqual({});
  });

  it("reads the admin order from a whitelist, the default left out of the key", () => {
    expect(readAdminUsersParams({ sort: "name" })).toEqual({ sort: "name" });
    expect(readAdminUsersParams({ sort: ["-name", "email"] })).toEqual({ sort: "-name" });
    for (const junk of ["-createdAt", "password", "-", "", null])
      expect(readAdminUsersParams({ sort: junk })).toEqual({});
    expect(adminUsersRequest(adminUsersFilters({ sort: "name" }))).toMatchObject({
      sortBy: "name",
      sortDirection: "asc",
    });
    expect(adminUsersRequest(adminUsersFilters())).toMatchObject({
      sortBy: "createdAt",
      sortDirection: "desc",
    });
  });
});

describe("readAdminStatsParams", () => {
  it("names no window when the address names none, so the API answers its own default", () => {
    expect(readAdminStatsParams({})).toBeNull();
    expect(readAdminStatsParams({ from: "2026-11-01" })).toBeNull();
  });

  it("reads the window the address names, the first of a repeated parameter", () => {
    expect(readAdminStatsParams({ from: ["2026-11-01", "2026-01-01"], to: "2026-11-07" })).toEqual({
      from: "2026-11-01",
      to: "2026-11-07",
    });
  });
});
