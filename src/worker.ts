/** Public, read-only MCP endpoint at /mcp: no login, rate limited per IP, a fresh server per request. */
import { createMcpHandler } from "agents/mcp/server";
import type { Env } from "./env.ts";
import { feedFor } from "./feed/FeedCache.ts";
import { DATA_NOTICE, DATA_SOURCE, HOTLINE, OFFICIAL_SITE } from "./lib/errors.ts";
import { ICON_LINKS, iconResponse } from "./icons.ts";
import { buildServer, SERVER_INFO } from "./server/factory.ts";

const ABOUT = `Unofficial MCP server for VicEmergency warnings and incidents in Victoria, Australia.
Connect an MCP client to /mcp on this host.

This is not an alerting service, and it is not run or endorsed by VicEmergency.
Life at risk: call 000. Official warnings: ${OFFICIAL_SITE} or ${HOTLINE}.

Data source: ${DATA_SOURCE}. Emergency Management Victoria's data notice: ${DATA_NOTICE}
`;

const HOME = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${SERVER_INFO.name}</title>${ICON_LINKS}</head><body><pre style="white-space:pre-wrap">${ABOUT}</pre></body></html>`;

export const worker = {
  async fetch(request, env, ctx) {
    const { pathname, hostname, origin } = new URL(request.url);
    if (pathname === "/mcp") {
      const { success } = await env.MCP_RATE_LIMITER.limit({ key: request.headers.get("CF-Connecting-IP") ?? "unknown" });
      if (!success)
        return Response.json(
          { jsonrpc: "2.0", id: null, error: { code: -32000, message: `Too many requests; retry in 60 s. Warnings were not checked: see ${OFFICIAL_SITE}` } },
          { status: 429, headers: { "Retry-After": "60" } },
        );
      const extra = (env.ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
      const handler = createMcpHandler(() => buildServer(feedFor(env), origin), {
        route: "/mcp",
        allowedOriginHostnames: [hostname, "localhost", "127.0.0.1", ...extra],
      });
      return handler(request, env, ctx);
    }
    if (request.method === "GET" || request.method === "HEAD") {
      if (pathname === "/healthz") return Response.json({ ok: true, ...SERVER_INFO }, { headers: { "Cache-Control": "no-store" } });
      if (pathname === "/") return new Response(HOME, { headers: { "Content-Type": "text/html; charset=utf-8" } });
      const icon = iconResponse(pathname);
      if (icon) return icon;
    }
    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
