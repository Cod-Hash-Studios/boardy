import type { PageChangesResultDTO, PageDTO } from "@app/types/modules/boards/dto";
import type { PageChanges } from "@app/types/modules/boards/inputs";
import type { BoardFileDTO } from "@app/types/modules/screens/dto";
import type { BoardFileInput } from "@app/types/modules/screens/inputs";
import { defineHook } from "../../common/hooks";

/**
 * A file of drawings drawn on a page as the connector's `draw` composes them, which `mcp`, outside
 * the modules, fills. Answers what it made and what it set aside, each by its place in `add`.
 */
export type Drawer = (file: {
  add: unknown[];
  page: PageDTO;
  /** The id of the drawing at this rank of `add`. */
  idAt: (index: number) => string;
  fileOf: (input: BoardFileInput) => Promise<BoardFileDTO>;
  apply: (changes: PageChanges["changes"]) => Promise<PageChangesResultDTO>;
}) => Promise<{ applied: number; notes: string }>;

export const drawerHook = defineHook<Drawer>("screens.drawer");
