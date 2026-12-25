import type { Locale } from "@app/types";
import type { DesignKit } from "@app/types/modules/design/enums";
import { KIT_COLORS, KIT_LOOKS, type KitColor } from "@app/types/modules/design/kits";

/**
 * The design systems a board may start from (DSG-21): one set of components and of screens, written
 * by tokens alone, and a sheet for each kit. What a person reads of them is in their language, the
 * names a file is called by too.
 */

const WORDS = {
  fr: {
    button: {
      name: "bouton",
      variant: "variante",
      variants: ["principal", "secondaire", "discret"],
      size: "taille",
      sizes: ["normal", "grand"],
      icon: "icone",
      text: "Envoyer",
    },
    field: {
      name: "champ",
      label: "libelle",
      help: "aide",
      text: "Adresse e-mail",
      hint: "Pour t'écrire quand c'est prêt.",
      error: "Cette adresse a déjà un compte.",
      sample: "camille@exemple.fr",
      state: "erreur",
    },
    card: {
      name: "carte",
      tone: "fond",
      tones: ["calme", "accent"],
      title: "titre",
      text: "Ce qui va ensemble se lit ensemble.",
      heading: "Une carte",
    },
    badge: {
      name: "pastille",
      tone: "ton",
      tones: ["neutre", "accent", "reussi", "danger"],
      texts: ["Brouillon", "Nouveau", "Payé", "En retard"],
    },
    notice: {
      name: "message",
      tone: "ton",
      tones: ["info", "reussi", "danger"],
      title: "titre",
      texts: [
        ["Une mise à jour est prête", "Elle s'installe à la prochaine ouverture."],
        ["C'est enregistré", "Toute l'équipe voit la nouvelle version."],
        ["L'envoi n'a pas abouti", "Vérifie la connexion, puis réessaie."],
      ],
    },
    nav: {
      name: "navigation",
      brand: "marque",
      actions: "actions",
      label: "Navigation principale",
      brandText: "Atelier",
      links: ["Accueil", "Projets", "Équipe"],
      action: "Nouveau projet",
    },
    colors: { path: "systeme-couleurs.html", title: "Couleurs" },
    texts: { path: "systeme-textes-et-formes.html", title: "Textes et formes" },
    parts: { path: "systeme-composants.html", title: "Composants" },
    themes: ["Clair", "Sombre"],
    roles: {
      ground: "Le fond de la page",
      surface: "Une carte, un champ, posés sur la page",
      ink: "Le texte",
      "ink-soft": "Le texte secondaire",
      accent: "L'action principale, les liens",
      "on-accent": "Le texte posé sur l'accent",
      "accent-soft": "Une sélection, une mise en avant",
      good: "Ce qui a réussi",
      danger: "Une erreur, une suppression",
    } satisfies Record<KitColor, string>,
    sizes: {
      display: "Le titre d'une page",
      title: "Le titre d'une section",
      lead: "Une phrase d'introduction, un peu plus grande que le reste",
      body: "Le texte courant. Il se lit sans effort sur trois lignes comme sur trente, avec assez d'air entre elles.",
      caption: "Une légende, une date, un détail",
    },
    spaces: "Les espaces",
    corners: "Les arrondis",
    lifted: "Le relief",
  },
  en: {
    button: {
      name: "button",
      variant: "variant",
      variants: ["primary", "secondary", "quiet"],
      size: "size",
      sizes: ["normal", "large"],
      icon: "icon",
      text: "Send",
    },
    field: {
      name: "field",
      label: "label",
      help: "help",
      text: "Email address",
      hint: "We write to you once it is ready.",
      error: "This address already has an account.",
      sample: "camille@example.com",
      state: "error",
    },
    card: {
      name: "card",
      tone: "tone",
      tones: ["calm", "accent"],
      title: "title",
      text: "What belongs together reads together.",
      heading: "A card",
    },
    badge: {
      name: "badge",
      tone: "tone",
      tones: ["neutral", "accent", "good", "danger"],
      texts: ["Draft", "New", "Paid", "Overdue"],
    },
    notice: {
      name: "notice",
      tone: "tone",
      tones: ["info", "good", "danger"],
      title: "title",
      texts: [
        ["An update is ready", "It installs the next time you open the app."],
        ["Saved", "The whole team sees the new version."],
        ["It could not be sent", "Check the connection, then try again."],
      ],
    },
    nav: {
      name: "navigation",
      brand: "brand",
      actions: "actions",
      label: "Main navigation",
      brandText: "Atelier",
      links: ["Home", "Projects", "Team"],
      action: "New project",
    },
    colors: { path: "system-colours.html", title: "Colours" },
    texts: { path: "system-text-and-shapes.html", title: "Text and shapes" },
    parts: { path: "system-components.html", title: "Components" },
    themes: ["Light", "Dark"],
    roles: {
      ground: "The page's ground",
      surface: "A card or a field, laid on the page",
      ink: "Text",
      "ink-soft": "Secondary text",
      accent: "The main action, links",
      "on-accent": "Text laid on the accent",
      "accent-soft": "A selection, a highlight",
      good: "What succeeded",
      danger: "An error, a deletion",
    } satisfies Record<KitColor, string>,
    sizes: {
      display: "The title of a page",
      title: "The title of a section",
      lead: "An opening sentence, a little larger than the rest",
      body: "Running text. It reads without effort over three lines as over thirty, with enough air between them.",
      caption: "A caption, a date, a detail",
    },
    spaces: "Spaces",
    corners: "Corners",
    lifted: "Lift",
  },
} as const;
type Words = (typeof WORDS)[Locale];

const SIZES = { caption: 13, body: 16, lead: 20, title: 28, display: 52 };
const SPACES = [4, 8, 12, 16, 24, 32, 48, 64];
const CORNERS = ["small", "control", "card"] as const;

/** `Source Sans 3`, as a screen links it: `fonts/source-sans-3.css`. */
const slugOf = (family: string) => family.toLowerCase().replaceAll(" ", "-");

/** A kit's sheet: custom properties alone, its dark values under `data-theme="dark"`. */
function sheetOf(kit: DesignKit): string {
  const { light, dark, fonts, fallback, titleWeight, radius } = KIT_LOOKS[kit];
  const colors = (of: Record<KitColor, string>) =>
    KIT_COLORS.map((name): [string, string] => [name, of[name]]);
  const block = (selector: string, tokens: [string, string | number][]) =>
    `${selector} {\n${tokens.map(([name, value]) => `  --${name}: ${value};\n`).join("")}}\n`;
  return [
    block(":root", [
      ...colors(light),
      ["font-title", `"${fonts.title}", ${fallback}`],
      ["font-text", `"${fonts.text}", sans-serif`],
      ["title-weight", titleWeight],
      ...Object.entries(SIZES).map(([name, px]): [string, string] => [`text-${name}`, `${px}px`]),
      ...SPACES.map((px): [string, string] => [`space-${px}`, `${px}px`]),
      ...CORNERS.map((name): [string, string] => [`radius-${name}`, `${radius[name]}px`]),
      ["shadow-raised", "0 1px 2px rgb(0 0 0 / 0.08), 0 8px 24px rgb(0 0 0 / 0.1)"],
    ]),
    block('[data-theme="dark"]', colors(dark)),
  ].join("\n");
}

/** Each setting's first value is its default; `once`: the one a screen shows once at most. */
const settingsOf = (
  settings: Record<string, readonly string[]>,
  states: readonly string[] = [],
  once?: string,
) =>
  JSON.stringify({
    settings: Object.fromEntries(
      Object.entries(settings).map(([name, values]) => [
        name,
        { values, default: values[0], ...(name === once ? { once: [values[0]] } : {}) },
      ]),
    ),
    states,
  });

const part = (spec: string, style: string, html: string) =>
  `<script type="application/json" data-cb-component>\n${spec}\n</script>\n<style>\n${style.trim()}\n</style>\n${html.trim()}\n`;

const FOCUS = "outline: 3px solid var(--accent); outline-offset: 2px;";

function button({ button: w }: Words): string {
  const [, secondary, quiet] = w.variants;
  const c = `.${w.name}`;
  return part(
    settingsOf(
      { [w.variant]: w.variants, [w.size]: w.sizes },
      ["hover", "focus", "disabled"],
      w.variant,
    ),
    `
${c} { display: inline-flex; align-items: center; justify-content: center; gap: var(--space-8); min-height: 44px; padding: 0 var(--space-24); border: 0; border-radius: var(--radius-control); background: var(--accent); color: var(--on-accent); font-family: var(--font-text); font-size: var(--text-body); font-weight: 600; text-decoration: none; cursor: pointer; }
${c}[data-${w.variant}="${secondary}"] { background: var(--accent-soft); color: var(--ink); }
${c}[data-${w.variant}="${quiet}"] { background: none; color: var(--accent); }
${c}[data-${w.size}="${w.sizes[1]}"] { min-height: 56px; padding: 0 var(--space-32); font-size: var(--text-lead); }
${c}:hover, ${c}[data-state="hover"] { filter: brightness(0.94); }
${c}:focus-visible, ${c}[data-state="focus"] { ${FOCUS} }
${c}:disabled, ${c}[data-state="disabled"] { background: var(--surface); color: var(--ink-soft); cursor: default; filter: none; }`,
    `<button type="button" class="${w.name}"><slot name="${w.icon}"></slot><slot>${w.text}</slot></button>`,
  );
}

function field({ field: w }: Words): string {
  const c = `.${w.name}`;
  return part(
    settingsOf({}, ["focus", w.state]),
    `
${c} { display: grid; gap: var(--space-8); font-family: var(--font-text); color: var(--ink); }
${c}-${w.label} { font-size: var(--text-body); font-weight: 600; }
${c} input { min-height: 48px; width: 100%; box-sizing: border-box; padding: 0 var(--space-16); border: 0; border-radius: var(--radius-control); background: var(--surface); box-shadow: inset 0 0 0 1px var(--ink-soft); color: inherit; font: inherit; font-size: var(--text-body); }
${c} input:focus-visible, ${c}[data-state="focus"] input { ${FOCUS} }
${c}-${w.help} { font-size: var(--text-caption); color: var(--ink-soft); }
${c}[data-state="${w.state}"] input { box-shadow: inset 0 0 0 2px var(--danger); }
${c}[data-state="${w.state}"] ${c}-${w.help} { color: var(--danger); }`,
    `<label class="${w.name}"><span class="${w.name}-${w.label}"><slot name="${w.label}">${w.text}</slot></span><slot><input type="text" value="${w.sample}"></slot><span class="${w.name}-${w.help}"><slot name="${w.help}">${w.hint}</slot></span></label>`,
  );
}

function card({ card: w }: Words): string {
  const c = `.${w.name}`;
  return part(
    settingsOf({ [w.tone]: w.tones }),
    `
${c} { display: grid; gap: var(--space-12); padding: var(--space-24); border-radius: var(--radius-card); background: var(--surface); color: var(--ink); font-family: var(--font-text); font-size: var(--text-body); line-height: 1.5; }
${c}[data-${w.tone}="${w.tones[1]}"] { background: var(--accent-soft); }
${c}-${w.title} { margin: 0; font-family: var(--font-title); font-size: var(--text-lead); font-weight: var(--title-weight); line-height: 1.25; }`,
    `<article class="${w.name}"><h3 class="${w.name}-${w.title}"><slot name="${w.title}">${w.heading}</slot></h3><div><slot>${w.text}</slot></div></article>`,
  );
}

function badge({ badge: w }: Words): string {
  const [, accent, good, danger] = w.tones;
  const c = `.${w.name}`;
  return part(
    settingsOf({ [w.tone]: w.tones }),
    `
${c} { display: inline-flex; align-items: center; min-height: 28px; padding: 0 var(--space-12); border-radius: var(--radius-small); background: var(--surface); color: var(--ink); font-family: var(--font-text); font-size: var(--text-caption); font-weight: 600; }
${c}[data-${w.tone}="${accent}"] { background: var(--accent-soft); }
${c}[data-${w.tone}="${good}"] { color: var(--good); }
${c}[data-${w.tone}="${danger}"] { color: var(--danger); }`,
    `<span class="${w.name}"><slot>${w.texts[0]}</slot></span>`,
  );
}

function notice({ notice: w }: Words): string {
  const [, good, danger] = w.tones;
  const c = `.${w.name}`;
  return part(
    settingsOf({ [w.tone]: w.tones }),
    `
${c} { display: grid; grid-template-columns: auto 1fr; gap: var(--space-4) var(--space-12); padding: var(--space-16) var(--space-24); border-radius: var(--radius-control); background: var(--surface); color: var(--ink); font-family: var(--font-text); font-size: var(--text-body); line-height: 1.5; }
${c}::before { content: ""; width: 10px; height: 10px; margin-top: 7px; border-radius: 50%; background: var(--accent); }
${c}[data-${w.tone}="${good}"]::before { background: var(--good); }
${c}[data-${w.tone}="${danger}"]::before { background: var(--danger); }
${c}-${w.title} { font-weight: 600; }
${c}-text { grid-column: 2; color: var(--ink-soft); }`,
    `<div class="${w.name}" role="status"><span class="${w.name}-${w.title}"><slot name="${w.title}">${w.texts[0][0]}</slot></span><span class="${w.name}-text"><slot>${w.texts[0][1]}</slot></span></div>`,
  );
}

function nav({ nav: w, button: b }: Words): string {
  const c = `.${w.name}`;
  return part(
    settingsOf({}),
    `
${c} { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-12) var(--space-32); padding: var(--space-16) var(--space-32); background: var(--ground); color: var(--ink); font-family: var(--font-text); font-size: var(--text-body); }
${c}-${w.brand} { font-family: var(--font-title); font-size: var(--text-lead); font-weight: var(--title-weight); }
${c} nav { display: flex; flex: 1; flex-wrap: wrap; gap: var(--space-4) var(--space-24); }
${c} nav a { display: inline-flex; align-items: center; min-height: 44px; color: var(--ink-soft); text-decoration: none; }
${c} nav a:hover, ${c} nav a[aria-current="page"] { color: var(--ink); }
${c} nav a:focus-visible { ${FOCUS} }`,
    `<header class="${w.name}"><span class="${w.name}-${w.brand}"><slot name="${w.brand}">${w.brandText}</slot></span><nav aria-label="${w.label}"><slot>${w.links.map((link, at) => `<a href="#"${at === 0 ? ' aria-current="page"' : ""}>${link}</a>`).join("")}</slot></nav><slot name="${w.actions}"><cb-${b.name}>${w.action}</cb-${b.name}></slot></header>`,
  );
}

/** A screen of the design system: the light look, then the dark one, each over its own ground. */
function page(
  kit: DesignKit,
  locale: Locale,
  title: string,
  style: string,
  halves: readonly string[],
): string {
  const { fonts } = KIT_LOOKS[kit];
  const links = [...new Set([fonts.title, fonts.text])].map(
    (family) => `<link rel="stylesheet" href="fonts/${slugOf(family)}.css">`,
  );
  return `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
${links.join("\n")}
<link rel="stylesheet" href="variables.css">
<style>
body { display: flex; flex-direction: column; min-height: 100vh; margin: 0; background: var(--ground); font-family: var(--font-text); font-size: var(--text-body); line-height: 1.5; }
section { flex: 1 0 auto; padding: var(--space-64); background: var(--ground); color: var(--ink); }
h1, h2 { margin: 0; font-family: var(--font-title); font-weight: var(--title-weight); line-height: 1.15; text-wrap: balance; }
h1 { font-size: var(--text-display); letter-spacing: -0.02em; }
h2 { margin: var(--space-48) 0 var(--space-24); font-size: var(--text-title); }
p { margin: 0; }
.soft { color: var(--ink-soft); }
${style.trim()}
</style>
</head>
<body>
${halves.map((half, at) => `<section${at === 1 ? ' data-theme="dark"' : ""}>\n${half.trim()}\n</section>`).join("\n")}
</body>
</html>
`;
}

/** A look in each theme the project has: without a dark one, its half would show the light one again. */
const halvesOf = (w: Words, title: string, dark: boolean, half: (title: string) => string) =>
  dark ? w.themes.map((theme) => half(`${title}, ${theme.toLowerCase()}`)) : [half(title)];

function colors(kit: DesignKit, locale: Locale, w: Words, dark: boolean): string {
  const half = (title: string) => `
<h1>${title}</h1>
<ul class="colors">
${KIT_COLORS.map((name) => `<li><span class="color" style="background: var(--${name})"></span><strong>${name}</strong><p class="soft">${w.roles[name]}</p></li>`).join("\n")}
</ul>`;
  return page(
    kit,
    locale,
    w.colors.title,
    `
.colors { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: var(--space-32) var(--space-24); margin: var(--space-48) 0 0; padding: 0; list-style: none; }
.color { display: block; height: 112px; margin-bottom: var(--space-12); border-radius: var(--radius-card); box-shadow: var(--shadow-raised); }
.color[style*="--ground"] { box-shadow: inset 0 0 0 2px var(--surface), var(--shadow-raised); }`,
    halvesOf(w, w.colors.title, dark, half),
  );
}

function texts(kit: DesignKit, locale: Locale, w: Words): string {
  const { sizes } = w;
  return page(
    kit,
    locale,
    w.texts.title,
    `
.texts { display: grid; gap: var(--space-32); max-width: 720px; }
.title { font-size: var(--text-title); font-family: var(--font-title); font-weight: var(--title-weight); line-height: 1.2; }
.lead { font-size: var(--text-lead); }
.caption { font-size: var(--text-caption); }
.row { display: flex; flex-wrap: wrap; align-items: end; gap: var(--space-24); }
.row div { display: grid; justify-items: start; gap: var(--space-8); }
.space { display: block; height: 48px; background: var(--accent); }
.shape { display: block; width: 160px; height: 112px; background: var(--accent-soft); }
.lift { width: 240px; padding: var(--space-32); border-radius: var(--radius-card); background: var(--surface); box-shadow: var(--shadow-raised); }`,
    [
      `
<div class="texts">
<h1>${sizes.display}</h1>
<p class="title">${sizes.title}</p>
<p class="lead">${sizes.lead}</p>
<p>${sizes.body}</p>
<p class="caption soft">${sizes.caption}</p>
</div>
<h2>${w.spaces}</h2>
<div class="row">
${SPACES.map((px) => `<div><span class="space" style="width: var(--space-${px})"></span><span class="caption soft">space-${px}</span></div>`).join("\n")}
</div>
<h2>${w.corners}</h2>
<div class="row">
${CORNERS.map((name) => `<div><span class="shape" style="border-radius: var(--radius-${name})"></span><span class="caption soft">radius-${name}</span></div>`).join("\n")}
</div>
<h2>${w.lifted}</h2>
<p class="lift">shadow-raised</p>`,
    ],
  );
}

function components(kit: DesignKit, locale: Locale, w: Words, dark: boolean): string {
  const { button: b, field: f, card: c, badge: g, notice: n, nav: v } = w;
  const tag = (name: string, attributes: string, inside = "") =>
    `<cb-${name}${attributes && ` ${attributes}`}>${inside}</cb-${name}>`;
  const half = (title: string) => `
<h1>${title}</h1>
<h2>${v.name}</h2>
<div class="bar">${tag(v.name, "")}</div>
<h2>${b.name}</h2>
<div class="row">
${b.variants.map((variant) => tag(b.name, `${b.variant}="${variant}"`, b.text)).join("\n")}
${tag(b.name, 'state="focus"', b.text)}
${tag(b.name, 'state="disabled"', b.text)}
${tag(b.name, `${b.size}="${b.sizes[1]}"`, b.text)}
</div>
<h2>${f.name}</h2>
<div class="grid">
${tag(f.name, "")}
${tag(f.name, `state="${f.state}"`, `<span slot="${f.help}">${f.error}</span>`)}
</div>
<h2>${c.name}</h2>
<div class="grid">
${c.tones.map((tone) => tag(c.name, `${c.tone}="${tone}"`)).join("\n")}
</div>
<h2>${g.name}</h2>
<div class="row">
${g.tones.map((tone, at) => tag(g.name, `${g.tone}="${tone}"`, g.texts[at])).join("\n")}
</div>
<h2>${n.name}</h2>
<div class="grid">
${n.tones.map((tone, at) => tag(n.name, `${n.tone}="${tone}"`, `<span slot="${n.title}">${n.texts[at]?.[0]}</span>${n.texts[at]?.[1]}`)).join("\n")}
</div>`;
  return page(
    kit,
    locale,
    w.parts.title,
    `
h2::first-letter { text-transform: capitalize; }
.row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-16); }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); align-items: start; gap: var(--space-24); }
.bar { overflow: hidden; border-radius: var(--radius-card); box-shadow: var(--shadow-raised); }`,
    halvesOf(w, w.parts.title, dark, half),
  );
}

export interface KitScreen {
  path: string;
  title: string;
  html: string;
  w: number;
  h: number;
}

export interface Kit {
  css: string;
  /** By path: `parts/bouton.html`. */
  parts: Map<string, string>;
}

/** A kit's files, as one who reads `locale` calls them. */
export function kitOf(kit: DesignKit, locale: Locale): Kit {
  const w = WORDS[locale];
  const files = { button, field, card, badge, notice, nav };
  return {
    css: sheetOf(kit),
    parts: new Map(
      (Object.keys(files) as (keyof typeof files)[]).map((name) => [
        `parts/${w[name].name}.html`,
        files[name](w),
      ]),
    ),
  };
}

/** Its screens, for a project that has a dark theme or none. */
export function kitScreens(kit: DesignKit, locale: Locale, dark: boolean): KitScreen[] {
  const w = WORDS[locale];
  return (
    [
      [w.colors, colors, 1200, dark ? 1660 : 830],
      [w.texts, texts, 860, 1062],
      [w.parts, components, 1200, dark ? 2595 : 1298],
    ] as const
  ).map(([{ path, title }, draw, width, h]) => ({
    path,
    title,
    html: draw(kit, locale, w, dark),
    w: width,
    h,
  }));
}
