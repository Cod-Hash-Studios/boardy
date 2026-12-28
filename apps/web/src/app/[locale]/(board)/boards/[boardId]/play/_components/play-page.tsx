"use client";

import { loadable } from "@/lib/loadable";
import { BoardPlay } from "@/modules/boards/components/board-play";

/** `comments`' layer over the prototype (CMT-16), loaded as it is first asked for. */
const PlayComments = loadable(() =>
  import("@/modules/comments/components/play-comments").then((m) => m.PlayComments),
);

/** A board's prototype, with what is said of it. */
export function PlayPage(props: { boardId: string; pageId: string | undefined }) {
  return <BoardPlay {...props} comments={(surface) => <PlayComments surface={surface} />} />;
}
