import { describe, expect, it } from "bun:test";
import { FRENCH_ADDRESSES, FRENCH_REDIRECTS } from "@/config/french-addresses";
import { routing } from "@/i18n/routing";
import { safeNextPath } from "@/lib/safe-next";

const ORIGIN = "https://app.example";

type Answer = { status: number; location: string } | null;

/** Asks Next.js in a separate process (`helpers/next-redirects.ts`). */
function answersTo(paths: string[]): Record<string, Answer> {
  const run = Bun.spawnSync(
    [
      process.execPath,
      "--conditions=react-server",
      `${import.meta.dir}/helpers/next-redirects.ts`,
      ...paths,
    ],
    { cwd: `${import.meta.dir}/..` },
  );
  if (run.exitCode !== 0) throw new Error(run.stderr.toString());
  return JSON.parse(run.stdout.toString());
}

/** Where a path leads, its query read as the page reads it. */
function reached(answer: Answer | undefined) {
  if (!answer) return null;
  const url = new URL(answer.location, ORIGIN);
  return {
    status: answer.status,
    origin: url.origin,
    pathname: url.pathname,
    query: [...url.searchParams],
  };
}

const PARAM = "3f9a4c1e-0000-4000-8000-0000000000aB";
const filled = (path: string) => path.replace(/\[\w+\]/g, PARAM);
/** No name twice: Next.js's testing router joins the two, its server does not (`e2e/french-links.spec.ts`). */
const QUERY = "screen=accueil&as=phone&tab=2&next=%2Fboards%2Fx%3Fpage%3D1&token=a-b_c";

describe("the French interface's addresses", () => {
  const cases = FRENCH_ADDRESSES.flatMap(([french, english]) => {
    const under = (path: string) => (path === "/" ? "/fr" : `/fr${path}`);
    const written = new Set([
      under(french),
      under(english),
      ...(french === english ? [] : [french]),
    ]);
    return [...written].map((path) => [filled(path), filled(english)] as const);
  });

  it("each lead to their English page for good, the parameter and the whole query kept", () => {
    const answers = answersTo(cases.map(([asked]) => `${asked}?${QUERY}`));
    for (const [asked, pathname] of cases)
      expect({ asked, ...reached(answers[`${asked}?${QUERY}`]) }).toEqual({
        asked,
        status: 308,
        origin: ORIGIN,
        pathname,
        query: [...new URLSearchParams(QUERY)],
      });
  });

  it("lead to a page the product still has", () => {
    const pages = Object.values(routing.pathnames).map((path) =>
      typeof path === "string" ? path : path.en,
    );
    const lost = FRENCH_ADDRESSES.filter(([, english]) => !(pages as string[]).includes(english));
    expect(lost).toEqual([]);
  });

  it("keep what a person holds: an invitation, a share, a prototype, an opinion, a connection asked", () => {
    const asked =
      "client_id=c&redirect_uri=http%3A%2F%2F127.0.0.1%3A5123%2Fback%3Fa%3D1&state=s%2B%3D";
    const held = {
      "/fr/invitations/abc": "/invitations/abc",
      "/fr/partage/tok": "/shared/tok",
      "/partage/tok/jouer?screen=x&as=y": "/shared/tok/play?screen=x&as=y",
      "/fr/p/tok?screen=x": "/p/tok?screen=x",
      "/avis/tok": "/opinion/tok",
      [`/fr/oauth/authorize?${asked}`]: `/oauth/authorize?${asked}`,
      [`/fr/desktop/authorize?${asked}`]: `/desktop/authorize?${asked}`,
      "/fr/notifications/unsubscribe?token=t.u": "/notifications/unsubscribe?token=t.u",
      "/fr/connexion?next=%2Ffr%2Ftableaux%2Fx": "/login?next=%2Ffr%2Ftableaux%2Fx",
      // What the installed desktop app writes: `/fr`, then the English path.
      "/fr/boards/x?page=p": "/boards/x?page=p",
      "/fr/onboarding": "/welcome",
    };
    const answers = answersTo(Object.keys(held));
    for (const [path, english] of Object.entries(held))
      expect({ path, ...reached(answers[path]) }).toEqual({
        path,
        ...(reached({ status: 308, location: english }) as object),
      });
    // A French `next` passes the sign-in's guard as it is, and redirects once followed.
    expect(safeNextPath("/fr/tableaux/x")).toBe("/fr/tableaux/x");
  });

  it("let a fixed page stand before the parameter that would take it", () => {
    const answers = answersTo(["/admin/annonces/nouvelle", "/fr/admin/notifications/new"]);
    expect(Object.values(answers).map((one) => reached(one)?.pathname)).toEqual([
      "/admin/notifications/new",
      "/admin/notifications/new",
    ]);
  });

  it("never lead out of the product", () => {
    for (const { destination } of FRENCH_REDIRECTS) {
      expect(destination).toStartWith("/");
      expect(new URL(destination, ORIGIN).origin).toBe(ORIGIN);
    }
    const hostile = [
      "/fr//evil.example",
      "/fr/%2F%2Fevil.example",
      "/fr/https://evil.example",
      "/fr/@evil.example",
      "/fr/partage/%2F%2Fevil.example",
      "/fr/partage/..%2F..%2F%2Fevil.example",
      "/fr/partage/%5C%5Cevil.example",
      "/tableaux/https%3A%2F%2Fevil.example",
      "/fr?next=https://evil.example",
    ];
    const answers = answersTo(hostile);
    for (const path of hostile)
      expect({ path, origin: reached(answers[path])?.origin ?? ORIGIN }).toEqual({
        path,
        origin: ORIGIN,
      });
  });

  it("take no page of the English interface, nor one that only begins alike", () => {
    const english = Object.values(routing.pathnames).map((path) =>
      filled(typeof path === "string" ? path : path.en),
    );
    const paths = [...english, "/french", "/fr/no-such-page", "/tableaux", "/api/v1/me"];
    expect(answersTo(paths)).toEqual(Object.fromEntries(paths.map((path) => [path, null])));
  });
});
