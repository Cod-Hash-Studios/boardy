import type { VersionDTO } from "./dto";

/** A version kept after a change by hand, one screen changed, by a person named. */
export function aVersion(overrides: Partial<VersionDTO> = {}): VersionDTO {
  return {
    id: "00000000-0000-4000-8000-0000000000e1",
    boardId: "00000000-0000-4000-8000-0000000000b1",
    kind: "pause",
    name: null,
    madeBy: { id: "00000000-0000-4000-8000-0000000000a1", name: "Olivia Owner" },
    agent: null,
    screensChanged: 1,
    createdAt: "2026-12-09T10:00:00.000Z",
    ...overrides,
  };
}
