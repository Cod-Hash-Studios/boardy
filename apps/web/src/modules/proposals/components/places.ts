import type { ProposalDTO } from "@app/types/modules/proposals/dto";
import type { Framed } from "./board-proposals";

/** What stands for the screens as they are, among the proposals' ids. */
export const CURRENT = "current";

/** A screen of the page, as the board hands it (`boards`' `SurfaceScreen`, read by its shape). */
export interface PlacedScreen {
  id: string;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  url: string | null;
  version: string;
}

/** What proposals stand behind, a screen or a section, those of one page together. */
export interface Place {
  /** The screen's id, or the section's. */
  key: string;
  screens: PlacedScreen[];
  /** By letter. */
  proposals: ProposalDTO[];
}

/** The places of a page that hold proposals, in the page's order of their screens. */
export function placesOn(
  screens: readonly PlacedScreen[],
  proposals: readonly ProposalDTO[],
): Place[] {
  const behind = Map.groupBy(proposals, (one) => one.screenId ?? one.sectionId ?? "");
  const places = [...behind].map(([key, held]) => {
    const changed = new Set(held.flatMap((one) => one.screens.map((screen) => screen.id)));
    return {
      key,
      screens: screens.filter((screen) => changed.has(screen.id)),
      proposals: held.toSorted((one, other) => one.letter.localeCompare(other.letter, "en")),
    };
  });
  const order = (place: Place) => screens.findIndex(({ id }) => id === place.screens[0]?.id);
  return places
    .filter((place) => place.screens.length > 0)
    .sort((one, other) => order(one) - order(other));
}

/** « B, Bleu ». */
export const nameOf = ({ letter, name }: ProposalDTO) => `${letter}, ${name}`;

/** The page a proposal makes of a screen, to be framed; `null` for a screen it leaves as it is. */
export function pageOf(proposal: ProposalDTO, screen: PlacedScreen): Framed | null {
  const on = proposal.screens.find((one) => one.id === screen.id);
  if (!on) return null;
  return {
    // The screen's own version, which a part it includes changes as its file does.
    id: `${proposal.id} ${screen.id} ${screen.version}`,
    title: nameOf(proposal),
    url: on.url,
    version: proposal.revision,
    w: screen.w,
  };
}

/** A screen's page as it is, to be framed; `null` while it has none. */
export function currentPage(screen: PlacedScreen): Framed | null {
  if (!screen.url) return null;
  return {
    id: `${screen.id} ${screen.version}`,
    title: screen.name,
    url: screen.url,
    version: 1,
    w: screen.w,
  };
}
