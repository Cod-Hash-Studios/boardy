/**
 * The board's spacing, in the page's units, read from the approved artboard (`design/board-editor-main-computer.dc.html`,
 * where a 844-tall screen is drawn 150 px tall): the engine, the seed and every placement read it.
 */
export const BOARD_LAYOUT = {
  /** A section's inner margin, on every side but its top. */
  sectionPadding: 64,
  /** From a section's top edge to the first row it holds: its title pill's room, which nothing enters. */
  titleBand: 320,
  /** Above every screen: its name, in small grey text. */
  nameBand: 96,
  /** Between two screens side by side. */
  screenGap: 64,
  /** Below a screen, before the next row's name band. */
  rowGap: 64,
  /** Between two sibling sections, across and down. */
  sectionGap: 128,
  /** A zone's inner margin on every side; its title sits above it, outside. */
  zonePadding: 128,
  /** Between two zones: room for the next zone's title above it. */
  zoneGap: 320,
} as const;
