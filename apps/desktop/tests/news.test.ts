import { expect, it } from "bun:test";
import { News } from "../src/news";

/** Named by the minute each was written at. */
const unread = (...minutes: string[]) =>
  minutes.map((minute) => ({ id: minute, createdAt: `2026-12-23T10:${minute}:00.000Z` }));

it("announces what came since the first look, once", () => {
  const news = new News();
  expect(news.look(unread("01"))).toEqual([]);
  expect(news.look(unread("02", "01"))).toEqual(unread("02"));
  expect(news.look(unread("02", "01"))).toEqual([]);
  // Read elsewhere, then marked unread again.
  expect(news.look(unread("01"))).toEqual([]);
  expect(news.look(unread("02", "01"))).toEqual([]);
});

it("announces the three newest of many", () => {
  const news = new News();
  news.look([]);
  expect(news.look(unread("05", "04", "03", "02", "01"))).toEqual(unread("05", "04", "03"));
  expect(news.look(unread("05", "04", "03", "02", "01"))).toEqual([]);
});

it("leaves alone an old one that enters the page once newer ones are read", () => {
  const news = new News();
  news.look(unread("05", "04"));
  expect(news.look(unread("04", "03"))).toEqual([]);
  expect(news.look(unread("03", "02"))).toEqual([]);
  expect(news.look(unread("06", "02"))).toEqual(unread("06"));
});

it("takes the next account's unread ones for old news", () => {
  const news = new News();
  news.look(unread("01"));
  expect(news.look(null)).toEqual([]);
  expect(news.look(unread("09"))).toEqual([]);
});
