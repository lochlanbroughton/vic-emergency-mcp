/**
 * One shared copy of the feed. However many people ask, VicEmergency sees at most one request a
 * minute. If a refresh fails, the last good copy is used for a short while and marked stale; after
 * that the answer is an error, never an empty list.
 */
import type { Failure } from "../lib/errors.ts";
import { log } from "../lib/log.ts";
import { parseFeed, type ParsedFeed } from "./normalize.ts";
import { detail, search, type DataInfo, type DetailResult, type SearchParams, type SearchResult } from "./query.ts";

export const FRESH_MS = 60_000;
export const STALE_LIMIT_MS = 30 * 60_000;
export const RETRY_AFTER_FAILURE_MS = 20_000;
export const TIMEOUT_MS = 10_000;
export const MAX_BYTES = 30_000_000;

export interface FeedApi {
  search(params: SearchParams): Promise<SearchResult | Failure>;
  detail(id: string): Promise<DetailResult | Failure>;
}

interface Snapshot extends ParsedFeed {
  retrievedAt: number;
  lastModified: number | null;
}

export class FeedStore implements FeedApi {
  private snapshot: Snapshot | null = null;
  private failedAt = -Infinity;
  private pending: Promise<void> | null = null;

  constructor(
    private readonly url: string,
    private readonly fetchImpl: typeof fetch = (...a) => fetch(...a),
    private readonly now: () => number = Date.now,
  ) {}

  async search(params: SearchParams): Promise<SearchResult | Failure> {
    const s = await this.current();
    return "ok" in s ? s : search(s, this.info(s), params);
  }

  async detail(id: string): Promise<DetailResult | Failure> {
    const s = await this.current();
    return "ok" in s ? s : detail(s, this.info(s), id);
  }

  private async current(): Promise<Snapshot | Failure> {
    const age = () => (this.snapshot ? this.now() - this.snapshot.retrievedAt : Infinity);
    if (age() >= FRESH_MS && this.now() - this.failedAt >= RETRY_AFTER_FAILURE_MS) {
      this.pending ??= this.refresh().finally(() => (this.pending = null));
    }
    if (age() >= FRESH_MS && this.pending) await this.pending;
    if (this.snapshot && age() < STALE_LIMIT_MS) return this.snapshot;
    return { ok: false, code: "FEED_UNAVAILABLE", message: "The VicEmergency feed could not be read, so current warnings are unknown." };
  }

  private async refresh(): Promise<void> {
    const started = this.now();
    try {
      const res = await this.fetchImpl(this.url, {
        headers: { Accept: "application/geo+json, application/json", "User-Agent": "vic-emergency-mcp/0.1" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) {
        await res.body?.cancel();
        throw new Error(`HTTP_${res.status}`);
      }
      const text = await res.text();
      if (text.length > MAX_BYTES) throw new Error("TOO_LARGE");
      const parsed = parseFeed(JSON.parse(text));
      const modified = Date.parse(res.headers.get("Last-Modified") ?? "");
      this.snapshot = { ...parsed, retrievedAt: started, lastModified: Number.isNaN(modified) ? null : modified };
      this.failedAt = -Infinity;
      log({ event: "feed.ok", latency_ms: this.now() - started, events: parsed.events.length, unreadable: parsed.unreadable });
    } catch (e) {
      this.failedAt = this.now();
      const code = e instanceof Error && /^(HTTP_\d+|TOO_LARGE)$/.test(e.message) ? e.message : e instanceof Error ? e.name : "unknown";
      log({ event: "feed.error", code, latency_ms: this.now() - started });
    }
  }

  private info(s: Snapshot): DataInfo {
    const age = this.now() - s.retrievedAt;
    return { now: this.now(), retrievedAt: s.retrievedAt, lastModified: s.lastModified, stale: age >= FRESH_MS, unreadable: s.unreadable };
  }
}
