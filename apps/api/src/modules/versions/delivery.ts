import type { VersionPart, VersionPlace } from "../screens";

/** One delivery's part of a baseline: the screens whose latest delivery it is, as they were then. */
interface Delivered {
  at: string;
  by: string | null;
  /** The key of its sheet in `Baseline.sheets`; `null` for a project that had none. */
  sheet: string | null;
  screens: Pick<VersionPlace, "id" | "title" | "path" | "fileKey" | "sha256" | "parts">[];
  /** Those its screens showed, by their own files or by a part's. */
  parts: VersionPart[];
}

/**
 * What a board's screens were at their last delivery (HIS-08). Each delivery carries on the one
 * before it, so the newest alone is read and the others leave as any automatic version.
 */
export interface Baseline {
  deliveries: Delivered[];
  /** The project's sheets as they were, by SHA-256: a version holds no other copy of them. */
  sheets: Record<string, string>;
}

/** What the sheets and the parts of a baseline weigh at most: telling what changed since reads each. */
const MOST_BYTES = 4_000_000;
/** A sheet weighs no less: the board's own is compared with each, whatever little it held. */
const SHEET_BYTES = 50_000;

/**
 * The baseline once some screens are delivered: theirs is now, every other's stays, but for the
 * oldest that would pass `MOST_BYTES`, forgotten as if never delivered.
 */
export function carriedOn(
  before: Baseline | null,
  now: Omit<Delivered, "sheet"> & { sheet: { sha256: string; text: string } | null },
): Baseline {
  const taken = new Set(now.screens.map((screen) => screen.id));
  const { sheet, ...delivery } = now;
  const all = [
    { ...delivery, sheet: sheet?.sha256 ?? null },
    ...(before?.deliveries ?? []).flatMap((one) => {
      const screens = one.screens.filter((screen) => !taken.has(screen.id));
      return screens.length ? [{ ...one, screens }] : [];
    }),
  ];
  const texts = { ...before?.sheets, ...(sheet ? { [sheet.sha256]: sheet.text } : {}) };
  const sheets = new Map<string, string>();
  let room = MOST_BYTES;
  const deliveries = all.filter(({ sheet: sha256, parts }, at) => {
    const text = sha256 === null || sheets.has(sha256) ? null : (texts[sha256] ?? "");
    room -= JSON.stringify(parts).length + (text === null ? 0 : Math.max(SHEET_BYTES, text.length));
    // The one just made stays, whatever it weighs.
    if (room < 0 && at > 0) return false;
    if (sha256 !== null && text !== null) sheets.set(sha256, text);
    return true;
  });
  return { deliveries, sheets: Object.fromEntries(sheets) };
}

/** What some screens show now, as one name: their files, the parts they include, the sheet. */
export function stateOf(
  screens: readonly { id: string; fileSha256: string; parts: readonly string[] }[],
  parts: ReadonlyMap<string, string>,
  sheet: string | null,
): string {
  const lines = screens.map((row) => `${row.id} ${row.fileSha256}`);
  for (const path of new Set(screens.flatMap((row) => row.parts)))
    lines.push(`${path} ${parts.get(path) ?? ""}`);
  return new Bun.CryptoHasher("sha256")
    .update([...lines.sort(), sheet ?? ""].join("\n"))
    .digest("hex");
}

/** The files a baseline names, held while its version lives. */
export const filesOf = (baseline: Baseline) =>
  baseline.deliveries.flatMap((one) => [...one.screens, ...one.parts].map((file) => file.fileKey));
