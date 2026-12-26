import { afterEach, expect, it } from "bun:test";
import { type ApiErrorCode, ApiRequestError } from "@app/data/api-client";
import type { BoundsDTO } from "@app/types/modules/screens/dto";
import { HOUR } from "@app/utils/time";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FullWindow } from "@/modules/screens/components/full-window";
import { sayFull, useFullOrganization } from "@/stores/full-organization";
import { installApi, kept, success } from "../../helpers/api";
import { ORGANIZATION_A, ORGANIZATION_B, signedInCache } from "../../helpers/fixtures";
import { asWritten, messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const GB = 1024 ** 3;
const PHONE = "+41 00 000 00 00";
const FULL: BoundsDTO = {
  screens: 5000,
  bytes: 1.5 * GB,
  limitScreens: 5000,
  limitBytes: 5 * GB,
  unbounded: false,
  phone: PHONE,
};
const refused = (code: ApiErrorCode) => new ApiRequestError({ message: "", status: 403, code });

function show(bounds: BoundsDTO, { mayRead = true, ready = true } = {}) {
  const calls = installApi({
    "GET /api/v1/organization/bounds": () => ({ data: success(bounds) }),
  });
  useFullOrganization.setState({ ready });
  renderWithProviders(<FullWindow mayRead={mayRead} />, {
    queryClient: signedInCache(),
    shown: ORGANIZATION_A,
  });
  return calls;
}

const dialog = () => screen.findByRole("dialog", { name: t("screens.full.title") });

afterEach(() => {
  useFullOrganization.getState().reset();
  useFullOrganization.setState({ ready: false });
});

it("MEM-15: found full, it says what is held and whom to call, once a day", async () => {
  show(FULL);
  const said = within(await dialog());
  // The numbers in French, their thousands and units held by a no-break space.
  said.getByText(/^5\s000 sur 5\s000$/);
  said.getByText("1,5\u00a0Go sur 5\u00a0Go", asWritten);
  const call = said.getByRole("link", { name: t("screens.full.call", { phone: PHONE }) });
  expect(call.getAttribute("href")).toBe("tel:+41000000000");

  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  // Told today: found full again, it stays quiet, until the next day.
  act(() => useFullOrganization.getState().notice(ORGANIZATION_A));
  expect(useFullOrganization.getState().about).toBeNull();
  useFullOrganization.setState({ toldAt: { [ORGANIZATION_A]: Date.now() - 25 * HOUR } });
  act(() => useFullOrganization.getState().notice(ORGANIZATION_A));
  await dialog();
});

it("MEM-15: a write refused opens it each time, about the organization it went to", async () => {
  const calls = show({ ...FULL, screens: 12 });
  await waitFor(() => expect(kept(calls).length).toBe(1));
  expect(screen.queryByRole("dialog")).toBeNull();
  act(() => sayFull(refused("FORBIDDEN")));
  expect(useFullOrganization.getState().about).toBeNull();
  act(() => sayFull(refused("ORGANIZATION_BOUNDS_REACHED"), ORGANIZATION_B));
  await dialog();
  await waitFor(() => expect(calls.at(-1)?.organization).toBe(ORGANIZATION_B));
});

it("MEM-15: with no number it names no one to call", async () => {
  show({ ...FULL, phone: null });
  const said = within(await dialog());
  expect(said.queryByRole("link")).toBeNull();
  said.getByText(t("screens.full.host"), asWritten);
});

it("MEM-15: says nothing of an unbounded organization", async () => {
  const calls = show({ ...FULL, unbounded: true });
  await waitFor(() => expect(kept(calls).length).toBe(1));
  expect(useFullOrganization.getState().about).toBeNull();
});

it("MEM-15: opens nothing by itself before what was told is read", async () => {
  const calls = show(FULL, { ready: false });
  await waitFor(() => expect(kept(calls).length).toBe(1));
  expect(useFullOrganization.getState().about).toBeNull();
});

it("MEM-15: a guest, who may not read the bounds, asks for none even refused", () => {
  const calls = show(FULL, { mayRead: false });
  act(() => sayFull(refused("ORGANIZATION_BOUNDS_REACHED")));
  expect(calls).toEqual([]);
  expect(screen.queryByRole("dialog")).toBeNull();
});
