import { expect, it } from "bun:test";
import type { UserProfileDTO } from "@app/types/modules/users/dto";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AccountEmailForm } from "@/modules/account/components/account-email-form";
import { answerFetch } from "../../helpers/fetch";
import { TEST_LOCALE } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();

const user: UserProfileDTO = {
  id: "0b0c8f8e-3a9d-4c1e-9f2a-6d1e2b3c4d5e",
  name: "Olive",
  email: "olive@example.test",
  image: null,
  emailVerified: true,
  role: "user",
  locale: TEST_LOCALE,
  activeOrganizationId: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  revision: 1,
};

function answerChangeEmail() {
  const requests: { url: string; body: unknown }[] = [];
  answerFetch(async (input, init) => {
    requests.push({ url: String(input), body: JSON.parse(String(init?.body ?? "null")) });
    return Response.json({ status: true });
  });
  return requests;
}

it("keeps showing the current address once a change is requested", async () => {
  const requests = answerChangeEmail();
  renderWithProviders(<AccountEmailForm user={user} />);

  const field = screen.getByLabelText(t("account.email")) as HTMLInputElement;
  await userEvent.clear(field);
  await userEvent.type(field, "renamed@example.test");
  await userEvent.click(screen.getByRole("button", { name: t("account.changeEmail") }));

  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests[0]?.url).toEndWith("/api/auth/change-email");
  expect(requests[0]?.body).toMatchObject({ newEmail: "renamed@example.test" });
  // Nothing changes until the emailed link is followed.
  await waitFor(() => expect(field.value).toBe("olive@example.test"));
});
