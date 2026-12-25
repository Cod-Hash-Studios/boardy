import { type MessageFormatElement, parse, TYPE } from "@formatjs/icu-messageformat-parser";

export function keysOf(value: unknown, prefix = ""): string[] {
  if (!value || typeof value !== "object") return [prefix];
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
    keysOf(child, prefix ? `${prefix}.${key}` : key),
  );
}

function* walk(elements: readonly MessageFormatElement[]): Generator<MessageFormatElement> {
  for (const element of elements) {
    yield element;
    if (element.type === TYPE.tag) yield* walk(element.children);
    else if (element.type === TYPE.plural || element.type === TYPE.select)
      for (const option of Object.values(element.options)) yield* walk(option.value);
  }
}

function elementsOf(message: string): MessageFormatElement[] {
  try {
    return parse(message);
  } catch (error) {
    throw new Error(`"${message}" is no ICU message: ${(error as Error).message}`);
  }
}

/**
 * A branch's words, as in `owner {propriétaire}`, are text and not values.
 * Invalid ICU throws, because reading it as having no values would pass every check.
 */
export function argumentsOf(message: string): string[] {
  const names = new Set<string>();
  for (const element of walk(elementsOf(message)))
    if (element.type !== TYPE.literal && element.type !== TYPE.pound && element.type !== TYPE.tag)
      names.add(element.value);
  return [...names];
}

export function messagesOf(value: unknown, prefix = ""): [string, string][] {
  if (typeof value === "string") return [[prefix, value]];
  if (!value || typeof value !== "object") return [];
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
    messagesOf(child, prefix ? `${prefix}.${key}` : key),
  );
}

/**
 * Judged by each app's own translator. Every argument gets a value, because
 * `use-intl` returns a message given no values without parsing it.
 */
export function invalidMessages(
  messages: Record<string, unknown>,
  translatorOf: (onInvalid: (complaint: string) => void) => (key: never, values: never) => unknown,
): string[] {
  const invalid: string[] = [];
  const t = translatorOf((complaint) => invalid.push(complaint));
  for (const [key, message] of messagesOf(messages)) {
    let names: string[];
    try {
      names = argumentsOf(message);
    } catch (error) {
      invalid.push(`${key}: ${(error as Error).message}`);
      continue;
    }
    t(key as never, Object.fromEntries(names.map((name) => [name, 1])) as never);
  }
  return invalid;
}
