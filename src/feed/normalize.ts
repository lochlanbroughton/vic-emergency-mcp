/**
 * Reads the VicEmergency GeoJSON. Its format isn't documented (what we know is from the live feed
 * on 29 December 2026), so this is deliberately tolerant:
 * property names match in any case, unknown values are passed on as published, and nothing is
 * dropped quietly. A feature that can't be read is counted, and one without a usable location is
 * still reported.
 */
import { clean, decodeEntities, htmlToText } from "../lib/html.ts";
import { OFFICIAL_SITE } from "../lib/errors.ts";
import { parseForecasts, type Forecast } from "./conditions.ts";
import { readGeometry, type Shapes } from "./geo.ts";

export type Kind = "warning" | "incident" | "other";
export type Level = "emergency_warning" | "evacuation" | "watch_and_act" | "weather_warning" | "advice" | "community_information" | "unknown";

export interface FeedEvent {
  id: string;
  kind: Kind;
  /** The feed's own type, e.g. "warning" or "burn-area". */
  feedType: string | null;
  level: Level | null;
  title: string;
  headline: string | null;
  category: string | null;
  subcategory: string | null;
  status: string | null;
  action: string | null;
  location: string | null;
  source: string | null;
  size: string | null;
  vehicles: number | null;
  /** Where the incidents behind a warning are. */
  relatedIncidents: string[];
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
  /** When the feed says it was last updated. */
  publishedAt: number | null;
  /** Messages shown across the top of the VicEmergency site. */
  notices: { title: string | null; message: string }[];
  /** Fire danger, fire bans, heat and asthma by district. Empty when missing. */
  forecasts: Forecast[];
}

/** `contact` is left out on purpose: it holds the email address of the person who issued the warning. */
const CAP_FIELDS = new Set(["category", "event", "urgency", "severity", "certainty", "responseType", "senderName", "onset", "effective", "expires"]);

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

export const FIRE_CONDITIONS = /^(total fire ban|fire danger rating)$/i;

const LEVELS: Record<string, Level> = {
  "emergency warning": "emergency_warning",
  "watch and act": "watch_and_act",
  "watch & act": "watch_and_act",
  advice: "advice",
  "evacuate now": "evacuation",
  "evacuate immediately": "evacuation",
  "recommendation to evacuate": "evacuation",
  "prepare to evacuate": "evacuation",
  "community update": "community_information",
  "community information": "community_information",
};

const levelOf = (s: string | null): Level | null => (s ? (LEVELS[s.toLowerCase().replace(/[\s_-]+/g, " ").trim()] ?? null) : null);

/** ISO timestamps that carry a zone. Anything else stays unparsed: guessing a zone could make old news look fresh. */
export function isoTime(s: string | null): string | null {
  if (!s || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}.*(Z|[+-]\d{2}:?\d{2})$/i.test(s)) return null;
  const t = Date.parse(s.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

/** Only links to Victorian Government and Bureau of Meteorology sites are passed on. */
function officialUrl(s: string | null): string {
  if (!s) return OFFICIAL_SITE;
  try {
    const u = new URL(s, OFFICIAL_SITE);
    if (u.protocol === "http:") u.protocol = "https:";
    if (u.protocol === "https:" && /\.(vic|bom)\.gov\.au$/.test(u.hostname)) return u.href;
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
  // State Emergency Service jobs arrive with the literal title "Undefined".
  const publishedTitle = [str(p, "sourceTitle"), str(p, "name")].find((t) => t && !/^undefined$/i.test(t)) ?? null;
  const location = str(p, "location");
  if (!feedType && !category && !publishedTitle && !location) throw new Error("no recognisable properties");

  const capValue = p.get("cap");
  const cap: Record<string, string> = {};
  if (capValue && typeof capValue === "object" && !Array.isArray(capValue))
    for (const [k, v] of Object.entries(capValue)) if (CAP_FIELDS.has(k) && (typeof v === "string" || typeof v === "number")) cap[k] = clean(String(v));

  const status = str(p, "status");
  // Bureau of Meteorology warnings arrive as incidents, with the category "Met" or the status "Warning".
  const isWeather = /^met$/i.test(category ?? "") || /^warning$/i.test(status ?? "");
  const level = levelOf(category) ?? (isWeather ? "weather_warning" : null);
  // Anything that looks like a warning is treated as one, even under a feed type not seen before.
  const isWarning = (feedType?.toLowerCase().includes("warning") ?? false) || level !== null || (typeof capValue === "object" && capValue !== null);
  const kind: Kind = isWarning ? "warning" : feedType?.toLowerCase() === "incident" ? "incident" : "other";

  // Many published titles don't say what or where: a warning's is only its level, a fire ban's is one of its districts.
  const titleOf = (): string => {
    const isRating = FIRE_CONDITIONS.test(subcategory ?? "");
    if (publishedTitle && !isRating && !(isWarning && levelOf(publishedTitle))) return publishedTitle;
    const what = cap.event ?? subcategory ?? category ?? feedType ?? "Event";
    const label = isWarning && publishedTitle ? `${publishedTitle}: ${what}` : what;
    return location ? `${label}, ${location}` : label;
  };

  const body = p.get("webbody") ?? p.get("body");
  const html = typeof body === "string" ? htmlToText(body) : "";
  const plain = str(p, "text", "description");
  const action = str(p, "action");
  const resources = Number(p.get("resources") ?? NaN);
  const related = p.get("incidentfeatures");
  const relatedIncidents = (Array.isArray(related) ? related : []).flatMap((r) => {
    const place = r?.properties && typeof r.properties === "object" ? str(lowerKeys(r.properties), "location") : null;
    return place ? [place] : [];
  });
  const headline = str(p, "webHeadline");
  const updatedRaw = str(p, "updated", "lastUpdated", "created");
  const rawId = str(p, "id", "sourceId") ?? (typeof feature.id === "string" || typeof feature.id === "number" ? String(feature.id) : null);
  return {
    rawId,
    kind,
    feedType,
    // A warning can keep its usual level while its action tells people to evacuate.
    level: isWarning ? (levelOf(action) === "evacuation" ? "evacuation" : (level ?? "unknown")) : null,
    title: titleOf(),
    headline,
    category,
    subcategory,
    status,
    action,
    location,
    source: str(p, "sourceOrg"),
    size: str(p, "sizeFmt", "size"),
    vehicles: Number.isFinite(resources) ? resources : null,
    relatedIncidents,
    statewide: /^(y|yes|true)$/i.test(String(p.get("statewide") ?? "")),
    created: isoTime(str(p, "created")),
    updated: isoTime(updatedRaw),
    updatedRaw,
    text: html || plain || headline,
    cap: Object.keys(cap).length ? cap : null,
    url:
      str(p, "sourceFeed") === "cop-cap" && rawId && /^\d+$/.test(rawId)
        ? `${OFFICIAL_SITE}#!/warning/${rawId}/moreinfo`
        : kind === "incident" && !str(p, "url", "link") && rawId && /^[\w:.-]+$/.test(rawId)
          ? `${OFFICIAL_SITE}#!/incident/${rawId}`
          : officialUrl(str(p, "url", "link")),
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
  const top = (doc as { properties?: { lastUpdated?: unknown; notices?: unknown; conditions?: unknown } }).properties;
  const published = isoTime(typeof top?.lastUpdated === "string" ? top.lastUpdated : null);
  return { events, unreadable, publishedAt: published ? Date.parse(published) : null, notices: readNotices(top?.notices), forecasts: parseForecasts(top?.conditions) };
}

function readNotices(v: unknown): ParsedFeed["notices"] {
  if (!Array.isArray(v)) return [];
  return v.map((n) => {
    const p = n && typeof n === "object" ? lowerKeys(n) : new Map<string, unknown>();
    const message = p.get("message");
    return { title: str(p, "title"), message: (typeof message === "string" && htmlToText(message)) || `A notice that could not be read. See ${OFFICIAL_SITE}.` };
  });
}

function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return `x${(h >>> 0).toString(36)}`;
}
