import { LIMITS } from "@app/types";

/** Kept as digit strings so no part loses precision past `Number.MAX_SAFE_INTEGER`. */
export type AppVersion = readonly [string, string, string];

const GRAMMAR = /^(\d+)\.(\d+)\.(\d+)$/;

/** Refuses a prefix, a pre-release or a build part. */
export function parseAppVersion(text: string): AppVersion | null {
  if (text.length > LIMITS.appVersionLength) return null;
  const match = GRAMMAR.exec(text);
  if (!match) return null;
  const [, major = "", minor = "", patch = ""] = match;
  return [bare(major), bare(minor), bare(patch)];
}

function bare(digits: string): string {
  return digits.replace(/^0+(?=\d)/, "");
}

export function compareAppVersions(a: AppVersion, b: AppVersion): -1 | 0 | 1 {
  for (let index = 0; index < 3; index += 1) {
    const left = a[index] ?? "";
    const right = b[index] ?? "";
    if (left.length !== right.length) return left.length < right.length ? -1 : 1;
    if (left !== right) return left < right ? -1 : 1;
  }
  return 0;
}
