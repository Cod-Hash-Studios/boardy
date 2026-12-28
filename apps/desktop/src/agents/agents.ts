import { join } from "node:path";
import { wordsFor } from "@app/agents/instructions";
import { Kept } from "@app/agents/kept";
import { type Held, Runs } from "@app/agents/runs";
import {
  LOCAL_KEY_IDS,
  type LocalAgent,
  type LocalAgentId,
  type LocalKeyId,
  type LocalKeyInput,
  type LocalRun,
  type LocalRunAnswer,
  type LocalRunFault,
  type LocalRunInput,
  type LocalTool,
} from "@app/types/modules/agents/local";
import { type BaseWindow, dialog, net } from "electron";
import { ORIGIN } from "../config";
import { words } from "../language";
import { handRemark, type LinkMade, linkHolds, makeLink, withdrawLink } from "../product";
import type { Program } from "./find";
import { drawWithKey, type KeySession, keySessionSchema } from "./keys";
import { draw, killAgents, look, sweepTools, toolsOf } from "./programs";
import { type Tool, toldOf } from "./tools";
import { Vault } from "./vault";

const PROGRAMS = { "claude-code": "claude", codex: "codex" } as const satisfies Partial<
  Record<LocalAgentId, Program>
>;
const isKey = (id: LocalAgentId): id is LocalKeyId => LOCAL_KEY_IDS.some((key) => key === id);

/** A sentence that names the agent, and the machine. */
function named(sentence: string, agent: LocalAgentId): string {
  const { names, machine } = words().agents;
  return sentence
    .replace("{agent}", names[agent])
    .replace("{machine}", process.platform === "darwin" ? machine.mac : machine.other);
}

/** The one person signed in: another finds nothing of theirs. */
const PERSON = "me";

const CONNECTOR = `${ORIGIN}/api/mcp`;

/** The agents of the person's machine (docs/desktop.md): which are there, and each one's drawings. */
export class Agents {
  readonly runs: Runs<KeySession>;
  readonly #kept: Kept<KeySession>;
  readonly #vault: Vault;
  readonly #folder: string;

  constructor(data: string, changed: (run: LocalRun) => void) {
    this.#vault = new Vault(join(data, "agents.safe"));
    this.#folder = join(data, "agents");
    this.#kept = new Kept(join(data, "agents-said"), keySessionSchema);
    this.runs = new Runs(changed, (conversation) => this.#kept.write(PERSON, conversation));
    void sweepTools(this.#folder);
    void this.#kept.sweep();
  }

  async list(): Promise<LocalAgent[]> {
    const programs = Object.entries(PROGRAMS) as [keyof typeof PROGRAMS, Program][];
    const [found, { keys }] = await Promise.all([
      Promise.all(
        programs.map(async ([id, program]): Promise<LocalAgent> => {
          const { state, plan } = await look(program);
          return { id, state, plan };
        }),
      ),
      this.#vault.read(),
    ]);
    return [
      ...found,
      ...LOCAL_KEY_IDS.map((id): LocalAgent => {
        return { id, state: keys[id] ? "ready" : "missing", plan: null };
      }),
    ];
  }

  /** Whether the system's safe holds it, or no longer does. */
  async keepKey({ id, key }: LocalKeyInput): Promise<boolean> {
    const kept = await this.#vault.change(({ keys }) => {
      if (key === null) delete keys[id];
      else keys[id] = key;
    });
    // Never held in memory alone: the page says that it is kept, or that it is not.
    if (!kept && key !== null) delete (await this.#vault.read()).keys[id];
    return kept;
  }

  /** What the person gave this agent beside Boardy, by name; a key has none. */
  async tools(agent: LocalAgentId): Promise<LocalTool[]> {
    return isKey(agent) ? [] : toldOf(await toolsOf(PROGRAMS[agent], this.#folder, true));
  }

  /** What was said on a board, before the app's last quit too. */
  async runOf(boardId: string): Promise<LocalRun | null> {
    if (!this.runs.of(boardId)) {
      const kept = await this.#kept.read(PERSON, boardId);
      if (kept) this.runs.restore(kept);
    }
    return this.runs.of(boardId);
  }

  async run(input: LocalRunInput, window: BaseWindow): Promise<LocalRunAnswer> {
    await this.runOf(input.boardId);
    return this.runs.run(input, (held) => this.#start(input, held, window));
  }

  async #start(
    input: LocalRunInput,
    held: Held<KeySession>,
    window: BaseWindow,
  ): Promise<LocalRunFault | null> {
    const { agent, organizationId, links, tools: wanted = [] } = input;
    const program = isKey(agent) ? null : await look(PROGRAMS[agent]);
    const key = isKey(agent) ? (await this.#vault.read()).keys[agent] : undefined;
    if (program ? !program.file : !key) return "missing";
    if (program?.state === "signed-out") return "signed-out";
    // A provider calls the connector from its own servers, which reach no address of this machine.
    if (!program && !ORIGIN.startsWith("https:")) return "offline";
    if (!(await this.#agreed(agent, window))) return "refused";
    // Read again: a page names a tool, and what it is comes from the person's own program.
    const own =
      wanted.length && !isKey(agent) ? await toolsOf(PROGRAMS[agent], this.#folder, false) : [];
    const tools = own.filter(({ name, state }) => state === "ready" && wanted.includes(name));
    for (const tool of tools) if (!(await this.#allowed(agent, tool, window))) return "refused";
    const link = await this.#link(agent, organizationId);
    if (typeof link === "string") return link;
    const refused = input.thread && (await handRemark(organizationId, input.thread, link.id));
    if (refused) return refused;
    const asked = { connector: CONNECTOR, links, secret: link.secret };
    const text = wordsFor(
      { ...input, tools: tools.map(({ name }) => name) },
      held.session !== null && held.told,
    );
    if (program?.file && !isKey(agent))
      return draw(
        PROGRAMS[agent],
        { ...asked, tools, file: program.file, words: text, folder: this.#folder },
        held,
      );
    if (!key || !isKey(agent)) return "missing";
    const { step, signal } = held;
    void drawWithKey(agent, { ...asked, key, words: text }, held.session, {
      fetch: (url, init) => net.fetch(url, init),
      step,
      signal,
    }).then((session) => {
      if (session) step({ kind: "session", id: session });
    });
    return null;
  }

  /** Asked once for each agent, by the app itself: a page can neither answer nor imitate it. */
  async #agreed(agent: LocalAgentId, window: BaseWindow): Promise<boolean> {
    if ((await this.#vault.read()).agreed.includes(agent)) return true;
    if (window.isDestroyed()) return false;
    const { start } = words().agents;
    const { message, detail } = isKey(agent) ? start.key : start.program;
    const { response } = await dialog.showMessageBox(window, {
      type: "question",
      message: named(message, agent),
      detail,
      buttons: [start.go, start.refuse],
      defaultId: 0,
      cancelId: 1,
    });
    if (response !== 0) return false;
    await this.#vault.change(({ agreed }) => void agreed.push(agent));
    return true;
  }

  /** Asked once for each tool, again if what stands behind its name changed. */
  async #allowed(agent: LocalAgentId, { name, seal }: Tool, window: BaseWindow): Promise<boolean> {
    const at = `${agent}:${name}:${seal}`;
    if ((await this.#vault.read()).tools.includes(at)) return true;
    if (window.isDestroyed()) return false;
    const { go, refuse, message, detail } = words().agents.tool;
    const { response } = await dialog.showMessageBox(window, {
      type: "question",
      message: named(message, agent).replace("{tool}", name),
      detail: detail.replace("{tool}", name),
      buttons: [go, refuse],
      defaultId: 1,
      cancelId: 1,
    });
    if (response !== 0) return false;
    await this.#vault.change(({ tools }) => void tools.push(at));
    return true;
  }

  /** The agent's own link in this organization, made again once its person withdrew it. */
  async #link(agent: LocalAgentId, organizationId: string): Promise<LinkMade | LocalRunFault> {
    const at = `${agent}:${organizationId}`;
    const kept = (await this.#vault.read()).links[at];
    const holds = kept ? await linkHolds(kept.secret) : false;
    if (holds === null) return "offline";
    if (kept && holds) return kept;
    const made = await makeLink(organizationId, named(words().agents.link, agent));
    if (typeof made === "string") return made;
    await this.#vault.change(({ links }) => {
      links[at] = made;
    });
    return made;
  }

  /** Before a sign-out, while the session may still withdraw the links it made. */
  async withdraw(): Promise<void> {
    const { links } = await this.#vault.read();
    const made = Object.entries(links);
    if (made.length === 0) return;
    this.runs.forget();
    await this.#vault.change((kept) => {
      kept.links = {};
    });
    await Promise.all(made.map(([at, { id }]) => withdrawLink(at.slice(at.indexOf(":") + 1), id)));
  }

  /** Nothing of a person outlives their session: neither a run, a link, a key, nor their agreement. */
  async forget(): Promise<void> {
    this.runs.forget();
    await Promise.all([this.#vault.forget(), this.#kept.forget(PERSON)]);
  }

  quit(): void {
    this.runs.forget();
    killAgents();
  }
}
