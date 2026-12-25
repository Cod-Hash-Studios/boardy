# 0035. A proposal is kept as a difference, and a component is a file with declared settings

- Status: accepted
- Date: 2026-12-23

## Context

One screen in eight is a variant named by hand, and no board says which won nor
why. The same button is written four ways in one project. Both cost an agent the
same words again: 31 % of what is written on a board already stands in another of
its files.

## Decision

**A proposal** stands behind its screen, or behind a whole section.

```ts
{ id, target: { screenId } | { sectionId }, letter: "B", name,
  base: sha256,            // the file it was written against, a screen each
  mood:    { "--papier": "#fbfaf7" },                       // variables
  layout:  [{ screen, id, html }] | [{ screen, file }],     // elements replaced, or a whole file
  content: [{ screen, id, text? , src? }],                  // words and images
  state: "open" | "kept" | "discarded",
  decision: { reason, by, through?, said?, at } | null }
```

- Applied in that order: layout, content, mood. Elements are named as record 0033
  says.
- The base's file is kept as long as a proposal stands on it. Changed since, the
  proposal is applied to the new one; if an element it names is gone, it says
  so and shows on its own base. Nothing is dropped in silence.
- **A person decides**, in one gesture. The reason is asked for, never required:
  `reason` may be empty. An agent may hand on a person's decision, signed by both, never take one. A proposal changed after
  its decision is open again. A client's choice by a link is an opinion.
- Keeping one writes its result to the screen as an ordinary version. The others
  stay, discarded, and can be opened again.
- What each screen was before is held while one is kept. The others are put on
  that, not on what was kept, and a decision taken back restores it unless the
  screen was written since. An agent sends the person's words with the decision
  it hands on (`said`): the API cannot tell who chose, the person can.

**A component** is a part, `parts/<name>.html`, which may begin with its settings:

```html
<script type="application/json" data-cb-component>
{ "settings": { "variante": { "values": ["principal", "discret"], "default": "principal" } },
  "states": ["hover", "disabled"] }
</script>
<button class="bouton"><slot name="icone"></slot><slot></slot></button>
```

- Used as `<cb-bouton variante="principal">Demander une démo</cb-bouton>`,
  replaced by the server as the page is served: no script in the page.
- A setting is written on the component's one root element, `data-variante`,
  where its style reads it. Children fill the `<slot>` of their name.
- A value not declared, or a missing component, is said in the answer to the
  write, and the default, or an empty mark, shows.
- Four levels deep, and never in itself. A part with no settings, and today's
  includes, stay as they are.
- « Ici » changes an instance's settings and slots; « Partout » changes the
  part's file.

## Options considered

- **A proposal as a whole copy.** What is done today: the copies drift, and each
  costs its whole file.
- **Branches and merges.** Exact, and too heavy for choosing a header.
- **Components as custom elements run in the page.** A script in each screen, and
  nothing to read in an export or a still.
- **A format of our own for components.** An agent writes HTML right the first time.

## Consequences

- Mixing takes the mood or the content of one with the layout of another. Two
  layouts with nothing in common are not mixed: one is taken whole.
- The `settings` are what the properties panel shows and what a React export
  types: one source.
- The bounds (`PROPOSAL_LIMITS`): 26 proposals behind a screen or a section, a
  letter each from A to Z, a deleted one's given again. The elements, words and
  mood of one hold 200 KB, in 100 changes of each kind and 60 variables; a whole
  file is bounded as a screen's, 2 MB; one behind a section changes 40 screens at
  most. The base and the whole files count in the organization's 5 GB beside the
  screen's own, a base once however many stand on it.
- A mood is one block of variables, `<style data-cb-mood>`, last in the page: it
  goes over every theme of the sheet, which a proposal does not vary by theme.
