/** Answers questions from one copy of the feed. Pure functions: no fetching and no clock. */
import { DATA_NOTICE, DATA_SOURCE, HOTLINE, OFFICIAL_SITE, type Failure } from "../lib/errors.ts";
import { locate } from "./geo.ts";
import { FIRE_CONDITIONS, type FeedEvent, type Level, type ParsedFeed } from "./normalize.ts";

export interface SearchParams {
  latitude?: number;
  longitude?: number;
  radius_km: number;
  include_incidents: boolean;
  max_incidents: number;
}

export interface DataInfo {
  now: number;
  retrievedAt: number;
  publishedAt: number | null;
  stale: boolean;
  unreadable: number;
}

/** Far above any normal day, but keeps the reply readable in a statewide disaster. */
export const MAX_WARNINGS = 60;
export const MAX_TEXT = 20_000;
const FROZEN_MS = 15 * 60_000;

const localFormat = new Intl.DateTimeFormat("en-AU", {
  timeZone: "Australia/Melbourne",
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
});
const local = (t: number) => localFormat.format(t);

export function dataBlock(d: DataInfo) {
  return {
    status: d.stale ? ("stale" as const) : ("current" as const),
    retrieved_at: new Date(d.retrievedAt).toISOString(),
    retrieved_at_local: local(d.retrievedAt),
    age_seconds: Math.max(0, Math.round((d.now - d.retrievedAt) / 1000)),
    feed_updated_local: d.publishedAt === null ? null : local(d.publishedAt),
    source: DATA_SOURCE,
    data_notice: DATA_NOTICE,
    official_site: OFFICIAL_SITE,
    hotline: HOTLINE,
  };
}

export function dataNotes(d: DataInfo): string[] {
  const notes: string[] = [];
  if (d.stale)
    notes.push(`STALE: the feed could not be refreshed. This copy is from ${local(d.retrievedAt)}; newer warnings may exist. Tell the user, and send them to ${OFFICIAL_SITE}.`);
  if (d.publishedAt === null) notes.push("The feed did not say when it was last updated.");
  else if (d.retrievedAt - d.publishedAt > FROZEN_MS)
    notes.push(`The feed itself says it last changed at ${local(d.publishedAt)}, so it may have stopped updating. Tell the user to check ${OFFICIAL_SITE}.`);
  if (d.unreadable > 0) notes.push(`${d.unreadable} feed ${d.unreadable === 1 ? "entry" : "entries"} could not be read and may include warnings. Tell the user this list may be incomplete.`);
  return notes;
}

const updatedLabel = (e: FeedEvent) => (e.updated ? local(Date.parse(e.updated)) : e.updatedRaw);

function summary(e: FeedEvent, where: { km: number; inside: boolean } | null) {
  return {
    id: e.id,
    title: e.title,
    headline: e.headline,
    category: e.category,
    subcategory: e.subcategory,
    location: e.location,
    status: e.status,
    updated: updatedLabel(e),
    distance_km: where ? Math.round(where.km * 10) / 10 : null,
    statewide: e.statewide,
    source: e.source,
    official_url: e.url,
  };
}

const warningSummary = (e: FeedEvent, where: { km: number; inside: boolean } | null) => ({
  ...summary(e, where),
  level: e.level ?? ("unknown" as Level),
  action: e.action,
  place_is_inside_warning_area: where ? where.inside : null,
});

const incidentSummary = (e: FeedEvent, where: { km: number; inside: boolean } | null) => ({ ...summary(e, where), type: e.feedType, size: e.size, vehicles: e.vehicles });

export type WarningSummary = ReturnType<typeof warningSummary>;
export type IncidentSummary = ReturnType<typeof incidentSummary>;

// A level we don't recognise sorts high, so it gets noticed.
const RANK: Record<Level, number> = { evacuation: 0, emergency_warning: 1, unknown: 2, watch_and_act: 3, weather_warning: 4, advice: 5, community_information: 6 };

/** On a bad day hundreds of fallen trees could push a fire off the end of the list, so fires go first and finished jobs last. */
function incidentRank(e: FeedEvent): number {
  if (FIRE_CONDITIONS.test(e.subcategory ?? "")) return 0;
  if (/^(complete|safe|patrolled)$/i.test(e.status ?? "")) return 3;
  return e.category?.toLowerCase() === "fire" ? 1 : 2;
}

function countByType(events: FeedEvent[]): Record<string, number> {
  const counts = new Map<string, number>();
  for (const e of events) {
    const k = e.subcategory ?? e.category ?? "Unspecified";
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return Object.fromEntries([...counts].sort((a, b) => b[1] - a[1]));
}

export function search(feed: ParsedFeed, data: DataInfo, q: SearchParams) {
  const place = q.latitude !== undefined && q.longitude !== undefined ? { latitude: q.latitude, longitude: q.longitude } : null;
  const hits: { e: FeedEvent; where: { km: number; inside: boolean } | null }[] = [];
  for (const e of feed.events) {
    const where = place && e.shapes ? locate(e.shapes, place.latitude, place.longitude) : null;
    // Without a readable location we can't rule the event out, so it stays in.
    if (!place || e.statewide || where === null || where.km <= q.radius_km) hits.push({ e, where });
  }
  const byDistance = (a: (typeof hits)[number], b: (typeof hits)[number]) => (a.where?.km ?? -1) - (b.where?.km ?? -1);
  const warnings = hits.filter((h) => h.e.kind === "warning").sort((a, b) => RANK[a.e.level ?? "unknown"] - RANK[b.e.level ?? "unknown"] || byDistance(a, b));
  const incidents = hits.filter((h) => h.e.kind !== "warning").sort((a, b) => incidentRank(a.e) - incidentRank(b.e) || byDistance(a, b) || (b.e.updated ?? "").localeCompare(a.e.updated ?? ""));

  const scope = place ? `within ${q.radius_km} km of the given point` : "in Victoria";
  const notes = dataNotes(data);
  if (feed.events.length === 0) notes.push(`The feed was completely empty, which is unusual and may be a fault. Do not treat this as all clear; check ${OFFICIAL_SITE}.`);
  else if (warnings.length === 0)
    notes.push(`The feed listed no warnings ${scope} when it was retrieved. This is not an assurance of safety: conditions change quickly and new incidents may not have a warning yet.`);
  if (warnings.length > MAX_WARNINGS) notes.push(`Only the first ${MAX_WARNINGS} of ${warnings.length} warnings are listed, most serious first. Search near a place to see the rest.`);
  const unplaced = place ? hits.filter((h) => h.where === null && !h.e.statewide).length : 0;
  if (unplaced) notes.push(`${unplaced} listed ${unplaced === 1 ? "event has" : "events have"} no readable location (distance_km is null) and may not be near the place.`);
  if (warnings.some((h) => h.e.level === "unknown")) notes.push("A warning with level 'unknown' isn't one this server recognises; use its category and title as published.");
  if (q.include_incidents && incidents.length > q.max_incidents) notes.push(`Only ${q.max_incidents} of ${incidents.length} incidents are listed: fires first, finished jobs last. incident_types counts them all.`);

  return {
    data: dataBlock(data),
    scope: place ? { type: "near_place" as const, ...place, radius_km: q.radius_km } : { type: "statewide" as const },
    official_notices: feed.notices,
    warning_count: warnings.length,
    warnings: warnings.slice(0, MAX_WARNINGS).map((h) => warningSummary(h.e, h.where)),
    incident_count: incidents.length,
    incident_types: countByType(incidents.map((h) => h.e)),
    incidents: q.include_incidents ? incidents.slice(0, q.max_incidents).map((h) => incidentSummary(h.e, h.where)) : [],
    notes,
  };
}

export function detail(feed: ParsedFeed, data: DataInfo, id: string) {
  const e = feed.events.find((x) => x.id === id);
  if (!e) {
    const failure: Failure = { ok: false, code: "NOT_FOUND", message: `No current event has the id "${id.slice(0, 100)}".` };
    return failure;
  }
  const notes = dataNotes(data);
  const truncated = (e.text?.length ?? 0) > MAX_TEXT;
  if (truncated) notes.push(`The official text was cut short. Read all of it at ${e.url}.`);
  if (!e.text) notes.push(`The feed has no text for this event. See ${e.url}.`);
  return {
    data: dataBlock(data),
    event: {
      ...summary(e, null),
      kind: e.kind,
      type: e.feedType,
      level: e.level,
      action: e.action,
      size: e.size,
      vehicles: e.vehicles,
      related_incident_locations: e.relatedIncidents,
      created: e.created ? local(Date.parse(e.created)) : null,
      official_text: truncated ? e.text!.slice(0, MAX_TEXT) : e.text,
      cap: e.cap,
    },
    notes,
  };
}

export type SearchResult = ReturnType<typeof search>;
export type DetailResult = Exclude<ReturnType<typeof detail>, Failure>;
