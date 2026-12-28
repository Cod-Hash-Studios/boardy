import { expect, it } from "bun:test";
import { readLibraryParams, writeLibraryParams } from "../src/modules/library/params";

const read = (search: string) => {
  const params = new URLSearchParams(search);
  return readLibraryParams((name) => params.get(name));
};

it("LIB-20: the library's address is written as it is read", () => {
  const said = "type=pricing&device=phone&q=a+calm+bank&colour=2f6df0&open=linear";
  const written = new URLSearchParams("org=acme");
  writeLibraryParams(read(said), written);
  expect(written.toString()).toBe(`org=acme&${said}`);
  writeLibraryParams(read(""), written);
  expect(written.toString()).toBe("org=acme");
});

it("what the library does not know is as if it were not there", () => {
  expect(read("type=castle&device=watch&colour=blue&open=../x&q=%20")).toEqual({
    sought: {},
    open: null,
  });
  expect(read("colour=%23FF7A45").sought).toEqual({ colour: "ff7a45" });
});
