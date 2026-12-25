---
status: building
prefix: PRP
cells: {}
---

# Proposals

## Intent

Several ways to draw one screen, or one section, stand behind it rather than
beside it: a person looks at them in the same place, and an agent sends only
what each changes. Why it is a difference, and its bounds:
[decision 0035](../../decisions/0035-a-proposal-is-a-difference-and-a-component-is-a-file.md).

## Who may

Whoever may `view` the board sees its proposals, an agent as a person. Whoever
may `edit` it proposes and changes a proposal, an agent with `write_screens`.
A person alone deletes one, and a person alone decides: an agent hands on what
its own told it.

Whoever may share the board and `edit` it makes a client's link and takes it
back; never an agent. A client, signed out, sees what their link shows and says
which they prefer.

## Rules and scenarios

- **PRP-01** Given a board, then its proposals are read the newest first, each
  with its letter, its name, its note, who wrote it, its state, which layers it
  changes and the page it gives each of its screens.
- **PRP-02** Given a screen, when a proposal is sent with a mood, elements or
  a whole file, words and images, then it is kept under the first free letter
  and the screen looks as it did. Each element is found by a selector that
  finds it alone, then named by an id written in the screen's file, which
  stays one version with the one read.
- **PRP-03** Given a section, then a proposal changes several of its screens at
  once, each change naming its screen; its mood goes on all of them.
- **PRP-04** Given a screen changed since, then its proposals show on what it
  is now. One that names an element the screen lost says which, by its kind
  and its words, and shows on its own base. One that brings a whole file
  stands as it is. What a decided one lost is said once it is open again.
- **PRP-05** Given a proposal, then its base and its files stay in the store
  and count in the organization's room, refused before the store is written
  when there is none left. In the archives it waits with its screens; it goes
  with its board or its organization, and with the last of its screens to leave
  the archives for good.
- **PRP-06** Given a proposal, then each of its screens has an address on the
  screens' origin that shows it so, with the board's parts and sheet, under
  the board's signature and its expiry.
- **PRP-08** Given a proposal written again, then it is replaced whole, under
  its letter, against its screens as they are now, and is open again. It names
  the revision it read: one changed since refuses, 412. Written again once kept,
  its screens still hold what it was: it says so, and opened again or discarded
  it gives them back what they were before it was first kept, as does the
  proposal kept again. One that would no longer change a screen it is kept on
  refuses, 409.
- **PRP-09** Given a proposal a person deletes, then it is gone for good, its
  screens stay as they are, and its letter is free.
- **PRP-10** Given a proposal a person keeps, then what it shows is written in
  its screens, an ordinary version of each, and the others behind the same
  place are discarded. The reason is asked for and may be empty. One that
  could only go over what was written since is refused, 409, until the person
  says so (`overwrite`).
- **PRP-11** Given a proposal kept, when it is opened again, discarded, or
  another is kept in its place, then each of its screens still as it left it is
  what it was before, the same version to the others written against it; one
  written since stays. Meanwhile the others show
  themselves as they were, on what the screen was: two proposals never add up.
- **PRP-12** Given an agent, when it hands on a decision, then it sends its
  person's words (`said`) and the decision is signed by both; with none it is
  refused, and nothing changes. The person takes it back in one gesture.
- **PRP-13** Given a board, then its decisions are read the last first: the
  proposal, its screens, why, by whom. A decision taken back leaves the list;
  the organization's audit log keeps each act.
- **PRP-14** Given a reason a person gave, when they make a rule of it, then it
  is one line added at the end of the project's `rules.md`, which its agents
  read. The same line is never written twice, and a file written meanwhile
  refuses rather than lose what was added.
- **PRP-15** Given an agent, then one tool, `propose`, writes a proposal,
  writes it again, lists the board's (40, those open first) and hands a decision on; its definition
  weighs 900 characters at most. The brief it starts with (`context`) names
  what was kept and discarded, and why, so it proposes nothing discarded again.
  `look`, given a proposal, answers each of its screens as it shows it (4 a call,
  or the one a path names), drawn on that ask and again once the proposal or the
  screen changed.
- **PRP-16** Given a page with proposals, then their letters stand beside the
  name of each screen they change, after « Current », or over it where the two
  do not fit: one pressed shows in the screen's own
  place, on every screen of its section, for that person alone and until they
  press another. Nothing is written, and the board stays usable under it: what
  is drawn over the screen is hidden meanwhile. A screen too small on the
  display shows no letter; zoomed out until a section's name and its screens
  touch, the letters stand inside the screen's top, over no name; one in two places has a row of letters for each, and
  shows one proposal at a time. The panel lists each place's proposals with their
  note, and draws only the pages in sight; who may `edit` keeps or discards one there, says why, and takes a
  decision back; the decisions stay listed with their reason, who took them and
  the words an agent says it was told.
- **PRP-17** Given a place with open proposals, then its screens as they are and
  each proposal are compared in one view: side by side, one laid over another
  as see-through as asked, or their differences alone, what is alike being
  black. The pages are drawn whole in one scroll, so they move together. Who
  may `edit` keeps one from there, asked why as from the panel (PRP-10): the
  question opens beside the pages, and leaving it empty keeps all the same.
  Each names who wrote it. The view opens from above the screen as from the
  panel. Who may share the board asks a client about that place from there.

- **PRP-18** Given a place with open proposals, then who may `edit` mixes them
  from the same view: the mood of one, the layout of another, the words of a
  third, or one block taken alone, which goes over the layout. The page mixed
  shows at once and nothing is written. What was asked for and has no place in
  it is named. Kept, or made a proposal, the mix is one more behind the same
  place, which says what it was made of, by letter, and is decided of as the
  others. A proposal it takes from that was written since it was read refuses,
  412. A mix stands on what its screens were before the one kept, as any
  proposal does. A person alone mixes.

- **PRP-19** Given places with open proposals on screens the board shows, then
  who may share the board makes a link to them for one client, named, for 7, 30
  or 90 days, 30 links open at most. Its token is 32 random bytes, told once, no
  more once the link is taken back, and kept as its hash. It shows the open proposals of its places, large, and nothing
  else: no other screen, proposal or file of the board, no letter, no person, no
  organization.
  A page's address is the proposal's alone, tells neither the organization nor
  the board, and asks at each file whether the link still opens; it gives the
  fonts, the sheet, and the assets of its own the page or the sheet names, 2,000
  files a minute by link. Taken back, expired, or its board or project archived,
  it answers as a page that is not there, and so does a proposal whose screens
  are in the archives; an opinion under way as it closes is refused. Closed for
  30 days, a link through which nothing that stands was said is deleted, and its
  client's name with it. An API down, or too many requests, is said as a page
  to try again, never as one that is not there.
- **PRP-20** Given a client's link, then the client chooses one proposal in
  each place and says why, in 500 characters at most, with no account. A place
  holds one opinion by link, the last said, so they are bounded by the links; 60
  an hour are taken from an address, and 60 from a link, where one refused does
  not count. Said again as it was, it changes nothing. The panel shows it signed
  by the name the link was made for. It decides nothing, and no agent is told
  it. It is of what the client saw: once the proposal is written again, or one
  of its screens is, a part or the sheet it loads included, or leaves the board,
  the panel and the client's page say so, open since or not, and the client is
  asked again; an opinion of what it was before is refused, 409. An image
  replaced under its name is not told apart. Decided of, its opinions stay as
  they were.

- **PRP-21** Given a page, then who may `edit` asks for another proposal from
  above a screen or from the panel: since an agent writes them, they are given
  the request to hand to theirs, naming the screens, to change and to copy.
- **PRP-22** Given a board, then its decisions have a screen of their own,
  opened from the panel: place by place, the last decided first, the one kept,
  then those discarded, smaller, each drawn when its screen is on the page, with
  why, by whom, and what takes it back. Beside them stand the project's rules, to which
  who may `edit` the project adds a line; a guest of the board alone is shown none, nor
  asked for one.

### How it is put on a screen

Layout first, then words and images, then the mood. What a proposal cannot do
is never left out in silence: it is refused as it is sent, or named as lost
once the screen moved on.

- An element replaced takes with it all it held; the html in its place bears
  its id when it is one element.
- Words go to an element that holds no other; an address to an image, a video
  or a sound.
- A mood goes over what the sheet says, in every theme.

## Refusals

- A selector that finds no element, or several: refused, saying how many. One
  that counts places (`:nth-child(2)`) is no selector read: an item the file
  leaves open would shift them.
- Selectors that take too long to find in the file, about a second: refused,
  asking for fewer at once.
- Html that leaves a tag open, or closes one around it: refused, since what
  follows it would change too.
- A variable whose value would end its declaration (`;`, `}`, `<`): refused.
- A mix that takes nothing, or takes from a proposal of another place: refused.
- A 27th proposal in one place: refused until a person deletes one.
- A screen written since the `base` named: refused, 412, nothing kept.

## Out of scope

- A decision that is about no proposal: it is a line of `rules.md`.
- A copy of a board takes its screens and not their proposals.
- A client told by email: whoever makes the link sends it.
- Two layouts mixed as wholes: one is taken, and one block of another over it.

## Open questions

None.
