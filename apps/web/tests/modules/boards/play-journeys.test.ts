import { expect, it } from "bun:test";
import type { PlayScreenDTO } from "@app/types/modules/boards/dto";
import {
  choicesOf,
  fillsWindow,
  journeysOf,
  kindOf,
  plain,
  stateLabel,
  twinOf,
  windowIn,
} from "@/modules/boards/components/play-journeys";

const screen = (id: string, path: string, w = 393, h = 852): PlayScreenDTO => ({
  id,
  title: path,
  path,
  w,
  h,
  frameH: h,
  url: `https://screens.test/${path}`,
  imageUrl: null,
  clipUrl: null,
  version: 1,
});

it("PRO-22: each section is a journey, what none holds first, an empty one left out", () => {
  const all = ["a", "b", "c", "d"].map((id) => screen(id, `${id}.html`));
  const flows = [
    { id: null, name: "", within: null, screens: ["d"] },
    { id: "1", name: "Commande", within: "Appli", screens: ["b", "c"] },
    // Listed twice, a screen is of the first; one the page no longer has is of none.
    { id: "2", name: "Doublon", within: null, screens: ["b", "gone"] },
  ];
  expect(
    journeysOf(all, flows).map(({ name, screens }) => [name, screens.map(({ id }) => id)]),
  ).toEqual([
    ["", ["d", "a"]],
    ["Commande", ["b", "c"]],
  ]);
  expect(journeysOf(all).map(({ screens }) => screens.length)).toEqual([4]);
});

it("PRO-26: a section of phones is offered with the journeys they are the twins of, what has none on its own", () => {
  const all = [
    screen("home", "ca-home.html", 1440),
    screen("agenda", "ca-agenda.html", 1440),
    screen("icons", "ca-icons.html", 1440),
    screen("p-agenda", "ca-tel-agenda.html"),
    screen("p-lock", "ca-tel-lock.html"),
    screen("p-home", "ca-tel-home.html"),
  ];
  const flows = [
    { id: "1", name: "Icons", within: null, screens: ["icons"] },
    { id: "2", name: "App", within: null, screens: ["home", "agenda"] },
    { id: "3", name: "Phone", within: null, screens: ["p-agenda", "p-lock", "p-home"] },
  ];
  const ids = (some: readonly PlayScreenDTO[]) => some.map(({ id }) => id);
  expect(
    choicesOf(journeysOf(all, flows)).map(({ journey, screens }) => [
      journey.name,
      ids(screens.computer),
      ids(screens.phone),
    ]),
  ).toEqual([
    ["Icons", ["icons"], []],
    ["App", ["home", "agenda"], ["p-home", "p-agenda"]],
    ["Phone", [], ["p-lock"]],
  ]);
});

it("PRO-19: a screen's twin has its name and the other kind's width", () => {
  const all = [
    screen("m", "cart-mobile.html"),
    screen("d", "cart.html", 1440),
    screen("t", "mobile-menu.html"),
    screen("o", "desktop-menu.html", 1280),
    screen("x", "alone.html"),
    screen("h", "home-390.html"),
    screen("w", "home.html", 1440),
    screen("lost", "error-404.html", 1440),
    screen("broken", "error-500.html"),
  ];
  const of = (id: string) => all.find((one) => one.id === id) as PlayScreenDTO;
  expect(twinOf(all, of("m"), "computer")?.id).toBe("d");
  expect(twinOf(all, of("d"), "phone")?.id).toBe("m");
  expect(twinOf(all, of("t"), "computer")?.id).toBe("o");
  expect(twinOf(all, of("w"), "phone")?.id).toBe("h");
  // A number that is no width says what it shows.
  expect(twinOf(all, of("lost"), "phone")).toBeNull();
  expect(twinOf(all, of("x"), "computer")).toBeNull();
  expect(twinOf(all, of("x"), "phone")?.id).toBe("x");
  expect([393, 500, 820].map(kindOf)).toEqual(["phone", "phone", "computer"]);
});

it("PRO-04: a screen is played whole, a computer's as tall as the room, a long one scrolling in it", () => {
  const phone = { w: 393, h: 2400, frameH: 852 };
  expect(windowIn(phone, { w: 1000, h: 426 })).toEqual({ w: 393, h: 852, scale: 0.5 });
  const computer = { w: 1440, h: 4000, frameH: 4000 };
  expect(windowIn(computer, { w: 720, h: 450 })).toEqual({ w: 1440, h: 900, scale: 0.5 });
  // Never flatter than a window is, nor drawn over its own size.
  expect(windowIn(computer, { w: 1440, h: 432 })).toEqual({ w: 1440, h: 864, scale: 0.5 });
  expect(windowIn(computer, { w: 5000, h: 5000 }).scale).toBe(1);
});

it("PRO-07: a hand's screen has a hand's whole window, and never a computer's", () => {
  expect([390, 430].map((across) => fillsWindow(390, across))).toEqual([true, true]);
  expect([820, 1440].map((across) => fillsWindow(390, across))).toEqual([false, false]);
  expect([390, 820, 1440].map((across) => fillsWindow(820, across))).toEqual([true, true, false]);
  expect([390, 1440, 2560].map((across) => fillsWindow(1280, across))).toEqual([true, true, true]);
});

it("names are sought without accents, and a state reads as words", () => {
  expect(plain("  Écran d'Été ")).toBe("ecran d'ete");
  expect(stateLabel("no-result")).toBe("No result");
});
