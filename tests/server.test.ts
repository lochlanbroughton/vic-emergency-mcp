import { afterEach, describe, expect, it, vi } from "vitest";
import { FeedStore, FRESH_MS, STALE_LIMIT_MS } from "../src/feed/store.ts";
import type { Env } from "../src/env.ts";
import { worker } from "../src/worker.ts";
import { collection, incident, point, square, T0, warning } from "./helpers/feed.ts";
import { callTool, rpc } from "./helpers/mcp.ts";

const HERE = { latitude: -37, longitude: 145 };

function setup(doc: unknown = collection()) {
  const s = { now: T0, doc, fail: null as null | (() => Promise<Response>) };
  const fetchMock = vi.fn(async () => (s.fail ? s.fail() : new Response(JSON.stringify(s.doc))));
  const store = new FeedStore("https://feed.test/", fetchMock as never, () => s.now);
  return { s, store, fetchMock, search: async (args = {}) => callTool(store, "vic_emergency_search", args) };
}
const errorOf = (r: any) => JSON.parse(r.content[0].text).error;

afterEach(() => vi.restoreAllMocks());

describe("vic_emergency_search", () => {
  it("lists the tools as read-only", async () => {
    const { tools } = await rpc(setup().store, "tools/list");
    expect(tools.map((t: any) => t.name)).toEqual(["vic_emergency_search", "vic_emergency_event_get", "vic_emergency_district_conditions", "vic_emergency_burnt_areas"]);
    for (const t of tools) expect(t.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
  });

  it("finds what's near a place, most serious first, and leaves out what's far away", async () => {
    const r = await setup(
      collection(
        warning(1, "Advice", square(145, -37, 0.1)),
        warning(2, "Emergency Warning", square(145.3, -37, 0.1)),
        warning(3, "Emergency Warning", square(149, -37, 0.1)),
        warning(4, "Something New", point(145.1, -37)),
        incident(5, point(145.2, -37)),
        incident(6, point(145.1, -37)),
        incident(7, point(149, -37)),
      ),
    ).search(HERE);
    const s = r.structuredContent;
    expect(s.warnings.map((w: any) => w.id)).toEqual(["warning:2", "warning:4", "warning:1"]);
    expect(s.warnings[2]).toMatchObject({ distance_km: 0, place_is_inside_warning_area: true, updated: expect.stringContaining("1:30") });
    expect(s.incidents.map((i: any) => i.id)).toEqual(["incident:6", "incident:5"]);
    expect(s.data).toMatchObject({ source: expect.stringContaining("State of Victoria, Australia"), data_notice: expect.stringContaining("emv.vic.gov.au"), status: "current", retrieved_at_local: expect.stringContaining("AEDT") });
    expect(s.notes.join()).toContain("level 'unknown'");
  });

  it("measures to the edge of a large warning area, not its centre", async () => {
    const r = await setup(collection(warning(1, "Watch and Act", square(146.5, -37, 1.4)))).search({ ...HERE, radius_km: 10 });
    expect(r.structuredContent.warning_count).toBe(1);
  });

  it("keeps warnings it can't place, and statewide ones", async () => {
    const r = await setup(collection(warning(1, "Advice", null), warning(2, "Advice", point(149, -37), { statewide: "Y" }))).search(HERE);
    expect(r.structuredContent.warning_count).toBe(2);
    expect(r.structuredContent.notes.join()).toContain("no readable location");
  });

  it("never presents an empty result as all clear", async () => {
    const none = await setup(collection(incident(1, point(145, -37)))).search(HERE);
    expect(none.structuredContent.notes.join()).toContain("not an assurance of safety");
    const empty = await setup(collection()).search();
    expect(empty.structuredContent.notes.join()).toContain("completely empty");
  });

  it("still counts incidents and warnings it doesn't list", async () => {
    const many = [...Array(70)].map((_, i) => warning(i, "Advice", point(145, -37))).concat([...Array(30)].map((_, i) => incident(i, point(145, -37))) as never);
    const s = (await setup(collection(...many)).search({ max_incidents: 5 })).structuredContent;
    expect([s.warning_count, s.warnings.length, s.incident_count, s.incidents.length]).toEqual([70, 60, 30, 5]);
    expect(s.notes.join()).toMatch(/60 of 70 warnings[\s\S]*5 of 30 incidents/);
  });

  it("doesn't let minor or finished jobs hide a fire or a total fire ban", async () => {
    const trees = [...Array(40)].map((_, i) => incident(i, point(145, -37), { category1: "Tree Down", category2: "Tree Down" }));
    const r = await setup(
      collection(
        ...trees,
        incident("done", point(145, -37), { status: "Safe" }),
        incident("fire", point(145.3, -37), { category2: "Bushfire" }),
        incident("tfb", square(145, -37, 2), { category2: "Total Fire Ban", status: "TOTAL FIRE BAN IN FORCE" }),
      ),
    ).search({ ...HERE, max_incidents: 5 });
    const s = r.structuredContent;
    expect(s.incidents.slice(0, 3).map((i: any) => i.id)).toEqual(["incident:tfb", "incident:fire", "incident:0"]);
    expect(s.incident_types).toEqual({ "Tree Down": 40, "Grass Fire": 1, Bushfire: 1, "Total Fire Ban": 1 });
  });

  it("rejects half a coordinate pair and places outside Victoria", async () => {
    const { search } = setup();
    expect(errorOf(await search({ latitude: -37 })).code).toBe("BAD_PARAMS");
    expect(errorOf(await search({ latitude: 37, longitude: 145 })).message).toContain("outside Victoria");
    expect(errorOf(await search({ latitude: -33.87, longitude: 151.2 })).code).toBe("BAD_PARAMS");
  });

  it("says when entries were unreadable or the feed looks frozen", async () => {
    const doc = { ...collection(null, incident(1, point(145, -37))), properties: { lastUpdated: "2026-01-09T00:00:00.000Z", notices: [{ title: "Notice", message: "<b>Phones are down</b>" }, 7] } };
    const r = await setup(doc).search();
    expect(r.structuredContent.data.feed_updated_local).toContain("11:00");
    expect(r.structuredContent.official_notices).toEqual([
      { title: "Notice", message: "Phones are down" },
      { title: null, message: expect.stringContaining("could not be read") },
    ]);
    expect(r.structuredContent.notes.join()).toContain("could not be read");
    expect(r.structuredContent.notes.join()).toContain("may have stopped updating");
  });
});

describe("vic_emergency_event_get", () => {
  it("returns the official wording in full", async () => {
    const { store } = setup(collection(warning(9, "Emergency Warning", point(145, -37))));
    const r = await callTool(store, "vic_emergency_event_get", { id: "warning:9" });
    expect(r.structuredContent.event).toMatchObject({ official_text: "Leaving immediately is the safest option.", level: "emergency_warning", cap: { severity: "Extreme" } });
  });

  it("explains that a missing event isn't an all clear", async () => {
    const r = await callTool(setup(collection()).store, "vic_emergency_event_get", { id: "warning:1" });
    expect(r.isError).toBe(true);
    expect(errorOf(r)).toMatchObject({ code: "NOT_FOUND", fix: expect.stringContaining("does not mean the danger is over") });
  });
});

describe("feed cache and failures", () => {
  it.each([
    ["an HTTP error", async () => new Response("no", { status: 503 })],
    ["a network error", async () => Promise.reject(new TypeError("down"))],
    ["a web page instead of data", async () => new Response("<html>Maintenance</html>")],
    ["JSON that isn't the feed", async () => new Response('{"error":"moved"}')],
  ])("reports %s as unknown, never as no warnings", async (_name, fail) => {
    const { s, search } = setup();
    s.fail = fail;
    const r = await search(HERE);
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toBeUndefined();
    expect(errorOf(r)).toMatchObject({ code: "FEED_UNAVAILABLE", fix: expect.stringContaining("does NOT mean there are no warnings") });
  });

  it("makes one request for many simultaneous users, and at most one a minute", async () => {
    const { s, search, fetchMock } = setup(collection(incident(1, point(145, -37))));
    await Promise.all([...Array(20)].map(() => search()));
    s.now += FRESH_MS - 1;
    await search();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    s.now += 1;
    await search();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("uses the last good copy briefly, marked stale, then stops", async () => {
    const { s, search } = setup(collection(warning(1, "Advice", point(145, -37))));
    await search();
    s.fail = async () => new Response("no", { status: 500 });
    s.now += 5 * 60_000;
    const stale = (await search()).structuredContent;
    expect(stale.data).toMatchObject({ status: "stale", age_seconds: 300 });
    expect(stale.notes[0]).toMatch(/^STALE/);
    s.now = T0 + STALE_LIMIT_MS;
    expect(errorOf(await search()).code).toBe("FEED_UNAVAILABLE");
    s.fail = null;
    s.now += 60_000;
    expect((await search()).structuredContent.data.status).toBe("current");
  });

  it("doesn't hammer a feed that is failing", async () => {
    const { s, search, fetchMock } = setup();
    s.fail = async () => new Response("no", { status: 500 });
    for (let i = 0; i < 5; i++) await search();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("never logs where someone asked about", async () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    await setup().search({ latitude: -37.6543, longitude: 145.5123 });
    expect(spy).toHaveBeenCalled();
    expect(JSON.stringify(spy.mock.calls)).not.toMatch(/37\.6543|145\.5123/);
  });
});

describe("worker", () => {
  const env = (success: boolean) => ({ MCP_RATE_LIMITER: { limit: async () => ({ success }) } }) as unknown as Env;
  const get = (path: string, init?: RequestInit, ok = true) => worker.fetch(new Request(`https://x.test${path}`, init) as never, env(ok), {} as never);

  it("serves health and an about page, and 404s the rest", async () => {
    expect(await (await get("/healthz")).json()).toMatchObject({ ok: true });
    expect(await (await get("/")).text()).toContain("not run or endorsed by VicEmergency");
    expect((await get("/admin")).status).toBe(404);
  });

  it("serves the icon, links it from the home page and names it to MCP clients", async () => {
    const start = async (path: string) => [...new Uint8Array(await (await get(path)).arrayBuffer())].slice(0, 4);
    expect(await start("/favicon.ico")).toEqual([0, 0, 1, 0]);
    expect(await start("/icon.png")).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect((await get("/favicon.svg")).headers.get("Content-Type")).toBe("image/svg+xml");
    expect(await (await get("/")).text()).toContain('rel="icon" href="/favicon.ico"');
    const { serverInfo } = await rpc(setup().store, "initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "t", version: "1" } });
    expect(serverInfo.icons[0]).toMatchObject({ src: "https://x.test/icon.png", mimeType: "image/png" });
  });

  it("rate limits /mcp and says warnings weren't checked", async () => {
    const res = await get("/mcp", { method: "POST", body: "{}" }, false);
    expect(res.status).toBe(429);
    expect(await res.text()).toContain("Warnings were not checked");
  });
});
