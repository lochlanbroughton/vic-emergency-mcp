/** Synthetic features, shaped from public descriptions of the feed. Not real events. */
export const T0 = Date.UTC(2026, 0, 9, 3, 0, 0); // 2:00 pm in Melbourne (AEDT)

export const square = (lon: number, lat: number, half: number) => ({
  type: "Polygon",
  coordinates: [[[lon - half, lat - half], [lon + half, lat - half], [lon + half, lat + half], [lon - half, lat + half], [lon - half, lat - half]]],
});
export const point = (lon: number, lat: number) => ({ type: "Point", coordinates: [lon, lat] });

export const warning = (id: string | number, level: string, geometry: unknown, props: object = {}) => ({
  type: "Feature",
  geometry,
  properties: {
    feedType: "warning", id, category1: level, category2: "Bushfire", sourceTitle: `${level} ${id}`, sourceOrg: "EMV", location: "Testville",
    created: "2026-01-09T01:00:00.000Z", updated: "2026-01-09T02:30:00.000Z",
    webBody: "<p>Leaving immediately is the <b>safest option</b>.</p>", cap: { event: "Bushfire", severity: "Extreme" }, ...props,
  },
});

export const incident = (id: string | number, geometry: unknown, props: object = {}) => ({
  type: "Feature",
  geometry,
  properties: { feedType: "incident", id, category1: "Fire", category2: "Grass Fire", sourceTitle: `Incident ${id}`, sourceOrg: "CFA", location: "Testville", status: "Responding", updated: "2026-01-09T02:50:00.000Z", ...props },
});

export const collection = (...features: unknown[]) => ({ type: "FeatureCollection", features });
