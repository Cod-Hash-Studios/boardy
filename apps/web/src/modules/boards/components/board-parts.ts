import type { BoardDTO } from "@app/types/modules/boards/dto";
import type { ProjectDTO } from "@app/types/modules/projects/dto";
import type { ReactNode } from "react";
import type { KeepDesign } from "@/lib/design-change";
import type { Loads } from "@/lib/loadable";
import type { AgentMarks } from "./ask-bar";
import type { BoardSurface } from "./board-surface";
import type { ComponentSettingsOf } from "./element-panel";
import type { PlayReview } from "./play-stage";

/** What the share sheet the page composes is given (`access`' `ShareDialog`). */
export interface BoardShareSheet {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  board: BoardDTO;
  /** SHR-14: who asked to change the board, their address filled in (`?share=`). */
  invite?: string | undefined;
}

/** What the design system lays in the editor: its two tabs, its sheet and its settings (`design`). */
interface BoardDesign {
  components: (tab: {
    pageId: string;
    canEdit: boolean;
    /** Shows the whole page, once the screens a kit wrote are on it. */
    onStarted: (screens: readonly string[]) => void;
    /** The one whose sheet is open, by its name. */
    open: string | null;
    onOpen: (name: string) => void;
  }) => ReactNode;
  /** One of them where an element's own panel stands: what it is given everywhere, and where it shows. */
  component: (sheet: {
    name: string;
    canEdit: boolean;
    /** Keeps a change made there for the board's undo. */
    keep: KeepDesign;
    onScreen: (screen: { id: string; pageId: string }) => void;
    /** Asks before what is typed there is left. */
    leave: (go: () => void) => void;
    onClose: () => void;
  }) => ReactNode;
  /** The way to start from a kit, beside the empty page's own first act. */
  kit: (place: { pageId: string; onStarted: (screens: readonly string[]) => void }) => ReactNode;
  settings: (
    use: Parameters<ComponentSettingsOf>[0] & { keep: KeepDesign; onOpen: () => void },
  ) => ReactNode;
  /** `file`: the screen the effect of a value is shown on. */
  tokens: (tab: {
    pageId: string;
    file: string | null;
    canEdit: boolean;
    keep: KeepDesign;
    /** Whether its tab is the one open. */
    shown: boolean;
    /** The token whose value is open to change, by its name. */
    open: string | null;
    onOpen: (name: string | null) => void;
    onStarted: (screens: readonly string[]) => void;
    leave: (go: () => void) => void;
  }) => ReactNode;
  /** What is selected as code, a screen or one element of it; none, the page's first screen. */
  code: (selection: { page: string; screen?: string; at?: number | undefined }) => void;
}

/** What other modules draw on a board, handed to its editor by the page that composes them. */
export interface BoardParts {
  /** `comments`' layer over the prototype played beside the board (CMT-16). */
  remarks?: PlayReview["comments"];
  /** The share sheet, which `access` draws (SHR-02); none for a guest, who never shares (SHR-07). */
  share: ((sheet: BoardShareSheet) => ReactNode) | null;
  /** A project's logo in the menu's tree, which `projects` draws. */
  logo: (project: Pick<ProjectDTO, "logo" | "name">) => ReactNode;
  /** What another module draws over the board, given its surface: the threads' pins (`comments`). */
  layer?: (surface: BoardSurface) => ReactNode;
  /** The other ways its screens could be, laid under the threads' pins (`proposals`). */
  proposals?: (surface: BoardSurface) => ReactNode;
  /** The board's components, and what sets the one picked. */
  design?: BoardDesign;
  /** The marks of the agents of this machine, which `agents` draws (BRD-75). */
  agentMarks?: AgentMarks;
  /** What plugs the person's hosted agent in, where the server hosts them (HST-01). */
  plug?: ReactNode;
  /** Those of these parts loaded once the board is drawn, before they are first opened. */
  soon?: readonly Loads[];
}
