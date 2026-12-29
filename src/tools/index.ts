import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { FeedApi } from "../feed/store.ts";
import { ToolError, toErrorPayload, type Failure } from "../lib/errors.ts";
import { log } from "../lib/log.ts";

const text = z.string().nullable();

const Data = z.object({
  status: z.enum(["current", "stale"]).describe("stale: the feed could not be refreshed, so newer warnings may exist"),
  retrieved_at: z.string(),
  retrieved_at_local: z.string().describe("Melbourne time. Always tell the user this"),
  age_seconds: z.number(),
  feed_updated_local: text.describe("When VicEmergency last updated the feed, in Melbourne time"),
  source: z.string(),
  official_site: z.string(),
  hotline: z.string(),
});

const Summary = z.object({
  id: z.string().describe("Pass to vic_emergency_event_get"),
  title: z.string(),
  headline: text,
  category: text.describe("As published. For warnings, usually the official level"),
  subcategory: text,
  location: text,
  status: text,
  updated: text.describe("When the event was last updated, in Melbourne time, or as published if the time could not be parsed"),
  distance_km: z.number().nullable().describe("To the nearest edge of the event's area. Null for a statewide search, or when the event has no readable location"),
  statewide: z.boolean(),
  source: text,
  official_url: z.string(),
});

const Level = z
  .enum(["emergency_warning", "watch_and_act", "weather_warning", "advice", "community_information", "unknown"])
  .describe("The three official levels are emergency_warning, watch_and_act and advice. weather_warning: from the Bureau of Meteorology, which doesn't use those levels");
const Notes = z.array(z.string()).describe("Caveats to pass on to the user");

const SearchOutput = z.object({
  data: Data,
  scope: z.object({ type: z.enum(["near_place", "statewide"]), latitude: z.number().optional(), longitude: z.number().optional(), radius_km: z.number().optional() }),
  warning_count: z.number(),
  warnings: z
    .array(
      Summary.extend({
        level: Level,
        action: text,
        place_is_inside_warning_area: z.boolean().nullable().describe("True when the point is inside the mapped area. False does not mean unaffected"),
      }),
    )
    .describe("Most serious first, then nearest"),
  incident_count: z.number(),
  incident_types: z.record(z.string(), z.number()).describe("Every matching incident counted by type, including any not listed"),
  incidents: z.array(Summary.extend({ type: text, size: text })).describe("Total fire bans and extreme fire danger ratings first, then active fires, other active incidents, and finished ones; nearest first within each"),
  notes: Notes,
});

const DetailOutput = z.object({
  data: Data,
  event: Summary.extend({
    kind: z.enum(["warning", "incident", "other"]),
    type: text,
    level: Level.nullable(),
    action: text,
    size: text,
    created: text,
    official_text: text.describe("Full official wording as plain text. Quote it; don't paraphrase what people are told to do"),
    cap: z.record(z.string(), z.string()).nullable().describe("Common Alerting Protocol fields, as published"),
  }),
  notes: Notes,
});

// A little beyond the border, so towns just across it can still ask about Victorian warnings.
const BOUNDS = { south: -39.7, north: -33.5, west: 140, east: 150.7 };

function define<I extends z.ZodObject, T extends object>(
  server: McpServer,
  def: { name: string; title: string; description: string; input: I; output: z.ZodObject; run: (args: z.output<I>) => Promise<T | Failure> },
) {
  server.registerTool(
    def.name,
    {
      title: def.title,
      description: def.description,
      inputSchema: def.input,
      outputSchema: def.output,
      annotations: { title: def.title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    (async (args: z.output<I>): Promise<CallToolResult> => {
      const t0 = Date.now();
      try {
        const r = await def.run(args);
        if ("ok" in r) throw new ToolError((r as Failure).code, (r as Failure).message);
        log({ event: "tool", tool: def.name, status: "ok", latency_ms: Date.now() - t0 });
        return { content: [{ type: "text", text: JSON.stringify(r) }], structuredContent: r as Record<string, unknown> };
      } catch (e) {
        const payload = toErrorPayload(e);
        log({ event: "tool", tool: def.name, status: "error", code: payload.error.code, latency_ms: Date.now() - t0 });
        return { isError: true, content: [{ type: "text", text: JSON.stringify(payload) }] };
      }
    }) as never,
  );
}

export function registerTools(server: McpServer, feed: FeedApi): void {
  define(server, {
    name: "vic_emergency_search",
    title: "Current warnings and incidents",
    description:
      "Current VicEmergency warnings (fire, flood, storm and other hazards) and incidents in Victoria, Australia, near a place or statewide. " +
      "Give latitude and longitude for a place; leave both out for the whole state. " +
      "Then use vic_emergency_event_get for the official wording of any warning that matters to the user.",
    input: z.object({
      latitude: z.number().min(-90).max(90).optional().describe("Decimal degrees; negative in Victoria, e.g. -37.65 for Healesville"),
      longitude: z.number().min(-180).max(180).optional().describe("Decimal degrees, e.g. 145.52 for Healesville"),
      radius_km: z.number().min(5).max(300).default(50).describe("Distance to the edge of the event's area. Keep it at 50 or more if the coordinates are approximate"),
      include_incidents: z.boolean().default(true).describe("false: warnings only"),
      max_incidents: z.number().int().min(1).max(100).default(25),
    }),
    output: SearchOutput,
    run: async (args) => {
      const { latitude: lat, longitude: lon } = args;
      if ((lat === undefined) !== (lon === undefined)) throw new ToolError("BAD_PARAMS", "Give both latitude and longitude, or neither for a statewide search.");
      if (lat !== undefined && lon !== undefined && (lat < BOUNDS.south || lat > BOUNDS.north || lon < BOUNDS.west || lon > BOUNDS.east))
        throw new ToolError("BAD_PARAMS", "That point is outside Victoria, which is all this server covers. Check the sign and order of the coordinates, or use that state's own emergency service.");
      return feed.search(args);
    },
  });

  define(server, {
    name: "vic_emergency_event_get",
    title: "Full warning or incident",
    description: "Everything the VicEmergency feed says about one warning or incident, including the full official wording and what people are told to do. Takes an id from vic_emergency_search.",
    input: z.object({ id: z.string().min(1).max(300).describe("An id from vic_emergency_search, e.g. 'warning:12345'") }),
    output: DetailOutput,
    run: ({ id }) => feed.detail(id),
  });
}
