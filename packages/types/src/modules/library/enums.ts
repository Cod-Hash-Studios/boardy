/** What a reference shows: a page, an app, a brand at work, a picture, a 3D scene, something sold. */
export const LIBRARY_KINDS = ["site", "app", "brand", "visual", "3d", "shop"] as const;
export type LibraryKind = (typeof LIBRARY_KINDS)[number];

/** What its screen is for. `checkout` is a cart, a payment or a booking; `reading` an article, a document, a changelog. */
export const LIBRARY_TYPES = [
  "landing",
  "pricing",
  "product",
  "sign-in",
  "onboarding",
  "dashboard",
  "list",
  "detail",
  "editor",
  "search",
  "map",
  "checkout",
  "settings",
  "reading",
  "chat",
] as const;
export type LibraryType = (typeof LIBRARY_TYPES)[number];

export const LIBRARY_DEVICES = ["computer", "phone"] as const;
export type LibraryDevice = (typeof LIBRARY_DEVICES)[number];
