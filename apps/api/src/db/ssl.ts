import { checkServerIdentity, type PeerCertificate } from "node:tls";

export type DatabaseSslMode = "disable" | "require" | "verify-full";

/** The TLS settings every pool reads, from the API's `env` or `process.env`. */
export interface DatabaseTlsEnv {
  DATABASE_URL: string;
  DATABASE_SSL?: DatabaseSslMode;
  DATABASE_CA_CERT?: string;
  DATABASE_TLS_SERVER_NAME?: string;
}

/** Node's `tls.connect` options, or `false` for plain TCP. A `servername` here replaces the URL's host. */
export type ResolvedSsl =
  | false
  | {
      rejectUnauthorized: boolean;
      ca?: string;
      servername?: string;
      checkServerIdentity?: (host: string, cert: PeerCertificate) => Error | undefined;
    };

/**
 * Loopback hosts as a URL's `hostname` writes them, the only ones reached in
 * clear by default. A private-network host named `postgres` or `db` may be production's.
 */
export const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function isLocalDatabase(url: string): boolean {
  try {
    return LOOPBACK_HOSTS.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

/**
 * TLS options for the pool, the migrator and drizzle-kit alike.
 *
 *   disable      → plain TCP (local Docker).
 *   require      → TLS, certificate NOT verified. Opt-in only, for
 *                  self-signed certificates on a private network.
 *   verify-full  → TLS with chain and hostname checks.
 *
 * Defaults to `disable` on loopback, `verify-full` elsewhere. A server name
 * without `verify-full` is refused, since nothing would check it.
 */
export function resolveSsl(env: DatabaseTlsEnv): ResolvedSsl {
  const mode = env.DATABASE_SSL ?? (isLocalDatabase(env.DATABASE_URL) ? "disable" : "verify-full");
  if (mode !== "verify-full" && env.DATABASE_TLS_SERVER_NAME) {
    throw new Error(`DATABASE_TLS_SERVER_NAME needs DATABASE_SSL=verify-full, not ${mode}`);
  }
  if (mode === "disable") return false;
  if (mode === "require") return { rejectUnauthorized: false };
  return {
    rejectUnauthorized: true,
    ...(env.DATABASE_CA_CERT ? { ca: pemOf(env.DATABASE_CA_CERT) } : {}),
    ...(env.DATABASE_TLS_SERVER_NAME ? serverNamed(env.DATABASE_TLS_SERVER_NAME) : {}),
  };
}

/**
 * A PEM as a variable holds it. A platform that keeps one line a variable cuts it at its first
 * line break, so it may be given with `\n` written out: read back as the line breaks they stand for.
 */
const pemOf = (held: string) => held.replace(/\\n/g, "\n");

/**
 * Checks the certificate against `name` whatever host was dialled. pg, under
 * pg-boss, overwrites `servername` with the URL's host, so it alone checks nothing.
 */
function serverNamed(name: string) {
  return {
    servername: name,
    checkServerIdentity: (_host: string, cert: PeerCertificate) => checkServerIdentity(name, cert),
  };
}
