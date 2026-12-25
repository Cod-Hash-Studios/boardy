# 0019. An import boundary is an entry of one registry, judged on the resolved import graph

- Status: accepted
- Date: 2026-11-08

## Context

Which file may import what is the rule behind every module boundary
([0007](0007-modular-monolith-api.md)), every vendor SDK kept to its
integration folder, and every door a package or a folder opens. Written in
the lint, it took three shapes: Biome plugins for a folder's forbidden
imports, Biome's `noRestrictedImports` for the API's modules, and a facts
allowlist for third-party packages. Each read an import's text, file by
file, so `export * from "hono"` in a module's service, a re-export, a
dynamic import or a `require()` passed every one of them. Biome's overrides
replace each other's options rather than merge them, so each boundary was
copied into every override that needed it.

## Decision

One registry of import boundaries, each entry
a package or a path glob, the files allowed, and what to use instead. The
facts read every import of the apps and the packages through the compiler's
resolution — imports, type imports, `export *`, `export { x } from`,
`import()`, an augmentation, a reference directive — and refuse each edge an
entry forbids.

Each file is judged on its own edges, and no chain is followed: a file
re-exports what it does not declare only if it is a door of `DOORS`, and a
door hands a target on only where its entry's `handOn` names it. A
re-export is read from the compiler's export tables, not from a list of
spellings. A third-party package in a source folder needs an allowance.

## Options considered

- **Keep the lint, add the missing spellings to each plugin and group**:
  seen at commit, but a plugin reads a specifier, never where it leads:
  `../../modules/audit` and `../audit` are two strings for one file, an alias
  another, and every new spelling is one more pattern in every copy.
- **Generate Biome's groups from one registry**: one home, the signal at
  commit kept, but the groups still read specifiers, cannot say "the same
  module" for every module at once, and add a generator to keep in step.
- **One registry, an import judged at its origin**, following each
  re-export down to its declaration: tried and abandoned. Each design was
  found open on a new spelling — a namespace, a cycle of `export *`, a chain
  past its cap, a package through a relay — and the compiler's walk grew
  exponential on namespaces. A check that follows chains has to be right
  about every way to build one.
- **One registry, each file judged on its own resolved edges**: every
  spelling the compiler reads is one edge to one file or package, and a
  module is a placeholder of its path, so "another module's file" is one
  entry. The cost is the facts' programs, already built, and the refusal is
  seen at the task tier rather than at commit.

## Consequences

- An editor no longer shows an import boundary as the file is typed: the
  facts name it at the task tier, with the file, the line, the spelling and
  what to use instead.
- A product's boundaries and SDK allowances are entries of the registry; a
  boundary a rename left behind, or an allowance its folder no longer uses,
  fails.
- A specifier's spelling alone — `../../modules/x` beside `../x`, a module's
  own file through `@/` — is no longer refused: both lead to the same file.
- A lint plugin keeps what is not an edge: a call, a global, a name used.
- What the compiler resolves to no module — a computed `import()`, a
  platform loader — is no edge, and stays review's: a module is loaded by
  `import` alone, a guideline.
- A declaration that wraps a target — a constant holding an imported
  function, a type alias of an imported type — is no edge either: the brands
  and review hold it.
