import { afterEach, expect, it } from "bun:test";
import { aReference } from "@app/types/modules/library/testing";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Library } from "@/modules/library/components/library";
import { useHomeDraft } from "@/stores/home-draft";
import { type ApiAnswers, type ApiCall, installApi, success } from "../../helpers/api";
import { ORGANIZATION_A, profile, signedInCache } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const LINEAR = aReference("linear", { types: ["landing"], by: "Karri" });
const BANK = aReference("bank", { types: ["pricing"] });
const CAFE = aReference("cafe");
const ALL = [LINEAR, BANK, CAFE];

const asked = (call: ApiCall) => new URL(call.path, "http://api").searchParams;

afterEach(() => useHomeDraft.getState().reset());

function open(search = "", { canStart = true, ...more }: ApiAnswers & { canStart?: boolean } = {}) {
  window.history.replaceState(null, "", `/library${search}`);
  const calls = installApi({
    "GET /api/v1/library": (call) => {
      const said = { ...Object.fromEntries(asked(call)), ...call.params };
      const type = Reflect.get(said, "type");
      return {
        data: success(ALL.filter(({ types }) => !type || types.some((one) => one === type))),
      };
    },
    "GET /api/v1/library/{id}": () => ({
      data: success({
        ...LINEAR,
        for: ["tech"],
        type: "Inter Display",
        seen: "2026-12-06",
        recipe: "A dark page, one title.",
      }),
    }),
    "GET /api/v1/recent-boards": () => ({ data: success([]) }),
    ...more,
  });
  const result = renderWithProviders(<Library canStart={canStart} />, {
    queryClient: signedInCache(profile({ activeOrganizationId: ORGANIZATION_A })),
    pathname: "/library",
    search: search.slice(1),
  });
  return { calls, ...result };
}

const address = () => window.location.pathname + window.location.search;
const shown = () =>
  [...document.querySelectorAll<HTMLElement>(".whole:not([data-gone])")].map(
    ({ dataset }) => dataset.reference,
  );

it("LIB-20: a type pressed asks for it alone, and the address says so", async () => {
  open();
  await waitFor(() => expect(shown()).toEqual(["linear", "bank", "cafe"]));
  await userEvent.click(screen.getByRole("button", { name: t("common.references.types.pricing") }));
  expect(address()).toBe("/library?type=pricing");
  await waitFor(() => expect(shown()).toEqual(["bank"]));
  await userEvent.click(screen.getByRole("button", { name: t("library.all") }));
  expect(address()).toBe("/library");
  await waitFor(() => expect(shown()).toEqual(["linear", "bank", "cafe"]));
});

it("LIB-20: the words typed are asked once they settle, and kept in the address", async () => {
  open();
  await userEvent.type(screen.getByRole("searchbox"), "a calm bank");
  await waitFor(() => expect(address()).toBe("/library?q=a+calm+bank"));
});

it("LIB-22: one opened is named by the address, the arrows go on, and Escape comes back", async () => {
  open();
  await userEvent.click(await screen.findByRole("button", { name: LINEAR.title }));
  expect(address()).toBe("/library?open=linear");
  const dialog = await screen.findByRole("dialog", { name: "Linear" });
  expect(within(dialog).getByRole("link").getAttribute("href")).toBe(LINEAR.url);
  await within(dialog).findByText("A dark page, one title.");
  await userEvent.keyboard("{ArrowRight}");
  expect(address()).toBe("/library?open=bank");
  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(address()).toBe("/library");
});

it("LIB-22: a link opens it, even out of what the address asks", async () => {
  open("?type=pricing&open=linear");
  expect(await screen.findByRole("dialog", { name: "Linear" })).not.toBeNull();
});

it("LIB-25, STA-28: started from, it waits in the home's field; who may make nothing is not offered it", async () => {
  const { router, unmount } = open("?open=linear");
  const dialog = await screen.findByRole("dialog", { name: "Linear" });
  await userEvent.click(within(dialog).getByRole("button", { name: t("library.start") }));
  expect(router).toEqual([{ method: "push", href: "/dashboard" }]);
  expect(useHomeDraft.getState().references).toMatchObject([
    { kind: "library", picture: { id: "linear" } },
  ]);
  unmount();
  open("", { canStart: false });
  await waitFor(() => expect(shown()).toHaveLength(3));
  expect(screen.queryByRole("button", { name: t("library.start") })).toBeNull();
});

it("LIB-09: a server that ships no library says so", async () => {
  open("", { "GET /api/v1/library": () => ({ data: success([]) }) });
  expect(await screen.findByText(t("library.emptyTitle"))).not.toBeNull();
});
