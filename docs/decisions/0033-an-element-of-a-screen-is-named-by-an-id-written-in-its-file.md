# 0033. An element of a screen is named by an id written in its file, once something refers to it

- Status: accepted
- Date: 2026-12-23

## Context

An element is named today by its place among the file's elements
(`data-cb-at`), marked as the page is served and good for one version of the
file. It serves an edit made at once. A comment on a button, a layer's name, a
lock or a proposal must find the same element after an agent wrote the file
again.

## Decision

`data-cb-id` names an element for good: six characters of `a-z0-9`, unique in its
file, written in the file.

- **Written when something first refers to it**, never on every element: a file
  stays short for an agent to read. The server alone gives ids, in the write that
  makes the reference.
- **Never a conflict.** A write that names the version before an id was given is
  applied, the ids put back: two files that differ by their ids alone are one
  version.
- **Kept through a rewrite.** Where a write drops ids, the server gives each back
  to the element with the same tag, the same parent and the same words, if one
  alone matches. Else the reference is said lost, with what it named. It is
  never moved to a guess.
- **Given twice**, the first in the file keeps it.
- **In a part**, the id is written in the part's file, and named from a screen by
  its include's id, then its own: `k3f9a2/b71xq0`.
- **Beside the place.** `data-cb-at` with the file's fingerprint stays how an edit
  made at once names any element. An element a script makes has neither, and
  can be neither edited nor commented.
- An export takes the ids out.

## Options considered

- **An id on every element.** Simple, and every read of a file pays for it: about
  25 characters an element.
- **A table beside the file, anchored again at each write.** Clean files, but each
  write becomes a guess, and a file copied or exported loses its names.
- **A path or a selector.** It breaks at the first block added above.
- **In the file, on demand** (chosen).

## Consequences

- Comments, layers, properties, components and proposals name an element one way.
- The agents' guide gains one line: keep `data-cb-id` as it is.
- To hold by properties: a file rewritten with its ids keeps every reference; one
  rewritten without them never gives a reference to another element.
