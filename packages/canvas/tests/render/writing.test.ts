import { describe, expect, test } from "bun:test";
import { isDrawnWhole } from "../../src/render/writing";

describe("a text drawn whole", () => {
  test.each([
    ["Arabic", "تسجيل الدخول"],
    ["Hindi", "लॉग इन करें"],
    ["Tamil", "உள்நுழைய"],
    ["Thai", "เข้าสู่ระบบ"],
    ["Hebrew", "התחברות"],
    ["one word among others", "login (تسجيل).html"],
    ["an accent apart from its letter", "cafe\u0301"],
    ["an emoji", "🚀 Launch"],
  ])("%s", (_, text) => {
    expect(isDrawnWhole(text)).toBe(true);
  });

  test.each([
    ["a screen's name", "sign-in_2.html"],
    ["accents", "Écran d’accueil n° 3 → œuvre"],
    ["Greek and Cyrillic", "Σύνδεση, Вход"],
    ["Chinese, Japanese and Korean", "登录 ログイン 로그인"],
    ["nothing", ""],
  ])("never %s", (_, text) => {
    expect(isDrawnWhole(text)).toBe(false);
  });
});
