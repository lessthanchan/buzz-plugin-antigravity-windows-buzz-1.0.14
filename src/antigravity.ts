// Antigravity on buzz-app's shared ACP client: one `agy acp` process for every
// Antigravity agent. Plain ACP covers almost all of it; these hooks add only the
// model and thinking-level picks, which Antigravity takes as session config options,
// and `AgyWire` gives each `/compact` the answer the shared client reads, and knows which turns run so they can be
// cancelled before the process stops. It also advertises the HTTP MCP that
// `agy acp` supports but leaves out of its capabilities. Each session's Buzz tools reach Antigravity
// over loopback HTTP MCP, never a Buzz key (the client removes the Buzz
// identity from the environment).
//
// The build puts this module in place of buzz-app's
// src/bundled/goose/goose.ts (vite.config.ts, SWAPS), so the Goose runtime,
// bundled unchanged, runs Antigravity. It therefore exports every name the Goose
// modules import from that file, under the same names.
//
// Antigravity answers `/compact` synchronously: the prompt's response comes
// once the history is summarized, with no text of its own. The shared client
// reads a compaction as the answering turn's whole text and takes only
// "Compaction complete" as success, so the wire puts that chunk in front of a
// clean `/compact` response. Any text Antigravity did send during the
// `/compact` (a quota notice, say) is the failure the client reports.
import {
  AcpProcess,
  REQUEST_TIMEOUT_MS,
} from "@buzz/features/agent-harness/acp/process";
import type {
  AcpSession,
  ConfigOptions,
} from "@buzz/features/agent-harness/acp/session";
import { errorMessage } from "@buzz/features/agent-harness/acp/steps";
import type {
  AcpHooks,
  ServeMcp,
  Spawn,
} from "@buzz/features/agent-harness/acp/types";
import type { HostProcessOptions } from "@buzz/features/host/service";
import { object, promptText, str, type Wire } from "./recorder";

export {
  REQUEST_TIMEOUT_MS,
  TOOL_SERVER,
} from "@buzz/features/agent-harness/acp/process";
export { stepLabel } from "@buzz/features/agent-harness/acp/steps";
export type {
  ActivityReceipt,
  Choice,
  ServeMcp,
  Settled,
  Spawn,
  ToolServer,
} from "@buzz/features/agent-harness/acp/types";

/** Goose's names for the process and session types, which the Goose modules
 * import from the file this one replaces. */
export type GooseProcess = AcpProcess;
export type GooseSession = AcpSession;

/** The manifest process that runs `agy acp`. */
export const PROCESS_ID = "agy";
/** Antigravity's session config options, as `session/new` lists them. */
const MODEL_OPTION = "model";
const EFFORT_OPTION = "thought_level";
/** What a turn's cleared thinking pick asks for: not a value Antigravity takes, but
 * the select hook's cue to put the level back to the session-open one. */
export const DEFAULT_EFFORT = "default";

/** What the shared client sends to compact a session, and the only text it
 * takes as success (agent-sessions.ts `reset`). */
const COMPACT_PROMPT = "/compact";
const COMPACTED_TEXT = "Compaction complete";
/** Bounds what Antigravity's notice can put in a message to the owner. */
const COMPACT_REPORT_LIMIT = 500;
/** How long Antigravity gets to end its turns before its process is killed. */
const CANCEL_WAIT_MS = 3_000;
/** A version the setup dialog shows. The answer is process output, so anything
 * else in that field is not shown. */
const VERSION_SHAPE = /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,63}$/;
const UPDATE_METHOD = "session/update";
/** Antigravity's usage-limit notice, e.g. "⚠ Individual quota reached. ... Resets in 114h". */
const LIMIT_NOTICE = /quota reached/i;

/** Antigravity refused a config option, or did not answer in time. */
export class AntigravityConfigError extends Error {
  constructor(
    readonly sessionId: string,
    readonly configId: string,
    readonly value: string,
    cause: unknown,
  ) {
    super(
      `Antigravity could not switch its ${configId} to ${value}: ${errorMessage(cause)}`,
      { cause },
    );
    this.name = "AntigravityConfigError";
  }
}

/** The desktop host's `spawn` and `resolveDirectory`, which Antigravity starts with. */
export type AntigravityHost = Readonly<{
  spawn: Spawn;
  resolveDirectory(path: string): Promise<string>;
}>;
/** Goose's name for it. */
export type GooseHost = AntigravityHost;

/** What every `agy acp` runs with: nothing beyond the host's own
 * environment. `agy` updates itself between runs; it has no switch for it. */
export const ENV: Readonly<Record<string, string | null>> = {};

export const ANTIGRAVITY: AcpHooks = {
  label: "Antigravity",
  program: PROCESS_ID,
  missing:
    "Antigravity CLI was not found. Install it (https://antigravity.google) and make sure `agy` is on the PATH Buzz starts programs with.",
  // Antigravity is installed by the owner, often in a folder only a login shell adds
  // to PATH: a missing program then shows as `missing`.
  diagnoseStartup: true,
  env: ENV,
  // A model in Antigravity is one `model` config value; the thinking level is
  // the `thought_level` config option. An empty pick keeps the session's own.
  select: async (agy, session, want) => {
    const configure = async (configId: string, value: string) => {
      try {
        session.offer(
          (await agy.request(
            "session/set_config_option",
            { sessionId: session.id, configId, value },
            REQUEST_TIMEOUT_MS,
          )) as ConfigOptions,
        );
      } catch (error) {
        throw new AntigravityConfigError(session.id, configId, value, error);
      }
    };
    /** The session, with no level noted: a noted one makes the shared client
     * reopen the session for a turn that wants the default. */
    const unleveled = () => {
      const { effort: _effort, ...chosen } = session.chosen;
      return chosen;
    };
    if (want.model && want.model !== session.chosen.model) {
      await configure(MODEL_OPTION, want.model);
      // A model may not offer the level noted, so it is set again.
      session.chosen = { ...unleveled(), model: want.model };
    }
    if (want.effort === DEFAULT_EFFORT) {
      // Antigravity takes no "default" value back: a cleared pick is set to the
      // session-open level, which is the model's own default. Without one on
      // record, the level stands as it is.
      const initial = wires.get(agy)?.defaultLevel(session.id);
      if (initial) await configure(EFFORT_OPTION, initial);
      session.chosen = unleveled();
    } else if (want.effort && want.effort !== session.chosen.effort) {
      await configure(EFFORT_OPTION, want.effort);
      session.chosen = { ...session.chosen, effort: want.effort };
    }
  },
};

/** Splits a stream into lines; a partial line waits for its end. As the
 * recorder's own, which this file cannot import (it is not exported). */
class Lines {
  private buffer = "";
  push(data: string): string[] {
    this.buffer += data;
    const lines = this.buffer.split("\n");
    this.buffer = lines.pop() ?? "";
    return lines;
  }
}

const parseLine = (line: string): Wire | undefined => {
  try {
    return object(JSON.parse(line));
  } catch {
    return undefined;
  }
};

/** What a wire could use to hand the client frames after the line they
 * answered was read. This wire needs none, but the tap keeps the hook. */
type Inject = (messages: readonly Wire[]) => void;

/** `spawn`, with the process's JSON-RPC lines shown to `wire`, which may
 * replace what the client reads and, unlike the recorder's tap, may hand the
 * client frames later with `inject`. Lines that are not JSON pass on
 * untouched, as the client skips them itself. */
function tapSpawnDefer(spawn: Spawn, wire: AgyWire): Spawn {
  return async (id, options: HostProcessOptions = {}) => {
    const downstream = options.onStdout;
    const inject: Inject = (messages) => {
      if (messages.length)
        downstream?.(messages.map((item) => `${JSON.stringify(item)}\n`).join(""));
    };
    wire.attach(inject);
    const stdout = new Lines();
    const stdin = new Lines();
    const process = await spawn(id, {
      ...options,
      onStdout: (data) => {
        let out = "";
        for (const line of stdout.push(data)) {
          const message = parseLine(line);
          const replaced = message && wire.read(message);
          out += replaced
            ? replaced.map((item) => `${JSON.stringify(item)}\n`).join("")
            : `${line}\n`;
        }
        if (out) downstream?.(out);
      },
    });
    void process.exited.then(
      () => wire.exited(),
      () => wire.exited(),
    );
    return {
      write: (data: string) => {
        for (const line of stdin.push(data)) {
          const message = parseLine(line);
          if (message) wire.written(message);
        }
        return process.write(data);
      },
      end: () => process.end(),
      kill: () => process.kill(),
      exited: process.exited,
    };
  };
}

/** One running `/compact`: its prompt's id and the text Antigravity sent while
 * it ran, which is a notice, never a summary. */
type Compaction = { promptId: unknown; text: string };

/** Tracks one `agy acp`'s prompts: which are unanswered, and for each
 * `/compact` the shared client sent, gives the client the answer it reads as
 * success or failure. All other traffic passes through untouched. */
export class AgyWire {
  /** The version `initialize` reported, "" when it named none we can show. */
  version = "";
  /** Sessions compacting: sessionId → the running prompt. */
  private readonly compacting = new Map<string, Compaction>();
  /** `session/new` requests not answered yet, by id. */
  private readonly opening = new Set<unknown>();
  /** Each session's thinking level as `session/new` reported it, which a
   * cleared pick is set back to (Antigravity takes no "default" value). */
  private readonly defaults = new Map<string, string>();
  /** Prompts not answered yet, by id, with their session. */
  private readonly running = new Map<unknown, string>();
  /** Sessions whose running turn got a limit notice, by session: its text. */
  private readonly limited = new Map<string, string>();
  private readonly idlers = new Set<() => void>();

  /** No frames are made up later: a compaction answers in its own response. */
  attach(_inject: Inject) {}

  /** The session-open thinking level of `sessionId`, if the wire saw one. */
  defaultLevel(sessionId: string): string | undefined {
    return this.defaults.get(sessionId);
  }

  /** The sessions with a prompt running. */
  busy(): readonly string[] {
    return [...new Set(this.running.values())];
  }

  /** Resolves once every prompt is answered or the process has exited, or
   * after `timeoutMs`, whichever comes first. */
  idle(timeoutMs: number): Promise<void> {
    if (!this.running.size) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.idlers.delete(done);
        resolve();
      };
      const timer = setTimeout(done, timeoutMs);
      this.idlers.add(done);
    });
  }

  /** The process is gone: every waiter is told. */
  exited() {
    this.compacting.clear();
    this.opening.clear();
    this.defaults.clear();
    this.running.clear();
    this.limited.clear();
    this.settle();
  }

  written(message: Wire) {
    if (message.id === undefined) return;
    if (message.method === "session/new") {
      this.opening.add(message.id);
      return;
    }
    if (
      message.method === "session/close" ||
      message.method === "session/delete"
    ) {
      const sessionId = str(object(message.params)?.sessionId);
      this.defaults.delete(sessionId);
      return;
    }
    if (message.method !== "session/prompt") return;
    const sessionId = str(object(message.params)?.sessionId);
    this.running.set(message.id, sessionId);
    if (promptText(message) === COMPACT_PROMPT)
      this.compacting.set(sessionId, { promptId: message.id, text: "" });
  }

  private settle() {
    if (this.running.size) return;
    for (const done of [...this.idlers]) done();
  }

  read(message: Wire): readonly Wire[] | undefined {
    if (message.method === undefined) {
      const version = str(object(object(message.result)?.agentInfo)?.version);
      if (VERSION_SHAPE.test(version)) this.version = version;
      if (this.opening.delete(message.id)) {
        const result = object(message.result);
        const sessionId = str(result?.sessionId);
        const options = Array.isArray(result?.configOptions)
          ? result.configOptions
          : [];
        const current = options.find(
          (item) => object(item)?.id === EFFORT_OPTION,
        );
        const value = object(current)?.currentValue;
        if (sessionId && typeof value === "string" && value)
          this.defaults.set(sessionId, value);
      }
      const turn = this.running.get(message.id);
      if (this.running.delete(message.id)) this.settle();
      const notice = turn === undefined ? undefined : this.limited.get(turn);
      if (turn !== undefined) this.limited.delete(turn);
      // A reached limit ends the turn "normally" with only a notice; the
      // client would take that for a quiet reply. Answer it as the failure.
      if (notice && message.error === undefined)
        return [
          {
            jsonrpc: "2.0",
            id: message.id,
            error: { code: -32000, message: notice.slice(0, COMPACT_REPORT_LIMIT) },
          },
        ];
      const advertised = withHttpMcp(message);
      if (advertised) return [advertised];
      for (const [sessionId, held] of this.compacting) {
        if (held.promptId !== message.id) continue;
        this.compacting.delete(sessionId);
        // A failed `/compact` passes through: the client reads its error.
        if (message.error !== undefined) return undefined;
        const notice = held.text.trim();
        return [
          textChunk(
            sessionId,
            notice ? notice.slice(0, COMPACT_REPORT_LIMIT) : COMPACTED_TEXT,
          ),
          message,
        ];
      }
      return undefined;
    }
    if (message.method !== UPDATE_METHOD) return undefined;
    const params = object(message.params);
    const sessionId = str(params?.sessionId);
    const update = object(params?.update);
    const held = this.compacting.get(sessionId);
    if (str(update?.sessionUpdate) === "agent_message_chunk") {
      const text = str(object(update?.content)?.text);
      if (LIMIT_NOTICE.test(text)) this.limited.set(sessionId, text.trim());
    }
    if (!held || str(update?.sessionUpdate) !== "agent_message_chunk")
      return undefined;
    // Kept for the response: a notice, such as a reached quota, is the
    // failure the client reports.
    held.text += str(object(update?.content)?.text);
    return [];
  }
}

/** The `initialize` answer with HTTP MCP advertised. `agy acp` connects to
 * the HTTP MCP servers `session/new` names (checked against 1.5.1: it runs
 * the MCP handshake and `tools/list` on them), but its `agentCapabilities`
 * leave `mcpCapabilities` out, and the shared client starts only an agent
 * that names HTTP. Any other message: undefined. */
function withHttpMcp(message: Wire): Wire | undefined {
  const result = object(message.result);
  const capabilities = object(result?.agentCapabilities);
  if (!result || !capabilities || !object(result.agentInfo)) return undefined;
  const mcp = object(capabilities.mcpCapabilities);
  if (mcp?.http === true) return undefined;
  return {
    ...message,
    result: {
      ...result,
      agentCapabilities: {
        ...capabilities,
        mcpCapabilities: { ...mcp, http: true },
      },
    },
  };
}

/** A `session/update` that gives the client `text` as the turn's reply. */
const textChunk = (sessionId: string, text: string): Wire => ({
  jsonrpc: "2.0",
  method: UPDATE_METHOD,
  params: {
    sessionId,
    update: {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text },
    },
  },
});

/** Starts `agy acp` and checks it can reach the Buzz tools. */
export const AntigravityProcess = {
  start: async (
    spawn: Spawn,
    launch: Readonly<{
      cwd: string;
      env?: Readonly<Record<string, string | null>>;
      serve?: ServeMcp;
    }>,
  ) => {
    const wire = new AgyWire();
    const started = await AcpProcess.start(
      tapSpawnDefer(spawn, wire),
      ANTIGRAVITY,
      launch,
    );
    wires.set(started, wire);
    return started;
  },
};
/** Goose's name for it, as the Goose modules import it. */
export const GooseProcess = AntigravityProcess;

/** Each process's wire. A map, as the shared client makes the process. */
const wires = new WeakMap<AcpProcess, AgyWire>();

/** The version `agy` reported when it started, "" when it named none. */
export const reportedVersion = (agy: AcpProcess) =>
  wires.get(agy)?.version ?? "";

/** Asks Antigravity to end every running turn, and waits a bounded time for it, so a
 * turn does not run again by itself the next time its server starts. */
export async function cancelRunning(agy: AcpProcess, timeoutMs = CANCEL_WAIT_MS) {
  const wire = wires.get(agy);
  if (!wire) return;
  for (const sessionId of wire.busy())
    agy.notify("session/cancel", { sessionId });
  await wire.idle(timeoutMs);
}

/** Goose extensions an agent is never offered; `agy` has none to withhold. */
export const NOT_OFFERED: ReadonlySet<string> = new Set();
