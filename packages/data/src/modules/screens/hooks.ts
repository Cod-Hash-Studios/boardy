"use client";

import type {
  ChangeElementsInput,
  CopyBoardInput,
  CreateExportInput,
  TakeBackInput,
  UpdateScreenInput,
} from "@app/types/modules/screens/inputs";
import { staleAfterWrite } from "../../hooks/keys";
import { useRead } from "../../hooks/read";
import { useModuleWrite } from "../../hooks/write";
import { boardKeys } from "../boards/keys";
import { projectKeys } from "../projects/keys";
import { useOrganizationId } from "../users/hooks";
import { screenKeys } from "./keys";
import {
  boundsQuery,
  copyDestinationsQuery,
  exportQuery,
  outlineQuery,
  playQuery,
  screenFileQuery,
  screenTreeQuery,
  variablesQuery,
} from "./queries";
import {
  captureBoardPreview,
  changeScreen,
  copyBoard,
  createExport,
  editScreen,
  takeBackEdit,
  uploadBoardFile,
  uploadBoardVideo,
} from "./service";

/** PRO-01: the page asked for, else the board's first. */
export function usePlay(boardId: string, pageId?: string) {
  const organizationId = useOrganizationId();
  return useRead({
    ...playQuery(organizationId ?? "", boardId, pageId),
    enabled: !!organizationId,
  });
}

/** BRD-55: what a screen holds; read again as its file changes, here or by anyone. */
export function useScreenTree(boardId: string, path: string | null) {
  const organizationId = useOrganizationId();
  return useRead({
    ...screenTreeQuery(organizationId ?? "", boardId, path ?? ""),
    enabled: !!organizationId && path !== null,
  });
}

/** BRD-57: a screen's file while one of its elements is picked: what its look is read from. */
export function useScreenFile(boardId: string, path: string | null) {
  const organizationId = useOrganizationId();
  return useRead({
    ...screenFileQuery(organizationId ?? "", boardId, path ?? ""),
    enabled: !!organizationId && path !== null,
  });
}

/** The project's sheet, read with the file of a screen that links it. */
export function useVariables(projectId: string, enabled: boolean) {
  const organizationId = useOrganizationId();
  return useRead({
    ...variablesQuery(organizationId ?? "", projectId),
    enabled: enabled && !!organizationId,
  });
}

/** BRD-55: the board's parts, each with the screens that use it. */
export function useBoardOutline(boardId: string, enabled = true) {
  const organizationId = useOrganizationId();
  return useRead({
    ...outlineQuery(organizationId ?? "", boardId),
    enabled: enabled && !!organizationId,
  });
}

/** BRD-06: an image sent, then placed by the page's batch as an object naming its key. */
export function useUploadBoardFile() {
  return useModuleWrite({
    mutationFn: ({ boardId, file }: { boardId: string; file: Blob }, { key, organization }) =>
      uploadBoardFile(boardId, file, { idempotencyKey: key(), organization }),
    stale: () => staleAfterWrite(screenKeys.all),
  });
}

/** BRD-06: a video sent in parts, the share sent heard as it goes. */
export function useUploadBoardVideo() {
  return useModuleWrite({
    mutationFn: (
      {
        boardId,
        file,
        progress,
      }: { boardId: string; file: Blob; progress?: (sent: number) => void },
      { key, organization },
    ) => uploadBoardVideo(boardId, file, { idempotencyKey: key(), organization }, progress),
    stale: () => staleAfterWrite(screenKeys.all),
  });
}

/** PRJ-08: the board as this browser shows it, sent quietly: its cards read it again, nothing else. */
export function useCaptureBoardPreview() {
  const organizationId = useOrganizationId();
  return useModuleWrite({
    mutationFn: ({ boardId, picture }: { boardId: string; picture: Blob }, { key, organization }) =>
      captureBoardPreview(boardId, picture, { idempotencyKey: key(), organization }),
    stale: () => (organizationId ? [boardKeys.lists(organizationId)] : []),
  });
}

/** BRD-47: where a board may be copied to, read while its dialog is open. */
export function useCopyDestinations(boardId: string, enabled: boolean) {
  const organizationId = useOrganizationId();
  return useRead({
    ...copyDestinationsQuery(organizationId ?? "", boardId),
    enabled: enabled && !!organizationId,
  });
}

/** BRD-47: a board copied whole; its project's boards and figures are read again. */
export function useCopyBoard() {
  return useModuleWrite({
    mutationFn: (
      { boardId, input }: { boardId: string; input: CopyBoardInput },
      { key, organization },
    ) => copyBoard(boardId, input, { idempotencyKey: key(), organization }),
    stale: () => staleAfterWrite(boardKeys.all, projectKeys.all, screenKeys.all),
  });
}

export function useCreateExport() {
  return useModuleWrite({
    mutationFn: (
      { boardId, input }: { boardId: string; input: CreateExportInput },
      { key, organization },
    ) => createExport(boardId, input, { idempotencyKey: key(), organization }),
    stale: () => staleAfterWrite(screenKeys.all),
  });
}

/** An export, asked again every second while it is drawn. */
export function useExport(id: string | null) {
  const organizationId = useOrganizationId();
  return useRead({
    ...exportQuery(organizationId ?? "", id ?? ""),
    enabled: !!organizationId && !!id,
  });
}

/**
 * The organization shown, or the one named, against the beta's bounds. Read again as the tab is come
 * back to: what fills an organization is most often an agent, in another window.
 */
export function useBounds({
  organizationId: named,
  enabled,
}: {
  organizationId?: string;
  /** A guest may not read them (`readBounds`). */
  enabled: boolean;
}) {
  const shown = useOrganizationId();
  const organizationId = named ?? shown;
  return useRead({
    ...boundsQuery(organizationId ?? ""),
    enabled: enabled && !!organizationId,
    refetchOnWindowFocus: true,
  });
}

/** BRD-05, PRO-12: its new title, or the prototype's new start, shows on every open board, the page read again. */
export function useChangeScreen() {
  return useModuleWrite({
    mutationFn: (
      {
        id,
        revision,
        ...change
      }: { id: string; revision: number } & Pick<UpdateScreenInput, "title" | "starts">,
      { organization },
    ) => changeScreen(id, change, { revision, organization }),
    stale: () => staleAfterWrite(boardKeys.all, screenKeys.all),
  });
}

/** BRD-50: a screen's elements changed by hand on the board; its board reads its screen again. */
export function useEditScreen() {
  return useModuleWrite({
    mutationFn: (
      { boardId, path, input }: { boardId: string; path: string; input: ChangeElementsInput },
      { key, organization },
    ) => editScreen(boardId, path, input, { idempotencyKey: key(), organization }),
    stale: () => staleAfterWrite(screenKeys.all, boardKeys.all),
  });
}

/** BRD-59: such a change taken back, or made again by its undo's own answer. */
export function useTakeBackEdit() {
  return useModuleWrite({
    mutationFn: (
      { boardId, path, input }: { boardId: string; path: string; input: TakeBackInput },
      { key, organization },
    ) => takeBackEdit(boardId, path, input, { idempotencyKey: key(), organization }),
    stale: () => staleAfterWrite(screenKeys.all, boardKeys.all),
  });
}
