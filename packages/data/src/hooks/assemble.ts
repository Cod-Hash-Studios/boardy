import type { AuditSubject } from "@app/types";
import type { StaleKeys, StaleShare } from "./stale-share";

type Unnamed<P> = Exclude<AuditSubject, { [M in keyof P]: keyof P[M] }[keyof P]>;

/** A share adds to a subject, never replaces another's. A subject no module names does not compile. */
export function staleBySubject<const P extends Record<string, StaleShare>>(
  shares: P,
  ..._refused: [Unnamed<P>] extends [never]
    ? []
    : [`no module names what a change of ${Unnamed<P> & string} leaves stale`]
): Record<AuditSubject, StaleKeys> {
  const bySubject = new Map<string, StaleKeys[]>();
  for (const share of Object.values(shares))
    for (const [subject, keys] of Object.entries(share))
      if (keys) bySubject.set(subject, [...(bySubject.get(subject) ?? []), keys]);
  return Object.fromEntries(
    [...bySubject].map(([subject, all]) => [
      subject,
      (...change: Parameters<StaleKeys>) => all.flatMap((keys) => keys(...change)),
    ]),
  ) as Record<AuditSubject, StaleKeys>;
}
