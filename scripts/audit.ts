#!/usr/bin/env bun
/**
 * The dependency audit needs the network, so an unchanged tree can turn red the day an advisory is published.
 * An advisory is ignored only from `IGNORED`, each with its debt,
 * `@DEBT(<task>, YYYY-MM-DD): <what>` (`tests/debt.ts`), and why it cannot
 * reach the product.
 */

import { spawnInherit } from "@app/tooling/lib";

export interface IgnoredAdvisory {
  id: string;
  package: string;
  /** `@DEBT(<task>, YYYY-MM-DD): <what>` (`tests/debt.ts`): the task that removes it and the day it is looked at again by. */
  debt: string;
  why: string;
}

export const IGNORED: readonly IgnoredAdvisory[] = [
  {
    id: "GHSA-vfj7-8cjw-p6xm",
    package: "braces",
    debt: "@DEBT(https://github.com/advisories/GHSA-vfj7-8cjw-p6xm, 2026-12-31): drop the ignore once a release of braces fixes it",
    why: "no release of braces fixes it, and only the shadcn command-line tool reaches it, never the product",
  },
  {
    id: "GHSA-fc5q-39xc-vjpf",
    package: "picomatch",
    debt: "@DEBT(https://github.com/advisories/GHSA-fc5q-39xc-vjpf, 2026-12-31): drop the ignore once a release of picomatch fixes it",
    why: "no release of picomatch fixes it (<= 4.0.7, none patched); it is reached through the shadcn command-line tool and next-intl's @parcel/watcher, which watch files at development and build time with the configuration's patterns, never a pattern a person sends",
  },
];

export function auditCommand(list: readonly IgnoredAdvisory[] = IGNORED): string[] {
  return ["bun", "audit", "--audit-level=high", ...list.map(({ id }) => `--ignore=${id}`)];
}

if (import.meta.main) process.exit(await spawnInherit(auditCommand()));
