import { expect, it } from "bun:test";
import identity from "@app/types/identity";
import { DESKTOP_SCHEME } from "@app/types/modules/auth/desktop-links";
import packaging from "../electron-builder.json";
import { PRODUCT } from "../src/addresses";

it("is packaged under the product's identity, and claims the scheme its sign-in comes back on", () => {
  expect(packaging.appId).toBe(identity.bundleId);
  expect(packaging.productName).toBe(identity.name);
  expect(packaging.extraMetadata.productName).toBe(identity.name);
  expect(packaging.protocols.flatMap(({ schemes }) => schemes)).toEqual([DESKTOP_SCHEME]);
});

it("looks for its next version at the product's own address, and fails to build unsigned", () => {
  expect(PRODUCT).toStartWith("https://");
  expect(packaging.publish.url).toStartWith(`${PRODUCT}/`);
  expect(packaging.forceCodeSigning).toBe(true);
  // What macOS updates from: it opens no disk image by itself.
  expect(packaging.mac.target.map(({ target }) => target)).toContain("zip");
});

it("gives an update no older version to put back on a Mac, nor an administrator's rights on Windows", () => {
  expect(packaging.mac.extendInfo.ElectronSquirrelPreventDowngrades).toBe(true);
  expect(packaging.nsis).toMatchObject({ perMachine: false, packElevateHelper: false });
});
