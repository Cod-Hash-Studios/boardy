import "server-only";
import { boardQuery } from "@app/data/modules/boards/queries";
import { projectQuery } from "@app/data/modules/projects/queries";
import { isUuid } from "@app/types";
import type { BoardDTO } from "@app/types/modules/boards/dto";
import type { ProjectDTO } from "@app/types/modules/projects/dto";
import type { DehydratedState } from "@tanstack/react-query";
import { cache } from "react";
import { prefetchInPlace } from "@/lib/api/prefetch";
import { readByLink } from "@/lib/api/server";

export interface ServerBoard {
  state: DehydratedState;
  board: BoardDTO | null;
  /** Null when it could not be read: the board opens without its name. */
  project: ProjectDTO | null;
}

/**
 * A board and its project for the board's page, read once per request (its title and its render
 * share it), in the organization it is in, whichever the session holds. A board the person may not
 * open is the page's 404, as one that does not exist.
 */
export const getServerBoard = cache(
  async (boardId: string, pageId: string | undefined): Promise<ServerBoard> => {
    const found: Pick<ServerBoard, "board" | "project"> = { board: null, project: null };
    const { state } = await prefetchInPlace(
      { kind: "board", id: boardId },
      async (queryClient, options, organizationId) => {
        const page = pageId && isUuid(pageId) ? pageId : undefined;
        found.board = await queryClient.fetchQuery(
          boardQuery(organizationId, boardId, page, options),
        );
        found.project = await queryClient
          .fetchQuery(projectQuery(organizationId, found.board.projectId, options))
          .catch(() => null);
      },
    );
    return { state, ...found };
  },
);

/** The board a public link opens, or none (BRD-41). Read once per request, by its title and its render. */
export const getPublicBoard = cache(
  async (token: string, page: string | undefined) =>
    (await readByLink("GET /api/v1/public/board", page ? { token, page } : { token }))?.data ??
    null,
);

/** The prototype an address publishes, or none (BRD-71). Read once per request, by its title and its render. */
export const getPublicPrototype = cache(
  async (token: string) =>
    (await readByLink("GET /api/v1/public/prototype", { token }))?.data ?? null,
);
