# 0031. A screen's page is kept on the machine, and written into a shell of the screens' origin

- Status: proposed
- Date: 2026-12-13

## Context

Close up, a screen is sharp only as its live page: a sandboxed frame of the screens' origin.
That page is read from the network each time it is laid. A heavy page reads 75 files or more,
none of them kept by the browser's cache for a sandboxed frame's opaque origin, at addresses
signed again every half hour. On the owner's link (400 ms round trip), a page took 10 to 63 s to
show in production. On the step 0 bench of 2026-12-13, a desktop screen took 3.0 to 3.9 s at a
first visit and 0.75 to 2.0 s at the next one. The owner asked for a page sharp "in
milliseconds, as Figma", and accepted a long fill at the start and about 1.5 GB of memory for it
(2026-12-13).

The same heaviest page, written from memory into a sandboxed frame under production's policy,
showed in 40 ms (median of 7, Chromium).

The constraints that hold: the app's `connect-src` stays `'self'` (decision 0014); a screen's
sandbox and policy do not change (decision 0030); the API's contract only grows.

## Decision

Each screen's document is the page the screens' origin serves, with every file of its own origin
named by a placeholder that carries the file's path, never its content. A document is therefore
keyed by the screen's content revision alone, which a write of the screen or of a part raises. Its
files are kept by SHA-256, and an index read from the database alone links each path to its
SHA-256. A files revision, kept on the project and the board and raised by each write of a file,
seals that index. The write of an asset changes no document and rebuilds nothing: each client
reads the index again and the changed file.

The app reads documents, the index and files from its own API, as JSON with the bytes in base64:
the paved path answers JSON alone, and the base64 is paid once, off the display path. It keeps
them in IndexedDB, a read-only mirror of what the API answered, never changed in place. A page is
laid from it only if its document is at its current key and every file it names is kept. Otherwise
it is laid from its address, as before. The screen looked at is asked on a lane of its own, never
behind a read ahead. The server builds a document once per key, keeps it in a bounded cache, and
runs a bounded number of builds at once.

A static shell of the screens' origin, at a fixed address that carries its hash, is laid in the
same sandboxed frame under the same policy. It takes the bytes from its parent once, makes them
`blob:` and `data:` URLs in its own opaque origin, and writes the document into itself.

The app never renders a package: it holds the bytes and transfers them. Video, audio, files over
2 MB and files of other sites stay at their addresses, resolved when the page is laid; no signed
address is kept. The design, its security review and its ways are in


It settled on the measure: from memory, 40 ms against 3 to 63 s, with no change of origin,
sandbox or policy.

## Options considered

- **Everything inlined in the served document, left to the browser's cache.** It is the
  server's change alone, but the address changes every half hour, so nothing holds from one
  visit to the next, and prefetching means laying hidden frames. It saves 3 to 4 s of a cold
  load, not seconds to milliseconds.
- **Stills at twice the resolution.** Sharp without a page up to 100 % on Retina, never beyond,
  where the owner works; four to eight times the storage and the drawing.
- **A server or CDN nearer the owner.** It divides every first load and is the owner's decision
  of infrastructure. It complements this one but gives no milliseconds for what was already seen.
- **A service worker that answers the frame's requests.** A sandboxed opaque origin has none.
- **The document in `srcdoc`.** It would inherit the app's policy and refuse the screen's
  scripts; loosening that policy is out of the question.
- **A package and a shell (chosen).**

## Consequences

- A page seen or prefetched shows from the machine; a first visit costs one package and the files
  not yet kept, read alongside the address path.
- The app's origin now holds untrusted HTML at rest, as bytes. That is safe only if no code of the
  app ever decodes it into its own document: the package's module is the one place that touches
  it, and the review holds that it never does.
- The API serves a new kind of answer, which must never be `text/html`: its type, `nosniff` and a
  sandbox policy hold that.
- A write of a project's variables sheet or of an asset raises one revision. Each open client reads
  the index and the changed file once; pages that do not name the file stay laid.
- A binary kind of route on the paved path is held in reserve, due only if the bench shows the
  base64 holding the fill back.
- A script that builds a file's address at run time resolves against the shell. It falls back to
  its address, so such a page is as slow as today.
- Proposed until the shell is checked in Firefox, as it was in Chromium and WebKit on 2026-12-13.
  A browser where the shell is not checked keeps the address path.
