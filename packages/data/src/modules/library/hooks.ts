"use client";

import type { BoardFileDTO } from "@app/types/modules/screens/dto";
import { staleAfterWrite } from "../../hooks/keys";
import { useRead } from "../../hooks/read";
import { keepPreviousDataWithin } from "../../hooks/tenant";
import { useModuleWrite } from "../../hooks/write";
import { screenKeys } from "../screens/keys";
import { placeAsset, uploadBoardFile } from "../screens/service";
import { useOrganizationId } from "../users/hooks";
import type { LibrarySought } from "./keys";
import { libraryQuery } from "./queries";
import { referencePicture } from "./service";

/** LIB-01, LIB-02: the references last found stay shown while the next are asked. */
export function useLibrary(sought: LibrarySought, enabled: boolean) {
  const organizationId = useOrganizationId();
  return useRead({
    ...libraryQuery(organizationId ?? "", sought),
    enabled: enabled && !!organizationId,
    placeholderData: keepPreviousDataWithin(organizationId),
  });
}

/** What a hand puts on a board: a reference of ours, or a file of the board's project. */
export type ToPin = { readonly reference: string } | { readonly asset: string };

/** LIB-13: its picture made a file of the board, which the page's batch then names. */
export function useBoardPicture() {
  return useModuleWrite({
    mutationFn: async (
      { boardId, ...one }: { boardId: string } & ToPin,
      { key, organization },
    ): Promise<BoardFileDTO> => {
      const written = { idempotencyKey: key(), organization };
      return "asset" in one
        ? placeAsset(boardId, one.asset, written)
        : uploadBoardFile(
            boardId,
            await referencePicture(one.reference, { organization }),
            written,
          );
    },
    stale: () => staleAfterWrite(screenKeys.all),
  });
}
