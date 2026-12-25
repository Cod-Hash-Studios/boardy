import type { ProposalDTO } from "./dto";

/** A proposal as the API answers it, open behind one screen. Import only from tests. */
export function aProposal(overrides: Partial<ProposalDTO> = {}): ProposalDTO {
  return {
    id: "0190c0de-0000-7000-8000-00000000b001",
    boardId: "0190c0de-0000-7000-8000-00000000b002",
    screenId: "0190c0de-0000-7000-8000-00000000b003",
    sectionId: null,
    letter: "A",
    name: "Studio blanc",
    note: "",
    state: "open",
    author: { id: null, name: "Camille", agent: null },
    decision: null,
    layers: { mood: true, layout: false, content: false },
    screens: [
      {
        id: "0190c0de-0000-7000-8000-00000000b003",
        path: "home.html",
        title: "Accueil",
        sha256: "0".repeat(64),
        whole: false,
        changed: false,
        lost: [],
        url: "about:blank",
      },
    ],
    inPlace: false,
    mixedFrom: null,
    opinions: [],
    createdAt: "2026-12-20T09:00:00.000Z",
    revision: 1,
    ...overrides,
  };
}
