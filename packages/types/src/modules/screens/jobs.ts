export const SCREENS_JOBS = [
  // A screen's image from afar, 640 and 1280 wide, drawn headless after each write.
  "screens.draw-image",
  // The same for a screen that takes long to draw, so it holds no other's place.
  "screens.draw-slow-image",
  // A board's preview, its first page's layout and its screens' images (PRJ-08).
  "screens.draw-preview",
  // A section's image, its screens' images laid out as on the page.
  "screens.draw-section",
  // What moves in a screen, a short silent loop, once a drawing (PRO-13).
  "screens.record-clip",
  // An export: PNG, PDF or the board's archive.
  "screens.export",
] as const;

export const SCREENS_SCHEDULES = [
  // Deletes the exports past their 24 hours.
  "screens-exports-sweep",
] as const;
