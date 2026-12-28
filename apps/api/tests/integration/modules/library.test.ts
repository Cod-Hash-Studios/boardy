import { beforeEach, describe, expect, it } from "bun:test";
import type { LibraryCardDTO, LibraryReferenceDTO } from "@app/types/modules/library/dto";
import { LIBRARY_LIMITS } from "@app/types/modules/library/limits";
import { serveScreensFile } from "../../../src/modules/screens/origin";
import { expectFail, expectSuccess } from "../../helpers/assertions";
import { clearTestUser, signInMember } from "../../helpers/auth-mock";
import { resetDb } from "../../helpers/db";
import { describeIsolation } from "../../helpers/isolation";
import { plantedLibrary } from "../../helpers/library";
import { GET, withAuth } from "../../helpers/request";
import { createTestApp } from "../../helpers/test-app";
import { libraryIsolation } from "./library.isolation";

const app = createTestApp();

beforeEach(async () => {
  await resetDb();
  clearTestUser();
});

async function search(query = ""): Promise<LibraryCardDTO[]> {
  const { status, json } = await GET(app, `/api/v1/library${query}`, withAuth());
  expect(status).toBe(200);
  expectSuccess(json);
  return json.data as LibraryCardDTO[];
}

describe("GET /api/v1/library", () => {
  it("LIB-01, LIB-10: the nearest to the words first, each with its site's name and address", async () => {
    await using _ = await plantedLibrary();
    await signInMember();
    const [first] = await search(`?words=${encodeURIComponent("un site pour mon restaurant")}`);
    expect(first).toMatchObject({
      id: "bistrot",
      site: "Bistrot",
      url: "https://bistrot.example",
      by: "Studio Nord",
      data: null,
    });
  });

  it("LIB-02, LIB-03: a kind keeps its own alone, a colour puts the nearest first, a limit cuts", async () => {
    await using _ = await plantedLibrary();
    await signInMember();
    expect((await search("?kind=app")).map(({ id }) => id)).toEqual(["carnet"]);
    expect((await search("?colour=8a5a33&limit=1")).map(({ id }) => id)).toEqual(["armoire"]);
    expect((await search()).map(({ id }) => id).sort()).toEqual(["armoire", "bistrot", "carnet"]);
  });

  it("LIB-17, LIB-18: a type and a device keep their own alone, each narrowing the other", async () => {
    await using _ = await plantedLibrary();
    await signInMember();
    const ids = async (query: string) => (await search(query)).map(({ id }) => id).sort();
    expect(await ids("?type=detail")).toEqual(["carnet"]);
    expect(await ids("?type=landing")).toEqual(["armoire", "bistrot"]);
    expect(await ids("?device=phone")).toEqual(["carnet"]);
    expect(await ids("?type=landing&device=phone")).toEqual([]);
    expect(await ids("?kind=brand&type=landing&device=computer")).toEqual(["bistrot"]);
    const [notes] = await search("?type=list");
    expect(notes).toMatchObject({ types: ["list", "detail"], device: "phone" });
  });

  it("LIB-19: words that name a screen put the references that show it first", async () => {
    await using _ = await plantedLibrary();
    await signInMember();
    for (const words of ["une liste pour mon restaurant", "a restaurant's inbox"])
      expect((await search(`?words=${encodeURIComponent(words)}`))[0]?.id).toBe("carnet");
  });

  it("LIB-07: a picture's address is served to anyone, kept for good, and names its bytes", async () => {
    await using _ = await plantedLibrary();
    await signInMember();
    const cards = await search("?embed=true");
    const notes = cards.find(({ id }) => id === "carnet");
    if (!notes?.pictures.phone) throw new Error("no phone picture");
    const small = await serveScreensFile(notes.pictures.small);
    expect(small?.headers).toMatchObject({
      "Content-Type": "image/webp",
      "Cache-Control": "public, max-age=31536000, immutable",
    });
    expect(Buffer.from(small?.body ?? []).toString("base64")).toBe(notes.data ?? "none");
    expect((await serveScreensFile(notes.pictures.phone))?.status).toBe(200);
    expect(cards.find(({ id }) => id === "bistrot")?.pictures.phone).toBeNull();
    // Another digest, another name, a way out of the folder: none is a picture's.
    for (const wrong of [
      notes.pictures.small.replace(/\.[0-9a-f]{16}\./, ".0000000000000000."),
      new URL("/library/catalogue.json", notes.pictures.small).href,
      new URL("/library/..%2Fcatalogue.json", notes.pictures.small).href,
    ])
      expect(await serveScreensFile(wrong)).toBeNull();
  });

  it("LIB-09: a server that ships no library answers an empty one", async () => {
    await using _ = await plantedLibrary(null);
    await signInMember();
    expect(await search("?words=restaurant")).toEqual([]);
    const { status, json } = await GET(app, "/api/v1/library/bistrot", withAuth());
    expect(status).toBe(404);
    expectFail(json, "NOT_FOUND");
  });

  it("refuses a kind, a type, a device, a colour, a limit or a sentence it does not take", async () => {
    await signInMember();
    for (const query of [
      "kind=poster",
      "type=poster",
      "device=watch",
      "colour=red",
      "limit=0",
      `limit=${LIBRARY_LIMITS.answered + 1}`,
      `words=${"a".repeat(LIBRARY_LIMITS.words + 1)}`,
    ]) {
      const { status, json } = await GET(app, `/api/v1/library?${query}`, withAuth());
      expect({ query, status }).toEqual({ query, status: 400 });
      expectFail(json, "VALIDATION_ERROR");
    }
  });
});

describe("GET /api/v1/library/{id}", () => {
  it("LIB-06: a reference whole, what to keep of it and its recipe, its large picture when asked", async () => {
    await using _ = await plantedLibrary();
    await signInMember();
    const { status, json } = await GET(app, "/api/v1/library/armoire?embed=true", withAuth());
    expect(status).toBe(200);
    expectSuccess(json);
    const one = json.data as LibraryReferenceDTO;
    expect(one).toMatchObject({
      id: "armoire",
      url: "https://armoire.example",
      by: null,
      for: ["design object", "home"],
      recipe: "One title of armoire, 64 px, 72 px of margin.",
      keep: [{ id: "title" }, { id: "blue", swatch: "#1f5fe0" }],
    });
    const large = await serveScreensFile(one.pictures.large);
    expect(Buffer.from(large?.body ?? []).toString("base64")).toBe(one.data ?? "none");
  });

  it("answers 404 for one it does not hold, 400 for no name of one", async () => {
    await using _ = await plantedLibrary();
    await signInMember();
    const absent = await GET(app, "/api/v1/library/absent", withAuth());
    expect(absent.status).toBe(404);
    expectFail(absent.json, "NOT_FOUND");
    const unnamed = await GET(app, "/api/v1/library/Not_One", withAuth());
    expect(unnamed.status).toBe(400);
    expectFail(unnamed.json, "VALIDATION_ERROR");
  });
});

describeIsolation(libraryIsolation);
