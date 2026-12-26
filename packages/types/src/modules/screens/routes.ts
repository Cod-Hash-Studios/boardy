import { idParamSchema } from "../../inputs";
import { answers, inOrganization, NO_CONTENT, type Routes } from "../../route-entries";
import {
  assetSchema,
  boardCopySchema,
  boardFileSchema,
  boardOutlineSchema,
  boardPreviewSchema,
  boardVideoPartSchema,
  boardVideoUploadSchema,
  boundsSchema,
  copyDestinationSchema,
  exportSchema,
  fileLinesSchema,
  imageSchema,
  packageFilesSchema,
  packageIndexSchema,
  partSchema,
  screenEditedSchema,
  screenFileSchema,
  screenPackagesSchema,
  screenSchema,
  screenTreeSchema,
  uploadAddressSchema,
  uploadBatchSchema,
  variablesSchema,
} from "./dto";
import {
  assetParamSchema,
  boardFileInputSchema,
  changeElementsSchema,
  copyBoardSchema,
  createExportSchema,
  fileLinesQuerySchema,
  fileUploadSchema,
  imageQuerySchema,
  outlineQuerySchema,
  packageFilesQuerySchema,
  packagesQuerySchema,
  partParamSchema,
  putPartSchema,
  putScreenSchema,
  putVariablesSchema,
  screenFileQuerySchema,
  screenParamSchema,
  screenTreeQuerySchema,
  sectionImageParamSchema,
  sectionImageQuerySchema,
  takeBackSchema,
  updateScreenSchema,
  uploadAddressQuerySchema,
  uploadBatchQuerySchema,
  variablesQuerySchema,
  videoPartSchema,
  videoUploadSchema,
} from "./inputs";

/**
 * Who may is the service's: `edit` on the board or project to write, `view` to read, as `boards`
 * judges it. A screen's, a part's, the variables' and an asset's writes are an agent's alone
 * (Screens), its link holding `write_screens`; the synced folder's reads open to
 * any link within its scope.
 */
export const SCREENS_ROUTES = {
  // Created or changed, a write answers 200: an entry has one success status.
  "PUT /api/v1/boards/{id}/screens/{path}": inOrganization(answers(screenSchema), {
    agent: "write_screens",
    input: { param: screenParamSchema, json: putScreenSchema },
    contract: { idempotencyKey: "required" },
  }),
  // BRD-50: a screen's elements changed by hand, against the file the page was served with.
  "POST /api/v1/boards/{id}/screens/{path}/edits": inOrganization(answers(screenEditedSchema), {
    agent: "write_screens",
    input: { param: screenParamSchema, json: changeElementsSchema },
    contract: { idempotencyKey: "required" },
  }),
  // BRD-59: such a change taken back, or an undo itself.
  "POST /api/v1/boards/{id}/screens/{path}/edits/undo": inOrganization(
    answers(screenEditedSchema),
    {
      agent: "write_screens",
      input: { param: screenParamSchema, json: takeBackSchema },
      contract: { idempotencyKey: "required" },
    },
  ),
  "GET /api/v1/boards/{id}/screens/{path}": inOrganization(answers(screenFileSchema), {
    agent: "read",
    input: { param: screenParamSchema, query: screenFileQuerySchema },
    contract: { etag: true },
  }),
  // BRD-54: what a screen holds, read as a person reads it.
  "GET /api/v1/boards/{id}/screens/{path}/tree": inOrganization(answers(screenTreeSchema), {
    agent: "read",
    input: { param: screenParamSchema, query: screenTreeQuerySchema },
  }),
  "GET /api/v1/boards/{id}/screens/{path}/image": inOrganization(answers(imageSchema), {
    agent: "read",
    input: { param: screenParamSchema, query: imageQuerySchema },
  }),
  "GET /api/v1/screens/{id}": inOrganization(answers(screenSchema), {
    agent: "read",
    input: { param: idParamSchema },
    contract: { etag: true },
  }),
  "PATCH /api/v1/screens/{id}": inOrganization(answers(screenSchema), {
    input: { param: idParamSchema, json: updateScreenSchema },
    contract: { ifMatch: true },
    agent: "arrange",
  }),
  "DELETE /api/v1/screens/{id}": inOrganization(NO_CONTENT, {
    input: { param: idParamSchema },
    agent: "delete",
  }),
  "PUT /api/v1/boards/{id}/parts/{name}": inOrganization(answers(partSchema), {
    agent: "write_screens",
    input: { param: partParamSchema, json: putPartSchema },
    contract: { idempotencyKey: "required" },
  }),
  "GET /api/v1/boards/{id}/parts/{name}": inOrganization(answers(screenFileSchema), {
    agent: "read",
    input: { param: partParamSchema },
    contract: { etag: true },
  }),
  "GET /api/v1/boards/{id}/outline": inOrganization(answers(boardOutlineSchema), {
    agent: "read",
    input: { param: idParamSchema, query: outlineQuerySchema },
  }),
  "GET /api/v1/boards/{id}/lines": inOrganization(answers(fileLinesSchema), {
    agent: "read",
    input: { param: idParamSchema, query: fileLinesQuerySchema },
  }),
  // A screen's page kept on the machine: the board's own reads,
  // never an agent's, which reads a screen's file instead.
  "GET /api/v1/boards/{id}/packages": inOrganization(answers(screenPackagesSchema), {
    agent: "never",
    input: { param: idParamSchema, query: packagesQuerySchema },
  }),
  "GET /api/v1/boards/{id}/package-index": inOrganization(answers(packageIndexSchema), {
    agent: "never",
    input: { param: idParamSchema },
    contract: { sealed: true },
  }),
  "GET /api/v1/boards/{id}/package-files": inOrganization(answers(packageFilesSchema), {
    agent: "never",
    input: { param: idParamSchema, query: packageFilesQuerySchema },
  }),
  "GET /api/v1/boards/{id}/sections/{sectionId}/image": inOrganization(answers(imageSchema), {
    input: { param: sectionImageParamSchema, query: sectionImageQuerySchema },
    agent: "read",
  }),
  // A write with a key answers JSON, which its record keeps: the sheet's path, hash and size.
  "PUT /api/v1/projects/{id}/variables": inOrganization(answers(assetSchema), {
    agent: "write_screens",
    input: { param: idParamSchema, json: putVariablesSchema },
    contract: { idempotencyKey: "required" },
  }),
  "GET /api/v1/projects/{id}/variables": inOrganization(answers(variablesSchema), {
    agent: "read",
    input: { param: idParamSchema, query: variablesQuerySchema },
  }),
  "PUT /api/v1/projects/{id}/assets/{name}": inOrganization(answers(assetSchema), {
    agent: "write_screens",
    input: { param: assetParamSchema, json: fileUploadSchema },
    contract: { idempotencyKey: "required" },
  }),
  // An asset's raw bytes, sent to an address of the screens' origin rather than in base64: a read,
  // since it writes nothing until the bytes arrive.
  "GET /api/v1/projects/{id}/upload-address": inOrganization(answers(uploadAddressSchema), {
    agent: "write_screens",
    input: { param: idParamSchema, query: uploadAddressQuerySchema },
  }),
  // A board's files from a terminal: one address, each file sent after it under its own path.
  "GET /api/v1/boards/{id}/upload-batch": inOrganization(answers(uploadBatchSchema), {
    agent: "write_screens",
    input: { param: idParamSchema, query: uploadBatchQuerySchema },
  }),
  "POST /api/v1/boards/{id}/files": inOrganization(answers(boardFileSchema, 201), {
    input: { param: idParamSchema, json: boardFileInputSchema },
    contract: { idempotencyKey: "required" },
    agent: "arrange",
  }),
  // BRD-06: a video, too large for one request, sent in parts, its first beginning it. Each takes a
  // key, so the last, sent again after a lost answer, answers its file.
  "POST /api/v1/boards/{id}/videos": inOrganization(answers(boardVideoUploadSchema, 201), {
    input: { param: idParamSchema, json: videoUploadSchema },
    contract: { idempotencyKey: "required" },
    agent: "arrange",
  }),
  "PUT /api/v1/boards/{id}/videos": inOrganization(answers(boardVideoPartSchema), {
    input: { param: idParamSchema, json: videoPartSchema },
    contract: { idempotencyKey: "required" },
    agent: "arrange",
  }),
  // MEM-15: what an agent reads before it writes several screens, on a board it may write alone.
  "GET /api/v1/boards/{id}/room": inOrganization(answers(boundsSchema), {
    input: { param: idParamSchema },
    agent: "write_screens",
  }),
  "GET /api/v1/boards/{id}/preview": inOrganization(answers(boardPreviewSchema), {
    input: { param: idParamSchema },
    agent: "read",
  }),
  // PRJ-08: the board as a person's browser shows it, sent by who edits it; never an agent's.
  "PUT /api/v1/boards/{id}/preview": inOrganization(answers(boardPreviewSchema), {
    input: { param: idParamSchema, json: fileUploadSchema },
    contract: { idempotencyKey: "required" },
    agent: "never",
  }),
  // BRD-47: a board copied whole, to a project of this organization or of another of the person's.
  "GET /api/v1/boards/{id}/copy-destinations": inOrganization(
    answers(copyDestinationSchema.array()),
    { input: { param: idParamSchema }, agent: "read" },
  ),
  "POST /api/v1/boards/{id}/copies": inOrganization(answers(boardCopySchema, 201), {
    input: { param: idParamSchema, json: copyBoardSchema },
    contract: { idempotencyKey: "optional" },
    agent: "manage",
  }),
  "POST /api/v1/boards/{id}/exports": inOrganization(answers(exportSchema, 201), {
    input: { param: idParamSchema, json: createExportSchema },
    contract: { idempotencyKey: "optional" },
    agent: "never",
  }),
  "GET /api/v1/exports/{id}": inOrganization(answers(exportSchema), {
    input: { param: idParamSchema },
    contract: { etag: true },
    agent: "never",
  }),
  "GET /api/v1/organization/bounds": inOrganization(answers(boundsSchema), {
    act: "readBounds",
  }),
} as const satisfies Routes;
