/**
 * The theme's presets: each a full set of
 * the colour tokens in both schemes, its radius, its density and its
 * shadows, drawn by `globals.css` under `data-preset` on <html>. The root
 * layout writes the attribute from the cookie on the server, so the page
 * paints in its preset with no script; `PresetPicker` writes both.
 * Each has its block in `globals.css`.
 *
 * In a module of its own, without `"use client"`: a Server Component that
 * imports a value from a client module receives a client reference, not the value.
 */
export const PRESETS = ["glass", "boardy", "graphite", "warm", "contrast", "soft"] as const;

export type Preset = (typeof PRESETS)[number];

/**
 * The preset a person who chose none sees. It is one of the blocks of
 * `globals.css` as any other: `:root` and `.dark` hold the base every preset
 * is measured against (`BASE_PRESET`, `packages/tooling/colour.ts`).
 */
export const DEFAULT_PRESET: Preset = "glass";

export const PRESET_COOKIE = "board-theme";

/** The preset a cookie's value names; an unknown or absent one is the default. */
export function presetOf(value: string | undefined): Preset {
  return PRESETS.find((preset) => preset === value) ?? DEFAULT_PRESET;
}

/**
 * The cookie as the browser writes it, for a page served over `protocol`:
 * `Secure` on https, not on http, where the browser would refuse it.
 */
export function presetCookie(preset: Preset, protocol: string): string {
  const secure = protocol === "https:" ? "; Secure" : "";
  return `${PRESET_COOKIE}=${preset}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
}
