/**
 * The pattern of `hono/request-id`, which the API mounts. The log contract
 * publishes it, so a consumer that validates an id reads it rather than retype it.
 */
export const REQUEST_ID_MAX_LENGTH = 255;

export const REQUEST_ID_PATTERN = new RegExp(`^[A-Za-z0-9_=-]{1,${REQUEST_ID_MAX_LENGTH}}$`);

/** Otherwise a new id replaces it. */
export function isRequestId(value: string | null | undefined): value is string {
  return typeof value === "string" && REQUEST_ID_PATTERN.test(value);
}
