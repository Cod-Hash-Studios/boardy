/**
 * No named formats, on purpose. Without this, `format.dateTime(date, "long")` typechecks
 * and silently renders `String(date)`. Empty objects type every format name as `never`.
 * `onIntlError` cannot catch that case, as use-intl swallows its throw.
 */
export const formats = {
  dateTime: {},
  number: {},
  list: {},
} as const;

declare module "next-intl" {
  interface AppConfig {
    Formats: typeof formats;
  }
}
