import { expect, it } from "bun:test";
import type { AgentLinkDTO } from "@app/types/modules/agents/dto";
import type { ThreadDTO } from "@app/types/modules/comments/dto";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BoardComments, type CommentsSurface } from "@/modules/comments/components/board-comments";
import { installApi, success } from "../../helpers/api";
import { ORGANIZATION_A, profile, signedInCache } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

/** A thread of the board and the agent it is given to (CMT-04, CMT-05, CMT-17). */

const t = messageOf();
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const thread = (over: Partial<ThreadDTO> = {}): ThreadDTO => ({
  id: id(1),
  boardId: id(2),
  screen: { id: id(3), title: "Home", pageId: id(4) },
  x: 0.5,
  y: 0.5,
  element: null,
  comments: [
    {
      id: id(5),
      author: { id: id(6), name: "Ana Ruiz", agent: null },
      body: "Too low",
      createdAt: "2026-12-28T00:00:00.000Z",
    },
  ],
  handedTo: null,
  handedByMe: false,
  handledAt: null,
  resolvedAt: null,
  createdAt: "2026-12-28T00:00:00.000Z",
  ...over,
});
const link = (over: Partial<AgentLinkDTO>): AgentLinkDTO => ({
  id: id(7),
  kind: "connector",
  name: "Cursor",
  capabilities: ["comment"],
  scope: [],
  whole: false,
  person: { id: id(6), name: "Ana Ruiz" },
  isOwn: true,
  lastUsedAt: null,
  createdAt: "2026-12-28T00:00:00.000Z",
  revision: 1,
  ...over,
});

async function opened(
  agent: CommentsSurface["agent"],
  { threads = [thread()], links = [] as AgentLinkDTO[] } = {},
) {
  installApi({
    "GET /api/v1/boards/{id}/threads": () => ({ data: success(threads) }),
    "GET /api/v1/agent-links": () => ({ data: success(links) }),
  });
  renderWithProviders(
    <BoardComments
      surface={{
        boardId: id(2),
        projectId: id(8),
        pageId: id(4),
        access: "edit",
        screens: [{ id: id(3), name: "Home", x: 0, y: 0, w: 1440, h: 900 }],
        onView: () => () => {},
        panel: false,
        setPanel: () => {},
        setCount: () => {},
        picking: false,
        setPicking: () => {},
        picked: null,
        clearPicked: () => {},
        openPage: () => {},
        show: () => {},
        agent,
      }}
    />,
    { queryClient: signedInCache(profile({ activeOrganizationId: ORGANIZATION_A })) },
  );
  await userEvent.click(await screen.findByRole("button", { name: /Ana Ruiz/ }));
}
const FIX = t("comments.board.agent.fix", { agent: "Claude Code" });
const ready = (over: Partial<NonNullable<CommentsSurface["agent"]>> = {}) => ({
  name: "Claude Code",
  mark: null,
  isBusy: false,
  ask: async () => true,
  ...over,
});

it("CMT-17: with an agent ready here, one press gives it the remark", async () => {
  const asked: string[] = [];
  await opened(
    ready({
      ask: async (one) => {
        asked.push(one.id);
        return true;
      },
    }),
  );
  await userEvent.click(await screen.findByRole("button", { name: FIX }));
  expect(asked).toEqual([id(1)]);
});

it("CMT-17: held by the agent at work, it says so; its answer last, it is asked nothing more", async () => {
  const handedTo = { id: id(7), name: "Claude Code in the browser" };
  await opened(ready({ isBusy: true }), { threads: [thread({ handedTo })] });
  expect(
    await screen.findByText(t("comments.board.agent.working", { agent: "Claude Code" })),
  ).not.toBeNull();
  expect(screen.queryByRole("button", { name: FIX })).toBeNull();
});

it("CMT-04: an agent linked on the whole account reaches this board too", async () => {
  await opened(null, { links: [link({ whole: true })] });
  await screen.findByRole("button", { name: t("comments.board.agent.hand") });
  expect(screen.queryByRole("link", { name: t("comments.board.agent.link") })).toBeNull();
});

it("CMT-05: with no agent that reaches this board, where to link one", async () => {
  await opened(null, {
    links: [link({ scope: [{ kind: "board", id: id(9), name: "Other", projectId: id(10) }] })],
  });
  await waitFor(() =>
    expect(screen.getByRole("link", { name: t("comments.board.agent.link") })).not.toBeNull(),
  );
});
