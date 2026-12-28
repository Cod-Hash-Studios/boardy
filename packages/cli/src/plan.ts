import type {
  BoardOutlineDTO,
  ScreenFaultDTO,
  ScreenWarningDTO,
} from "@app/types/modules/screens/dto";

/** What `PLAN.md` says beside the outline: the files refused, the names ignored, the copies set aside. */
export interface PlanNotes {
  /** A file the API refused, or a target outside the link: its path and the sentence. */
  refused: ReadonlyMap<string, string>;
  /** A name the board refuses, said once. */
  badNames: ReadonlyMap<string, string>;
  /** A local copy set aside: the copy's path and the file it was. */
  conflicts: readonly { copy: string; path: string }[];
}

/** A load the screen's origin refuses, said to the agent: the file to put in this folder instead. */
export function warningOf(warning: ScreenWarningDTO): string {
  switch (warning.kind) {
    case "font_host":
      return warning.font
        ? `${warning.host} is not loaded: link \`fonts/${warning.font}.css\` instead.`
        : `${warning.host} is not loaded: link a family's sheet, \`fonts/<family>.css\`, any of Google Fonts by its name in lowercase.`;
    case "font_absent":
      return `${warning.family} is not a Google Fonts family: add its woff2 file to the folder, \`assets/${warning.slug}.woff2\`, and declare it with @font-face.`;
    case "external":
      return `${warning.host} is not loaded: a screen loads another site's files over https alone, and opens no frame of another page (an embedded video, a map). Link the file itself, or add it to \`assets/\`.`;
    case "data_address":
      return "a long data: address is read again each time the screen is: add the file to `assets/` and link it from there.";
    case "font_unknown":
      return `\`${warning.path}\` names no Google Fonts family: a family is linked by its name in lowercase, its spaces as hyphens (\`fonts/dm-sans.css\`).`;
    case "asset_missing":
      return `Add \`${warning.path}\` to the folder: the screen links it, the project does not have it yet.`;
    case "variables_missing":
      return "Write `variables.css` in the folder: the screen links it, the project has none yet.";
    case "viewport_bound":
      return "a block has the viewport's height (`vh`) and an element is fixed: the page is drawn whole, but the fixed element stays on the first viewport, not at the bottom of the page. Give the block the height of its content, not the viewport's.";
    case "scrolls_inside":
      return "a block scrolls inside the page: the board draws it at its frame and cuts what this block hides. Let the document scroll.";
    case "past_height":
      return `the page goes past ${warning.max} px: the board cuts it there. Split it into several screens.`;
  }
}

/** What does not hold in a screen, said to the agent: what is at fault, and what to do. */
export function faultOf({ kind, named, count }: ScreenFaultDTO): string {
  const others = count - named.length;
  const words = named.map((name) => `“${name}”`).join(", ");
  const those = others > 0 ? `${words} and ${others} other${others > 1 ? "s" : ""}` : words;
  switch (kind) {
    case "too_wide":
      return `wider than the frame, the page scrolls sideways: ${those}.`;
    case "text_unfit":
      return `text cut, or out of its block: ${those}. Let the block follow its text.`;
    case "texts_overlap":
      return `texts over one another: ${those}.`;
    case "small_target":
      return `under 24 px, with another button against it: ${those}. Make it larger, or move them apart.`;
    case "link_broken":
      return `a link opens a screen the board does not have: ${those}. Write it, or link another screen.`;
    default:
      // A board newer than this command names more.
      return `${kind}: ${those}.`;
  }
}

const kilobytes = (size: number) => `${Math.max(1, Math.round(size / 1024))} KB`;

/** `PLAN.md`: the board's outline as the agent reads it, rewritten at each change, never sent. */
export function renderPlan(outline: BoardOutlineDTO, notes: PlanNotes): string {
  const lines = [
    `# ${outline.name}`,
    "",
    "What the board holds, rewritten by boardy at each change. Do not change this file: it is never sent.",
    "",
  ];
  if (notes.refused.size > 0 || notes.badNames.size > 0 || notes.conflicts.length > 0) {
    lines.push("## To look at", "");
    for (const [path, reason] of notes.refused) lines.push(`- \`${path}\` was not sent: ${reason}`);
    for (const [path, reason] of notes.badNames) lines.push(`- \`${path}\` ignored: ${reason}`);
    for (const { copy, path } of notes.conflicts)
      lines.push(
        `- \`${path}\` was changed on the board while you were changing it: its version wins, yours is in \`${copy}\`.`,
      );
    lines.push("");
  }
  lines.push("## Screens", "");
  if (outline.screens.length === 0) lines.push("No screen yet.");
  let page: string | null = null;
  for (const screen of outline.screens) {
    if (screen.page !== page) {
      page = screen.page;
      lines.push(`### ${page}`, "");
    }
    const where = screen.sections.length > 0 ? ` (${screen.sections.join(" > ")})` : "";
    const missing =
      screen.missingParts.length > 0
        ? ` Missing parts: ${screen.missingParts.map((name) => `\`${name}\``).join(", ")}.`
        : "";
    const warnings = screen.warnings.map((warning) => ` Warning: ${warningOf(warning)}`).join("");
    const faults = screen.faults.map((fault) => ` To correct: ${faultOf(fault)}`).join("");
    lines.push(`- \`${screen.path}\`: ${screen.title}${where}.${missing}${warnings}${faults}`);
  }
  lines.push("", "## Parts", "");
  if (outline.parts.length === 0) lines.push("No part yet.");
  for (const part of outline.parts) {
    const used =
      part.usedBy.length > 0
        ? `included by ${part.usedBy.map((path) => `\`${path}\``).join(", ")}`
        : "included by no screen";
    lines.push(`- \`${part.path}\`: ${used}.`);
  }
  lines.push(
    "",
    "## Variables",
    "",
    outline.variables.sha256 === null
      ? "`variables.css` is not written yet."
      : "`variables.css`: the project's variables sheet, shared by all its boards.",
    "",
    "## Files",
    "",
  );
  if (outline.assets.length === 0) lines.push("No file yet.");
  for (const asset of outline.assets) lines.push(`- \`${asset.path}\` (${kilobytes(asset.size)})`);
  return `${lines.join("\n")}\n`;
}
