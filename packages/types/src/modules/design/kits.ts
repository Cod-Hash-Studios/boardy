import type { DesignKit } from "./enums";

/** What a kit's colours are for; each is a token, `--ink-soft`. */
export const KIT_COLORS = [
  "ground",
  "surface",
  "ink",
  "ink-soft",
  "accent",
  "on-accent",
  "accent-soft",
  "good",
  "danger",
] as const;
export type KitColor = (typeof KIT_COLORS)[number];

export interface KitLook {
  light: Record<KitColor, string>;
  /** Under `data-theme="dark"`. */
  dark: Record<KitColor, string>;
  /** Google Fonts families. */
  fonts: { title: string; text: string };
  /** What stands in for its titles until their font is there. */
  fallback: "serif" | "sans-serif";
  titleWeight: number;
  /** In pixels. */
  radius: { small: number; control: number; card: number };
}

/** The kits' own values: what `variables.css` starts with, and what a kit is chosen by. */
export const KIT_LOOKS: Record<DesignKit, KitLook> = {
  plain: {
    light: {
      ground: "#ffffff",
      surface: "#f3f4f6",
      ink: "#15181c",
      "ink-soft": "#565e68",
      accent: "#1d5bd0",
      "on-accent": "#ffffff",
      "accent-soft": "#e3ecfd",
      good: "#17693f",
      danger: "#b52a23",
    },
    dark: {
      ground: "#121417",
      surface: "#1e2126",
      ink: "#f1f3f5",
      "ink-soft": "#a7afb9",
      accent: "#8fb6ff",
      "on-accent": "#0c1a35",
      "accent-soft": "#22314d",
      good: "#74d5a5",
      danger: "#ff9d93",
    },
    fonts: { title: "Inter", text: "Inter" },
    fallback: "sans-serif",
    titleWeight: 650,
    radius: { small: 6, control: 10, card: 16 },
  },
  paper: {
    light: {
      ground: "#f6f0e4",
      surface: "#fffaf0",
      ink: "#2a211a",
      "ink-soft": "#685a4c",
      accent: "#98391c",
      "on-accent": "#fff8ef",
      "accent-soft": "#f0dccb",
      good: "#46632b",
      danger: "#a3241b",
    },
    dark: {
      ground: "#1c1713",
      surface: "#29221c",
      ink: "#f4ebdd",
      "ink-soft": "#bcad9a",
      accent: "#f2a581",
      "on-accent": "#34140a",
      "accent-soft": "#45291d",
      good: "#b6cf8e",
      danger: "#ffa092",
    },
    fonts: { title: "Newsreader", text: "Source Sans 3" },
    fallback: "serif",
    titleWeight: 500,
    radius: { small: 2, control: 4, card: 6 },
  },
  bright: {
    light: {
      ground: "#fcfdf5",
      surface: "#eaf6d3",
      ink: "#10251a",
      "ink-soft": "#465c4e",
      accent: "#08693f",
      "on-accent": "#ffffff",
      "accent-soft": "#d3f06a",
      good: "#08693f",
      danger: "#b5203b",
    },
    dark: {
      ground: "#0c1d15",
      surface: "#173023",
      ink: "#f2faec",
      "ink-soft": "#a8c3b0",
      accent: "#c9ef57",
      "on-accent": "#17260a",
      "accent-soft": "#294a31",
      good: "#82e3ac",
      danger: "#ff97a5",
    },
    fonts: { title: "Bricolage Grotesque", text: "DM Sans" },
    fallback: "sans-serif",
    titleWeight: 700,
    radius: { small: 12, control: 24, card: 32 },
  },
};
