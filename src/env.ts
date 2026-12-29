import type { FeedCache } from "./feed/FeedCache.ts";

export interface Env {
  FEED_CACHE: DurableObjectNamespace<FeedCache>;
  MCP_RATE_LIMITER: RateLimit;
  /** Where the VicEmergency JSON files are, with a trailing slash. */
  FEED_BASE_URL: string;
  /** Comma-separated extra hostnames allowed as a browser Origin for /mcp. */
  ALLOWED_ORIGINS?: string;
}
