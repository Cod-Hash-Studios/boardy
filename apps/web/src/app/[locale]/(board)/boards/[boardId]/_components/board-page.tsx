"use client";

import { may } from "@app/utils/permissions";
import { Sparkle } from "lucide-react";
import { useRouter } from "@/i18n/navigation";
import { loadable } from "@/lib/loadable";
import { useBridge } from "@/lib/local-agents";
import { AgentMark } from "@/modules/agents/components/agent-mark";
import { BoardEditor } from "@/modules/boards/components/board-editor";
import { useActiveOrganization, useMyRole } from "@/modules/organizations/hooks";
import { ProjectLogo } from "@/modules/projects/components/project-logo";

/** `access`' share sheet, loaded as it first opens; offline, absent until the network is back. */
const ShareDialog = loadable(() =>
  import("@/modules/access/components/share-dialog").then((m) => m.ShareDialog),
);

/** The board's public link, a row of its share sheet (BRD-41), loaded with the sheet. */
const PublicLink = loadable(() =>
  import("@/modules/boards/components/public-link").then((m) => m.PublicLink),
);

/** The board's published prototypes, under it (BRD-70). */
const Publications = loadable(() =>
  import("@/modules/boards/components/publications").then((m) => m.Publications),
);

/** `comments`' layer over the board: its pins, its threads and their list (CMT-01 to CMT-10). */
const BoardComments = loadable(() =>
  import("@/modules/comments/components/board-comments").then((m) => m.BoardComments),
);

/** The same over the prototype played beside the board (CMT-16). */
const PlayComments = loadable(() =>
  import("@/modules/comments/components/play-comments").then((m) => m.PlayComments),
);

/** `proposals`' layer: the letters over each screen, and their panel (PRP-16). */
const BoardProposals = loadable(() =>
  import("@/modules/proposals/components/board-proposals").then((m) => m.BoardProposals),
);

/** `design`'s: the board's components and tokens in its left panel, one component at its right (DSG-10, DSG-12, DSG-23). */
const ComponentsTab = loadable(() =>
  import("@/modules/design/components/components-tab").then((m) => m.ComponentsTab),
);
const KitOffer = loadable(() =>
  import("@/modules/design/components/kit-offer").then((m) => m.KitOffer),
);
const TokensTab = loadable(() =>
  import("@/modules/design/components/tokens-tab").then((m) => m.TokensTab),
);
const ComponentSheet = loadable(() =>
  import("@/modules/design/components/component-sheet").then((m) => m.ComponentSheet),
);
const ComponentSettings = loadable(() =>
  import("@/modules/design/components/component-settings").then((m) => m.ComponentSettings),
);

/** The frame a proposal's page shows in, the player's own. */
/** Asked for by the few who plug their agent in here. */
const PlugAgent = loadable(() =>
  import("@/modules/hosted/components/plug-agent").then((m) => m.PlugAgent),
);
const PlayFrame = loadable(() =>
  import("@/modules/boards/components/play-frame").then((m) => m.PlayFrame),
);

const MARKS = { claude: <AgentMark name="claude" />, openai: <AgentMark name="openai" /> };

/** Its maker's mark names no feature of ours: ours stands for the agent we host. */
const HOSTED_MARKS = { ...MARKS, claude: <Sparkle className="fill-current" /> };

/** The share sheet and the left panel's tabs, loaded once the board is drawn. */
const SOON = [ShareDialog, PublicLink, Publications, ComponentsTab, TokensTab];

/**
 * The board, with `access`' share sheet (SHR-02): the board, and beside it its whole project for who
 * may share the project too.
 */
export function BoardPage({
  project,
  ...props
}: {
  boardId: string;
  pageId: string | undefined;
  screenId: string | undefined;
  invite: string | undefined;
  project: { id: string; name: string } | null;
}) {
  const organization = useActiveOrganization();
  const role = useMyRole();
  // A member's menu names the organization over its boards; a guest's, and a role still loading, none.
  const named = role && role !== "guest" ? organization.data?.name : undefined;
  const isHosted = useBridge()?.hosted !== undefined;
  const router = useRouter();
  const { boardId } = props;
  const params = { boardId };
  return (
    <BoardEditor
      {...props}
      project={project}
      soon={SOON}
      agentMarks={isHosted ? HOSTED_MARKS : MARKS}
      plug={<PlugAgent />}
      organization={named ? { name: named } : null}
      logo={(each) => <ProjectLogo logo={each.logo} name={each.name} className="size-6" />}
      layer={(surface) => <BoardComments surface={surface} />}
      remarks={(surface) => <PlayComments surface={surface} />}
      proposals={(surface) => (
        <BoardProposals
          surface={surface}
          mayShare={surface.access === "edit" && role !== undefined && may("share", role)}
          // Seen, never used: a link of its page opens nothing.
          frame={(page, style) => <PlayFrame screen={page} style={style} />}
        />
      )}
      design={{
        components: ({ canEdit, open, onOpen, ...start }) => (
          <ComponentsTab
            boardId={boardId}
            drawn
            chosen={open ?? undefined}
            start={canEdit ? start : undefined}
            onChoose={onOpen}
          />
        ),
        component: ({ name, leave, ...sheet }) => (
          <ComponentSheet
            key={name}
            boardId={boardId}
            name={name}
            {...sheet}
            onPage={() =>
              leave(() =>
                router.push({ pathname: "/boards/[boardId]/components", params, query: { name } }),
              )
            }
          />
        ),
        kit: (place) => <KitOffer boardId={boardId} {...place} beside />,
        settings: ({ name, keep, onOpen, otherwise, ...use }) => (
          <ComponentSettings
            key={`${use.at} ${name}`}
            boardId={boardId}
            name={name}
            use={use}
            keep={keep}
            onOpen={onOpen}
            otherwise={otherwise}
          />
        ),
        tokens: ({ leave, ...tab }) => (
          <TokensTab
            boardId={boardId}
            {...tab}
            onSurvey={() =>
              leave(() => router.push({ pathname: "/boards/[boardId]/survey", params }))
            }
          />
        ),
        code: ({ at, ...query }) =>
          router.push({
            pathname: "/boards/[boardId]/dev",
            params,
            query: { ...query, ...(at === undefined ? {} : { at: String(at) }) },
          }),
      }}
      // SHR-07: a guest never shares, whatever their access on the board.
      share={
        role === "guest"
          ? null
          : ({ open, onOpenChange, board, invite }) => (
              <ShareDialog
                open={open}
                onOpenChange={onOpenChange}
                invite={invite}
                target={{ kind: "board", id: board.id, name: board.name }}
                project={
                  project ? { kind: "project", id: project.id, name: project.name } : undefined
                }
                mine={board.myAccess}
                canInvite={board.myAccess === "edit" && may("share", role)}
                organizationName={organization.data?.name ?? ""}
                boardExtra={
                  board.myAccess === "edit" && may("share", role) ? (
                    <>
                      <PublicLink boardId={board.id} />
                      <Publications boardId={board.id} page={board.page} />
                    </>
                  ) : null
                }
              />
            )
      }
    />
  );
}
