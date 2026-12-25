import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { filesIn } from "@app/testing/files";
import { invalidMessages } from "@app/testing/messages";
import { ROOT } from "@app/tooling/lib";
import { LOCALES } from "@app/types";
import { createTranslator, IntlErrorCode } from "next-intl";
import { messageFiles } from "@/i18n/domains";

const invalidIn = (locale: string, messages: Record<string, unknown>) =>
  invalidMessages(messages, (onInvalid) =>
    createTranslator({
      locale,
      messages,
      onError: (error) => {
        if (error.code === IntlErrorCode.INVALID_MESSAGE) onInvalid(error.message);
      },
    }),
  );

const MESSAGE_FILES = messageFiles(LOCALES);

const onDisk = async () => [
  ...(await filesIn("apps/web/messages/**/*.json")),
  ...(await filesIn("apps/web/src/modules/*/messages/**/*.json", { allowEmpty: true })),
];

function load(path: string): unknown {
  return JSON.parse(readFileSync(join(ROOT, path), "utf8"));
}

describe("messages", () => {
  it("are every file the loader lists, and no other", async () => {
    expect((await onDisk()).sort()).toEqual(MESSAGE_FILES.map(({ path }) => path).sort());
  });

  it("parses every message of every locale as ICU", () => {
    for (const locale of LOCALES) {
      const messages = Object.fromEntries(
        MESSAGE_FILES.filter((file) => file.locale === locale).map(({ domain, path }) => [
          domain,
          load(path),
        ]),
      );
      expect({ locale, invalid: invalidIn(locale, messages) }).toEqual({
        locale,
        invalid: [],
      });
    }
  });

  it("finds a message that is not valid ICU", () => {
    const messages = {
      demo: {
        fine: "{count, plural, one {# file} other {# files}}",
        broken: "{role, select, owner {an owner} other {here}",
      },
    };
    expect(invalidIn("en", messages)).toHaveLength(1);
  });
});
