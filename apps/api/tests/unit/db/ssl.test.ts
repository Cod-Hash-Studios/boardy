import { describe, expect, it } from "bun:test";
import type { PeerCertificate } from "node:tls";
import { isLocalDatabase, resolveSsl } from "../../../src/db/ssl";

const LOCAL = "postgresql://postgres:postgres@localhost:5432/app";
const REMOTE = "postgresql://user:pass@db.provider.internal:5432/app";
const CA = "-----BEGIN CERTIFICATE-----";

describe("isLocalDatabase", () => {
  it("recognises the loopback interface, as a URL writes its hosts", () => {
    expect(isLocalDatabase(LOCAL)).toBe(true);
    expect(isLocalDatabase("postgresql://u:p@127.0.0.1/app")).toBe(true);
    expect(isLocalDatabase("postgresql://u:p@[::1]:5432/app")).toBe(true);
    expect(isLocalDatabase(REMOTE)).toBe(false);
  });

  it("reads a service on a network as remote, whatever its name", () => {
    // A production database named `postgres` or `db` is reached over a private network,
    // where a cleartext default would expose it.
    for (const host of ["postgres", "db", "host.docker.internal"])
      expect(isLocalDatabase(`postgresql://u:p@${host}:5432/app`)).toBe(false);
  });

  it("treats an unparsable URL as remote", () => {
    expect(isLocalDatabase("not a url")).toBe(false);
  });
});

/** Node's `tls.connect` options, which both drivers take, so every pool reads one value. */
describe("resolveSsl", () => {
  it("disables TLS for local databases by default", () => {
    expect(resolveSsl({ DATABASE_URL: LOCAL })).toBe(false);
  });

  it("verifies certificates for remote databases by default", () => {
    expect(resolveSsl({ DATABASE_URL: REMOTE })).toEqual({ rejectUnauthorized: true });
  });

  it("honours an explicit mode over the host heuristic", () => {
    expect(resolveSsl({ DATABASE_URL: LOCAL, DATABASE_SSL: "require" })).toEqual({
      rejectUnauthorized: false,
    });
    expect(resolveSsl({ DATABASE_URL: REMOTE, DATABASE_SSL: "disable" })).toBe(false);
  });

  it("verifies the chain, with the provider CA when given", () => {
    expect(
      resolveSsl({ DATABASE_URL: REMOTE, DATABASE_SSL: "verify-full", DATABASE_CA_CERT: CA }),
    ).toEqual({
      rejectUnauthorized: true,
      ca: CA,
    });
  });

  it("reads a CA held on one line, its line breaks escaped, as the PEM it is", () => {
    // A platform that keeps one line a variable cuts a PEM at
    // its first line break: the certificate is given with `\n` written out.
    const pem = "-----BEGIN CERTIFICATE-----\nMIIB\nAAAA\n-----END CERTIFICATE-----\n";
    const held = pem.replaceAll("\n", "\\n");
    expect(held).not.toContain("\n");
    expect(
      resolveSsl({ DATABASE_URL: REMOTE, DATABASE_SSL: "verify-full", DATABASE_CA_CERT: held }),
    ).toEqual({ rejectUnauthorized: true, ca: pem });
  });

  it("checks the certificate against the server name given, not the host in the URL", () => {
    // The server's certificate names `app-pg`; the URL names an address.
    expect(
      resolveSsl({
        DATABASE_URL: "postgresql://user:pass@10.0.0.20:5432/app",
        DATABASE_CA_CERT: CA,
        DATABASE_TLS_SERVER_NAME: "app-pg",
      }),
    ).toMatchObject({ rejectUnauthorized: true, ca: CA, servername: "app-pg" });
  });

  it("checks the certificate against that name for a client that dials the URL's host as the name", () => {
    // pg, under pg-boss, overwrites `servername` with the URL's host before the handshake
    // (`pg/lib/connection.js`). postgres.js keeps it.
    const ssl = resolveSsl({
      DATABASE_URL: "postgresql://user:pass@app-pg-lab-1:5432/app",
      DATABASE_TLS_SERVER_NAME: "app-pg",
    });
    if (ssl === false || !ssl.checkServerIdentity) throw new Error("no identity check");
    const certificate = (name: string) =>
      ({ subject: { CN: name }, subjectaltname: `DNS:${name}` }) as unknown as PeerCertificate;
    expect(ssl.checkServerIdentity("app-pg-lab-1", certificate("app-pg"))).toBeUndefined();
    expect(ssl.checkServerIdentity("app-pg", certificate("app-pg-lab-1"))).toBeInstanceOf(Error);
  });

  it("refuses a server name on a connection that verifies nothing", () => {
    for (const mode of ["disable", "require"] as const) {
      expect(() =>
        resolveSsl({
          DATABASE_URL: REMOTE,
          DATABASE_SSL: mode,
          DATABASE_TLS_SERVER_NAME: "app-pg",
        }),
      ).toThrow("DATABASE_TLS_SERVER_NAME");
    }
  });
});
