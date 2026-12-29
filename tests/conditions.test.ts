import { describe, expect, it } from "vitest";
import { FeedStore } from "../src/feed/store.ts";
import { collection, incident, square, T0 } from "./helpers/feed.ts";
import { callTool } from "./helpers/mcp.ts";

// Two made-up square districts that meet at longitude 144.
const WEST = square(143, -37, 1);
const EAST = square(145, -37, 1);
const day = (date: string, tfb: Record<string, string>) => ({
  date,
  tfb,
  fdr: { West: "CATASTROPHIC", East: "HIGH" },
  heat: { West: "Not Declared", East: "Not Declared" },
  asthma: { West: "Minor", East: "High" },
});
const FORECASTS = [
  day("2026-01-07T13:00:00.000Z", { West: "YES - OLD", East: "YES - OLD" }),
  day("2026-01-08T13:00:00.000Z", { West: "YES - TOTAL FIRE BAN IN FORCE", East: "NO - RESTRICTIONS MAY APPLY" }),
  day("2026-01-09T13:00:00.000Z", { West: "NO - RESTRICTIONS MAY APPLY", East: "PENDING" }),
];
const rating = (name: string, geometry: unknown) => incident(`fdr/${name}/x`, geometry, { location: name, category2: "Fire Danger Rating Today" });

function setup(over: Record<string, unknown> = {}, now = T0) {
  const files: Record<string, unknown> = {
    "events-geojson.json": { ...collection(incident(1, null)), properties: { lastUpdated: new Date(now).toISOString(), conditions: { forecasts: FORECASTS } } },
    "osom-fdrtfb.json": { results: [{ issueFor: "09/01/2026", declaration: "Today has been declared a day of Total Fire Ban in West." }] },
    "osom-pgr.json": collection(rating("West", WEST), rating("East", EAST), incident("tfb/West/x", EAST, { location: "West" })),
    "impact-areas-geojson.json": collection(
      incident("a", square(145, -37, 0.1), { feedType: "burn-area", sourceTitle: "Old Fire", updated: "2025-11-01T00:00:00.000Z" }),
      incident("b", square(143, -37, 0.1), { feedType: "burn-area", sourceTitle: "New Fire", updated: "2026-01-02T00:00:00.000Z" }),
    ),
    ...over,
  };
  const fetchMock = async (url: string) => {
    const doc = files[url.split("/").pop()!];
    return doc ? new Response(JSON.stringify(doc)) : new Response("", { status: 503 });
  };
  const store = new FeedStore("https://feed.test/public/", fetchMock as never, () => now);
  return (name: string, args = {}) => callTool(store, `vic_emergency_${name}`, args);
}
const names = (d: any) => d.districts.map((x: any) => x.name);

describe("vic_emergency_district_conditions", () => {
  it("gives today and later days for the district a place is in", async () => {
    const s = (await setup()("district_conditions", { latitude: -37, longitude: 143 })).structuredContent;
    expect(s.days.map((d: any) => [d.date, d.day])).toEqual([["2026-01-09", "today"], ["2026-01-10", "tomorrow"]]);
    expect(names(s.days[0])).toEqual(["West"]);
    expect(s.days[0]).toMatchObject({ total_fire_ban_declaration: expect.stringContaining("Total Fire Ban in West"), districts: [{ contains_place: true, fire_danger_rating: "CATASTROPHIC", total_fire_ban: true }] });
    expect(s.notes.join()).toContain("doesn't mean fires are allowed");
  });

  it("lists both districts near a boundary", async () => {
    const s = (await setup()("district_conditions", { latitude: -37, longitude: 144.05 })).structuredContent;
    expect(names(s.days[0])).toEqual(["East", "West"]);
    expect(s.notes.join()).toContain("district boundary");
  });

  it("reports an unrecognised ban status as unknown, not as no ban", async () => {
    const s = (await setup()("district_conditions")).structuredContent;
    expect(s.days[1].districts[0]).toMatchObject({ name: "East", total_fire_ban: null, total_fire_ban_status: "PENDING" });
    expect(s.notes.join()).toContain("null means unknown");
  });

  it.each([
    ["the boundaries can't be read", { "osom-pgr.json": undefined }, -37],
    ["a boundary is missing", { "osom-pgr.json": collection(rating("East", EAST)) }, -37],
    ["the place is in no district", {}, -34],
  ])("lists every district when %s", async (_name, over, latitude) => {
    const s = (await setup(over)("district_conditions", { latitude, longitude: 143 })).structuredContent;
    expect(names(s.days[0])).toEqual(["East", "West"]);
    expect(s.notes.join()).toContain("could not be worked out");
  });

  it("still answers without the declaration wording", async () => {
    const s = (await setup({ "osom-fdrtfb.json": undefined })("district_conditions")).structuredContent;
    expect(s.days[0].total_fire_ban_declaration).toBeNull();
  });

  it("changes day at midnight in Melbourne, and says when today is missing", async () => {
    const at = async (iso: string) => (await setup({}, Date.parse(iso))("district_conditions")).structuredContent;
    expect((await at("2026-01-09T12:59:00Z")).days[0]).toMatchObject({ date: "2026-01-09", day: "today" });
    expect((await at("2026-01-09T13:01:00Z")).days[0]).toMatchObject({ date: "2026-01-10", day: "today" });
    expect((await at("2026-01-10T14:00:00Z")).notes.join()).toContain("nothing for today (2026-01-11)");
  });

  it("fails rather than returning nothing when ratings are missing", async () => {
    const r = await setup({ "events-geojson.json": collection(incident(1, null)) })("district_conditions");
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/total fire bans are unknown[\s\S]*does NOT mean/);
  });
});

describe("vic_emergency_burnt_areas", () => {
  it("lists the nearest, or the newest statewide", async () => {
    const near = (await setup()("burnt_areas", { latitude: -37, longitude: 145 })).structuredContent;
    expect(near.areas).toEqual([{ name: "Old Fire", mapped_date: "2025-11-01", distance_km: 0, place_is_inside: true }]);
    const all = (await setup()("burnt_areas", { max_results: 1 })).structuredContent;
    expect(all).toMatchObject({ area_count: 2, areas: [{ name: "New Fire" }] });
    expect(all.notes.join()).toContain("don't show where fires are burning now");
  });
});
