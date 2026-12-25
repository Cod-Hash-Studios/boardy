import { parse } from "yaml";
import { z } from "zod";

/**
 * A certificate's whole subject, as Windows prints it. By its common name alone, a firm of the same
 * name would do; and PowerShell prints no other letter alike on every machine.
 */
const SUBJECT = /^(?=.*\bCN=)(?=.*\bO=)[ -~]+$/;

/**
 * What a build says of its updates, in the file the packager writes for a signed one alone
 * (docs/desktop.md, "Updates").
 */
const feedSchema = z.object({
  url: z.url(),
  publisherName: z.string().regex(SUBJECT).array().min(1),
});

export type Release = "signed" | "unsigned";

/**
 * Whether a build may be replaced by the next: only one that can tell who signed it. macOS compares
 * the two signatures by itself; on Windows the updater needs the publisher's name.
 */
export function releaseOf(feed: string | null, platform: NodeJS.Platform): Release {
  if (feed === null) return "unsigned";
  const { data } = feedSchema.partial().safeParse(parse(feed));
  if (!data?.url) return "unsigned";
  return platform === "darwin" || data.publisherName ? "signed" : "unsigned";
}
