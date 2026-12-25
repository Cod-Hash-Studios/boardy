const MB = 1024 * 1024;
/** The decimal megabyte people read: a file's bound is said and checked in it. */
const DECIMAL_MB = 1_000_000;

/** A screen's package: what one read asks and answers at most. */
export const PACKAGE_LIMITS = {
  /** Screens in one read of their documents. */
  screens: 32,
  /** Files in one read of their bytes. */
  files: 64,
  /** A file past this is read from its address, never kept. */
  fileBytes: 2 * MB,
  /** What one read of files answers at most, read ahead and for the screen looked at. */
  aheadBytes: 2 * MB,
  viewBytes: 8 * MB,
  /** A page whose files kept sum past this is laid from its address. */
  pageBytes: 16 * MB,
} as const;

/** A screen's lengths, sizes and the beta's bounds, read by the API, the web and the agents alike. */
export const SCREEN_LIMITS = {
  /** A screen's HTML, in bytes. */
  htmlBytes: 2 * DECIMAL_MB,
  /** A part's HTML, in bytes. */
  partBytes: 512_000,
  /** A project's variables sheet, in bytes. */
  variablesBytes: 256_000,
  /** A file of drawings sent with a folder, 1,000 drawings at most. */
  drawingsBytes: DECIMAL_MB,
  /** An image placed on a board, or a project's asset, in bytes. */
  fileBytes: 10 * DECIMAL_MB,
  /**
   * A video placed on a board, in bytes: a minute of a computer's screen recorded at its own
   * resolution, or three of a phone's film. A board shows a video, it is no place to keep films.
   */
  videoBytes: 200 * DECIMAL_MB,
  /** A video's part as it is sent, in bytes: past the store's least part (5 MiB), under a request's bound. */
  videoPartBytes: 8 * MB,
  title: 100,
  /**
   * A screen's width and height on its page, in the page's units. Its longest side is the longest
   * a drawing takes (`drawSide`) at one device pixel a unit: a long landing page, 12,000 px of
   * it, is one screen.
   */
  minSize: 40,
  maxSize: 16_000,
  /** A screen written with no size: a phone's. */
  defaultW: 390,
  defaultH: 844,
  /** The beta's bounds per organization. */
  boundScreens: 5000,
  boundBytes: 5 * 1024 * MB,
  /** The widths a screen's image is drawn at, small and large (`drawScreenImage`). */
  smallWidth: 640,
  largeWidth: 1280,
  /**
   * The area, in device pixels, of the sharp image of a screen too wide for the large one: twice the
   * screen's width, what a 2x display shows at 100 %, narrower on a long page rather than heavier.
   */
  sharpPixels: 20_000_000,
  /**
   * And its thumbnail's, what a board draws of a screen seen from afar: a page of a thousand
   * screens reads a thousand of them as it opens, a few kilobytes each where the small image is
   * a hundred and more.
   */
  thumbWidth: 192,
  /**
   * A page's far view, its longest side in pixels: every screen's thumbnail laid out as on the page,
   * in one picture, as detailed as a page of a thousand screens is seen when it opens. A board then
   * reads one picture where it read a thumbnail a screen.
   */
  sheetSide: 4096,
  /** The small image's area, in device pixels: drawn on every far board, so a tall screen's is lowered. */
  smallPixels: 1_500_000,
  /** How long a signed address of the screens' origin or the store lives, in seconds. */
  addressSeconds: 3600,
  /**
   * A screen's clip (PRO-13), what moves in its first viewport as a silent loop: its longest side
   * in pixels, the pictures and the bits it takes a second at most, how long it lasts, its bytes,
   * past which it is none, and how many a board's screens hold.
   */
  clip: {
    side: 1280,
    frames: 15,
    bitrate: 1_000_000,
    minSeconds: 3,
    maxSeconds: 6,
    bytes: 1.5 * MB,
    perBoard: 60,
  },
  /** The screens one PNG or PDF export takes. */
  exportScreens: 200,
  /** The bytes an export gathers, drawings or files, before it is failed: its memory's bound. */
  exportBytes: 256 * MB,
  /** The exports a person waits on at once. */
  pendingExports: 3,
  /** A drawing's longest side and its area, in device pixels: a scale past them is lowered. */
  drawSide: 16000,
  drawPixels: 40_000_000,
  /** A board's preview its editor's browser captures: its bytes, and its longest side in pixels. */
  previewBytes: 600_000,
  previewSide: 1280,
  /** How long an export is kept, and its address lives, in hours. */
  exportHours: 24,
  /** The warnings one write answers. */
  warnings: 20,
  /** What a fault of a screen names of its elements, the others counted (BRD-66). */
  faultsNamed: 3,
} as const;
