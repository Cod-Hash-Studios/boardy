import { describe, expect, it } from "bun:test";
import fc from "fast-check";
import {
  keyFor,
  ownedBy,
  UPLOAD_PREFIX,
  uploadKeyFor,
  uploadKeyOf,
} from "../../../../src/modules/storage/keys";
import { grantTo } from "../../../helpers/factories";

/** A client names its upload's key back to confirm it, so only an exact minted key is accepted. */
const ORG_A = "0b6d2c9e-4b1f-4c1e-9a7e-1d2f3a4b5c6d";
const ORG_B = "7f3e2d1c-0b9a-4e8d-8c7b-6a5f4e3d2c1b";
const PURPOSE = "probe.photo";

describe("an upload's key", () => {
  it("lies under the uploads' prefix and its organization, never where a stored object lies", () => {
    const upload = uploadKeyFor(grantTo(ORG_A), PURPOSE);
    expect(upload).toMatch(new RegExp(`^${UPLOAD_PREFIX}${ORG_A}/probe\\.photo/[0-9a-f-]{36}$`));
    expect(keyFor(grantTo(ORG_A), PURPOSE).startsWith(UPLOAD_PREFIX)).toBe(false);
    expect(ownedBy(grantTo(ORG_A), upload)).toBe(true);
    expect(ownedBy(grantTo(ORG_B), upload)).toBe(false);
  });

  it("is read back from its own text, for its organization and purpose only", () => {
    const upload = uploadKeyFor(grantTo(ORG_A), PURPOSE);
    expect(uploadKeyOf(grantTo(ORG_A), PURPOSE, upload)).toBe(upload);
    expect(uploadKeyOf(grantTo(ORG_B), PURPOSE, upload)).toBeNull();
    expect(uploadKeyOf(grantTo(ORG_A), "probe.recording", upload)).toBeNull();
    // A stored object's key is no upload's, whoever names it.
    expect(uploadKeyOf(grantTo(ORG_A), PURPOSE, keyFor(grantTo(ORG_A), PURPOSE))).toBeNull();
  });

  it("refuses every other spelling of a real key", () => {
    const real = uploadKeyFor(grantTo(ORG_A), PURPOSE);
    const id = real.slice(real.lastIndexOf("/") + 1);
    const mutations: ((key: string) => string)[] = [
      (key) => key.replace(ORG_A, ORG_B),
      (key) => key.replace(PURPOSE, "probe.recording"),
      (key) => key.replace(UPLOAD_PREFIX, ""),
      (key) => `/${key}`,
      (key) => `${key}/`,
      (key) => `${key}\n`,
      (key) => ` ${key}`,
      (key) => key.replace(id, id.toUpperCase()),
      (key) => key.replace(id, `{${id}}`),
      (key) => key.replace(id, `../${id}`),
      (key) => key.replace(`/${id}`, `%2F${id}`),
      (key) => key.replace(`/${PURPOSE}/`, `/${PURPOSE}//`),
      (key) => key.replace(`${ORG_A}/`, `${ORG_A}/../${ORG_A}/`),
      (key) => key.replace(id, `${id.slice(0, 14)}1${id.slice(15)}`),
      (key) => key.replace(UPLOAD_PREFIX, UPLOAD_PREFIX.toUpperCase()),
      (key) => `${key}.jpg`,
    ];
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: mutations.length - 1 }), {
          minLength: 1,
          maxLength: 4,
        }),
        (picks) => {
          const spelled = picks.reduce<string>((key, pick) => mutations[pick]?.(key) ?? key, real);
          if (spelled === real) return;
          expect(uploadKeyOf(grantTo(ORG_A), PURPOSE, spelled)).toBeNull();
        },
      ),
      { seed: 20261122, numRuns: 1000 },
    );
  });
});
