/** A value still to be written: `[Publisher's legal name]`. Any field may be one until `ships` is true. */
export type Placeholder = `[${string}]`;

/** An address a person can write to. */
export type Email = `${string}@${string}.${string}`;

/**
 * ISO 3166-1 alpha-2 codes, closed so that `UK`, `EU` or `de` do not compile.
 * A country added here needs its name under `legal.countries` in every locale.
 */
export const COUNTRIES = [
  "AT",
  "BE",
  "CA",
  "CH",
  "DE",
  "DK",
  "ES",
  "FI",
  "FR",
  "GB",
  "IE",
  "IT",
  "LU",
  "NL",
  "NO",
  "PL",
  "PT",
  "SE",
  "US",
] as const;

export type Country = (typeof COUNTRIES)[number];

export const PURPOSES = [
  "hosting",
  "errors",
  "analytics",
  "email",
  "ai",
  "storage",
  "sign-in",
  "push",
] as const;

export type Purpose = (typeof PURPOSES)[number];

/** One key per `apps/api/src/integrations/` directory. */
export const INTEGRATIONS = [
  "sentry",
  "posthog",
  "resend",
  "object-storage",
  "ai-assemblyai",
  "ai-openai-compatible",
  "google",
  "apple",
  "github",
  "fcm",
] as const;

/**
 * The integrations plus vendors with no integration directory.
 * Apple and GitHub supply a name and address at sign-in (decision 0021, GDPR art. 14(2)(f)).
 * Expo serves the native app's updates and sees each phone's address.
 */
export const PROCESSORS = [...INTEGRATIONS, "expo"] as const;

export type ProcessorKey = (typeof PROCESSORS)[number];

/** Written out rather than left out, for a vendor the product does not use. */
export const NOT_USED = "not used";

export interface Processor {
  name: string;
  purpose: Purpose;
  /** Where the data it receives is held. */
  countries: readonly [Country | Placeholder, ...(Country | Placeholder)[]];
  /** How long it keeps what it receives, as its dashboard is set: the least the product needs. */
  retentionDays: number | Placeholder;
}

export interface LegalFacts {
  /** `true` once the product is in production: set by the owner. */
  ships: boolean;
  publisher: {
    name: string;
    /** `<legal form> au capital de <amount> €`. */
    legalForm: string;
    address: string;
    /** A SIREN, a SIRET, an RCS number or a Swiss UID (`CHE-<nnn>.<nnn>.<nnn>`). */
    registration: string;
    vat: string;
    /** The publication director (LCEN art. 6). */
    director: string;
    /** Where a person writes about their data or a lost account. */
    email: Email | Placeholder;
  };
  host: {
    name: string;
    address: string;
    country: Country | Placeholder;
  };
  processors: Record<ProcessorKey, Processor | typeof NOT_USED | Placeholder>;
  /** What the platform keeps, read in its documentation or dashboard. The code's own are `LIMITS`. */
  retention: {
    /** The log store, whose request lines carry a person's and an organization's ids. */
    logsDays: number | Placeholder;
    /** The database's backups, which hold a deleted account until they expire. */
    backupsDays: number | Placeholder;
  };
}

/** `T` with no `Placeholder` left in it. */
export type Written<T> = T extends Placeholder
  ? never
  : T extends string | number | boolean
    ? T
    : { readonly [K in keyof T]: Written<T[K]> };

/**
 * The facts as written. Once `ships` is true, a value left in brackets fails to compile at its
 * field.
 */
export function legalFacts<const T extends LegalFacts>(
  facts: T & (T["ships"] extends true ? Written<T> : unknown),
): T {
  return facts;
}

/** Plain text. */
export interface TermsSection {
  heading: string;
  paragraphs: readonly [string, ...string[]];
}

export type Terms = readonly [TermsSection, ...TermsSection[]];
