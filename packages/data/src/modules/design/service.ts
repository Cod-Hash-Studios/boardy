import type {
  ComponentChangedDTO,
  ComponentDetailDTO,
  ComponentsDTO,
  DeliveryChangesDTO,
  DeliveryDTO,
  DesignBroughtDTO,
  DesignChangeResultDTO,
  DesignCodeDTO,
  DesignLibraryDTO,
  DesignPreviewDTO,
  DesignSurveyDTO,
  DesignTakenDTO,
  DesignTokensDTO,
  DesignUndoneDTO,
  TokenFilesDTO,
  TokensChangedDTO,
  TokensImportedDTO,
} from "@app/types/modules/design/dto";
import type {
  ComponentChangeInput,
  DesignChangeInput,
  DesignKitInput,
  DesignTakeInput,
  TokensChangeInput,
  TokensImportInput,
} from "@app/types/modules/design/inputs";
import { call, type MadeIn, writeOptions } from "../../api-client";

/** The tokens `variables.css` gives a board's screens (DSG-04). */
export async function getTokens(boardId: string, options: MadeIn): Promise<DesignTokensDTO> {
  const { data } = await call(
    "GET /api/v1/boards/{id}/design-tokens",
    { params: { id: boardId } },
    options,
  );
  return data;
}

/** The tokens as a sheet, a Tailwind theme and data (DSG-14). */
export async function getTokenFiles(boardId: string, options: MadeIn): Promise<TokenFilesDTO> {
  const { data } = await call(
    "GET /api/v1/boards/{id}/design-tokens/files",
    { params: { id: boardId } },
    options,
  );
  return data;
}

/** A screen, a part or one element of it as React and Tailwind (DSG-14). */
export async function readCode(
  boardId: string,
  file: string,
  at: number | null,
  options: MadeIn,
): Promise<DesignCodeDTO> {
  const { data } = await call(
    "GET /api/v1/boards/{id}/design-code",
    { params: { id: boardId }, query: at === null ? { file } : { file, at } },
    options,
  );
  return data;
}

/** What changed since each of a board's screens was last delivered (DSG-18). */
export async function readDelivery(boardId: string, options: MadeIn): Promise<DeliveryDTO> {
  const { data } = await call(
    "GET /api/v1/boards/{id}/delivery",
    { params: { id: boardId } },
    options,
  );
  return data;
}

/** A screen's code when last delivered against its code now (DSG-18). */
export async function readDeliveryChanges(
  boardId: string,
  file: string,
  options: MadeIn,
): Promise<DeliveryChangesDTO> {
  const { data } = await call(
    "GET /api/v1/boards/{id}/delivery-changes",
    { params: { id: boardId }, query: { file } },
    options,
  );
  return data;
}

/** A board's parts as its components (DSG-09). */
export async function listComponents(boardId: string, options: MadeIn): Promise<ComponentsDTO> {
  const { data } = await call(
    "GET /api/v1/boards/{id}/components",
    { params: { id: boardId } },
    options,
  );
  return data;
}

/** A component's own file, and each place that uses it (DSG-12). */
export async function readComponent(
  boardId: string,
  name: string,
  options: MadeIn,
): Promise<ComponentDetailDTO> {
  const { data } = await call(
    "GET /api/v1/boards/{id}/components/{name}",
    { params: { id: boardId, name } },
    options,
  );
  return data;
}

/** A component changed in one use, or for every screen that shows it (DSG-12). */
export async function changeComponent(
  boardId: string,
  name: string,
  body: ComponentChangeInput,
  write: { idempotencyKey: string; organization: string | null },
): Promise<ComponentChangedDTO> {
  const { data } = await call(
    "POST /api/v1/boards/{id}/components/{name}/changes",
    { params: { id: boardId, name }, body },
    writeOptions(write),
  );
  return data;
}

/** A theme's tokens given other values, or a theme added, in the sheet as it was read (DSG-19). */
export async function changeTokens(
  boardId: string,
  body: TokensChangeInput,
  write: { idempotencyKey: string; organization: string | null },
): Promise<TokensChangedDTO> {
  const { data } = await call(
    "POST /api/v1/boards/{id}/design-tokens/changes",
    { params: { id: boardId }, body },
    writeOptions(write),
  );
  return data;
}

/** What a file of tokens would bring to the sheet, or, over the sheet that answer names, brought (DSG-24). */
export async function importTokens(
  boardId: string,
  body: TokensImportInput,
  write: { idempotencyKey: string; organization: string | null },
): Promise<TokensImportedDTO> {
  const { data } = await call(
    "POST /api/v1/boards/{id}/design-tokens/imports",
    { params: { id: boardId }, body },
    writeOptions(write),
  );
  return data;
}

/** One of the product's design systems put on a board (DSG-21). */
export async function startKit(
  boardId: string,
  body: DesignKitInput,
  write: { idempotencyKey: string; organization: string | null },
): Promise<DesignBroughtDTO> {
  const { data } = await call(
    "POST /api/v1/boards/{id}/design-kits",
    { params: { id: boardId }, body },
    writeOptions(write),
  );
  return data;
}

/** The boards to take components from, and those taken whose original changed (DSG-22). */
export async function readLibrary(boardId: string, options: MadeIn): Promise<DesignLibraryDTO> {
  const { data } = await call(
    "GET /api/v1/boards/{id}/design-library",
    { params: { id: boardId } },
    options,
  );
  return data;
}

/** Components of another board, copied with what they need (DSG-22). */
export async function takeComponents(
  boardId: string,
  body: DesignTakeInput,
  write: { idempotencyKey: string; organization: string | null },
): Promise<DesignTakenDTO> {
  const { data } = await call(
    "POST /api/v1/boards/{id}/design-library",
    { params: { id: boardId }, body },
    writeOptions(write),
  );
  return data;
}

/** A screen's page to show an effect on (DSG-20). */
export async function previewDesign(
  boardId: string,
  file: string,
  options: MadeIn,
): Promise<DesignPreviewDTO> {
  const { data } = await call(
    "GET /api/v1/boards/{id}/design-preview",
    { params: { id: boardId }, query: { file } },
    options,
  );
  return data;
}

/** What the board's screens, or a page's alone, write in full (DSG-01). */
export async function surveyDesign(
  boardId: string,
  page: string | null,
  options: MadeIn,
): Promise<DesignSurveyDTO> {
  const { data } = await call(
    "GET /api/v1/boards/{id}/design-survey",
    { params: { id: boardId }, query: page ? { page } : {} },
    options,
  );
  return data;
}

/** Lines of a survey put in the board's files as one change (DSG-02). */
export async function changeDesign(
  boardId: string,
  body: Pick<DesignChangeInput, "page" | "lines">,
  write: { idempotencyKey: string; organization: string | null },
): Promise<DesignChangeResultDTO> {
  const { data } = await call(
    "POST /api/v1/boards/{id}/design-changes",
    { params: { id: boardId }, body },
    writeOptions(write),
  );
  return data;
}

/** A change taken back, but for what was written since (DSG-03). */
export async function undoDesign(
  id: string,
  write: { idempotencyKey: string; organization: string | null },
): Promise<DesignUndoneDTO> {
  const { data } = await call(
    "POST /api/v1/design-changes/{id}/undo",
    { params: { id } },
    writeOptions(write),
  );
  return data;
}
