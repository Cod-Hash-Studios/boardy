import { afterEach, expect, it, setSystemTime } from "bun:test";
import { LIMITS } from "@app/types";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { forgetVisit } from "@/lib/analytics/door";
import { AuthForm } from "@/modules/auth/components/auth-form";
import { type ApiCall, installApi } from "../../helpers/api";
import { answerFetch } from "../../helpers/fetch";
import { type SentRequest, sentRequest } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();

afterEach(() => {
  setSystemTime();
});

async function reachCodeStage() {
  await userEvent.type(screen.getByLabelText(t("auth.emailLabel")), "person@example.test");
  await userEvent.click(screen.getByRole("button", { name: t("auth.sendCode") }));
  return screen.findByLabelText(t("auth.codeLabel"));
}

const WHOLE = "1".repeat(LIMITS.signInCodeDigits);

function answerSignIn(signIn: () => Response): SentRequest[] {
  const signIns: SentRequest[] = [];
  answerFetch(async (input, init) => {
    const request = sentRequest(input, init);
    if (!request.url.pathname.endsWith("/sign-in/email-otp"))
      return Response.json({ success: true });
    signIns.push(request);
    return signIn();
  });
  return signIns;
}

const refusedCode = () =>
  Response.json({ code: "INVALID_OTP", message: "Invalid OTP" }, { status: 400 });
const rateLimited = () =>
  Response.json({ code: "TOO_MANY_REQUESTS", message: "Too many requests" }, { status: 429 });
const signedIn = () => Response.json({ token: "t", user: { id: "u" } });

it("says a wrong code on the code field, empties it and puts the cursor back", async () => {
  const signIns = answerSignIn(refusedCode);
  renderWithProviders(<AuthForm providers={[]} next={null} />);
  const code = (await reachCodeStage()) as HTMLInputElement;

  await userEvent.type(code, WHOLE);

  await waitFor(() => expect(code.getAttribute("aria-invalid")).toBe("true"));
  const described = (code.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent);
  expect(described).toContain(t("auth.errors.invalidOtp"));
  expect(code.value).toBe("");
  expect(document.activeElement).toBe(code);
  // The focus never moved, so nothing read the error and the status region must say it.
  await waitFor(() =>
    expect(screen.getByRole("status").textContent).toBe(t("auth.errors.invalidOtp")),
  );

  await userEvent.type(code, WHOLE);
  await waitFor(() => expect(signIns).toHaveLength(2));
});

it("sends the code once as its last digit is typed, and not before", async () => {
  const signIns = answerSignIn(signedIn);
  const loaded: string[] = [];
  renderWithProviders(<AuthForm providers={[]} next={null} load={(path) => loaded.push(path)} />);
  const code = await reachCodeStage();

  await userEvent.type(code, WHOLE.slice(0, -1));
  expect(signIns).toHaveLength(0);
  await userEvent.type(code, WHOLE.slice(-1));

  await waitFor(() => expect(loaded).toEqual(["/dashboard"]));
  expect(signIns.map((request) => request.body)).toEqual([
    { email: "person@example.test", otp: WHOLE },
  ]);
});

it("sends a pasted code once, with no press", async () => {
  const signIns = answerSignIn(signedIn);
  const loaded: string[] = [];
  renderWithProviders(<AuthForm providers={[]} next={null} load={(path) => loaded.push(path)} />);
  const code = await reachCodeStage();

  await userEvent.click(code);
  await userEvent.paste(WHOLE);

  await waitFor(() => expect(loaded).toHaveLength(1));
  expect(signIns).toHaveLength(1);
});

it("sends a code pasted with a space or a dash as its digits alone", async () => {
  for (const pasted of [
    `${WHOLE.slice(0, 3)} ${WHOLE.slice(3)}`,
    `${WHOLE.slice(0, 3)}-${WHOLE.slice(3)}`,
  ]) {
    const signIns = answerSignIn(signedIn);
    const loaded: string[] = [];
    const { unmount } = renderWithProviders(
      <AuthForm providers={[]} next={null} load={(path) => loaded.push(path)} />,
    );
    const code = await reachCodeStage();

    await userEvent.click(code);
    await userEvent.paste(pasted);

    await waitFor(() => expect(loaded).toHaveLength(1));
    expect(signIns.map((request) => request.body)).toEqual([
      { email: "person@example.test", otp: WHOLE },
    ]);
    unmount();
  }
});

it("sends nothing for fewer digits than a code holds", async () => {
  const signIns = answerSignIn(signedIn);
  renderWithProviders(<AuthForm providers={[]} next={null} />);
  const code = await reachCodeStage();

  await userEvent.type(code, WHOLE.slice(0, -1));
  await userEvent.click(screen.getByRole("button", { name: t("auth.verifyCode") }));

  await waitFor(() => expect(code.getAttribute("aria-invalid")).toBe("true"));
  expect(signIns).toHaveLength(0);
});

it("does not send again a code a refusal left in place, until Sign in is pressed", async () => {
  const signIns = answerSignIn(rateLimited);
  renderWithProviders(<AuthForm providers={[]} next={null} />);
  const code = (await reachCodeStage()) as HTMLInputElement;

  await userEvent.type(code, WHOLE);
  expect(await screen.findByText(t("auth.errors.rateLimited"))).not.toBeNull();
  expect(code.value).toBe(WHOLE);
  await userEvent.type(code, "1");
  expect(code.value).toBe(WHOLE);
  expect(signIns).toHaveLength(1);

  await userEvent.click(screen.getByRole("button", { name: t("auth.verifyCode") }));
  await waitFor(() => expect(signIns).toHaveLength(2));
});

it("reads the code step's hint with the code field", async () => {
  answerFetch(async () => Response.json({ success: true }));
  renderWithProviders(<AuthForm providers={[]} next={null} />);
  const code = await reachCodeStage();

  const described = (code.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent);
  expect(described).toContain(
    t("auth.codeHint", {
      email: "person@example.test",
      digits: LIMITS.signInCodeDigits,
      minutes: LIMITS.signInCodeMinutes,
    }),
  );
});

it("puts the cursor back in the email field when the address is to be changed", async () => {
  answerFetch(async () => Response.json({ success: true }));
  renderWithProviders(<AuthForm providers={[]} next={null} />);
  await reachCodeStage();

  await userEvent.click(screen.getByRole("button", { name: t("auth.changeEmail") }));

  // The focused button is gone, so without a target the focus would fall to <body>.
  const email = (await screen.findByLabelText(t("auth.emailLabel"))) as HTMLInputElement;
  await waitFor(() => expect(document.activeElement).toBe(email));
  expect(email.value).toBe("person@example.test");
});

it("sends one code however fast Resend is clicked twice", async () => {
  const sent: SentRequest[] = [];
  let answerResend: (response: Response) => void = () => {};
  answerFetch((input, init) => {
    sent.push(sentRequest(input, init));
    // The resent code is held in flight.
    return sent.length === 1
      ? Promise.resolve(Response.json({ success: true }))
      : new Promise((resolve) => {
          answerResend = resolve;
        });
  });
  renderWithProviders(<AuthForm providers={[]} next={null} />);
  await reachCodeStage();

  // The countdown reads the clock on its next tick.
  setSystemTime(new Date(Date.now() + 31_000));
  const resend = await screen.findByRole("button", { name: t("auth.resend") });
  await userEvent.dblClick(resend);

  const codes = sent.filter((request) => request.url.pathname.endsWith("/send-verification-otp"));
  expect(codes).toHaveLength(2);
  expect(resend.getAttribute("aria-disabled")).toBe("true");
  await act(async () => answerResend(Response.json({ success: true })));
});

it("does not send a code made whole again while the first is in flight", async () => {
  let answerSignIn: (response: Response) => void = () => {};
  const signIns: SentRequest[] = [];
  answerFetch((input, init) => {
    const request = sentRequest(input, init);
    if (!request.url.pathname.endsWith("/sign-in/email-otp")) {
      return Promise.resolve(Response.json({ success: true }));
    }
    signIns.push(request);
    return new Promise((resolve) => {
      answerSignIn = resolve;
    });
  });
  renderWithProviders(<AuthForm providers={[]} next={null} />);
  const code = await reachCodeStage();

  await userEvent.type(code, WHOLE);
  await waitFor(() => expect(signIns).toHaveLength(1));
  await userEvent.type(code, "{Backspace}1");

  expect(signIns).toHaveLength(1);
  await act(async () => answerSignIn(rateLimited()));
});

it("counts the sign-up started once a page load, when a code is first asked for", async () => {
  forgetVisit();
  const events: ApiCall[] = [];
  installApi({
    "POST /api/v1/stats/events": (call) => {
      events.push(call);
      return { data: null };
    },
  });
  answerFetch(async () => Response.json({ success: true }));
  renderWithProviders(<AuthForm providers={[]} next={null} />);
  await reachCodeStage();
  await waitFor(() => expect(events).toHaveLength(1));
  expect(events[0]?.body).toMatchObject({
    platform: "web",
    name: "sign_up_started",
    pattern: "/login",
  });

  await userEvent.click(screen.getByRole("button", { name: t("auth.changeEmail") }));
  await userEvent.click(await screen.findByRole("button", { name: t("auth.sendCode") }));
  await screen.findByLabelText(t("auth.codeLabel"));
  expect(events).toHaveLength(1);
});

it("keeps the send active from the start, and a click on a partial address says what is missing", async () => {
  const sent: unknown[] = [];
  answerFetch(async (request) => {
    sent.push(request);
    return Response.json({ success: true });
  });
  renderWithProviders(<AuthForm providers={[]} next={null} />);
  const send = screen.getByRole("button", { name: t("auth.sendCode") });
  const email = screen.getByLabelText(t("auth.emailLabel"));
  expect(send.getAttribute("aria-disabled")).toBeNull();

  await userEvent.type(email, "person@");
  await userEvent.click(send);
  await waitFor(() => expect(email.getAttribute("aria-invalid")).toBe("true"));
  expect(sent).toHaveLength(0);
});

it("covers the screen with the start-up screen once signed in, while the app loads", async () => {
  answerSignIn(signedIn);
  const loaded: string[] = [];
  renderWithProviders(<AuthForm providers={[]} next={null} load={(path) => loaded.push(path)} />);
  await userEvent.type(await reachCodeStage(), WHOLE);
  await waitFor(() => expect(loaded).toHaveLength(1));
  expect(screen.getByRole("status").textContent).toContain(t("auth.starting"));
  expect(
    document.querySelector("[data-slot=startup-screen] [data-slot=loading-track]"),
  ).not.toBeNull();
});
