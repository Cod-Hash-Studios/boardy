import { describe, expect, it } from "bun:test";
import OpinionPage from "@/app/[locale]/(client)/opinion/[token]/page";
import { answerFetch } from "../../helpers/fetch";

const TOKEN = "t".repeat(43);
const NOT_THERE = "NEXT_HTTP_ERROR_FALLBACK;404";

/** What the page a client's link opens comes to: shown, or by the name of what stopped it. */
const opened = () =>
  OpinionPage({ params: Promise.resolve({ locale: "fr", token: TOKEN }) }).then(
    () => "shown",
    (error: Error & { digest?: string }) => error.digest ?? error.name,
  );
const refused = (status: number) => () =>
  answerFetch(async () => Response.json({ code: "ANY" }, { status }));

describe("PRP-19: the page a client's link opens", () => {
  it("is not there for a link that opens none, nor for what is no link's token", async () => {
    for (const status of [404, 400]) {
      refused(status)();
      expect(await opened()).toBe(NOT_THERE);
    }
  });

  it("never says so of a link that may still open: too many requests, or an API down", async () => {
    const unanswered = () =>
      answerFetch(async () => {
        throw new TypeError("fetch failed");
      });
    for (const answer of [refused(429), refused(503), unanswered]) {
      answer();
      expect(await opened()).toBe("ApiUnavailableError");
    }
  });
});
