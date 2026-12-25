import { expect } from "bun:test";
import {
  type ApiError,
  type ApiResponse,
  type CursorPageResponse,
  type ErrorCode,
  STATUS_OF,
} from "@app/types";

/**
 * Use `typeof` rather than `expect.any(Number)` here: nested in
 * `toMatchObject`, Bun's matcher mutates the received object.
 */

/** The envelope is `{ data }` alone, with no `status` or `message`. */
export function expectSuccess<T>(json: unknown): asserts json is ApiResponse<T> {
  expect(typeof json === "object" && json !== null && "data" in json).toBe(true);
  expect(json).not.toHaveProperty("status");
  expect(json).not.toHaveProperty("message");
}

/** A refusal: a Problem Details body below 500 whose `status` matches the code (`STATUS_OF`). */
export function expectFail(json: unknown, code?: ErrorCode): asserts json is ApiError {
  expectProblem(json, code);
  expect((json as ApiError).status).toBeLessThan(500);
}

function expectProblem(json: unknown, code?: ErrorCode): asserts json is ApiError {
  expect(json).toMatchObject({ type: "about:blank" });
  const problem = json as ApiError;
  expect(typeof problem.title).toBe("string");
  expect(typeof problem.detail).toBe("string");
  if (problem.instance !== undefined) expect(problem.instance).toMatch(/^urn:uuid:/);
  if (code !== undefined) {
    expect(problem.code).toBe(code);
    const own = STATUS_OF[code];
    if (own !== null) expect(problem.status).toBe(own);
  }
}

/** A fault: a Problem Details body at 500 or above, which tells the client its code only. */
export function expectError(json: unknown, code?: ErrorCode): asserts json is ApiError {
  expectProblem(json, code);
  expect((json as ApiError).status).toBeGreaterThanOrEqual(500);
}

export function expectCursorPage<T>(json: unknown): asserts json is CursorPageResponse<T> {
  expectSuccess<T[]>(json);
  // Callers read `json.data.map(…)` on the strength of this narrowing; without
  // this line a mapper returning `{ data: rows[0] }` passes every check below.
  expect(Array.isArray((json as CursorPageResponse<T>).data)).toBe(true);
  const { page } = json as CursorPageResponse<T>;
  expect(typeof page?.limit).toBe("number");
  expect(page?.nextCursor === null || typeof page?.nextCursor === "string").toBe(true);
}
