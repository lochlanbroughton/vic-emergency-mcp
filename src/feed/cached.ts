/**
 * One upstream document, fetched at most once per `freshMs` however many people ask. If a refresh
 * fails the last good copy is used until `staleMs`, marked stale; after that there is nothing.
 */
import { log } from "../lib/log.ts";

export const RETRY_AFTER_FAILURE_MS = 20_000;
const TIMEOUT_MS = 10_000;
const MAX_CHARS = 30_000_000;

export interface Copy<T> {
  value: T;
  retrievedAt: number;
  stale: boolean;
}

export interface Clock {
  fetchImpl: typeof fetch;
  now: () => number;
}

export class Cached<T> {
  private copy: { value: T; retrievedAt: number } | null = null;
  private failedAt = -Infinity;
  private pending: Promise<void> | null = null;

  constructor(
    private readonly name: string,
    private readonly url: string,
    private readonly parse: (doc: unknown) => T,
    private readonly ttl: { freshMs: number; staleMs: number },
    private readonly clock: Clock,
  ) {}

  async get(): Promise<Copy<T> | null> {
    const age = () => (this.copy ? this.clock.now() - this.copy.retrievedAt : Infinity);
    if (age() >= this.ttl.freshMs) {
      if (this.clock.now() - this.failedAt >= RETRY_AFTER_FAILURE_MS) this.pending ??= this.refresh().finally(() => (this.pending = null));
      if (this.pending) await this.pending;
    }
    return this.copy && age() < this.ttl.staleMs ? { ...this.copy, stale: age() >= this.ttl.freshMs } : null;
  }

  private async refresh(): Promise<void> {
    const started = this.clock.now();
    try {
      const res = await this.clock.fetchImpl(this.url, {
        headers: { Accept: "application/geo+json, application/json", "User-Agent": "vic-emergency-mcp/0.2" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) {
        await res.body?.cancel();
        throw new Error(`HTTP_${res.status}`);
      }
      const text = await res.text();
      if (text.length > MAX_CHARS) throw new Error("TOO_LARGE");
      this.copy = { value: this.parse(JSON.parse(text)), retrievedAt: started };
      this.failedAt = -Infinity;
      log({ event: "feed.ok", feed: this.name, latency_ms: this.clock.now() - started });
    } catch (e) {
      this.failedAt = this.clock.now();
      const code = e instanceof Error ? (/^(HTTP_\d+|TOO_LARGE)$/.test(e.message) ? e.message : e.name) : "unknown";
      log({ event: "feed.error", feed: this.name, code, latency_ms: this.clock.now() - started });
    }
  }
}
