/** Mapped outlines of recently burnt land. These are not active fires. */
import { locate, type Shapes } from "./geo.ts";
import { parseFeed } from "./normalize.ts";
import { dataBlock, dataNotes, type DataInfo } from "./query.ts";

export interface BurntArea {
  name: string;
  mapped: string | null;
  shapes: Shapes | null;
}
export interface BurntAreaParams {
  latitude?: number;
  longitude?: number;
  radius_km: number;
  max_results: number;
}

export function parseBurntAreas(doc: unknown): { areas: BurntArea[]; publishedAt: number | null; unreadable: number } {
  const { events, publishedAt, unreadable } = parseFeed(doc);
  return { areas: events.map((e) => ({ name: e.title, mapped: e.updated?.slice(0, 10) ?? null, shapes: e.shapes })), publishedAt, unreadable };
}

export function burntAreas(areas: BurntArea[], data: DataInfo, q: BurntAreaParams) {
  const place = q.latitude !== undefined && q.longitude !== undefined ? { latitude: q.latitude, longitude: q.longitude } : null;
  const hits = areas
    .map((a) => ({ a, where: place && a.shapes ? locate(a.shapes, place.latitude, place.longitude) : null }))
    .filter((h) => !place || h.where === null || h.where.km <= q.radius_km)
    .sort((x, y) => (place ? (x.where?.km ?? Infinity) - (y.where?.km ?? Infinity) : 0) || (y.a.mapped ?? "").localeCompare(x.a.mapped ?? ""));
  const notes = dataNotes(data);
  notes.push("These are outlines of land already burnt, mapped after the fact. They don't show where fires are burning now; use vic_emergency_search for that.");
  if (hits.length > q.max_results) notes.push(`Only ${q.max_results} of ${hits.length} areas are listed, ${place ? "nearest" : "newest"} first.`);
  return {
    data: dataBlock(data),
    area_count: hits.length,
    areas: hits.slice(0, q.max_results).map(({ a, where }) => ({
      name: a.name,
      mapped_date: a.mapped,
      distance_km: where ? Math.round(where.km * 10) / 10 : null,
      place_is_inside: where ? where.inside : null,
    })),
    notes,
  };
}

export type BurntAreaResult = ReturnType<typeof burntAreas>;
