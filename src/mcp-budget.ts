// Antigravity (`agy` 1.5.9) caps Eager MCP tools around ~44 KB / 100 total
// declarations and silently drops the largest tool(s) (such as `watch_add`,
// ~6.5 KB) when a server's `tools/list` payload exceeds that budget. Keeping
// descriptions concise preserves every tool in `Eager:` without eviction.
import type { Host, McpHandler } from "@buzz/features/host/service";

type ServeMcp = NonNullable<Host["serveMcp"]>;
type JsonRecord = Record<string, unknown>;

const TARGET_TOOL_BYTES = 36_000;
const MAX_TOP_DESC_CHARS = 260;
const MAX_INNER_DESC_CHARS = 60;
const WATCH_ADD_DESC =
  'Add a watch on an Interest (expected_state: "object-v1:absent"). Timer: type="timer", prompt, interval_secs>=60, max_occurrences, expires_at, channel+root. Event: type="event", channels ("all" or UUIDs), since, authors/exclude_authors. Source: type="source", provider, config.';

const asRecord = (value: unknown): JsonRecord | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : undefined;

const clipText = (text: string, limit: number): string =>
  text.length <= limit ? text : `${text.slice(0, limit - 3)}...`;

function trimInnerDescriptions(node: unknown, limit: number): unknown {
  if (Array.isArray(node))
    return node.map((item) => trimInnerDescriptions(item, limit));
  const record = asRecord(node);
  if (!record) return node;
  const out: JsonRecord = {};
  for (const [key, value] of Object.entries(record)) {
    if (key === "description" && typeof value === "string") {
      out[key] = clipText(value, limit);
    } else {
      out[key] = trimInnerDescriptions(value, limit);
    }
  }
  return out;
}

function compactToolTop(tool: unknown): unknown {
  const record = asRecord(tool);
  if (!record) return tool;
  const name = typeof record.name === "string" ? record.name : "";
  const desc = typeof record.description === "string" ? record.description : "";
  const nextDesc =
    name === "watch_add"
      ? WATCH_ADD_DESC
      : clipText(desc, MAX_TOP_DESC_CHARS);
  return nextDesc === desc ? record : { ...record, description: nextDesc };
}

function compactToolFull(tool: unknown): unknown {
  const record = asRecord(tool);
  if (!record) return tool;
  if (record.inputSchema === undefined) return record;
  return {
    ...record,
    inputSchema: trimInnerDescriptions(
      record.inputSchema,
      MAX_INNER_DESC_CHARS,
    ),
  };
}

function compactToolsList(tools: readonly unknown[]): readonly unknown[] {
  if (JSON.stringify(tools).length <= TARGET_TOOL_BYTES) return tools;
  const pass1 = tools.map(compactToolTop);
  if (JSON.stringify(pass1).length <= TARGET_TOOL_BYTES) return pass1;
  return pass1.map(compactToolFull);
}

/** Wraps `host.serveMcp` so `tools/list` fits Antigravity's tool budget. */
export function compactMcpServe(serve: ServeMcp): ServeMcp {
  return (handler: McpHandler, options) =>
    serve(async (message) => {
      const reply = await handler(message);
      const req = asRecord(message);
      if (req?.method !== "tools/list") return reply;
      const res = asRecord(reply);
      const result = asRecord(res?.result);
      if (!res || !result || !Array.isArray(result.tools)) return reply;
      const compacted = compactToolsList(result.tools);
      if (compacted === result.tools) return reply;
      return { ...res, result: { ...result, tools: compacted } };
    }, options);
}
