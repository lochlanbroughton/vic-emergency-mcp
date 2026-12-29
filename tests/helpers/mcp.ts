import { createMcpHandler } from "@modelcontextprotocol/server";
import type { FeedApi } from "../../src/feed/store.ts";
import { buildServer } from "../../src/server/factory.ts";

/** Sends one JSON-RPC request through the real MCP HTTP handler, in process. */
export async function rpc(feed: FeedApi, method: string, params: Record<string, unknown> = {}): Promise<any> {
  const res = await createMcpHandler(() => buildServer(feed, "https://x.test")).fetch(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
  );
  const text = await res.text();
  const json = JSON.parse(text.startsWith("{") ? text : text.split("\n").find((l) => l.startsWith("data: "))!.slice(6));
  if (json.error) throw new Error(JSON.stringify(json.error));
  return json.result;
}

export const callTool = (feed: FeedApi, name: string, args: Record<string, unknown> = {}) => rpc(feed, "tools/call", { name, arguments: args });
