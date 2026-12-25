import { describe, expect, it } from "bun:test";
import {
  batchToken,
  boardToken,
  clientToken,
  exportToken,
  publicationToken,
  readBatchToken,
  readBoardToken,
  readClientToken,
  readExportToken,
  readPublicationToken,
  readUploadToken,
  readVideoUploadToken,
  uploadToken,
  videoUploadToken,
} from "../../../../src/modules/screens/addresses";

const [one, two, three] = ["1", "2", "3"].map((n) => `${n.repeat(8)}-0000-4000-8000-000000000000`);
const ids = { organizationId: one as string, boardId: two as string };
const NOW = Date.UTC(2026, 0, 1);
const HOUR = 3600;

/** Each kind of address, given an hour at least: the token it signs at `NOW`, and its reader. */
const KINDS: Record<
  string,
  { token: string; read: (token: string, now: number) => object | null }
> = {
  board: {
    token: boardToken({ ...ids, projectId: three as string }, NOW),
    read: readBoardToken,
  },
  "client's page": {
    token: clientToken(
      { linkId: one as string, proposalId: two as string, screenId: three as string },
      NOW,
    ),
    read: readClientToken,
  },
  "published prototype": {
    token: publicationToken({ organizationId: one as string, publicationId: two as string }, NOW),
    read: readPublicationToken,
  },
  "video's upload": {
    token: videoUploadToken({ ...ids, key: "k", upload: "u", size: 9 }, HOUR, NOW),
    read: readVideoUploadToken,
  },
  "asset's upload": {
    token: uploadToken(
      {
        organizationId: one as string,
        projectId: three as string,
        name: "logo.png",
        mediaType: "image/png",
        size: 9,
        key: "k",
        actor: { kind: "agent", id: "a", linkId: "l", label: "Claude" },
      },
      HOUR,
      NOW,
    ),
    read: readUploadToken,
  },
  "batch's upload": {
    token: batchToken({ ...ids, linkId: three as string, overwrite: false }, HOUR, NOW),
    read: readBatchToken,
  },
  export: {
    token: exportToken({
      organizationId: one as string,
      exportId: two as string,
      expires: NOW / 1000 + HOUR,
    }),
    read: readExportToken,
  },
};

describe("a signed address of the screens' origin", () => {
  it.each(Object.entries(KINDS))(
    "a %s: opens until it expires, never after",
    (_, { token, read }) => {
      expect(read(token, NOW)).not.toBeNull();
      // An address served to a browser lives half as long again at most: its window.
      expect(read(token, NOW + 12 * HOUR * 1000)).toBeNull();
    },
  );

  it.each(Object.entries(KINDS))("a %s: is read as no other kind", (kind, { token }) => {
    for (const [other, { read }] of Object.entries(KINDS))
      expect([other, read(token, NOW) !== null]).toEqual([other, other === kind]);
  });
});
