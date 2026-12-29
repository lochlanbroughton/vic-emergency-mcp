/** Distance and containment for GeoJSON geometries. Positions are [longitude, latitude]. */
export type Position = readonly [number, number];

export interface Shapes {
  points: Position[];
  lines: Position[][];
  /** Each polygon is a list of rings: the outer ring, then holes. */
  polygons: Position[][][];
}

const KM_PER_DEG = 111.195;

const isPosition = (p: unknown): p is number[] =>
  Array.isArray(p) && typeof p[0] === "number" && typeof p[1] === "number" && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;

function positions(v: unknown): Position[] | null {
  if (!Array.isArray(v) || v.length === 0 || !v.every(isPosition)) return null;
  return v.map((p) => [p[0], p[1]] as Position);
}

/**
 * Flattens any GeoJSON geometry. Returns null when any part of it can't be read: a partly read
 * warning area could put someone outside a warning that covers them.
 */
export function readGeometry(geometry: unknown): Shapes | null {
  const out: Shapes = { points: [], lines: [], polygons: [] };
  const list = (v: unknown): unknown[] | null => (Array.isArray(v) ? v : null);
  const walk = (g: any): boolean => {
    if (!g || typeof g !== "object") return false;
    const addPolygon = (rings: unknown): boolean => {
      const read = list(rings)?.map(positions);
      // Rings of one or two points do occur in the live feed. They enclose nothing, but their distance still counts.
      if (!read?.length || read.some((r) => r === null)) return false;
      out.polygons.push(read as Position[][]);
      return true;
    };
    const addLine = (line: unknown): boolean => {
      const read = positions(line);
      if (read) out.lines.push(read);
      return read !== null;
    };
    switch (g.type) {
      case "Point":
        return isPosition(g.coordinates) && out.points.push([g.coordinates[0]!, g.coordinates[1]!]) > 0;
      case "MultiPoint": {
        const read = positions(g.coordinates);
        if (read) out.points.push(...read);
        return read !== null;
      }
      case "LineString":
        return addLine(g.coordinates);
      case "MultiLineString":
        return list(g.coordinates)?.every(addLine) ?? false;
      case "Polygon":
        return addPolygon(g.coordinates);
      case "MultiPolygon":
        return list(g.coordinates)?.every(addPolygon) ?? false;
      case "GeometryCollection":
        return list(g.geometries)?.every(walk) ?? false;
      default:
        return false;
    }
  };
  if (!walk(geometry)) return null;
  return out.points.length + out.lines.length + out.polygons.length > 0 ? out : null;
}

type XY = readonly [number, number];

function segmentDistance(a: XY, b: XY): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(a[0] * dx + a[1] * dy) / len2));
  return Math.hypot(a[0] + t * dx, a[1] + t * dy);
}

/** True when the origin is inside the ring (even-odd rule). */
function originInRing(ring: XY[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a[1] > 0 !== b[1] > 0 && 0 < ((b[0] - a[0]) * -a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/** Shortest distance from a place to the shapes, and whether the place is inside one of the polygons. */
export function locate(shapes: Shapes, latitude: number, longitude: number): { km: number; inside: boolean } {
  // Flat projection centred on the place; accurate to well under 1% at the distances used here.
  const kx = KM_PER_DEG * Math.cos((latitude * Math.PI) / 180);
  const project = (p: Position): XY => [(p[0] - longitude) * kx, (p[1] - latitude) * KM_PER_DEG];
  let km = Infinity;
  const alongLine = (line: XY[]) => {
    if (line.length === 1) km = Math.min(km, Math.hypot(...line[0]!));
    for (let i = 1; i < line.length; i++) km = Math.min(km, segmentDistance(line[i - 1]!, line[i]!));
  };
  for (const p of shapes.points) km = Math.min(km, Math.hypot(...project(p)));
  for (const line of shapes.lines) alongLine(line.map(project));
  for (const polygon of shapes.polygons) {
    const rings = polygon.map((r) => r.map(project));
    if (originInRing(rings[0]!) && !rings.slice(1).some(originInRing)) return { km: 0, inside: true };
    for (const r of rings) alongLine(r);
  }
  return { km, inside: false };
}
