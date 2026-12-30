import type { Connection } from 'home-assistant-js-websocket';

// --- GeoJSON types (subset) ---------------------------------------------
// The cap_alerts geometry store only ever emits Polygon / MultiPolygon (its
// CAP parser reads <polygon> elements; circles/points are dropped). We model
// those two explicitly and keep a permissive fallback so an unexpected `type`
// is handled (→ bbox-only frame) rather than rejected at the type level.

export interface GeoJsonPolygon {
  type: 'Polygon';
  // Array of linear rings; ring[0] is the exterior, the rest are holes.
  // Each position is [lon, lat] (GeoJSON order).
  coordinates: number[][][];
}

export interface GeoJsonMultiPolygon {
  type: 'MultiPolygon';
  // Array of polygons; each polygon is an array of linear rings.
  coordinates: number[][][][];
}

interface GeoJsonOtherGeometry {
  type: string;
  coordinates?: unknown;
}

export type GeoJsonGeometry = GeoJsonPolygon | GeoJsonMultiPolygon | GeoJsonOtherGeometry;

interface GeoJsonFeature {
  type?: string;
  geometry?: GeoJsonGeometry;
  properties?: Record<string, unknown>;
}

interface GeoJsonFeatureCollection {
  type?: string;
  features?: GeoJsonFeature[];
}

export type Bbox = [number, number, number, number];
// [lon, lat] — the `WeatherAlert.point` / reference-point convention.
export type LonLat = [number, number];

// A projected marker position in the builder's own coordinate space (viewBox
// units). Sizing is CSS's job (non-scaling stroke), so this is just a point.
export interface GeometryMarker {
  x: number;
  y: number;
}

export interface GeometrySvg {
  viewBox: string;
  shapePath: string;                // every outer ring as one path, '' when there is no geometry
  marker?: GeometryMarker;          // the incident (`point`), when supplied
  referenceMarker?: GeometryMarker; // the user's reference point, when supplied
}

/**
 * One-shot WS fetch of an alert's cached geometry. Returns the first feature's
 * geometry, or `null` for any failure mode — 404 / unknown-or-evicted ref /
 * malformed payload — which the caller treats as "draw the bbox frame only".
 * Never rejects, so callers can `await` it without a try/catch.
 */
export async function fetchGeometry(
  conn: Connection,
  ref: string,
): Promise<GeoJsonGeometry | null> {
  try {
    const result = await conn.sendMessagePromise<GeoJsonFeatureCollection>({
      type: 'cap_alerts/geometry',
      geometry_ref: ref,
    });
    const geometry = result?.features?.[0]?.geometry;
    if (!geometry || typeof geometry.type !== 'string') return null;
    return geometry;
  } catch {
    return null;
  }
}

// --- Inline polygons --------------------------------------------------------
// A provider that puts the polygon in the entity's own attributes (nws_alerts'
// `Geometry`) needs no fetch. An attribute is unchecked input though, and the
// builders below trust what they are given, so it is read once here into the
// only shape they draw: outer rings of finite [lon, lat] pairs, with the box
// that frames them.

export type PolygonGeometry = GeoJsonPolygon | GeoJsonMultiPolygon;

export interface InlinePolygon {
  polygon: PolygonGeometry;
  bbox: Bbox;
}

// The usable positions of one ring, or null when fewer than three are left.
function cleanRing(raw: unknown): LonLat[] | null {
  if (!Array.isArray(raw)) return null;
  const ring: LonLat[] = [];
  for (const pt of raw as unknown[]) {
    if (!Array.isArray(pt)) continue;
    const lon: unknown = pt[0];
    const lat: unknown = pt[1];
    if (typeof lon !== 'number' || typeof lat !== 'number') continue;
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
    if (Math.abs(lon) > 180 || Math.abs(lat) > 90) continue;
    ring.push([lon, lat]);
  }
  return ring.length >= 3 ? ring : null;
}

// Rings → one geometry and its box. Nothing when there is no ring, when the
// box has no width or height, or when it is wider than half the globe: that
// is a shape across the antimeridian, and min/max would frame the whole world
// around it.
function polygonFromRings(rings: LonLat[][]): InlinePolygon | undefined {
  const [first] = rings;
  if (!first) return undefined;
  let minlon = Infinity, minlat = Infinity, maxlon = -Infinity, maxlat = -Infinity;
  for (const ring of rings) {
    for (const [lon, lat] of ring) {
      if (lon < minlon) minlon = lon;
      if (lon > maxlon) maxlon = lon;
      if (lat < minlat) minlat = lat;
      if (lat > maxlat) maxlat = lat;
    }
  }
  if (maxlon - minlon > 180) return undefined;
  if (maxlon === minlon || maxlat === minlat) return undefined;
  const polygon: PolygonGeometry = rings.length === 1
    ? { type: 'Polygon', coordinates: [first] }
    : { type: 'MultiPolygon', coordinates: rings.map(ring => [ring]) };
  return { polygon, bbox: [minlon, minlat, maxlon, maxlat] };
}

// The usable outer rings of whatever an attribute held. `outerRings` already
// shrugs off a geometry of the wrong type or shape; `cleanRing` checks what is
// inside the rings it finds.
function usableRings(geometry: unknown): LonLat[][] {
  if (typeof geometry !== 'object' || geometry === null) return [];
  return outerRings(geometry as GeoJsonGeometry)
    .map(cleanRing)
    .filter((ring): ring is LonLat[] => ring !== null);
}

/**
 * Reads a GeoJSON geometry out of an entity attribute. Polygon and
 * MultiPolygon only, outer rings only (the builders drop holes anyway). A
 * position that is not a finite [lon, lat] pair is left out, and a ring with
 * fewer than three left is dropped. Anything else, `null` included, is
 * `undefined`: the alert simply has no map.
 */
export function parsePolygonGeometry(raw: unknown): InlinePolygon | undefined {
  return polygonFromRings(usableRings(raw));
}

/**
 * Several alerts' polygons as one geometry with one box, for a row that
 * stands for all of them. The same ring twice is kept once. `undefined` under
 * the same rules as `parsePolygonGeometry`.
 */
export function unionPolygons(polygons: PolygonGeometry[]): InlinePolygon | undefined {
  const rings = new Map(
    polygons.flatMap(usableRings).map((ring): [string, LonLat[]] => [JSON.stringify(ring), ring]));
  return polygonFromRings([...rings.values()]);
}

// Smallest span we allow in projected space — guards against a zero/degenerate
// viewBox (single-point bbox or a numerically collapsed axis).
const MIN_SPAN = 1e-4;

const KM_PER_DEG_LAT = 111.32; // mean; lon shrinks by cos(lat)
const MERCATOR_LAT = 85.05112878; // Web-Mercator latitude limit

function clampLat(lat: number): number {
  return Math.max(-MERCATOR_LAT, Math.min(MERCATOR_LAT, lat));
}

// --- Point framing ----------------------------------------------------------
// A point-incident alert (NSW RFS; a cap_alerts point feed later) carries a
// `point` but no `bbox`, so the card has to invent a viewport around it. The
// half-span floor is 10 km: `chooseZoom` then lands on z≈11 (~64 m/px, a ~32 km
// frame at NSW latitudes) — the fire in its town/valley context. Letting the
// frame collapse to the point itself would drive the zoom to z16 (~2 m/px), a
// rooftop with no context. Source-agnostic: nothing here knows the provider.
export const POINT_FRAME_RADIUS_KM = 10;
// Beyond this, widening the synthesized frame to include the user's reference
// point would zoom the incident marker out of all local context, so the
// reference point is dropped from framing (and not drawn) instead.
export const REFERENCE_FRAME_MAX_KM = 150;

/**
 * Synthesizes a framing bbox that covers every supplied point, then widens
 * each axis so the half-span is at least `minRadiusKm` (lon scaled by
 * cos(lat) at the frame centre, pole-guarded). Latitude is clamped to the
 * Mercator limit, keeping the box non-degenerate rather than pinning both
 * edges to the pole. Longitude is deliberately NOT wrapped: `buildGeometrySvg`
 * projects relative offsets, and the tile builder already wraps x mod n.
 * Pure. Never called with an empty list by the card; guarded anyway.
 */
export function framePointsBbox(points: LonLat[], minRadiusKm = POINT_FRAME_RADIUS_KM): Bbox {
  let minlon = Infinity, minlat = Infinity, maxlon = -Infinity, maxlat = -Infinity;
  for (const [lon, lat] of points) {
    if (lon < minlon) minlon = lon;
    if (lon > maxlon) maxlon = lon;
    if (lat < minlat) minlat = lat;
    if (lat > maxlat) maxlat = lat;
  }
  if (!Number.isFinite(minlon)) { minlon = maxlon = 0; minlat = maxlat = 0; }

  const cLon = (minlon + maxlon) / 2;
  const cLat = (minlat + maxlat) / 2;
  const cosLat = Math.max(Math.cos((cLat * Math.PI) / 180), 0.01);
  const latFloor = minRadiusKm / KM_PER_DEG_LAT;
  const lonFloor = minRadiusKm / (KM_PER_DEG_LAT * cosLat);

  // An axis whose spread already meets the floor keeps its exact extents (no
  // centre±half round trip that could shave a point off the edge); a narrower
  // one is re-centred and widened to the floor.
  if (maxlon - minlon < 2 * lonFloor) { minlon = cLon - lonFloor; maxlon = cLon + lonFloor; }
  const latHalf = Math.max((maxlat - minlat) / 2, latFloor);
  if (maxlat - minlat < 2 * latFloor) { minlat = cLat - latFloor; maxlat = cLat + latFloor; }

  // Clamp the top edge first, then hang the bottom edge off it so a frame near
  // the pole keeps its full height instead of collapsing to a line.
  const top = clampLat(maxlat);
  const bottom = Math.max(Math.min(minlat, top - 2 * latHalf), -MERCATOR_LAT);
  return [minlon, bottom, maxlon, top];
}

/**
 * Path `d` for a marker: a sub-pixel segment rather than a zero-length
 * subpath, which round-capped strokes historically fail to paint in some
 * engines. The dot's size comes entirely from the CSS stroke width.
 */
export function markerPath(m: GeometryMarker): string {
  return `M${fmt(m.x)},${fmt(m.y)}l0.0001,0`;
}

/**
 * Projects a bbox (+ optional polygon geometry) into a compact SVG coordinate
 * space and returns the viewBox plus the affected area as ONE path `d` (see
 * `shapePath`).
 *
 * Projection: cos-latitude-corrected equirectangular, y-flipped so north is up.
 *   kx = cos(centroidLat)
 *   (lon, lat) → ( (lon - minlon)·kx , maxlat - lat )
 * Pure: no DOM, no Lit, no network. Unknown/absent geometry → empty paths.
 */
export function buildGeometrySvg(
  bbox: Bbox,
  geometry?: GeoJsonGeometry | null,
  point?: LonLat,
  referencePoint?: LonLat,
): GeometrySvg {
  const [minlon, minlat, maxlon, maxlat] = bbox;
  const centroidLat = (minlat + maxlat) / 2;
  const kx = Math.cos((centroidLat * Math.PI) / 180) || MIN_SPAN;

  const width = Math.max((maxlon - minlon) * kx, MIN_SPAN);
  const height = Math.max(maxlat - minlat, MIN_SPAN);
  const viewBox = `0 0 ${fmt(width)} ${fmt(height)}`;

  const project = (lon: number, lat: number): [number, number] => [
    (lon - minlon) * kx,
    maxlat - lat,
  ];

  return {
    viewBox,
    shapePath: shapePath(geometry, project),
    ...(point && { marker: projectMarker(point, project) }),
    ...(referencePoint && { referenceMarker: projectMarker(referencePoint, project) }),
  };
}

function projectMarker(
  [lon, lat]: LonLat,
  project: (lon: number, lat: number) => [number, number],
): GeometryMarker {
  const [x, y] = project(lon, lat);
  return { x: Number(fmt(x)), y: Number(fmt(y)) };
}

// --- One shape, not N regions ----------------------------------------------
// Providers tile an alert's area into many rings: ECCC puts one <polygon> on
// every forecast region (15 to 112 per alert, overlapping by 5-15%) and
// cap_alerts stacks them into a MultiPolygon in feed order. Those interior
// borders are the issuer's tiling, not alert information (#348), so the
// builders emit every outer ring as a subpath of ONE path. Under the default
// `fill-rule: nonzero` that paints the union once, and the card masks the
// stroke to the outside of the same path so only the merged outline shows.
// Nonzero only unions rings that wind the same way: opposite windings cancel
// in the overlap and punch a hole, so `ringToPath` normalises every ring to
// one orientation. Disjoint parts (islands) stay separate subpaths and draw
// as separate outlines. Interior holes are still dropped (no provider sends
// them); with the winding normalised they could be added as reversed subpaths.
function shapePath(
  geometry: GeoJsonGeometry | null | undefined,
  project: (lon: number, lat: number) => [number, number],
): string {
  return outerRings(geometry)
    .map(ring => ringToPath(ring, project))
    .filter((d): d is string => d !== null)
    .join('');
}

// Stable id for the SVG <mask> that trims the outline stroke to the outside
// of the shape. Fragment ids resolve within the card's shadow root, so this
// only has to be unique per alert there; it is derived from the alert rather
// than counted at render time, which keeps render() pure. With `deduplicate:
// false` the same alert can render twice and the two masks share an id; both
// hold the same path, so whichever one resolves draws the same picture.
export function geometryMaskId(provider: string, alertId: string): string {
  return `wac-geometry-mask-${`${provider}-${alertId}`.replace(/[^A-Za-z0-9_-]+/g, '_')}`;
}

// Extracts the exterior ring of each polygon. Polygon → its one outer ring;
// MultiPolygon → one outer ring per polygon. Any other type → none.
function outerRings(geometry?: GeoJsonGeometry | null): number[][][] {
  if (!geometry) return [];
  if (geometry.type === 'Polygon') {
    const rings = (geometry as GeoJsonPolygon).coordinates;
    const outer = Array.isArray(rings) ? rings[0] : undefined;
    return outer ? [outer] : [];
  }
  if (geometry.type === 'MultiPolygon') {
    const polys = (geometry as GeoJsonMultiPolygon).coordinates;
    if (!Array.isArray(polys)) return [];
    return polys
      .map(poly => (Array.isArray(poly) && poly.length > 0 ? poly[0] : null))
      .filter((ring): ring is number[][] => Array.isArray(ring) && ring.length > 0);
  }
  return [];
}

// One closed subpath per ring, every ring emitted in the same orientation
// (positive shoelace area in the y-down projected space) so a nonzero fill
// over several rings is their union. A ring whose points all project to the
// same place has zero area and is emitted as it came. The sign of the total
// area is only a reliable winding for a simple ring; a self-intersecting one
// (figure-eight) could land either way, but no provider sends those.
function ringToPath(
  ring: number[][],
  project: (lon: number, lat: number) => [number, number],
): string | null {
  if (!Array.isArray(ring) || ring.length === 0) return null;
  const pts: [number, number][] = [];
  for (const pt of ring) {
    if (!Array.isArray(pt)) continue;
    const [lon, lat] = pt;
    if (lon === undefined || lat === undefined) continue;
    pts.push(project(lon, lat));
  }
  if (pts.length === 0) return null;
  if (signedArea(pts) < 0) pts.reverse();
  return `${pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${fmt(x)},${fmt(y)}`).join('')}Z`;
}

// Shoelace formula over projected points; sign gives the winding.
function signedArea(pts: [number, number][]): number {
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % pts.length];
    area += x0 * y1 - x1 * y0;
  }
  return area / 2;
}

// Deterministic compact number formatting: round to 5 decimals, trim trailing
// zeros (and a bare trailing dot). Keeps SVG output stable across runs.
function fmt(n: number): string {
  return Number(n.toFixed(5)).toString();
}

// --- Web-Mercator raster-tile basemap (geometryStyle: 'map') ----------------
// Self-rendered slippy-map tiles as <image> elements behind the polygon. Pure:
// computes tile URLs + pixel positions from the bbox; the browser does the
// actual tile loading. Web Mercator (not the 'shape' cos-lat projection) so the
// polygon aligns with the tiles.

// Default basemap = Home Assistant's own map_tiles proxy (core 2026.9+), which
// fronts tile.openstreetmap.org with the User-Agent the OSMF asks for. A
// browser can't set that header itself, so hotlinking OSM 403s, and CARTO's
// public rasters now watermark every tile without an API key (#259). The
// raster endpoint wants the rotating access token in the query string because
// an <image> can carry no header; the card fetches it via `map_tiles/access_token`
// and refreshes it on the frontend's cadence. Only a light raster exists — dark
// themes invert the tile layer in CSS, the same trick HA's map uses.
const MAP_TILES_RASTER_PATH = '/api/map_tiles/raster/{z}/{x}/{y}.png';
export const DEFAULT_TILE_URL = MAP_TILES_RASTER_PATH;
export const DEFAULT_TILE_ATTRIBUTION = '© OpenStreetMap contributors';
// Frontend refreshes at 20 min against a 30 min server rotation with two
// tokens live, so a refresh that runs late still lands on a valid token.
export const MAP_TILES_TOKEN_REFRESH_MS = 20 * 60 * 1000;

// An issuer map picture served by Home Assistant itself is loaded through a
// signed address (`auth/sign_path`). Signed for a day and renewed at half
// that; a refused signature waits five minutes.
export const MAP_IMAGE_SIGN_S = 24 * 60 * 60;
export const MAP_IMAGE_RESIGN_MS = 12 * 60 * 60 * 1000;
export const MAP_IMAGE_RETRY_MS = 5 * 60 * 1000;

/**
 * Slippy template for HA's raster proxy. `hassUrl` is `hass.auth.data.hassUrl`
 * (absolute, so Cast and other off-origin embeds resolve to the instance, not
 * the page); absent, a relative path resolves against the current origin.
 */
export function mapTilesUrl(hassUrl: string | undefined, token: string): string {
  const base = (hassUrl || '').replace(/\/+$/, '');
  return `${base}${MAP_TILES_RASTER_PATH}?token=${encodeURIComponent(token)}`;
}

/**
 * One-shot WS fetch of the map_tiles access token. `null` on any failure —
 * most commonly a core older than 2026.9, where the command doesn't exist —
 * which the caller treats as "no basemap, draw the plain outline". Never
 * rejects.
 */
export async function fetchMapTilesToken(conn: Connection): Promise<string | null> {
  try {
    const result = await conn.sendMessagePromise<{ token?: unknown }>({
      type: 'map_tiles/access_token',
    });
    const token = result?.token;
    return typeof token === 'string' && token.length > 0 ? token : null;
  } catch {
    return null;
  }
}

const TILE_SIZE = 256;
const TARGET_PX = 512;        // fit padded bbox within ~this many px → ≤ ~9 tiles
const MIN_ZOOM = 1;
const MAX_ZOOM = 16;
const MAX_TILES = 16;         // hard safety cap; over → no tiles (frame fallback)
const BBOX_PAD = 0.15;        // fractional bbox padding so the shape isn't flush

interface MercatorTile {
  href: string;
  x: number;
  y: number;
  size: number;
}

export interface GeometryMap {
  viewBox: string;
  aspect: string;            // "w / h" for CSS aspect-ratio (no letterbox bars)
  tiles: MercatorTile[];
  shapePath: string;         // every outer ring as one path, '' when there is no geometry
  attribution: string;
  marker?: GeometryMarker;          // the incident (`point`), in tile space
  referenceMarker?: GeometryMarker; // the user's reference point, in tile space
}

export interface BuildGeometryMapOptions {
  tileUrl?: string;
  attribution?: string;
  point?: LonLat | undefined;
  referencePoint?: LonLat | undefined;
}

// (lon, lat) → world-pixel coords at zoom z (origin top-left, y increases south).
function worldPx(lon: number, lat: number, z: number): [number, number] {
  const n = TILE_SIZE * Math.pow(2, z);
  const x = ((lon + 180) / 360) * n;
  const latRad = (clampLat(lat) * Math.PI) / 180;
  const y =
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return [x, y];
}

// Largest zoom whose padded bbox spans ≤ TARGET_PX on both axes (most detail,
// still bounded). Falls back to MIN_ZOOM.
function chooseZoom(minlon: number, minlat: number, maxlon: number, maxlat: number): number {
  for (let z = MAX_ZOOM; z >= MIN_ZOOM; z--) {
    const [x0, yN] = worldPx(minlon, maxlat, z);
    const [x1, yS] = worldPx(maxlon, minlat, z);
    if (x1 - x0 <= TARGET_PX && yS - yN <= TARGET_PX) return z;
  }
  return MIN_ZOOM;
}

function tileHref(template: string, z: number, x: number, y: number): string {
  return template
    .split('{z}').join(String(z))
    .split('{x}').join(String(x))
    .split('{y}').join(String(y))
    .split('{s}').join('a');
}

/**
 * Projects the bbox (+ optional polygon) into Web-Mercator tile space and
 * returns the SVG viewBox, the covering raster tiles, and the shape path in
 * that same space. Tiles are bounded; geometry that is absent/unknown yields an
 * empty path (tiles + frame still render). Pure — no DOM, no network.
 */
export function buildGeometryMap(
  bbox: Bbox,
  geometry?: GeoJsonGeometry | null,
  opts?: BuildGeometryMapOptions,
): GeometryMap {
  const tileUrl = opts?.tileUrl || DEFAULT_TILE_URL;
  const attribution = opts?.attribution || DEFAULT_TILE_ATTRIBUTION;

  // Pad the bbox so the polygon isn't flush against the edge.
  const [rminlon, rminlat, rmaxlon, rmaxlat] = bbox;
  const lonPad = Math.max((rmaxlon - rminlon) * BBOX_PAD, MIN_SPAN);
  const latPad = Math.max((rmaxlat - rminlat) * BBOX_PAD, MIN_SPAN);
  const minlon = rminlon - lonPad;
  const maxlon = rmaxlon + lonPad;
  const minlat = clampLat(rminlat - latPad);
  const maxlat = clampLat(rmaxlat + latPad);

  const z = chooseZoom(minlon, minlat, maxlon, maxlat);
  const n = Math.pow(2, z);

  const [ox, oyN] = worldPx(minlon, maxlat, z); // NW origin (min x, min y)
  const [ex, eyS] = worldPx(maxlon, minlat, z); // SE corner (max x, max y)
  const w = Math.max(ex - ox, MIN_SPAN);
  const h = Math.max(eyS - oyN, MIN_SPAN);
  const viewBox = `0 0 ${fmt(w)} ${fmt(h)}`;
  const aspect = `${fmt(w)} / ${fmt(h)}`;

  // Covering tiles. x wraps mod n; out-of-range y is skipped.
  const tiles: MercatorTile[] = [];
  const xt0 = Math.floor(ox / TILE_SIZE);
  const xt1 = Math.floor((ex - 1e-6) / TILE_SIZE);
  const yt0 = Math.floor(oyN / TILE_SIZE);
  const yt1 = Math.floor((eyS - 1e-6) / TILE_SIZE);
  if ((xt1 - xt0 + 1) * (yt1 - yt0 + 1) <= MAX_TILES) {
    for (let yt = yt0; yt <= yt1; yt++) {
      if (yt < 0 || yt >= n) continue;
      for (let xt = xt0; xt <= xt1; xt++) {
        const wx = ((xt % n) + n) % n;
        tiles.push({
          href: tileHref(tileUrl, z, wx, yt),
          x: Number((xt * TILE_SIZE - ox).toFixed(3)),
          y: Number((yt * TILE_SIZE - oyN).toFixed(3)),
          size: TILE_SIZE,
        });
      }
    }
  }

  const project = (lon: number, lat: number): [number, number] => {
    const [px, py] = worldPx(lon, lat, z);
    return [px - ox, py - oyN];
  };
  return {
    viewBox,
    aspect,
    tiles,
    shapePath: shapePath(geometry, project),
    attribution,
    ...(opts?.point && { marker: projectMarker(opts.point, project) }),
    ...(opts?.referencePoint && { referenceMarker: projectMarker(opts.referencePoint, project) }),
  };
}
