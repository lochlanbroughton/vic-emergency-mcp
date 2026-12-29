import type { FeedCache } from "./feed/FeedCache.ts";

export interface Env {
  FEED_CACHE: DurableObjectNamespace<FeedCache>;
  MCP_RATE_LIMITER: RateLimit;
  /** The VicEmergency GeoJSON address. */
  FEED_URL: string;
  /** Comma-separated extra hostnames allowed as a browser Origin for /mcp. */
  ALLOWED_ORIGINS?: string;
}
