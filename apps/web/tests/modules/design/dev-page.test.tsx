import { expect, it } from "bun:test";
import type { PlayScreenDTO } from "@app/types/modules/boards/dto";
import type { DeliveryDTO, DesignCodeDTO } from "@app/types/modules/design/dto";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DevCode } from "@/modules/design/components/dev-code";
import { DevPage } from "@/modules/design/components/dev-page";
import { installApi, success } from "../../helpers/api";
import { ORGANIZATION_A, profile, signedInCache } from "../../helpers/fixtures";
import { asWritten, messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const BOARD = "00000000-0000-4000-8000-0000000000b1";
const PAGE = "00000000-0000-4000-8000-0000000000c1";
const HOME = "00000000-0000-4000-8000-0000000000d1";

const home: PlayScreenDTO = {
  id: HOME,
  title: "Accueil",
  path: "home.html",
  w: 390,
  h: 844,
  frameH: 844,
  url: "https://screens.test/home.html",
  imageUrl: null,
  clipUrl: null,
  version: 1,
};
/** What a screen says is shown as text: a tag of it never becomes one of this page's. */
const code: DesignCodeDTO = {
  react: '<Button>{"<img src=x onerror=alert(1)>"}</Button>\n',
  css: "@keyframes a{}",
  html: "<cb-bouton>&lt;img src=x onerror=alert(1)></cb-bouton><script>alert(1)</script>",
  components: [
    { path: "parts/bouton.html", name: "Button", code: { file: "ui/button.tsx", name: "Button" } },
    { path: "parts/pied.html", name: "Pied", code: null },
  ],
};

const sent: unknown[] = [];
const STATE = "a".repeat(64);
const never: DeliveryDTO = {
  last: null,
  state: STATE,
  screens: [
    {
      id: HOME,
      pageId: PAGE,
      title: "Accueil",
      path: "home.html",
      state: "new",
      deliveredAt: null,
      file: false,
      parts: [],
      moreParts: 0,
      tokens: [],
      moreTokens: 0,
      own: "b".repeat(64),
    },
  ],
  removed: [],
  tokens: [],
  moreTokens: 0,
  components: [],
  moreComponents: 0,
};

function render(
  props: Partial<Parameters<typeof DevPage>[0]> = {},
  screens = [home],
  delivery = never,
) {
  installApi({
    "GET /api/v1/boards/{id}/play": () => ({
      data: success({
        boardId: BOARD,
        pageId: PAGE,
        screens,
        prototype: { startId: null, links: [], broken: [], states: [] },
        flows: [],
      }),
    }),
    "GET /api/v1/boards/{id}/delivery": () => ({ data: success(delivery) }),
    "GET /api/v1/boards/{id}/delivery-changes": () => ({
      data: success({
        deliveredAt: "2026-12-18T10:00:00.000Z",
        changes: [{ line: 4, before: ["    <p>Un</p>"], after: ["    <p>Deux</p>"] }],
      }),
    }),
    "POST /api/v1/boards/{id}/deliveries": ({ body }) => {
      sent.push(body);
      return { error: { status: 412, code: "REVISION_CHANGED", message: "" } };
    },
    "GET /api/v1/boards/{id}/design-code": () => ({ data: success(code) }),
    "GET /api/v1/boards/{id}/design-tokens/files": () => ({
      data: success({ css: ":root{--a:1px}", tailwind: "@theme {}", json: "{}" }),
    }),
  });
  renderWithProviders(
    <DevPage
      board={{
        id: BOARD,
        name: "Boutique",
        pages: [{ id: PAGE, name: "Page 1" }],
        sections: [],
        canDeliver: true,
      }}
      pageId={PAGE}
      screenId={undefined}
      at={null}
      part={undefined}
      {...props}
    />,
    { queryClient: signedInCache(profile({ activeOrganizationId: ORGANIZATION_A })) },
  );
}

it("DSG-14: shows the first screen's code, its components with their file, and the tokens", async () => {
  render();
  const region = await screen.findByRole("region", { name: t("design.dev.shown.react") });
  expect(region.textContent).toBe(code.react);
  expect(document.querySelectorAll("pre img, pre script").length).toBe(0);
  expect(screen.getByRole("region", { name: t("design.dev.cssLabel") }).textContent).toBe(code.css);
  expect(screen.getByRole("link", { name: /Bouton/ }).textContent).toContain("ui/button.tsx");
  expect(screen.getByRole("link", { name: /Pied/ }).textContent).toContain(
    t("design.dev.notInRepository"),
  );

  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: t("design.dev.shown.html") }));
  const html = await screen.findByRole("region", { name: t("design.dev.shown.html") });
  expect(html.textContent).toBe(code.html);
  await user.click(screen.getByRole("button", { name: t("design.dev.shown.tokens") }));
  const theme = await screen.findByRole("region", { name: "theme.css" });
  expect(theme.textContent).toBe("@theme {}");
  await user.click(screen.getByRole("button", { name: t("design.dev.tokens.css") }));
  expect(screen.getByRole("region", { name: "variables.css" }).textContent).toBe(":root{--a:1px}");
});

it("DSG-14: one element says which screen it is of, and leads back to the whole", async () => {
  render({ screenId: HOME, at: 4 });
  const heading = await screen.findByRole("heading", {
    name: t("design.dev.element", { screen: "Accueil" }),
  });
  expect(heading.tagName).toBe("H2");
  expect(screen.getByRole("link", { name: t("design.dev.whole") }).getAttribute("href")).toEndWith(
    `?page=${PAGE}&screen=${HOME}`,
  );
});

it("DSG-17: says that the board has no screen", async () => {
  render({}, []);
  expect((await screen.findByText(t("design.dev.empty.title"))).textContent).toBe(
    t("design.dev.empty.title"),
  );
});

it("says a screen that left the page is gone", async () => {
  render({ screenId: BOARD });
  expect((await screen.findByText(t("design.dev.gone"))).textContent).toBe(t("design.dev.gone"));
});

it("DSG-18: says what changed since the delivery alone, its code before and after, tokens old and new", async () => {
  const [screenNew] = never.screens;
  if (!screenNew) throw new Error("no screen");
  render({}, [home], {
    ...never,
    last: { at: "2026-12-18T10:00:00.000Z", by: "Camille" },
    screens: [
      {
        ...screenNew,
        state: "changed",
        deliveredAt: "2026-12-18T10:00:00.000Z",
        file: true,
        parts: ["parts/nav.html"],
        moreParts: 4,
      },
      { ...screenNew, id: BOARD, title: "Panier", path: "panier.html", state: "same" },
    ],
    tokens: [{ name: "--rayon", theme: null, before: "10px", after: "13px", screens: [HOME] }],
    moreTokens: 3,
    components: [{ path: "parts/nav.html", state: "changed", screens: [HOME], moreScreens: 30 }],
    moreComponents: 7,
  });
  const since = await screen.findByRole("region", { name: t("design.dev.delivery.title") });
  await screen.findByText("<p>Un</p>");
  expect(since.textContent).toContain("Accueil");
  expect(since.textContent).toContain("Camille");
  expect(since.textContent).not.toContain("Panier");
  expect(since.querySelector("del")?.textContent).toContain("10px");
  expect(since.querySelector("ins")?.textContent).toContain("13px");
  expect(since.textContent).toContain(t("design.dev.delivery.moreTokens", { count: 3 }));
  expect(since.textContent).toContain(t("design.dev.delivery.causes.parts", { count: 5 }));
  expect(since.textContent).toContain(t("design.dev.delivery.seenIn", { count: 31 }));
  expect(since.textContent).toContain(t("design.dev.delivery.moreComponents", { count: 7 }));
  expect(since.textContent).toContain(t("design.dev.delivery.rest", { count: 1 }));
  expect(screen.getByText("<p>Deux</p>").closest("figure")?.textContent).toContain(
    t("design.dev.delivery.after"),
  );
});

it("DSG-18: goes back to the code once the changes looked at are delivered", async () => {
  render();
  const of = (changed: boolean) => (
    <DevCode boardId={BOARD} file="home.html" at={null} changed={changed} />
  );
  const { container, rerender } = renderWithProviders(of(true));
  const tab = (one: "changes" | "react") =>
    within(container).getByRole("button", { name: t(`design.dev.shown.${one}`) });
  const user = userEvent.setup();
  await user.click(tab("react"));
  await user.click(tab("changes"));
  expect(tab("changes").getAttribute("aria-pressed")).toBe("true");
  rerender(of(false));
  expect(tab("react").getAttribute("aria-pressed")).toBe("true");
});

it("HIS-08: marks the screen as it was read, and says when it was written since", async () => {
  render();
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: t("design.dev.delivery.mark") }));
  await user.click(
    await screen.findByRole("menuitem", {
      name: t("design.dev.delivery.screen", { name: "Accueil" }),
    }),
  );
  expect(
    (await screen.findByText(t("design.dev.delivery.errors.REVISION_CHANGED"), asWritten)).tagName
      .length,
  ).toBeGreaterThan(0);
  expect(sent).toEqual([{ screen: HOME, state: "b".repeat(64) }]);
});
