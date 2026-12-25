# 0025. Each app and package assembles its registries from its modules' files

- Status: accepted
- Date: 2026-11-27

## Context

A module of a product shows in many lists read whole: the operations of
the API, its error codes, its audit actions, its AI tasks, its jobs, its
tables, its message files, its navigation, its native tabs and links.
Kept in one file of the core per list, with each module's entries written
inside it between marker comments, the lists are invisible to the compiler:
removing the example module takes a script that must parse every kind of
file, adding a module means finding every list by hand, a list typed by what
the example alone puts in it compiles in the template and breaks in a
product, and a spread of one module's entries before another's replaces them
without a word.

[0007](0007-modular-monolith-api.md) makes the API a modular monolith with
composition roots; it does not say how the apps and the packages assemble
what each module declares.

## Decision

One root per registry. A module's share of a registry is one file of one
subject, named the same in every module (`routes.ts`, `errors.ts`,
`audit.ts`, `ai.ts`, `jobs.ts`, `links.ts`, `nav.ts`,
`messages/<locale>.json`). The registry's root lists one line per module,
the template's own modules as a product's, after a `platform` part for the
entries no module owns. A keyed registry is merged by `registry()` and a
list of names joined by `names()`, which refuse at compile time a key or a
name two modules declare, and a widened share, and throw at load on what a
cast let through. An ordered list — the navigation, the worker's jobs — is
spread one module per line, as an array loses no entry to a spread.

A module's `index.ts` stays its public API, never a registry's door, and a
share never imports the root that loads it: Biome's `noImportCycles`
refuses the load cycle.

## Options considered

- **Marked blocks in shared files**: cheap to add, invisible to the
  compiler, removed by a script that must parse every kind of file.
- **A door per module that every root reads** (`import * as items`), with a
  helper picking each registry's share: few root lines, but every root
  imports every share of every module, so a reader outside the bundler
  (Expo's configuration on Node) or a client component loads them all, and
  a module's door stops being its public API.
- **Discovery by convention** (Django's `INSTALLED_APPS`): no root lines,
  but no types survive a runtime discovery.
- **One root per registry**: each registry file imports each module's own
  file for it and lists it under the module's name. The pattern of Hono's
  `app.route()`, Drizzle's schema barrel, next-intl's namespaces and
  NestJS's `imports`.

## Consequences

- Removing a module deletes its folders and, in each root, its import and
  its line: an exact-line removal (`scripts/remove-example.ts`), whose lists
  a fact holds to the tree on every check. The compiler names each root
  line left behind, since it imports a deleted file.
- Adding a module lists its line in each root it has a share in, which is
  its checklist; a missing share of an exhaustive registry does not compile.
- About thirty roots exist where one barrel did. A load-order cycle, green
  in the typecheck and red at load, is the one new failure mode;
  `noImportCycles`, an error, keeps it loud.
- The template's modules are written as a product's: there is one way to add
  an entry, and a product copies none other.
