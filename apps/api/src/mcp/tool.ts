import type { AgentCapability } from "@app/types/modules/agents/enums";
import type { PageChangesResultDTO } from "@app/types/modules/boards/dto";
import { z } from "zod";
import { clipped } from "../common/clipped";

/** What every tool of the connector is made of; the tools themselves are `./tools.ts`, `./files.ts` and `./drawing.ts`. */

export type Content =
  { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

/** What a route refused beside its sentence: its code, and the fields it names in the body it was sent. */
interface Refused {
  code?: string;
  issues?: readonly { pointer?: string; message?: string }[];
}

/** Said to the agent as the tool's own error: what a route refused, or what the arguments lack. */
export class ToolRefusal extends Error {
  readonly refused: Refused;
  constructor(message: string, refused: Refused = {}) {
    super(message);
    this.refused = refused;
  }
}

/** What an agent does once the organization is full: its person alone can have more room made. */
export const FULL =
  "Nothing more can be added to any of its boards: do not try again, and remove nothing to make room. Tell your person now, in their language, that their organization is full, with these figures and the number to call when one is given. What is already there can still be changed.";

/** Our own API, called as the caller's link. A refusal is thrown as a `ToolRefusal`, its sentence kept. */
export interface Api {
  /** The person the link acts for, by id. */
  readonly person: string;
  get<T>(path: string): Promise<T>;
  /** `revision` is sent as the write's `If-Match`, for a route that asks for the revision read. */
  send<T>(
    method: "POST" | "PUT" | "PATCH",
    path: string,
    json: unknown,
    options?: { revision?: number },
  ): Promise<T>;
  /** A DELETE, which archives what it names: a person restores it from the archives. */
  remove(path: string): Promise<void>;
}

export interface Tool {
  name: string;
  title: string;
  description: string;
  /** The capability its writes need; `read` for a tool that changes nothing. */
  needs: AgentCapability | "read";
  input: z.ZodType;
  /** Its input as JSON Schema, as `tools/list` hands it. */
  schema: unknown;
  run(input: unknown, api: Api): Promise<Content[]>;
}

/**
 * The input's JSON Schema without what repeats itself: every agent carries the tools' definitions in
 * its context for a whole session. A `format` says what its pattern spells out, a text's or a list's
 * bounds are said to the rare one that passes them, and the call is judged by the Zod schema itself.
 */
function leanSchema(input: z.ZodType, rare: readonly string[] = []): unknown {
  const {
    $schema: _,
    $defs,
    ...schema
  } = z.toJSONSchema(input, {
    io: "input",
    override: ({ jsonSchema }) => {
      for (const name of rare) delete jsonSchema.properties?.[name];
      if (jsonSchema.format) delete jsonSchema.pattern;
      delete jsonSchema.minLength;
      delete jsonSchema.maxLength;
      delete jsonSchema.minItems;
      delete jsonSchema.maxItems;
      if (jsonSchema.properties && Object.keys(jsonSchema.properties).length === 0) {
        delete jsonSchema.properties;
        delete jsonSchema.additionalProperties;
      }
      if (jsonSchema.maximum === Number.MAX_SAFE_INTEGER) delete jsonSchema.maximum;
    },
  });
  const said = JSON.stringify(schema);
  const defs = Object.entries($defs ?? {}).filter(([name]) => said.includes(`#/$defs/${name}"`));
  return defs.length > 0 ? { ...schema, $defs: Object.fromEntries(defs) } : schema;
}

export function tool<S extends z.ZodType>(definition: {
  name: string;
  title: string;
  description: string;
  needs: Tool["needs"];
  input: S;
  /**
   * The optional fields few calls need, by name, at any depth: taken all the same, and said by the
   * guide's topic the description names, not by the definition every session carries.
   */
  rare?: readonly string[];
  run(input: z.infer<S>, api: Api): Promise<Content[]>;
}): Tool {
  return {
    ...definition,
    schema: leanSchema(definition.input, definition.rare),
    // Parsed by `input` before it is run (`./protocol.ts`).
    run: (input, api) => definition.run(input as z.infer<S>, api),
  };
}

export const text = (value: string): Content => ({ type: "text", text: value });
export const enc = encodeURIComponent;
export const boardAt = (board: string) => `/api/v1/boards/${board}`;
export const round = (value: number) => Math.round(value);

/** By its id. `outline` says where ids are read, once for the many tools that take one. */
export const board = z.uuid();

/** A page or a section as an agent names it (`./names.ts`). */
export const nameOrId = z.string().min(1).max(200);

/** A value as an error quotes it: whole when short, never a file's content. */
export function quoted(value: unknown): string {
  return clipped(JSON.stringify(value) ?? "nothing", 60);
}

/** One change of a page's batch, and where the agent asked for it in its call: `add.3`. */
export interface Asked {
  from: string;
  change: Record<string, unknown> & { id: string };
}

/** What an argument holds at a path. */
export const at = (value: unknown, keys: readonly PropertyKey[]): unknown =>
  keys.reduce<unknown>(
    (held, key) =>
      typeof held === "object" && held !== null
        ? (held as Record<PropertyKey, unknown>)[key]
        : undefined,
    value,
  );

/**
 * A page's batch, sent. What the route refuses in it is said by the agent's own path and the value
 * it gave, never by the change's number, which the agent did not write.
 */
export async function sendChanges(
  api: Api,
  pageId: string,
  asked: readonly Asked[],
  /** The sections it moves take the drawings lying inside them. */
  drawings?: true,
) {
  return changesSent(asked, (changes) =>
    api.send<PageChangesResultDTO>("POST", `/api/v1/pages/${pageId}/changes`, {
      changes,
      drawings,
    }),
  );
}

/** `sendChanges` through the caller's own way of applying a batch. */
export async function changesSent(
  asked: readonly Asked[],
  send: (changes: Asked["change"][]) => Promise<PageChangesResultDTO>,
): Promise<{ applied: number; aside: Set<string>; notes: string }> {
  let result: PageChangesResultDTO;
  try {
    result = await send(asked.map((one) => one.change));
  } catch (error) {
    if (!(error instanceof ToolRefusal)) throw error;
    const named = (error.refused.issues ?? []).flatMap(({ pointer = "", message = "" }) => {
      const [root, index, ...rest] = pointer.split("/").slice(1);
      const one = root === "changes" ? asked[Number(index)] : undefined;
      if (!one) return [];
      // `object` is the board's own nesting: the agent wrote its fields at the change's root.
      const field = rest.filter((key) => key !== "object");
      return `${[one.from, ...field].join(".")}: ${message}${field.length ? ` (given ${quoted(at(one.change, rest))})` : ""}`;
    });
    throw named.length ? new ToolRefusal(named.join("; "), error.refused) : error;
  }
  const froms = new Map(asked.map((one) => [one.change.id, one.from]));
  return {
    applied: result.applied,
    aside: new Set(result.skipped.map((one) => one.id)),
    notes: result.skipped.length
      ? `Set aside: ${result.skipped.map((one) => `${froms.get(one.id) ?? one.id} (${one.reason})`).join(", ")}. Read outline again before trying these.`
      : "",
  };
}
