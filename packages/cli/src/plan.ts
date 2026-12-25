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
        ? `${warning.host} n'est pas chargé : lie plutôt \`fonts/${warning.font}.css\`.`
        : `${warning.host} n'est pas chargé : lie la feuille d'une famille, \`fonts/<famille>.css\`, n'importe laquelle de Google Fonts par son nom en minuscules.`;
    case "font_absent":
      return `${warning.family} n'est pas une famille de Google Fonts : ajoute son fichier woff2 au dossier, \`assets/${warning.slug}.woff2\`, et déclare-le avec @font-face.`;
    case "external":
      return `${warning.host} n'est pas chargé : un écran charge les fichiers d'un autre site en https seulement, et n'ouvre aucun cadre d'une autre page (une vidéo intégrée, une carte). Lie le fichier lui-même, ou ajoute-le dans \`assets/\`.`;
    case "data_address":
      return "une adresse data: longue se relit à chaque lecture de l'écran : ajoute le fichier dans `assets/` et lie-le de là.";
    case "font_unknown":
      return `\`${warning.path}\` ne nomme aucune famille de Google Fonts : une famille se lie par son nom en minuscules, ses espaces en tirets (\`fonts/dm-sans.css\`).`;
    case "asset_missing":
      return `Ajoute \`${warning.path}\` au dossier : l'écran le lie, le projet ne l'a pas encore.`;
    case "variables_missing":
      return "Écris `variables.css` dans le dossier : l'écran le lie, le projet n'en a pas encore.";
    case "viewport_bound":
      return "un bloc a la hauteur de l'écran (`vh`) et un élément est fixe : la page est dessinée en entier, mais l'élément fixe reste sur le premier écran, pas en bas de la page. Donne au bloc la hauteur de son contenu, pas celle de l'écran.";
    case "scrolls_inside":
      return "un bloc défile à l'intérieur de la page : le tableau la dessine à son cadre et coupe ce que ce bloc cache. Laisse le document défiler.";
    case "past_height":
      return `la page dépasse ${warning.max} px : le tableau la coupe là. Partage-la en plusieurs écrans.`;
  }
}

/** What does not hold in a screen, said to the agent: what is at fault, and what to do. */
export function faultOf({ kind, named, count }: ScreenFaultDTO): string {
  const others = count - named.length;
  const words = named.map((name) => `« ${name} »`).join(", ");
  const those = others > 0 ? `${words} et ${others} autre${others > 1 ? "s" : ""}` : words;
  switch (kind) {
    case "too_wide":
      return `plus large que le cadre, la page défile de côté : ${those}.`;
    case "text_unfit":
      return `texte coupé, ou qui sort de son bloc : ${those}. Laisse le bloc suivre son texte.`;
    case "texts_overlap":
      return `textes l'un sur l'autre : ${those}.`;
    case "small_target":
      return `moins de 24 px, et un autre bouton contre lui : ${those}. Agrandis-le, ou écarte-les.`;
    case "link_broken":
      return `un lien ouvre un écran que le tableau n'a pas : ${those}. Écris-le, ou lie un autre écran.`;
    default:
      // A board newer than this command names more.
      return `${kind} : ${those}.`;
  }
}

const kilobytes = (size: number) => `${Math.max(1, Math.round(size / 1024))} Ko`;

/** `PLAN.md`: the board's outline as the agent reads it, rewritten at each change, never sent. */
export function renderPlan(outline: BoardOutlineDTO, notes: PlanNotes): string {
  const lines = [
    `# ${outline.name}`,
    "",
    "Ce que contient le tableau, réécrit par boardy à chaque changement. Ne modifie pas ce fichier : il n'est jamais envoyé.",
    "",
  ];
  if (notes.refused.size > 0 || notes.badNames.size > 0 || notes.conflicts.length > 0) {
    lines.push("## À regarder", "");
    for (const [path, reason] of notes.refused)
      lines.push(`- \`${path}\` n'est pas parti : ${reason}`);
    for (const [path, reason] of notes.badNames) lines.push(`- \`${path}\` ignoré : ${reason}`);
    for (const { copy, path } of notes.conflicts)
      lines.push(
        `- \`${path}\` a été changé sur le tableau pendant que tu le modifiais : sa version gagne, la tienne est dans \`${copy}\`.`,
      );
    lines.push("");
  }
  lines.push("## Écrans", "");
  if (outline.screens.length === 0) lines.push("Aucun écran pour l'instant.");
  let page: string | null = null;
  for (const screen of outline.screens) {
    if (screen.page !== page) {
      page = screen.page;
      lines.push(`### ${page}`, "");
    }
    const where = screen.sections.length > 0 ? ` (${screen.sections.join(" > ")})` : "";
    const missing =
      screen.missingParts.length > 0
        ? ` Parties manquantes : ${screen.missingParts.map((name) => `\`${name}\``).join(", ")}.`
        : "";
    const warnings = screen.warnings
      .map((warning) => ` Attention : ${warningOf(warning)}`)
      .join("");
    const faults = screen.faults.map((fault) => ` À corriger : ${faultOf(fault)}`).join("");
    lines.push(`- \`${screen.path}\` : ${screen.title}${where}.${missing}${warnings}${faults}`);
  }
  lines.push("", "## Parties", "");
  if (outline.parts.length === 0) lines.push("Aucune partie pour l'instant.");
  for (const part of outline.parts) {
    const used =
      part.usedBy.length > 0
        ? `incluse par ${part.usedBy.map((path) => `\`${path}\``).join(", ")}`
        : "incluse par aucun écran";
    lines.push(`- \`${part.path}\` : ${used}.`);
  }
  lines.push(
    "",
    "## Variables",
    "",
    outline.variables.sha256 === null
      ? "`variables.css` n'est pas encore écrit."
      : "`variables.css` : la feuille de variables du projet, partagée par tous ses tableaux.",
    "",
    "## Fichiers",
    "",
  );
  if (outline.assets.length === 0) lines.push("Aucun fichier pour l'instant.");
  for (const asset of outline.assets) lines.push(`- \`${asset.path}\` (${kilobytes(asset.size)})`);
  return `${lines.join("\n")}\n`;
}
