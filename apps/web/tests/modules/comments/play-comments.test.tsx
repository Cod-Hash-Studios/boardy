import { beforeEach, expect, it, spyOn } from "bun:test";
import type { ThreadDTO } from "@app/types/modules/comments/dto";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { versionDone } from "@/modules/boards/components/play-remarks";
import {
  openThen,
  PlayComments,
  type PlayedSurface,
} from "@/modules/comments/components/play-comments";
import { type ApiCall, installApi, success } from "../../helpers/api";
import { ORGANIZATION_A, profile, signedInCache } from "../../helpers/fixtures";
import { renderWithProviders } from "../../helpers/render";

const SCREEN = { id: "11111111-1111-4111-8111-111111111111", title: "Panier" };
const thread = (body: string, more: Partial<ThreadDTO> = {}): ThreadDTO => ({
  id: crypto.randomUUID(),
  boardId: "22222222-2222-4222-8222-222222222222",
  screen: { ...SCREEN, pageId: "33333333-3333-4333-8333-333333333333" },
  x: 0.5,
  y: 0.25,
  element: null,
  comments: [
    {
      id: crypto.randomUUID(),
      author: { id: null, name: "Camille", agent: null },
      body,
      createdAt: "2026-12-20T10:00:00.000Z",
    },
  ],
  handedTo: null,
  handedByMe: false,
  handledAt: null,
  resolvedAt: null,
  createdAt: "2026-12-20T10:00:00.000Z",
  ...more,
});

/** A phone in a wide window, its page twice as tall as it, seen from its middle. */
const surface = (more: Partial<PlayedSurface> = {}): PlayedSurface => ({
  boardId: "22222222-2222-4222-8222-222222222222",
  screen: SCREEN,
  room: { w: 1200, h: 800 },
  frame: { x: 500, y: 0, w: 200, h: 400 },
  page: { x: 0, y: 800, w: 400, h: 1600 },
  asOf: null,
  doneIn: () => null,
  scrollBy: () => {},
  onClose: () => {},
  ...more,
});

let open: ThreadDTO[] = [];
let resolved: ThreadDTO[] = [];
let calls: ApiCall[] = [];
beforeEach(() => {
  [open, resolved] = [[], []];
  calls = installApi({
    "GET /api/v1/boards/{id}/threads": ({ params }) => ({
      data: success(params?.state === "resolved" ? resolved : open),
    }),
    "POST /api/v1/screens/{id}/threads": () => ({ data: success(thread("Plus gros")) }),
  });
});
const show = (more: Partial<PlayedSurface> = {}) =>
  renderWithProviders(<PlayComments surface={surface(more)} />, {
    queryClient: signedInCache(profile({ activeOrganizationId: ORGANIZATION_A })),
  });

it("CMT-16: a press on the page writes a remark there, by its share of the whole page, scrolled or not", async () => {
  show();
  const page = screen.getByRole("button", { name: "Comment on Panier" });
  spyOn(page, "getBoundingClientRect").mockReturnValue(new DOMRect(500, 0, 200, 400));
  fireEvent.click(page, { clientX: 600, clientY: 200, detail: 1 });
  await userEvent.type(screen.getByRole("textbox"), "Plus gros");
  await userEvent.click(screen.getByRole("button", { name: "Comment" }));
  // Half across; 800 scrolled, then 400 of the page's own pixels, of 1600.
  const sent = () => calls.filter(({ method }) => method === "POST").map(({ body }) => body);
  await waitFor(() => expect(sent()).toEqual([{ x: 0.5, y: 0.75, body: "Plus gros" }]));
  await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
});

it("CMT-16: what stands out of the window is counted, and one press away", async () => {
  open = [thread("En haut"), thread("Ici", { y: 0.75 })];
  let by = 0;
  show({ scrollBy: (_, dy) => (by = dy) });
  await screen.findByText("Ici");
  expect(screen.queryByText("En haut")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "1 comment above" }));
  // Its middle is where the point comes: 400 down the page, 400 above what shows there.
  expect(by).toBe(-800);
});

it("PRO-29: a version of before shows what was open then, to be read alone", async () => {
  const at = { y: 0.75 };
  open = [thread("Ancien", at), thread("Récent", { ...at, createdAt: "2026-12-26T10:00:00.000Z" })];
  resolved = [
    thread("Réglé depuis", { ...at, resolvedAt: "2026-12-26T10:00:00.000Z" }),
    thread("Réglé avant", { ...at, resolvedAt: "2026-12-21T10:00:00.000Z" }),
  ];
  show({ asOf: "2026-12-24T00:00:00.000Z" });
  await screen.findByText("Ancien");
  await screen.findByText("Réglé depuis");
  expect(screen.queryByText("Récent")).toBeNull();
  expect(screen.queryByText("Réglé avant")).toBeNull();
  expect(screen.queryByRole("button", { name: "Comment on Panier" })).toBeNull();
  expect(openThen(open, "2026-12-01T00:00:00.000Z")).toEqual([]);
});

it("PRO-28: a remark resolved says the version its screen last changed in before, else that it is done", async () => {
  const versions = [
    { kind: "pass", changed: true, createdAt: "2026-12-27T10:00:00.000Z" },
    { kind: "pause", changed: false, createdAt: "2026-12-23T10:00:00.000Z" },
    { kind: "pass", changed: true, createdAt: "2026-12-22T10:00:00.000Z" },
    { kind: "pass", changed: true, createdAt: "2026-12-19T10:00:00.000Z" },
  ] as const;
  const said = { createdAt: "2026-12-20T10:00:00.000Z" };
  expect(versionDone(versions, { ...said, resolvedAt: "2026-12-24T10:00:00.000Z" })).toBe(2);
  expect(versionDone(versions, { ...said, resolvedAt: "2026-12-21T10:00:00.000Z" })).toBe(-1);
  expect(versionDone(versions, { ...said, resolvedAt: null })).toBe(-1);
  const named = versions.map((one, at) => (at === 1 ? { ...one, kind: "named" as const } : one));
  expect(versionDone(named, { ...said, resolvedAt: "2026-12-24T10:00:00.000Z" })).toBe(1);
  resolved = [thread("Date de livraison", { y: 0.75, resolvedAt: "2026-12-24T10:00:00.000Z" })];
  const { unmount } = show({ doneIn: () => ({ name: "Version 3", isNamed: true }) });
  await screen.findByText("Done in Version 3");
  unmount();
  show();
  await screen.findByText("Done");
});
