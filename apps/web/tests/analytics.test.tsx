import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { CONSENT_COOKIE, CONSENT_VERSION } from "@app/types";
import { consentCookieValue } from "@app/utils/consent";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AnalyticsConsent } from "@/components/analytics-consent";
import { AnalyticsIdentity } from "@/components/analytics-identity";
import {
  ANALYTICS_RELAY_PATH,
  currentConsent,
  forgetVisit,
  group,
  identify,
  setPage,
  stopAnalytics,
  trackPageView,
} from "@/lib/analytics/door";
import { clearClientState, signOut } from "@/lib/auth/client";
import { type ApiCall, installApi } from "./helpers/api";
import { answerFetch } from "./helpers/fetch";
import { ORGANIZATION_A, ORGANIZATION_B, profile, signedInCache } from "./helpers/fixtures";
import { asWritten, messageOf, renderWithProviders } from "./helpers/render";

const t = messageOf();
const KEY = "phc_test_project_key";

interface Sent {
  url: string;
  body: string;
}

/** The relay is answered as PostHog answers an event. */
function network(): Sent[] {
  const sent: Sent[] = [];
  answerFetch(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    sent.push({ url, body: init?.body ? String(init.body) : "" });
    if (url.includes(ANALYTICS_RELAY_PATH)) return Response.json({ status: 1 });
    return Response.json({ success: true });
  });
  return sent;
}

function vendorStorage(): string[] {
  const cookies = document.cookie
    .split(";")
    .map((pair) => pair.split("=")[0]?.trim() ?? "")
    .filter((name) => name !== "" && name !== CONSENT_COOKIE);
  return [...cookies, ...Object.keys(localStorage), ...Object.keys(sessionStorage)];
}

function forgetEverything() {
  stopAnalytics();
  forgetVisit();
  for (const pair of document.cookie.split(";")) {
    const name = pair.split("=")[0]?.trim();
    // biome-ignore lint/suspicious/noDocumentCookie: the test empties the document's cookies between tests.
    if (name) document.cookie = `${name}=; Path=/; Max-Age=0`;
  }
  localStorage.clear();
  sessionStorage.clear();
}

function events(sent: Sent[]): { event: string; properties: Record<string, unknown> }[] {
  return sent
    .filter((request) => new URL(request.url).pathname === `${ANALYTICS_RELAY_PATH}/e`)
    .flatMap((request) => {
      const body = JSON.parse(request.body) as {
        batch: { event: string; properties: Record<string, unknown> }[];
      };
      return body.batch;
    });
}

function views(sent: Sent[]) {
  return events(sent).filter(({ event }) => event === "$pageview");
}

beforeEach(() => {
  forgetEverything();
  setPage({ origin: window.location.origin, pattern: "/" });
});
afterEach(forgetEverything);

describe("before consent", () => {
  it("sends nothing and keeps nothing of the vendor's, whatever the door is asked", async () => {
    const sent = network();
    renderWithProviders(<AnalyticsConsent analyticsKey={KEY} />);
    expect(await screen.findByText(t("common.consent.title"), asWritten)).not.toBeNull();

    identify(profile().id);
    group(ORGANIZATION_A);
    trackPageView();

    expect(sent).toEqual([]);
    expect(vendorStorage()).toEqual([]);
  });

  it("asks nothing, and shows nothing, while no analytics key was built in", () => {
    const sent = network();
    const { container } = renderWithProviders(<AnalyticsConsent analyticsKey={undefined} />);
    expect(container.textContent).toBe("");
    expect(sent).toEqual([]);
  });

  it("refused, keeps the choice in its cookie and sends nothing", async () => {
    const sent = network();
    renderWithProviders(<AnalyticsConsent analyticsKey={KEY} />);
    await userEvent.click(await screen.findByRole("button", { name: t("common.consent.refuse") }));

    expect(screen.queryByText(t("common.consent.title"), asWritten)).toBeNull();
    expect(document.cookie).toContain(`${CONSENT_COOKIE}=denied.`);
    trackPageView();
    expect(sent).toEqual([]);
    expect(vendorStorage()).toEqual([]);
  });
});

describe("once consented", () => {
  it("sends the page's view through our relay, by the route's pattern, and the person by their id alone", async () => {
    const sent = network();
    renderWithProviders(<AnalyticsConsent analyticsKey={KEY} />);
    await userEvent.click(await screen.findByRole("button", { name: t("common.consent.accept") }));

    await waitFor(() => expect(events(sent).map(({ event }) => event)).toContain("$pageview"));
    expect(
      sent.every((request) => new URL(request.url).pathname.startsWith(ANALYTICS_RELAY_PATH)),
    ).toBe(true);
    const [view] = events(sent);
    expect(view?.properties.token).toBe(KEY);
    expect(String(view?.properties.$current_url)).not.toContain("?");

    identify(profile().id);
    trackPageView();
    await waitFor(() => expect(views(sent)[1]?.properties.distinct_id).toBe(profile().id));
    const sentText = JSON.stringify(events(sent));
    expect(sentText).not.toContain(profile().email);
    expect(sentText).not.toContain(profile().name);
  });

  it("sends nothing of the address but the route's pattern: no query, no campaign's free text, no referrer's path", async () => {
    const sent = network();
    window.history.replaceState(
      null,
      "",
      "/en/invoices/invoice-qzx7?email=jane.doe%40example.com&utm_source=mail&utm_term=jane.doe&utm_content=Jane&secret=tok123&_kx=KLAVIYOPERSON&mc_cid=MAILCHIMPID&msclkid=MSCLICKID&gbraid=GBRAIDID&ttclid=TTCLID",
    );
    Object.defineProperty(document, "referrer", {
      value: "https://mail.example.com/inbox/jane.doe/msg/42?x=1",
      configurable: true,
    });
    setPage({ origin: window.location.origin, pattern: "/[unknown]" });
    renderWithProviders(<AnalyticsConsent analyticsKey={KEY} />);
    await userEvent.click(await screen.findByRole("button", { name: t("common.consent.accept") }));
    await waitFor(() => expect(views(sent).length).toBeGreaterThan(0));

    const bodies = sent.map(({ body }) => decodeURIComponent(body)).join("\n");
    for (const leaked of [
      "jane.doe",
      "Jane",
      "tok123",
      "secret",
      "KLAVIYOPERSON",
      "MAILCHIMPID",
      "MSCLICKID",
      "GBRAIDID",
      "TTCLID",
      // Not a hex word: four hex digits met one of the vendor's random ids by chance.
      "invoice-qzx7",
      "inbox",
      "msg/42",
    ])
      expect({ leaked, found: bodies.includes(leaked) }).toEqual({ leaked, found: false });
    const [view] = views(sent);
    expect(view?.properties.utm_source).toBe("mail");
    expect(view?.properties.referrer_host).toBe("mail.example.com");
  });

  it("keeps a campaign's value only when it is a plain token, whatever the SDK copies of it", async () => {
    const sent = network();
    window.history.replaceState(null, "", "/en?utm_source=jane.doe%40example.com&utm_medium=email");
    setPage({ origin: window.location.origin, pattern: "/" });
    renderWithProviders(<AnalyticsConsent analyticsKey={KEY} />);
    await userEvent.click(await screen.findByRole("button", { name: t("common.consent.accept") }));
    await waitFor(() => expect(views(sent).length).toBeGreaterThan(0));

    const bodies = sent.map(({ body }) => decodeURIComponent(body)).join("\n");
    expect(bodies).not.toContain("jane.doe");
    const [view] = views(sent);
    expect(view?.properties.utm_source).toBeUndefined();
    expect(view?.properties.utm_medium).toBe("email");
  });

  it("forgets the person on a sign-out, so the next event names someone else", async () => {
    const sent = network();
    renderWithProviders(<AnalyticsConsent analyticsKey={KEY} />);
    await userEvent.click(await screen.findByRole("button", { name: t("common.consent.accept") }));
    // A call before the SDK loads is dropped by design.
    await waitFor(() => expect(events(sent).map(({ event }) => event)).toContain("$pageview"));
    identify(profile().id);
    trackPageView();
    await waitFor(() => expect(views(sent)[1]?.properties.distinct_id).toBe(profile().id));

    await signOut(signedInCache());
    trackPageView();

    await waitFor(() => expect(views(sent)).toHaveLength(3));
    expect(views(sent)[2]?.properties.distinct_id).not.toBe(profile().id);
  });

  it("forgets the person on an expired session, which clears the client's state", async () => {
    const sent = network();
    renderWithProviders(<AnalyticsConsent analyticsKey={KEY} />);
    await userEvent.click(await screen.findByRole("button", { name: t("common.consent.accept") }));
    // A call before the SDK loads is dropped by design.
    await waitFor(() => expect(events(sent).map(({ event }) => event)).toContain("$pageview"));
    identify(profile().id);
    trackPageView();
    await waitFor(() => expect(views(sent)[1]?.properties.distinct_id).toBe(profile().id));

    // What `ProtectedZone` runs once the session is confirmed gone.
    await clearClientState(signedInCache());
    trackPageView();

    await waitFor(() => expect(views(sent)).toHaveLength(3));
    expect(views(sent)[2]?.properties.distinct_id).not.toBe(profile().id);
  });

  it("refused from the footer once accepted, stops sending and wipes what the vendor kept", async () => {
    const sent = network();
    renderWithProviders(<AnalyticsConsent analyticsKey={KEY} />);
    await userEvent.click(await screen.findByRole("button", { name: t("common.consent.accept") }));
    await waitFor(() => expect(events(sent).length).toBeGreaterThan(0));

    await userEvent.click(screen.getByRole("button", { name: t("common.consent.settings") }));
    await userEvent.click(await screen.findByRole("button", { name: t("common.consent.refuse") }));
    const before = sent.length;
    trackPageView();

    expect(sent.length).toBe(before);
    expect(vendorStorage()).toEqual([]);
    expect(document.cookie).toContain(`${CONSENT_COOKIE}=denied.`);
  });
});

/** Returns the addresses asked, to wait on. */
function sessionAnswers(body: unknown): string[] {
  const asked: string[] = [];
  answerFetch(async (input) => {
    asked.push(input instanceof Request ? input.url : String(input));
    return Response.json(body);
  });
  return asked;
}

describe("the statistics' view", () => {
  it("sends each page's view to the API by its pattern and its landing's campaign, before any choice", async () => {
    window.history.replaceState(null, "", "/fr?utm_source=News&utm_campaign=autumn&email=a@b.c");
    Object.defineProperty(document, "referrer", {
      value: "https://news.example.org/a/jane.doe?x=1",
      configurable: true,
    });
    const calls: ApiCall[] = [];
    installApi({
      "POST /api/v1/stats/views": (call) => {
        calls.push(call);
        return { data: null };
      },
    });
    renderWithProviders(<AnalyticsConsent analyticsKey={undefined} />);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.body).toEqual({
      platform: "web",
      pattern: "/",
      entry: "/",
      referrer: "news.example.org",
      utmSource: "News",
      utmCampaign: "autumn",
    });
  });

  it("sends none once the visitor refused", async () => {
    // biome-ignore lint/suspicious/noDocumentCookie: the refusal the banner writes, set as it sets it.
    document.cookie = `${CONSENT_COOKIE}=${consentCookieValue({ choice: "denied", version: CONSENT_VERSION, decidedAt: Date.now() })}; Path=/`;
    const calls: ApiCall[] = [];
    installApi({
      "POST /api/v1/stats/views": (call) => {
        calls.push(call);
        return { data: null };
      },
    });
    renderWithProviders(<AnalyticsConsent analyticsKey={KEY} />);
    expect(
      await screen.findByRole("button", { name: t("common.consent.settings") }),
    ).not.toBeNull();
    expect(calls).toEqual([]);
  });

  function countedViews(): ApiCall[] {
    const calls: ApiCall[] = [];
    installApi({
      "POST /api/v1/stats/views": (call) => {
        calls.push(call);
        return { data: null };
      },
    });
    return calls;
  }

  it("counts the landing's view again once the visitor accepts", async () => {
    const calls = countedViews();
    answerFetch(async () => Response.json({ status: 1 }));
    renderWithProviders(<AnalyticsConsent analyticsKey={KEY} />);
    await waitFor(() => expect(calls).toHaveLength(1));
    await userEvent.click(await screen.findByRole("button", { name: t("common.consent.accept") }));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]?.body).toMatchObject({ platform: "web", pattern: "/", entry: "/" });
  });

  it("counts no view of a platform admin's", async () => {
    const calls = countedViews();
    const asked = sessionAnswers({ session: {}, user: {} });
    renderWithProviders(
      <>
        <AnalyticsIdentity />
        <AnalyticsConsent analyticsKey={undefined} />
      </>,
      { queryClient: signedInCache(profile({ role: "admin" })) },
    );
    await waitFor(() => expect(asked.join()).toContain("get-session"));
    expect(calls).toEqual([]);
  });

  it("counts no view once the session is an operator's acting as the person", async () => {
    const calls = countedViews();
    const asked = sessionAnswers({
      session: { impersonatedBy: ORGANIZATION_B },
      user: { id: profile().id },
    });
    const { rerender } = renderWithProviders(<AnalyticsIdentity />, {
      queryClient: signedInCache(),
    });
    await waitFor(() => expect(asked.join()).toContain("get-session"));
    rerender(<AnalyticsConsent analyticsKey={undefined} />);
    expect(calls).toEqual([]);
  });

  it("counts the landing's view once however often the visitor accepts again", async () => {
    const calls = countedViews();
    answerFetch(async () => Response.json({ status: 1 }));
    renderWithProviders(<AnalyticsConsent analyticsKey={KEY} />);
    await userEvent.click(await screen.findByRole("button", { name: t("common.consent.accept") }));
    await waitFor(() => expect(calls).toHaveLength(2));
    await userEvent.click(screen.getByRole("button", { name: t("common.consent.settings") }));
    await userEvent.click(await screen.findByRole("button", { name: t("common.consent.accept") }));
    expect(screen.queryByText(t("common.consent.title"), asWritten)).toBeNull();
    await waitFor(() => expect(currentConsent()?.choice).toBe("granted"));
    expect(calls).toHaveLength(2);
  });

  it("holds a page load's first view until the session answers, and drops it for an impersonation", async () => {
    const calls = countedViews();
    let answer: (response: Response) => void = () => undefined;
    const asked: string[] = [];
    answerFetch((input) => {
      asked.push(input instanceof Request ? input.url : String(input));
      return new Promise<Response>((resolve) => {
        answer = resolve;
      });
    });
    renderWithProviders(
      <>
        <AnalyticsIdentity />
        <AnalyticsConsent analyticsKey={undefined} />
      </>,
      { queryClient: signedInCache() },
    );
    await waitFor(() => expect(asked.join()).toContain("get-session"));
    answer(
      Response.json({ session: { impersonatedBy: ORGANIZATION_B }, user: { id: profile().id } }),
    );
    await waitFor(() => expect(asked).toHaveLength(1));
    expect(calls).toEqual([]);
  });

  it("sends a page load's held view once the session answers for the person themselves", async () => {
    const calls = countedViews();
    let answer: (response: Response) => void = () => undefined;
    const asked: string[] = [];
    answerFetch((input) => {
      asked.push(input instanceof Request ? input.url : String(input));
      return new Promise<Response>((resolve) => {
        answer = resolve;
      });
    });
    renderWithProviders(
      <>
        <AnalyticsIdentity />
        <AnalyticsConsent analyticsKey={undefined} />
      </>,
      { queryClient: signedInCache() },
    );
    await waitFor(() => expect(asked.join()).toContain("get-session"));
    expect(calls).toEqual([]);
    answer(Response.json({ session: { impersonatedBy: null }, user: { id: profile().id } }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.body).toMatchObject({ platform: "web", pattern: "/", entry: "/" });
  });

  it("leaves the page as it is when the API is down", async () => {
    const calls: ApiCall[] = [];
    installApi({
      "POST /api/v1/stats/views": (call) => {
        calls.push(call);
        return { error: { message: "unreachable", code: "NETWORK_ERROR" } };
      },
    });
    renderWithProviders(<AnalyticsConsent analyticsKey={KEY} />);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(await screen.findByText(t("common.consent.title"), asWritten)).not.toBeNull();
  });
});
