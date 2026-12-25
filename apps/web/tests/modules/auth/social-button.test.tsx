import { expect, it } from "bun:test";
import { aConfig } from "@app/types/modules/auth/testing";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AuthForm } from "@/modules/auth/components/auth-form";
import { SocialButton } from "@/modules/auth/components/social-button";
import { offeredProviders } from "@/modules/auth/social-providers";
import { answerFetch } from "../../helpers/fetch";
import { type SentRequest, sentRequest } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const LABELS = [t("auth.withGoogle"), t("auth.withApple"), t("auth.withGitHub")];
const off = aConfig().auth;

function shown(): string[] {
  return LABELS.filter((label) => screen.queryByRole("button", { name: label }) !== null);
}

it("shows each provider's button only while the API has its flag on, above the « or »", () => {
  for (const [flags, expected] of [
    [{}, []],
    [{ google: true }, [t("auth.withGoogle")]],
    // The phone's Apple sheet and Google's token alone open nothing on the web.
    [{ apple: true, googleIdToken: true }, []],
    [{ appleWeb: true }, [t("auth.withApple")]],
    [{ github: true }, [t("auth.withGitHub")]],
    [{ google: true, appleWeb: true, github: true }, LABELS],
  ] as const) {
    const config = aConfig({ auth: { ...off, ...flags } });
    const { unmount } = renderWithProviders(
      <AuthForm providers={offeredProviders(config)} next={null} />,
    );
    expect({ flags, shown: shown() }).toEqual({ flags, shown: [...expected] });
    expect({ flags, or: screen.queryByText(t("auth.or")) !== null }).toEqual({
      flags,
      or: expected.length > 0,
    });
    unmount();
  }
  expect(offeredProviders(null)).toEqual([]);
});

it("starts each provider's own redirect", async () => {
  const sent: SentRequest[] = [];
  answerFetch(async (input, init) => {
    sent.push(sentRequest(input, init));
    return Response.json({ url: "https://provider.example/authorize", redirect: false });
  });
  renderWithProviders(<AuthForm providers={["google", "apple", "github"]} next={null} />);
  for (const label of LABELS) await userEvent.click(screen.getByRole("button", { name: label }));
  await waitFor(() => expect(sent).toHaveLength(3));
  expect(sent.map((request) => (request.body as { provider: string }).provider)).toEqual([
    "google",
    "apple",
    "github",
  ]);
});

it("gives the button back and says why when the sign-in request gets no answer", async () => {
  // What a browser's fetch does when the connection fails.
  answerFetch(() => Promise.reject(new TypeError("Failed to fetch")));
  renderWithProviders(
    <SocialButton
      provider="apple"
      label={t("auth.withApple")}
      errorLabel={t("auth.errors.oauth")}
      next={null}
    />,
  );

  const button = screen.getByRole("button", { name: t("auth.withApple") });
  await userEvent.click(button);

  expect(await screen.findByText(t("auth.errors.oauth"))).toBeTruthy();
  await waitFor(() => expect(button.getAttribute("aria-disabled")).toBeNull());
});
