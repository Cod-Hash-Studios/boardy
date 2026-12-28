import type { PageDTO } from "@app/types/modules/boards/dto";
import { REFERENCES_SECTION } from "@app/types/modules/library/pinned";

/** What the board says of itself: its name, its page's, its sections' and its screens'. */
export const aboutBoard = (name: string, page: PageDTO): string =>
  [
    name,
    page.name,
    ...page.nodes.flatMap((node) =>
      node.kind !== "object" && node.name !== REFERENCES_SECTION ? [node.name] : [],
    ),
    ...page.screens.map(({ title }) => title),
  ].join(" ");
