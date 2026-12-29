/** The shared copies of everything read from VicEmergency, and the questions that can be asked of them. */
import type { Failure } from "../lib/errors.ts";
import { burntAreas, parseBurntAreas, type BurntAreaParams, type BurntAreaResult } from "./burnt.ts";
import { Cached, type Copy } from "./cached.ts";
import { conditions, parseBoundaries, parseDeclarations, type ConditionsParams, type ConditionsResult } from "./conditions.ts";
import { parseFeed, type ParsedFeed } from "./normalize.ts";
import { detail, search, type DataInfo, type DetailResult, type SearchParams, type SearchResult } from "./query.ts";

const MINUTE = 60_000;
export const FRESH_MS = MINUTE;
export const STALE_LIMIT_MS = 30 * MINUTE;

export interface FeedApi {
  search(params: SearchParams): Promise<SearchResult | Failure>;
  detail(id: string): Promise<DetailResult | Failure>;
  conditions(params: ConditionsParams): Promise<ConditionsResult | Failure>;
  burntAreas(params: BurntAreaParams): Promise<BurntAreaResult | Failure>;
}

const unavailable = (what: string): Failure => ({ ok: false, code: "FEED_UNAVAILABLE", message: `The VicEmergency feed could not be read, so ${what} unknown.` });

export class FeedStore implements FeedApi {
  private readonly events;
  private readonly declarations;
  private readonly boundaries;
  private readonly burnt;

  constructor(
    baseUrl: string,
    fetchImpl: typeof fetch = (...a) => fetch(...a),
    private readonly now: () => number = Date.now,
  ) {
    const clock = { fetchImpl, now };
    const at = (file: string) => new URL(file, baseUrl).href;
    this.events = new Cached("events", at("events-geojson.json"), parseFeed, { freshMs: FRESH_MS, staleMs: STALE_LIMIT_MS }, clock);
    this.declarations = new Cached("declarations", at("osom-fdrtfb.json"), parseDeclarations, { freshMs: 5 * MINUTE, staleMs: STALE_LIMIT_MS }, clock);
    // Only the district shapes are used from this file, and they hardly ever change.
    this.boundaries = new Cached("boundaries", at("osom-pgr.json"), parseBoundaries, { freshMs: 24 * 60 * MINUTE, staleMs: 30 * 24 * 60 * MINUTE }, clock);
    this.burnt = new Cached("burnt", at("impact-areas-geojson.json"), parseBurntAreas, { freshMs: 30 * MINUTE, staleMs: 24 * 60 * MINUTE }, clock);
  }

  async search(params: SearchParams): Promise<SearchResult | Failure> {
    const c = await this.events.get();
    return c ? search(c.value, this.info(c), params) : unavailable("current warnings are");
  }

  async detail(id: string): Promise<DetailResult | Failure> {
    const c = await this.events.get();
    return c ? detail(c.value, this.info(c), id) : unavailable("current warnings are");
  }

  async conditions(params: ConditionsParams): Promise<ConditionsResult | Failure> {
    const [c, declarations, boundaries] = await Promise.all([this.events.get(), this.declarations.get(), params.latitude === undefined ? null : this.boundaries.get()]);
    if (!c?.value.forecasts.length) return unavailable("fire danger ratings and total fire bans are");
    return conditions(c.value.forecasts, this.info(c), declarations?.value ?? null, boundaries?.value ?? null, params);
  }

  async burntAreas(params: BurntAreaParams): Promise<BurntAreaResult | Failure> {
    const c = await this.burnt.get();
    if (!c) return unavailable("recently burnt areas are");
    const { publishedAt, unreadable } = c.value;
    return burntAreas(c.value.areas, { now: this.now(), retrievedAt: c.retrievedAt, stale: c.stale, publishedAt, unreadable }, params);
  }

  private info(c: Copy<ParsedFeed>): DataInfo {
    const { publishedAt, unreadable } = c.value;
    return { now: this.now(), retrievedAt: c.retrievedAt, stale: c.stale, publishedAt, unreadable };
  }
}
