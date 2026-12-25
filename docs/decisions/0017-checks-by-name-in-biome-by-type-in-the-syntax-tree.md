# 0017. A check of a name is a Biome plugin; a check of what a value is reads the typed syntax tree

- Status: accepted; its import edges narrowed by 0019
- Date: 2026-11-08

## Context

The repository's checks were about 110 tests in one file, mostly regular
expressions over source text. A regular expression misses an equivalent
spelling: a fork of this template saw two of its guards miss a table
interpolated in SQL and a join. Lots to come add checks of the code's
shape — where a statement may run, which import a file may hold — and the
owner asked for one way to write them, chosen on two prototypes.

## Options

Both prototypes wrote the same rule — no SQL statement outside a module's
queries — and were run on six planted spellings, two harmless calls and the
template's fifty module files:

| | GritQL plugin (Biome 2.6) | Syntax tree, with the type checker |
|---|---|---|
| Planted statements caught | 4 of 6: missed an alias (`const t = tx`) and `tx["delete"]` | 6 of 6 |
| False positives | none | none |
| Time on fifty files | 32 ms | 1.2 s, of which 1 s builds the program, shared by every typed check |
| Runs | in the lint, at commit | in the tests, at the task tier |

- **Regular expressions only**: kept as they are; they keep missing
  spellings.
- **GritQL only**: fast and seen at commit, but blind to what a value is.
- **The typed syntax tree only**: sees through an alias, but costs a
  program per run, and a rule of a name does not need it.

## Decision

A hybrid, by what the rule is about:

- **A name** — an import a folder may not hold, an API called by its name,
  `.offset(` — is a GritQL plugin of Biome, scoped by its `includes`: it
  runs in the lint, at commit, with its message where the agent reads it.
- **What a value is** — the database or a transaction, a branded type, a
  call that reaches an integration — is a test that reads the syntax tree
  with the type checker, one program for every such test.
- **Prose and configuration** keep their regular expressions.

Every check's message names the file, the rule, and what to use instead.

## Consequences

- A rule moves to the right technology when a lot touches it, not all at
  once.
- A counted shape — a ratchet, such as an assertion of an assertion — reads
  the untyped syntax tree: the shape is the fact, whatever its types, and
  the count is held across files, which a plugin cannot do.
- A GritQL rule cannot follow an alias; a rule that must is written on the
  syntax tree.
