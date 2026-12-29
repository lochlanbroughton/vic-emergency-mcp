import { describe, expect, it } from "vitest";
import { locate, readGeometry } from "../src/feed/geo.ts";
import { isoTime, parseFeed } from "../src/feed/normalize.ts";
import { htmlToText } from "../src/lib/html.ts";
import { collection, incident, point, square, warning } from "./helpers/feed.ts";

describe("geometry", () => {
  it("measures to the nearest edge, and knows when a place is inside", () => {
    const area = readGeometry(square(145, -37, 0.1))!;
    expect(locate(area, -37, 145)).toEqual({ km: 0, inside: true });
    const out = locate(area, -37.2, 145);
    expect(out.inside).toBe(false);
    expect(out.km).toBeCloseTo(11.1, 1);
  });

  it("treats a hole as outside the area", () => {
    const outer = square(145, -37, 0.5).coordinates[0]!;
    const hole = square(145, -37, 0.1).coordinates[0]!;
    const r = locate(readGeometry({ type: "Polygon", coordinates: [outer, hole] })!, -37, 145);
    expect(r.inside).toBe(false);
    expect(r.km).toBeGreaterThan(5);
  });

  it("reads collections of points and polygons, and multipolygons", () => {
    const g = readGeometry({ type: "GeometryCollection", geometries: [point(140, -36), { type: "MultiPolygon", coordinates: [square(144, -37, 0.1).coordinates, square(145, -37, 0.1).coordinates] }] })!;
    expect(locate(g, -37, 145).inside).toBe(true);
    expect(locate(g, -36, 140).km).toBe(0);
  });

  it("refuses a geometry it can only partly read", () => {
    expect(readGeometry({ type: "GeometryCollection", geometries: [point(145, -37), { type: "Polygon", coordinates: "?" }] })).toBeNull();
    expect(readGeometry({ type: "Polygon", coordinates: [[[145, -37], [145, "x"], [146, -37]]] })).toBeNull();
    expect(readGeometry(null)).toBeNull();
    expect(readGeometry({ type: "GeometryCollection", geometries: [] })).toBeNull();
  });
});

describe("html", () => {
  it("keeps the wording, lists and link addresses", () => {
    const t = htmlToText('<h2>You are in danger</h2><p>Act&nbsp;now &amp; <a href="https://example.com/x">read more</a>.</p><ul><li>Go inside</li><li>Close doors</li></ul><script>bad()</script>');
    expect(t).toBe("You are in danger\n\nAct now & read more (https://example.com/x).\n\n- Go inside\n- Close doors");
  });
  it("doesn't lose text after a bare < sign", () => {
    expect(htmlToText("Winds < 50 km/h &lt; now")).toBe("Winds < 50 km/h < now");
  });
});

describe("parseFeed", () => {
  const one = (f: unknown) => parseFeed(collection(f)).events[0]!;

  it.each([
    ["Emergency Warning", "emergency_warning"],
    ["WATCH AND ACT", "watch_and_act"],
    ["Advice", "advice"],
    ["Evacuate Now", "unknown"],
  ])("reads the level %s", (published, level) => {
    expect(one(warning(1, published, point(145, -37)))).toMatchObject({ kind: "warning", level, category: published });
  });

  it("matches property names in any case", () => {
    const f = { type: "Feature", geometry: point(145, -37), properties: { FEEDTYPE: "warning", ID: 7, Category1: "Advice", SourceTitle: "T" } };
    expect(one(f)).toMatchObject({ id: "warning:7", level: "advice" });
  });

  it("treats anything warning-like as a warning, whatever its feed type", () => {
    expect(one(incident(1, point(145, -37), { feedType: "new-thing", category1: "Watch and Act" })).kind).toBe("warning");
    expect(one(incident(1, point(145, -37), { feedType: "new-thing", cap: { event: "Flood" } })).kind).toBe("warning");
    expect(one(incident(1, point(145, -37), { feedType: "burn-area" })).kind).toBe("other");
  });

  it("counts what it can't read and rejects a document that isn't the feed", () => {
    expect(parseFeed(collection(null, { properties: {} }, incident(1, null)))).toMatchObject({ unreadable: 2, events: [{ id: "incident:1", shapes: null }] });
    expect(() => parseFeed({})).toThrow();
    expect(() => parseFeed(null)).toThrow();
    expect(() => parseFeed(collection({ hello: 1 }))).toThrow();
  });

  it("keeps ids unique", () => {
    const ids = parseFeed(collection(warning(1, "Advice", null), warning(1, "Advice", null), incident(1, null))).events.map((e) => e.id);
    expect(ids).toEqual(["warning:1", "warning:1#2", "incident:1"]);
  });

  it("only trusts timestamps that carry a time zone", () => {
    expect(isoTime("2026-01-09T13:00:00+1100")).toBe("2026-01-09T02:00:00.000Z");
    expect(isoTime("2026-01-09T13:00:00")).toBeNull();
    expect(isoTime("09/01/26 01:00:00 PM")).toBeNull();
    expect(one(warning(1, "Advice", null, { updated: "09/01/26 01:00:00 PM" })).updatedRaw).toBe("09/01/26 01:00:00 PM");
  });

  it("only links to the official site", () => {
    expect(one(warning(1, "Advice", null, { url: "https://evil.example/x" })).url).toBe("https://www.emergency.vic.gov.au/respond/");
    expect(one(warning(1, "Advice", null, { url: "https://emergency.vic.gov.au.evil.example/x" })).url).toBe("https://www.emergency.vic.gov.au/respond/");
    expect(one(warning(1, "Advice", null, { url: "/respond/#!/warning/1" })).url).toBe("https://www.emergency.vic.gov.au/respond/#!/warning/1");
  });
});
