import { queryOptions } from "@tanstack/react-query";
import { TTL } from "../../cache";
import { startKeys } from "./keys";
import { placedPictures } from "./place";

/** The pictures a start has on its board already, read as its references open again (STA-14). */
export function placedPicturesQuery(boardId: string, organization: string) {
  return queryOptions({
    queryKey: startKeys.placed(boardId),
    queryFn: () => placedPictures({ boardId, organization }),
    staleTime: TTL.PRIVATE,
  });
}
