/**
 * Reads the VicEmergency GeoJSON. Its format isn't documented, so this is deliberately tolerant:
 * property names match in any case, unknown values are passed on as published, and nothing is
 * dropped quietly. A feature that can't be read is counted, and one without a usable location is
 * still reported.
 */
import { clean, decodeEntities, htmlToText } from "../lib/html.ts";
import { OFFICIAL_SITE } from "../lib/errors.ts";
import { readGeometry, type Shapes } from "./geo.ts";

export type Kind = "warning" | "incident" | "other";
export type Level = "emergency_warning" | "watch_and_act" | "advice" | "unknown";

export interface FeedEvent {
  id: string;
  kind: Kind;
  /** The feed's own type, e.g. "warning" or "burn-area". */
  feedType: string | null;
  level: Level | null;
  title: string;
  category: string | null;
  subcategory: string | null;
  status: string | null;
  action: string | null;
  location: string | null;
  source: string | null;
  size: string | null;
  statewide: boolean;
  created: string | null;
  updated: string | null;
  /** The timestamp exactly as published. */
  updatedRaw: string | null;
  text: string | null;
  cap: Record<string, string> | null;
  url: string;
  shapes: Shapes | null;
}

export interface ParsedFeed {
  events: FeedEvent[];
  unreadable: number;
}

type Props = Map<string, unknown>;

const lowerKeys = (o: object): Props => new Map(Object.entries(o).map(([k, v]) => [k.toLowerCase(), v]));

function str(p: Props, ...keys: string[]): string | null {
  for (const k of keys) {
    const v = p.get(k.toLowerCase());
    if (typeof v === "number") return String(v);
    if (typeof v === "string") {
      const s = clean(decodeEntities(v));
      if (s) return s;
    }
  }
  return null;
}

const LEVELS: Record<string, Level> = {
  "emergency warning": "emergency_warning",
  "watch and act": "watch_and_act",
  "watch & act": "watch_and_act",
  advice: "advice",
};

const levelOf = (s: string | null): Level | null => (s ? (LEVELS[s.toLowerCase().replace(/[\s_-]+/g, " ").trim()] ?? null) : null);

/** ISO timestamps that carry a zone. Anything else stays unparsed: guessing a zone could make old news look fresh. */
export function isoTime(s: string | null): string | null {
  if (!s || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}.*(Z|[+-]\d{2}:?\d{2})$/i.test(s)) return null;
  const t = Date.parse(s.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

function officialUrl(s: string | null): string {
  if (!s) return OFFICIAL_SITE;
  try {
    const u = new URL(s, OFFICIAL_SITE);
    if (u.protocol === "http:") u.protocol = "https:";
    if (u.protocol === "https:" && /(^|\.)emergency\.vic\.gov\.au$/.test(u.hostname)) return u.href;
  } catch {
    // Fall through to the main site.
  }
  return OFFICIAL_SITE;
}

function readFeature(feature: any): Omit<FeedEvent, "id"> & { rawId: string | null } {
  if (!feature || typeof feature !== "object" || !feature.properties || typeof feature.properties !== "object") throw new Error("not a feature");
  const p = lowerKeys(feature.properties);
  const feedType = str(p, "feedType");
  const category = str(p, "category1");
  const subcategory = str(p, "category2");
  const title = str(p, "sourceTitle", "title", "name");
  const location = str(p, "location");
  if (!feedType && !category && !title && !location) throw new Error("no recognisable properties");

  const capValue = p.get("cap");
  const cap: Record<string, string> = {};
  if (capValue && typeof capValue === "object" && !Array.isArray(capValue))
    for (const [k, v] of Object.entries(capValue)) if (typeof v === "string" || typeof v === "number") cap[k] = clean(String(v));

  const level = levelOf(category);
  // Anything that looks like a warning is treated as one, even under a feed type not seen before.
  const isWarning = feedType?.toLowerCase().includes("warning") || level !== null || Object.keys(cap).length > 0;
  const kind: Kind = isWarning ? "warning" : feedType?.toLowerCase() === "incident" ? "incident" : "other";

  const body = p.get("webbody") ?? p.get("body");
  const html = typeof body === "string" ? htmlToText(body) : "";
  const plain = str(p, "text", "description");
  const updatedRaw = str(p, "updated", "lastUpdated");
  const rawId = str(p, "id", "sourceId") ?? (typeof feature.id === "string" || typeof feature.id === "number" ? String(feature.id) : null);
  return {
    rawId,
    kind,
    feedType,
    level: isWarning ? (level ?? "unknown") : null,
    title: title ?? [subcategory ?? category, location].filter(Boolean).join(", "),
    category,
    subcategory,
    status: str(p, "status"),
    action: str(p, "action"),
    location,
    source: str(p, "sourceOrg"),
    size: str(p, "sizeFmt", "size"),
    statewide: /^(y|yes|true)$/i.test(String(p.get("statewide") ?? "")),
    created: isoTime(str(p, "created")),
    updated: isoTime(updatedRaw),
    updatedRaw,
    text: html || plain,
    cap: Object.keys(cap).length ? cap : null,
    url: officialUrl(str(p, "url", "link")),
    shapes: readGeometry(feature.geometry),
  };
}

/** Throws when the document as a whole isn't the feed we expect. */
export function parseFeed(doc: unknown): ParsedFeed {
  const features = (doc as { features?: unknown } | null)?.features;
  if (!Array.isArray(features)) throw new Error("no features array");
  const events: FeedEvent[] = [];
  const used = new Map<string, number>();
  let unreadable = 0;
  for (const f of features) {
    try {
      const { rawId, ...e } = readFeature(f);
      const base = `${e.kind}:${rawId ?? hash(`${e.title}|${e.location}|${e.created}`)}`;
      const n = (used.get(base) ?? 0) + 1;
      used.set(base, n);
      events.push({ id: n === 1 ? base : `${base}#${n}`, ...e });
    } catch {
      unreadable++;
    }
  }
  if (features.length > 0 && events.length === 0) throw new Error("no readable features");
  return { events, unreadable };
}

function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return `x${(h >>> 0).toString(36)}`;
}
