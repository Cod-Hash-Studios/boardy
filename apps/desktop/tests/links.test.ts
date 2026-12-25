import { expect, it } from "bun:test";
import { DESKTOP_AUTHORIZE_PAGE } from "@app/types/modules/auth/desktop";
import { DESKTOP_SCHEME, desktopOpenAddress } from "@app/types/modules/auth/desktop-links";
import { SIGN_IN_PATHS } from "../src/addresses";
import { linkIn, pageOfLink } from "../src/links";

const ORIGIN = "https://board.codhash.com";
const page = (path: string) => pageOfLink(desktopOpenAddress(path) ?? "", ORIGIN);

it("opens a page of the product", () => {
  expect(page("/fr/tableaux/1?page=2#a")).toBe("/fr/tableaux/1?page=2#a");
  // A page of ours whose name only starts alike.
  expect(page("/apiary")).toBe("/apiary");
});

it.each([
  ...SIGN_IN_PATHS,
  ...[...SIGN_IN_PATHS].map((path) => `${path}/?next=%2Fboards`),
  `${DESKTOP_AUTHORIZE_PAGE}?state=a`,
  "/api",
  "/api/auth/sign-out",
])("opens no sign-in and no call of the API: %s", (path) => {
  expect(desktopOpenAddress(path)).not.toBeNull();
  expect(page(path)).toBeNull();
});

it("leaves the sign-in's answer, and another site, to be refused elsewhere", () => {
  expect(pageOfLink(`${DESKTOP_SCHEME}://signed-in?code=a&state=b`, ORIGIN)).toBeNull();
  expect(pageOfLink(`${ORIGIN}/boards/1`, ORIGIN)).toBeNull();
});

it("finds its link among what a start was given", () => {
  const link = desktopOpenAddress("/boards/1") ?? "";
  expect(linkIn(["C:\\Boardy.exe", "--flag", link])).toBe(link);
  expect(linkIn(["C:\\Boardy.exe", "https://example.test/"])).toBeUndefined();
});
