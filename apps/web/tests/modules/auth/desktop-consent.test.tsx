import { afterEach, expect, it } from "bun:test";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DesktopConsent } from "@/modules/auth/components/desktop-consent";
import { useDesktopApp } from "@/stores/desktop-app";
import { answerFetch } from "../../helpers/fetch";
import { profile, type SentRequest, sentRequest, signedInCache } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const request = { codeChallenge: "c".repeat(43), state: "s".repeat(43) };
const BACK = "com.codhash.boardy://signed-in?code=abc";

afterEach(() => useDesktopApp.getState().reset());

function consent(answer: () => Response) {
  const left: string[] = [];
  const sent: SentRequest[] = [];
  answerFetch(async (input, init) => {
    sent.push(sentRequest(input, init));
    return answer();
  });
  renderWithProviders(<DesktopConsent request={request} leave={(to) => left.push(to)} />, {
    queryClient: signedInCache(profile()),
  });
  return { left, sent };
}

const agree = () => userEvent.click(screen.getByRole("button", { name: t("auth.desktop.submit") }));

it("sends the app's request only once the person agrees, then leaves for the app", async () => {
  const { left, sent } = consent(() => Response.json({ redirectTo: BACK }));
  expect(sent).toEqual([]);
  await agree();
  await waitFor(() => expect(left).toEqual([BACK]));
  expect(sent.map(({ url }) => url.pathname)).toEqual(["/api/auth/desktop/authorize"]);
  expect(sent[0]?.body).toEqual(request);
  // This browser opens boards in the app from now on.
  expect(useDesktopApp.getState().opens).toBe(true);
  expect(screen.getByRole("heading", { name: t("auth.desktop.sent.title") })).not.toBeNull();
});

it("stays on the question when the server refuses", async () => {
  const { left } = consent(() =>
    Response.json({ code: "RATE_LIMITED", message: "Too many requests" }, { status: 429 }),
  );
  await agree();
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: t("auth.desktop.submit") }).getAttribute("aria-busy"),
    ).not.toBe("true"),
  );
  expect(left).toEqual([]);
  expect(useDesktopApp.getState().opens).toBeNull();
});

it("offers nothing to agree to for an address the app did not write", () => {
  renderWithProviders(<DesktopConsent request={null} />, {
    queryClient: signedInCache(profile()),
  });
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.getByText(t("auth.desktop.invalid.title"))).not.toBeNull();
});
