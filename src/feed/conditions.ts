/** Fire danger ratings, total fire bans, heat health alerts and thunderstorm asthma, by district and day. */
import { clean } from "../lib/html.ts";
import { OFFICIAL_SITE } from "../lib/errors.ts";
import { locate, readGeometry, type Shapes } from "./geo.ts";
import { dataBlock, dataNotes, type DataInfo } from "./query.ts";

export const FIRE_RULES_URL = "https://www.cfa.vic.gov.au/warnings-restrictions/total-fire-bans-and-ratings/can-i-or-cant-i/";
/** Coordinates are often approximate, and neighbouring districts can have different rules. */
export const NEAR_BOUNDARY_KM = 10;

type ByDistrict = Record<string, string>;
export interface Forecast {
  /** Melbourne calendar date, YYYY-MM-DD. */
  date: string;
  fdr: ByDistrict;
  tfb: ByDistrict;
  heat: ByDistrict;
  asthma: ByDistrict;
}
export interface ConditionsParams {
  latitude?: number;
  longitude?: number;
}
export type Declarations = Map<string, string>;
export type Boundaries = Map<string, Shapes>;

const melbourneDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Melbourne", year: "numeric", month: "2-digit", day: "2-digit" });
export const dateInMelbourne = (t: number) => melbourneDate.format(t);

function byDistrict(v: unknown): ByDistrict {
  const out: ByDistrict = {};
  if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) if (typeof x === "string" && x.trim()) out[k] = clean(x);
  return out;
}

/** Reads `properties.conditions.forecasts` of the main feed. Returns [] when it isn't there. */
export function parseForecasts(value: unknown): Forecast[] {
  const list = (value as { forecasts?: unknown } | null | undefined)?.forecasts;
  if (!Array.isArray(list)) return [];
  const out: Forecast[] = [];
  for (const f of list) {
    const t = Date.parse(String(f?.date));
    if (Number.isNaN(t)) continue;
    out.push({ date: dateInMelbourne(t), fdr: byDistrict(f.fdr), tfb: byDistrict(f.tfb), heat: byDistrict(f.heat), asthma: byDistrict(f.asthma) });
  }
  return out;
}

export function parseDeclarations(doc: unknown): Declarations {
  const results = (doc as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) throw new Error("no results");
  const out: Declarations = new Map();
  for (const r of results) {
    const d = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(r?.issueFor));
    if (d && typeof r.declaration === "string") out.set(`${d[3]}-${d[2]}-${d[1]}`, clean(r.declaration));
  }
  return out;
}

export function parseBoundaries(doc: unknown): Boundaries {
  const features = (doc as { features?: unknown } | null)?.features;
  if (!Array.isArray(features)) throw new Error("no features");
  const out: Boundaries = new Map();
  for (const f of features) {
    const p = f?.properties;
    // Rating entries cover one district each; fire ban entries can cover several.
    if (typeof p?.location !== "string" || !/^fdr\//.test(String(p.id)) || out.has(p.location)) continue;
    const shapes = readGeometry(f.geometry);
    if (shapes?.polygons.length) out.set(p.location, { points: [], lines: [], polygons: shapes.polygons });
  }
  if (out.size === 0) throw new Error("no districts");
  return out;
}

const isBan = (s: string | undefined): boolean | null => (!s ? null : /^yes\b/i.test(s) ? true : /^no\b/i.test(s) ? false : null);

export function conditions(forecasts: Forecast[], data: DataInfo, declarations: Declarations | null, boundaries: Boundaries | null, q: ConditionsParams) {
  const notes = dataNotes({ ...data, unreadable: 0 });
  const names = [...new Set(forecasts.flatMap((f) => [f.fdr, f.tfb, f.heat, f.asthma].flatMap(Object.keys)))].sort();
  let near: { name: string; km: number; inside: boolean }[] | null = null;
  const place = q.latitude !== undefined && q.longitude !== undefined ? { latitude: q.latitude, longitude: q.longitude } : null;
  if (place) {
    const all = [...(boundaries ?? [])].map(([name, shapes]) => ({ name, ...locate(shapes, place.latitude, place.longitude) }));
    const complete = names.every((n) => boundaries?.has(n));
    near = all.filter((d) => d.inside || d.km <= NEAR_BOUNDARY_KM).sort((a, b) => a.km - b.km);
    if (!complete || near.length === 0) {
      near = null;
      notes.push("The place's fire district could not be worked out, so every district is listed. Help the user find theirs; don't guess.");
    } else if (near.length > 1 || !near[0]!.inside) {
      notes.push(`The place is within ${NEAR_BOUNDARY_KM} km of a district boundary, so each possible district is listed. If they differ, tell the user to confirm which one they're in.`);
    }
  }
  const today = dateInMelbourne(data.now);
  const tomorrow = dateInMelbourne(Date.parse(`${today}T12:00:00Z`) + 86_400_000);
  const days = forecasts
    .filter((f) => f.date >= today)
    .map((f) => ({
      date: f.date,
      day: f.date === today ? "today" : f.date === tomorrow ? "tomorrow" : new Date(`${f.date}T00:00:00Z`).toLocaleDateString("en-AU", { weekday: "long", timeZone: "UTC" }),
      total_fire_ban_declaration: declarations?.get(f.date) ?? null,
      districts: (near ?? names.map((name) => ({ name, km: null, inside: null }))).map((d) => ({
        name: d.name,
        contains_place: d.inside,
        distance_km: d.km === null ? null : Math.round(d.km * 10) / 10,
        fire_danger_rating: f.fdr[d.name] ?? null,
        total_fire_ban: isBan(f.tfb[d.name]),
        total_fire_ban_status: f.tfb[d.name] ?? null,
        heat_health_alert: f.heat[d.name] ?? null,
        thunderstorm_asthma_risk: f.asthma[d.name] ?? null,
      })),
    }));
  if (days[0]?.date !== today) notes.push(`The feed has nothing for today (${today}). Today's ratings and fire bans are unknown: check ${OFFICIAL_SITE}.`);
  if (days.some((d) => d.districts.some((x) => x.total_fire_ban === null))) notes.push("total_fire_ban null means unknown, not that there is no ban.");
  notes.push("No total fire ban doesn't mean fires are allowed: seasonal and council restrictions may apply. Forecasts for later days can change.");
  return { data: dataBlock(data), place, days, fire_rules_url: FIRE_RULES_URL, notes };
}

export type ConditionsResult = ReturnType<typeof conditions>;
