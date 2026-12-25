---
status: building
prefix: DSG
cells: {}
---

# The design system

## Intent

A design system comes out of what is drawn already, never the other way
round. An agent draws a page, its person likes it, and only then are its
colours, sizes and corners named: from what the files hold, by proposals one
takes or leaves.

## Who may

Whoever may `view` the board surveys it, an agent as a person. Whoever may
`edit` it changes its files and undoes a change; adding a token to the sheet
asks for `edit` on the project, whose every board shares it.

## Rules and scenarios

- **DSG-01** Given screens (named, a section's, a page's, or the whole
  board's), then a survey reads them and the parts they include, and says
  what they write in full: each colour, text size and corner, gathered with
  those close enough to be one, how often and in which files each stands,
  and the blocks drawn again and again. It changes nothing.

- **DSG-02** Given lines of a survey taken, each a token, its value and the
  values it replaces, then each opaque value they name becomes
  `var(--token)` in the screens asked for and their parts, a token the sheet
  lacks is added at its end, and a screen that loads no sheet is made to
  load it before any style of its own. Every other byte stays. All of it is
  one change: written whole or not at all, in its agent's pass of the history,
  each screen drawn again once.
- **DSG-03** Given a change, then undoing it gives each file it left back as
  it was, byte for byte; one written again since, or gone, keeps what it
  holds and is named. The tokens stay in the sheet, where a file may have
  named them since; so does a screen's link to the sheet while something it
  shows asks for one of its names.
- **DSG-04** Given the project's `variables.css`, then its custom properties
  are read as tokens, in the order written: what each is for (a colour, a
  text size, a spacing, a corner, a shadow, a font, or neither), its value,
  and its value under each `data-theme` that writes it again. What a sheet
  gives one place of the page alone is no token.
- **DSG-05** Given an agent writing a screen or a part that types a colour, a
  text size or a corner a token holds, then the answer to its write names the
  file, the token and the value, in one line. The write is never refused for
  it, nor by a check that fails.

- **DSG-06** Given a part `parts/bouton.html`, then `<cb-bouton>` in a
  screen, or in another part, shows it: the settings it is given are written
  on the part's one element (`data-variante="discret"`), and what it holds
  fills the part's `<slot>`s. The page served, its image and its export hold
  the HTML itself, no script. The part written again, or one it uses, every
  screen showing it is served at another address and drawn again. A page that
  uses no component is served as it was, byte for byte.
- **DSG-07** Given an agent writing a file that asks a component for what it
  does not have (a part the board lacks, a setting, a value, a state or a
  slot not declared, words where it shows none, a component in itself or too
  deep), or shows again what a screen shows once, a second main button
  ("What a component is"), then the answer names the file, the component and
  what it takes instead, in one line. The write is never refused for it.

- **DSG-08** Given a file that draws again what a part of the board holds,
  then the answer to its write names the file, the component and how often.
  In a survey, a block drawn again and again is told with the part it is, or
  with a name for the part it could be, and who may edit copies the words that
  ask their agent for it: the block by its name in the survey, the component,
  and every file that draws it. How those files write it is left out: an agent
  reads that in the survey, as data, never in what its person asks.

- **DSG-09** Given a board's components, then each is told with its settings,
  its states, what it can be given, what is wrong in its file and the
  screens that show it; and a page of the screens' origin shows it with each
  value and state side by side. A person of another organization is told of
  no such board, and the page's address signs its board alone.

- **DSG-10** Given `/boards/<id>/components`, then a person who may look at
  the board finds its components by name, each with the number of screens
  that show it; the one opened (`?name=`) with its values and states, those
  screens, each a link to it on the board, what is wrong in its file, and
  its settings to try, with the line that writes that use, to copy. The
  board's left panel draws each of them small, at rest, by its own page.

- **DSG-11** Given `/boards/<id>/survey`, then a person who may look at the
  board finds what its screens, or a page's (`?page=`), write in full: each
  colour to keep with the shades it gathers, the text sizes, the corners, and
  the blocks repeated. Who may edit leaves out the lines they do not want,
  names the new colours, and applies the rest as one change (DSG-02); the
  files left as they are say why. A line left and a name given are kept from
  one page to another, by the value they were given to, and a name not applied yet is asked about
  before the survey is left. The board's last change still in the files
  is told there, whoever made it, and undone from there (DSG-03).

- **DSG-12** Given a component, then each place that uses it by its tag is
  told, in a screen or another part, with what that use says itself. Changed
  *here*, one use alone takes a setting, a state or words, in the file that
  holds it, every other byte kept. Changed *everywhere*, the component's own
  file does: the values its settings take where a use says none, or its whole
  text; every screen showing it is drawn again, and a use keeps what it says
  itself. Each is read against the file its person saw (412 when it was
  written since, nothing written), stands in the history, and is undone byte
  for byte (DSG-03).

- **DSG-13** Given who may edit, then a component's settings are tried,
  changed *here* or changed *everywhere*, the number of its screens said
  before anything is written; a change is told with its undo, and over the
  board ⌘Z takes it back too (BRD-61). Its original
  is written again as text; when someone else wrote it meanwhile, nothing is
  saved and what was typed stays; leaving it unsaved asks first. Who may only
  look tries.

- **DSG-14** Given a screen, a part, or one element of it, then a developer
  or an agent reads it as React with Tailwind 4 classes: a class names the
  token wherever one holds the value, whether the file names it or writes it
  in full; each `<cb-…>`, and each part included, is a component with its
  props; a part is a function whose settings, states and slots are props. The
  project's tokens are read as files: `variables.css` as it stands, the
  Tailwind theme those classes name, and JSON, themes included.
- **DSG-15** Given a file whatever it holds, then its code runs nothing of
  it: a text, a value, a name or an address is written so that it stays one;
  scripts, `on…` handlers and addresses that run are left out, wherever they
  stand: a list of images, an SVG animation, a component's setting whatever it
  is called, its slot, a name cut to read otherwise (`src-doc`). An address
  whose scheme is not a known one is left out too, and so is a rule a
  developer's own tools would run (`@plugin`). A setting or a slot no prop can
  be named for is left out. A file two readers would not read alike is
  refused, never guessed.
- **DSG-16** Given a component, then a person or an agent may say which file
  of the project's repository holds it, and what that file exports. The code
  then imports it from there. The part looks as it did, on every screen, and
  the change is undone as any other (DSG-03).

- **DSG-17** Given `/boards/<id>/dev`, then a person who may look at the
  board reads that code beside the screen's picture, picks another screen of
  the page or a component, copies it or downloads it, and reads the tokens
  three ways. The board's bar opens it on what is selected: a screen, one of
  its elements, else the page's first screen. A component nobody placed says
  so, and `/boards/<id>/components` is where it is placed.

- **DSG-18** Given a delivery (HIS-08), then `/boards/<id>/dev` tells what
  changed since, and nothing else: each screen written, or showing a part or
  a token that changed, and why; each token with its old and new value, a
  theme's apart, and the number of screens that name it; each part, and the
  screens that show it; the screens gone. A part is new when no delivery holds
  it; one a screen took since its own is compared as last delivered with
  another. The open screen's code is shown
  before and after, both with the tokens of now. An agent reads the same:
  `outline` with `delivery`, `read` with `previous` as React.

- **DSG-19** Given the tokens tab at the board's left, then each token is
  drawn as what it is worth under the theme chosen, the base values or one of
  the `[data-theme]` the sheet writes: a colour as a swatch, a text size as
  letters that tall, a spacing as a bar that wide, a corner as a shape.
  Pressed, it says its name and its value. Who may write the project's files
  changes it there, a colour by its picker or any value typed, and what is
  typed under one theme stays while another shows, both marked, or while the
  panel is closed; leaving the board, or showing a version in its place, asks
  first. Nothing is written
  until they save: the screen selected, else the page's first, wears the values
  meanwhile (DSG-20). Saving writes `variables.css` once, the theme's own values
  alone replaced and the rest kept to the letter; the sentence that says it
  takes it back, as ⌘Z does (BRD-61). A sheet someone wrote since refuses it,
  what was typed kept.
  A theme is added under a name none has, starting from another: it copies the
  tokens some theme changes, or every colour when none does yet. Under the
  tokens, how many distinct values the board's screens write in full, and the
  way to its survey (DSG-11); a board too large to be read at once has the way
  alone.
- **DSG-20** Given a screen and a change not made yet, then its page is drawn
  with the change over it, in the frame a screen runs in, and no file, version
  or audit entry is written. A screen that does not read `variables.css` says
  a token changes nothing in it. From the survey, the lines taken are shown on
  the screen chosen among those read, as it is and as it would be, one in the
  place of the other, and applied from there.

- **DSG-21** Given a board of a project its reader may change, with no token or
  no component yet, then its left panel offers three kits, and so does the card
  of a new board's empty page, each drawn light and dark from its own values.
  The one chosen puts, in one write, the tokens the project lacks in
  `variables.css` with a dark theme, six components as the board's parts, and
  three screens that show them on the page open: colours, text and shapes,
  components. Names and words are in the reader's language.
  Nothing that stands is written over: a token keeps the project's value, a
  file under one of these names stays and is counted; a kit asked for again
  gives what is missing alone. A project that has tokens gets a theme's values
  only for a theme it has, and no dark half in the screens where it has no dark
  one. An agent is not offered this: it writes files. The dialog that makes a
  project does not ask for a kit: its components are a board's, and a new
  project has none yet.

- **DSG-22** Given another board of the organization that a person may look at,
  of this project or not, then who may change a board takes components from it,
  each copied as it stands with those it uses, the tokens they name and the
  images they show, all of it or nothing. The project's own values stay, so what
  is taken wears its colours, and nothing that stands is written over: a
  component, a token or an image under the same name is kept, and what differs is
  counted. Once the original changes, the components panel says which were taken
  from it; they are brought level there, from the file the person saw (412 when
  it was written since) and undone as any change (DSG-03). One changed here too
  is said so, and is written over only when chosen. A board out of a person's
  sight gives nothing, and its changes are not told.
- **DSG-23** Given a board open on a computer, then what its left panel lists and
  what its right one sets speak of the same thing. A component chosen among the
  components opens its sheet at the right, where an element's panel stands, with
  no page left: it is set everywhere first, or in one place, and leads to each
  screen that shows it, on this page or another. An element picked takes the
  sheet's place; one that uses a component is set by what the component takes
  first, and leads back to its sheet. A value that names a token leads to that
  token, its value open to change for the whole project, for who may change it.
  Who may only read the board sees where a component shows, and sets nothing.
- **DSG-24** Given tokens written elsewhere, a Tailwind 4 theme, a sheet of
  variables or a JSON in the Design Tokens Community Group's format, as Figma
  exports its variables, then who may change the project pastes, drops or
  chooses the file from the tokens tab, and reads first what it would do: the
  tokens the project lacks, each value it changes, before and after, those it
  leaves and why, and how many are the same already. Nothing is written until
  they import it, all of it as one change, which the sentence that says it takes
  back (DSG-03), as ⌘Z does (BRD-61). A sheet someone wrote since refuses it,
  and the window shows what the file would do to that one. The values that name
  no theme go to the theme they choose, a new one included. An agent does the
  same through the connector's `design`, by a link opened on the whole project.

### What changed since a delivery

- A token touches a screen that names it, or names one made of it
  (`--fond: var(--papier)`), in its file or in a part it shows. One changed for
  a width or for one place of the page counts as any other.
- Past 300 files or 12 MB, the tokens are told without their screens. The first
  200 tokens changed are told, and the first 200 parts, the others counted; a
  screen that shows one of those tokens alone names it all the same. Of a
  screen, 20 parts and 20 tokens are named, of a part 20 screens, the others
  counted; of a token's name and of its value, 500 signs.
- Rules the sheet holds beside its tokens are not compared. The picture a
  screen had is not kept: its code is what is compared.
- A line only pushed sideways by what wraps it is the same line.

### What a component is

```html
<script type="application/json" data-cb-component>
{ "settings": { "variante": { "values": ["principal", "discret"], "default": "principal",
                              "once": ["principal"] } },
  "states": ["hover", "disabled"] }
</script>
<style>.bouton[data-variante="discret"] { background: none }
.bouton:hover, .bouton[data-state="hover"] { opacity: .9 }</style>
<button class="bouton"><slot name="icone"></slot><slot>Envoyer</slot></button>
```

- The settings come first in the file, or there are none: any part is a
  component, whose tag takes no setting then. 20 settings, 40 values each
  (`"`, `&`, `<` and `>` aside), 10 states.
- `once` names the values a screen shows once at most: its main button's. They
  are counted in the page as it is served, the parts it includes among it, so
  the second one is told whichever file holds it. A kit's button declares its
  first variant so.
- One element bears the settings. Its styles stand beside it, written once in
  the page, before the page's own, which so keeps the last word.
- `state="hover"` on a use shows a state still: `data-state` on the element,
  which the style reads beside the browser's own.
- What places a use, and no setting of that name takes, goes to the element
  as it is: `class` and `style` beside its own, `id`, `href`, `title`, `role`,
  `tabindex`, `data-*`, `aria-*`, a script's `on…`.
- A child with `slot="icone"` goes to `<slot name="icone">`, the others to
  the unnamed one. Each slot shows what it is given once; given nothing, it
  shows what it holds.
- A component's file may use another: four files deep at most, and never one
  in itself; there the page holds an empty element naming it. What is written
  in a slot is the page's own and counts no level.
- Each use counts among the 1,000 parts and the 8 MB a page holds
  (Parts), and so does each its files use.
- `<boardy-part>` is as it was: its part as written, one level deep. The
  part's own `<cb-…>` are shown; a part that declares settings is included
  with their defaults.
- A comment or a script names no component: a tag of the page does.

### What the code says, and what it does not

- `"code": { "file": "src/components/ui/button.tsx", "name": "Button" }` beside
  the settings is where the repository holds a component. It is imported from
  `@/components/ui/button` (what stands in `src`, its extension aside), or from
  `"from"` when it says so. One with no file is named in a comment.
- The cascade is worked out: an element bears the classes of the rules that
  win, each side of a shorthand by itself, and a state or a width as Tailwind
  says it (`hover:`, `max-[600px]:`, `data-[variante=discret]:`).
- What an element alone cannot say (`.a + .b`, `.a:hover .b`, `@keyframes`,
  `@supports`, a theme's own rules) stays CSS, given beside the code, and the
  classes it names stay on the elements. So does a value no class can hold, as
  a `style`.
- A class no rule of the file or of the sheet styles is left out, unless the
  file loads Tailwind itself.
- Tailwind's reset is assumed: a margin the screen left to the browser is not
  in the code.
- A theme calls a token by its kind: `--papier` is `--color-papier`, so
  `bg-papier`. `--space-8` is `--spacing-space-8`: under its own number it
  would change what `p-8` is worth. A state a browser shows by itself
  (`hover`, `focus`, `active`) is no prop.
- An element taken alone does not bear what it inherits from around it.

### What a taken component keeps

- Its file is the original's, byte for byte, the file of a repository it names
  included. The two boards then live apart: neither writes in the other.
- What it uses under a name this board has already is this board's. A component
  that stays brings nothing: neither what it uses, nor its tokens.
- What it uses is read in its file each time, and a token counts wherever the
  file names it: a style, an SVG's attribute, a class.
- Rules `variables.css` holds beside its tokens do not come, nor does a theme the
  project lacks when it has tokens already. A theme's values are written in each
  way the project says that theme, the browser's own scheme included, 100 themes
  at most. A token the project gives its whole page for a width or in a layer is
  its own; one it gives in one place of the page stays there, and the value taken
  holds elsewhere.
- A value that leaves a bracket or a string open refuses the whole take: it
  would swallow what the project's sheet says after it.
- Where it comes from is said by the file both boards held, each file ever taken
  remembered: one an undo or a version gives back is known again, and one that
  stood before a take, put back, is the board's own. A copied board says nothing
  of it; the original's board purged, neither does this one.
- Adding a token or an image to a project asks the right to change that project;
  components that need neither ask the right to change the board alone.

### What an import takes, and what it leaves

- 1 MB of text, 4,000 values and 20 themes at most. What the project's sheet
  holds is changed where it stands, in every block that says it, and what it
  lacks goes at its end; every other byte stays, the blanks at its end aside.
- **A name and a plain value, never anything else.** An address, an `@import`,
  an expression, a function that is not one of CSS's own for numbers, colours,
  gradients and curves, `!important`, a word of the cascade (`inherit`), a value
  past 300 signs or one that leaves something open is left, and so is a name or
  a theme CSS cannot write. The rest of the file comes all the same.
- Of a sheet, the rules that are no tokens are not read, nor what holds for a
  width or for one place of the page. `.dark` and `@variant dark` say the theme
  `dark`; a browser's own scheme says it too. Declarations pasted without their
  block are the whole page's.
- Of a JSON, a group's path is a name (`Brand / Blue 500` is
  `--brand-blue-500`), an alias a `var()`. A shadow and a curve are written as
  CSS writes them; a whole typography, a gradient and a yes or no have no one
  value. Figma exports one file a mode, and a length as a number: its unit,
  pixels, is told by what the variable is for, else by a word of its name. A
  type the format does not have (`spacing`, `borderRadius`) is left, as is a
  group 32 deep or named past 1,000 signs, told once.
- A token that names one found nowhere is left, and so is one made of itself in
  the end, through the project's own tokens, in a fallback or under one theme:
  a browser gives none of them a value. The project's own then stays. Left too:
  one a theme alone gives and the project does not have, one the project's sheet
  gives by a rule of its own, and the first of two names that are one token.
- Two writings of a list are one value, whatever the spaces at its commas, and
  so are two of a colour, but in the wider spaces (`oklch`, `lab`, `color()`),
  where a screen's own would cut two colours to one.
- The project's own exports (DSG-14) come back as they left: a name its Tailwind
  theme changed is known for the token it is.

### What a change never does

- **Write over someone else's work**: every file it was judged on is
  compared, under the board's lock, with the one it read. One written since
  refuses the whole change, 412, and nothing is written.
- **Change a look beyond its lines.** A file it cannot hold to that is left
  whole and named, with its reason: a part shown in a screen not asked for,
  or in one left for a reason of its own; a screen that gives one of the
  names a value of its own; one with no `<head>` to load the sheet from; one
  that loads no sheet, when the sheet holds rules beside its variables or a
  name the screen waits for.
- **Touch a colour with an opacity**: mixing a token with transparency is
  another kind of colour to a browser, which blends its gradients and
  transitions otherwise. It stays as written.
- **Take a name already used** by the sheet for another value, by a theme, a
  width (`@media`) or one place of the page (`.card`), or by one of the files
  read: refused, nothing written.

### What a token is for

Its value says it first: a colour is a colour, and a token worth another
(`var(--ink)`) is what that one is. Then its name: `radius`, `space` or `gap`,
`text` or `size`, `font`, `shadow`. `other` is said of what neither tells.

### What a theme is

- `[data-theme="dark"]`, alone or on the root, `.dark` beside it, and
  `@media (prefers-color-scheme: dark)` on the whole page. A selector that
  names a theme and something in it (`[data-theme="dark"] .card`), or a width
  with it, is one place of the page: its values are no theme's, and a change
  of the theme leaves them.
- A block that says more than 20 themes is one place of the page too.
- A list that names the root is what every theme starts from. A block two
  themes share says both: one of them changed is written after it, alone.
- A theme's value holds where a browser reads it. One written above the value
  every theme starts from, or that a block two themes share would cover, goes at
  the sheet's end instead, for the pages that wear the theme and for the browsers
  that ask for it, as the sheet says it.

### What a write is told

A colour within the survey's distance of a token's, a length equal to it. A
token a theme changes counts here, by its worth outside any theme: the value
typed in its place ignores the theme. A colour with an opacity never does.
Twenty files of a write are checked. Past 1,000 distinct colours in a file, one
is told by its value alone.

### What a survey counts

- The style read is a file's own: its `<style>` blocks, its `style`
  attributes, an SVG's `fill` and `stroke`. A comment, a script and an
  address (`url(…)`) are never read. A part is counted once, however many
  screens include it; the other screens showing it are named (`beyond`).
- A colour is compared on 8 bits a channel whatever its notation, its
  opacity apart, and by OKLab's distance, in which equal numbers look equally
  far. Past 0.03, two colours are two. What is kept is the most used, or the
  sheet's token that close.
- A text size and a corner are read in pixels, and gathered within a tenth of
  the one kept. One the page computes (`clamp()`, `calc()`) is left out.
- A value of its own written once is counted and never proposed.
- A token of the sheet a theme, a width or one place of the page changes
  stands for no written value, which holds everywhere.
- Past 2,000 distinct values of a kind, the least used are counted and not
  gathered.
- A token is named by what it is, `--green-750`, `--text-15`, `--radius-full`,
  never by a name the files or the sheet use already. The name is a
  suggestion.
- A block is the same words in elements written several ways, or the same
  structure of tags and classes, three times at least; twelve are told. A
  component used counts as none.
- A part is known again by its first element's classes, all of them on
  another element whatever its tag, when the part's own file styles one of
  them or when they are three at least: `flex` alone says nothing. Past 100
  parts or 2 MB of them, a write is told of none.

## Refusals

- More than 300 files or 12 MB: refused before a file is read, asking for a
  page, a section or some screens.
- A length under a name that says neither a text's size (`--text-15`) nor a
  corner's (`--radius-8`): refused, naming the line.
- A change undone already: 409. One of the project's sheet is undone by who may
  change the project, and is offered to nobody else.
- A file that holds a null character: 400, before it is written.
- A file whose code would cost too much to work out (elements, rules and
  values told by the hundred thousand): refused, asking for one of its
  elements. Blocks are read 32 deep.
- Components taken past 300 files or 12 MB: refused, asking for fewer. From the
  board itself, or by a name the other board lacks: refused, nothing taken.
- A new token under a name with a capital, or anything but letters, digits and
  dashes: refused. One the sheet holds is used under its own name.
- A token or a theme the sheet does not hold, or a value that would end its
  declaration: refused, naming it. A theme's name already taken, or a sheet
  that would not say the values once changed (a block left open): 409.
- A setting, a value or a state the component does not declare, or words for a
  use that holds more than words: refused, naming what it takes.

## Out of scope

- Rules a theme writes beside its tokens: the preview shows the tokens alone,
  over the whole page; a part of it under a `data-theme` of its own keeps the
  sheet's values until the change is saved.
- Foretelling what a survey's change leaves alone: a file it would keep whole
  is shown with the effect too, and named once the change is made.
- The project's other boards: a name one of their files waits for, which no
  sheet gave until then, would find the token added.

- Classes several screens repeat, moved to a sheet they share. The project has
  one, served as it is now to every board and to a screen's older versions: a
  class moved there restyles whatever uses its name for something else, and,
  read before a screen's own rules, loses to one it used to win over. A sheet
  that holds rules also keeps a survey's change out of the screens that do not
  link it (DSG-02), its values out of the survey (DSG-01) and its changes out
  of what is told since a delivery (DSG-18). What repeats becomes a component.

## Open questions

None.
