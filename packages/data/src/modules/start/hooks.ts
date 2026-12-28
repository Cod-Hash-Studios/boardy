"use client";

import type {
  AgainStartInput,
  BeginStartInput,
  UpdateStartInput,
} from "@app/types/modules/start/inputs";
import { useRead } from "../../hooks/read";
import { useModuleWrite } from "../../hooks/write";
import { accessKeys } from "../access/keys";
import { usersKeys } from "../users/keys";
import { startKeys } from "./keys";
import { type PictureToPlace, placePictures, removePicture } from "./place";
import { placedPicturesQuery } from "./queries";
import { beginAgain, beginStart, endStart, updateStart } from "./service";

interface Of {
  boardId: string;
  organization: string;
}

/** STA-01: the onboarding ends with it, so the profile and the landing change too. */
export function useBeginStart() {
  return useModuleWrite({
    mutationFn: (input: BeginStartInput, { key }) => beginStart(input, { idempotencyKey: key() }),
    stale: () => [startKeys.all, usersKeys.profile(), accessKeys.landing()],
  });
}

/** STA-25: a project and a board more, in the organization this tab shows. */
export function useBeginAgain() {
  return useModuleWrite({
    mutationFn: (input: AgainStartInput, { key, organization }) =>
      beginAgain(input, { idempotencyKey: key(), organization }),
    stale: () => [startKeys.all],
  });
}

export function useUpdateStart() {
  return useModuleWrite({
    mutationFn: (input: UpdateStartInput) => updateStart(input),
    stale: () => [startKeys.current()],
  });
}

export function useEndStart() {
  return useModuleWrite({
    mutationFn: (_input: undefined) => endStart(),
    stale: () => [startKeys.current()],
  });
}

export function usePlacedPictures({ boardId, organization }: Of, enabled: boolean) {
  return useRead({ ...placedPicturesQuery(boardId, organization), enabled });
}

/** STA-09, in the start's own organization, whichever this tab shows. */
export function usePlacePictures(of: Of) {
  return useModuleWrite({
    mutationFn: (pictures: readonly PictureToPlace[]) => placePictures(of, pictures),
    stale: () => [startKeys.placed(of.boardId)],
  });
}

/** STA-29: the person's own images on the board of a start just begun, whose place is known by then. */
export function usePlaceImages() {
  return useModuleWrite({
    mutationFn: ({ pictures, ...of }: Of & { pictures: readonly PictureToPlace[] }) =>
      placePictures(of, pictures),
    stale: ({ boardId }: Of) => [startKeys.placed(boardId)],
  });
}

export function useRemovePicture(of: Of) {
  return useModuleWrite({
    mutationFn: (id: string) => removePicture(of, id),
    stale: () => [startKeys.placed(of.boardId)],
  });
}
