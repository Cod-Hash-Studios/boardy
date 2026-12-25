/**
 * A 5xx is `warn`, because `reportError()` already logs the fault at `error`
 * and it would count twice. A 429 is `warn` so a flood of refusals stands out.
 */
export function accessLevel(status: number): "info" | "warn" {
  return status >= 500 || status === 429 ? "warn" : "info";
}
