"use client";

import type {
  ComponentChangeInput,
  DesignChangeInput,
  DesignKitInput,
  DesignTakeInput,
  TokensChangeInput,
  TokensImportInput,
} from "@app/types/modules/design/inputs";
import { staleAfterWrite } from "../../hooks/keys";
import { useRead } from "../../hooks/read";
import { useModuleWrite } from "../../hooks/write";
import { boardKeys } from "../boards/keys";
import { screenKeys } from "../screens/keys";
import { useOrganizationId } from "../users/hooks";
import { designKeys } from "./keys";
import {
  codeQuery,
  componentQuery,
  componentsQuery,
  deliveryChangesQuery,
  deliveryQuery,
  libraryQuery,
  previewQuery,
  surveyQuery,
  tokenFilesQuery,
  tokensQuery,
} from "./queries";
import {
  changeComponent,
  changeDesign,
  changeTokens,
  importTokens,
  startKit,
  takeComponents,
  undoDesign,
} from "./service";

/** The tokens of a board's project, in the order its sheet writes them. */
export function useDesignTokens(boardId: string) {
  const organizationId = useOrganizationId();
  return useRead({ ...tokensQuery(organizationId ?? "", boardId), enabled: !!organizationId });
}

/** A board's components, read once a view of them opens. */
export function useComponents(boardId: string) {
  const organizationId = useOrganizationId();
  return useRead({ ...componentsQuery(organizationId ?? "", boardId), enabled: !!organizationId });
}

/** The boards to take components from, and those taken whose original changed since. */
export function useDesignLibrary(boardId: string) {
  const organizationId = useOrganizationId();
  return useRead({ ...libraryQuery(organizationId ?? "", boardId), enabled: !!organizationId });
}

/** One component's file and its uses, read once someone may change it. */
export function useComponent(boardId: string, name: string) {
  const organizationId = useOrganizationId();
  return useRead({
    ...componentQuery(organizationId ?? "", boardId, name),
    enabled: !!organizationId,
  });
}

/** A file, or one element of it, as the code a developer keeps. */
export function useDesignCode(boardId: string, file: string, at: number | null) {
  const organizationId = useOrganizationId();
  return useRead({
    ...codeQuery(organizationId ?? "", boardId, file, at),
    enabled: !!organizationId,
  });
}

export function useTokenFiles(boardId: string) {
  const organizationId = useOrganizationId();
  return useRead({ ...tokenFilesQuery(organizationId ?? "", boardId), enabled: !!organizationId });
}

/** What changed on a board since its screens were last delivered. */
export function useDelivery(boardId: string) {
  const organizationId = useOrganizationId();
  return useRead({ ...deliveryQuery(organizationId ?? "", boardId), enabled: !!organizationId });
}

/** One delivered screen's code, before and after. */
export function useDeliveryChanges(boardId: string, file: string) {
  const organizationId = useOrganizationId();
  return useRead({
    ...deliveryChangesQuery(organizationId ?? "", boardId, file),
    enabled: !!organizationId,
  });
}

/** A screen's page, on which an effect is shown before it is written. */
export function useDesignPreview(boardId: string, file: string) {
  const organizationId = useOrganizationId();
  return useRead({
    ...previewQuery(organizationId ?? "", boardId, file),
    enabled: !!organizationId,
  });
}

/** What a board's screens, or a page's alone, write in full. */
export function useDesignSurvey(boardId: string, page: string | null) {
  const organizationId = useOrganizationId();
  return useRead({
    ...surveyQuery(organizationId ?? "", boardId, page),
    enabled: !!organizationId,
  });
}

/** A change rewrites the board's files: what is read of them is read again. */
const rewritten = () => staleAfterWrite(designKeys.all, boardKeys.all, screenKeys.all);

export function useChangeDesign(boardId: string) {
  return useModuleWrite({
    mutationFn: (
      input: Pick<DesignChangeInput, "page"> & {
        lines: { token: string; value: string; from: string[] }[];
      },
      { key, organization },
    ) => changeDesign(boardId, input, { idempotencyKey: key(), organization }),
    stale: rewritten,
  });
}

export function useChangeTokens(boardId: string) {
  return useModuleWrite({
    mutationFn: (input: TokensChangeInput, { key, organization }) =>
      changeTokens(boardId, input, { idempotencyKey: key(), organization }),
    stale: rewritten,
  });
}

/** A file of tokens: without a `sha256`, what it would bring, which writes nothing. */
export function useImportTokens(boardId: string) {
  return useModuleWrite({
    mutationFn: (input: TokensImportInput, { key, organization }) =>
      importTokens(boardId, input, { idempotencyKey: key(), organization }),
    stale: (input) => (input.sha256 === undefined ? [] : rewritten()),
    failsOffline: true,
  });
}

export function useStartKit(boardId: string) {
  return useModuleWrite({
    mutationFn: (input: DesignKitInput, { key, organization }) =>
      startKit(boardId, input, { idempotencyKey: key(), organization }),
    stale: rewritten,
  });
}

/** Components of another board, all of them or none, or the original of those already taken. */
export function useTakeComponents(boardId: string) {
  return useModuleWrite({
    mutationFn: (input: DesignTakeInput, { key, organization }) =>
      takeComponents(boardId, input, { idempotencyKey: key(), organization }),
    stale: rewritten,
  });
}

export function useChangeComponent(boardId: string) {
  return useModuleWrite({
    mutationFn: (
      { name, input }: { name: string; input: ComponentChangeInput },
      { key, organization },
    ) => changeComponent(boardId, name, input, { idempotencyKey: key(), organization }),
    stale: rewritten,
  });
}

export function useUndoDesign() {
  return useModuleWrite({
    mutationFn: (id: string, { key, organization }) =>
      undoDesign(id, { idempotencyKey: key(), organization }),
    stale: rewritten,
  });
}
