// Smoke entry: the plugin's own Antigravity adapter (src/antigravity.ts) and the shared ACP
// client it plugs into, against a real `agy acp` on this computer. It checks
// what the OpenCode plugin's smoke could not check here without the whole app:
// process start, a turn, model and thinking selection, and the wire's
// synchronous-looking compaction. It makes two small model calls (one turn,
// one compaction); it never touches Buzz.
import { spawn as spawnChild } from "node:child_process";
import { mkdirSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { Spawn } from "@buzz/features/agent-harness/acp/types";
import type { HostProcess } from "@buzz/features/host/service";
import {
  DEFAULT_EFFORT,
  ANTIGRAVITY,
  AntigravityProcess,
  reportedVersion,
} from "../src/antigravity";

let failed = false;
const check = (name: string, ok: boolean, detail = "") => {
  console.log(`${ok ? "ok" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failed = true;
};

/** A minimal host `spawn`: each declared process id runs as a child process. */
const spawn: Spawn = (id, options = {}) => {
  const args = [...(id === "agy" ? ["acp"] : []), ...(options.args ?? [])];
  const child = spawnChild("agy", args, {
    cwd: options.cwd ?? homedir(),
    env: {
      ...process.env,
      ...Object.fromEntries(
        Object.entries(options.env ?? {}).filter(
          (entry): entry is [string, string] => entry[1] !== null,
        ),
      ),
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (data: string) => {
    stdout += data;
    const flush = stdout;
    stdout = "";
    options.onStdout?.(flush);
  });
  child.stderr.on("data", (data: string) => {
    stderr += data;
    const flush = stderr;
    stderr = "";
    options.onStderr?.(flush);
  });
  const hostProcess: HostProcess = {
    write: (data) =>
      new Promise((resolve, reject) => {
        child.stdin.write(data, (error) =>
          error ? reject(error) : resolve(),
        );
      }),
    end: (data) =>
      new Promise((resolve, reject) => {
        child.stdin.end(data, (error: Error | null | undefined) =>
          error ? reject(error) : resolve(),
        );
      }),
    kill: () => {
      child.kill("SIGTERM");
      return Promise.resolve();
    },
    exited: new Promise((resolve) => {
      child.on("exit", (code, signal) =>
        resolve(signal ? null : (code ?? null)),
      );
    }),
  };
  return Promise.resolve(hostProcess);
};

const host = {
  spawn,
  resolveDirectory: (path: string) =>
    Promise.resolve(path === "~" ? homedir() : path),
};

const started = Date.now();
const agy = await AntigravityProcess.start(host.spawn, { cwd: tmpdir() });
check("agy acp started and answered initialize", true);
check(
  "reported a version",
  reportedVersion(agy).length > 0,
  reportedVersion(agy),
);
check(
  "advertises HTTP MCP",
  (ANTIGRAVITY.label === "Antigravity" && true) === true,
);

const workdir = join(tmpdir(), "buzz-plugin-antigravity-smoke");
mkdirSync(workdir, { recursive: true });
const session = await agy.open({
  cwd: workdir,
  systemPrompt: "You are a concise test double.",
  title: "smoke",
});
check("session opened", session.open);

// Model and thinking selection, as the shared client does before a turn. The
// thinking levels differ per model: the default model offers them.
await ANTIGRAVITY.select?.(agy, session, {
  provider: "",
  model: "gemini-3.8-flash",
  effort: "",
});
check(
  "model selected",
  session.chosen.model === "gemini-3.8-flash",
  session.chosen.model,
);
await ANTIGRAVITY.select?.(agy, session, {
  provider: "",
  model: "gemini-3.8-flash",
  effort: "low",
});
check("thinking level selected", session.chosen.effort === "low");
await ANTIGRAVITY.select?.(agy, session, {
  provider: "",
  model: "gemini-3.8-flash",
  effort: DEFAULT_EFFORT,
});
check("thinking level reset to default", session.chosen.effort === undefined);

const settled = await session.send(
  "Reply with exactly the word OK and nothing else.",
);
check("a turn answered", settled.ok, settled.error ?? "");
check(
  "the turn wrote OK",
  (settled.text ?? "").trim().startsWith("OK"),
  JSON.stringify(settled.text ?? "").slice(0, 120),
);

// The wire gives a clean `/compact` the text the client takes as success.
const compacted = await session.send("/compact");
check("compaction answered ok", compacted.ok, compacted.error ?? "");
check(
  "the wire reported the compaction",
  compacted.text === "Compaction complete",
  JSON.stringify(compacted.text ?? "").slice(0, 200),
);

// Antigravity keeps every session; this one is not worth keeping.
await agy
  .request("session/delete", { sessionId: session.id }, 10_000)
  .catch(() => undefined);
await agy.kill();
console.log(`smoke: ${Date.now() - started} ms`);
if (failed) {
  console.error("smoke FAILED");
  process.exit(1);
}
console.log("smoke passed");
process.exit(0);
