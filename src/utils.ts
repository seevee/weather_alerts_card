import DOMPurify from 'dompurify';
import { WeatherAlert, WeatherAlertsCardConfig, AlertProgress, AlertProvider, ContrastMode, HomeAssistant, TimelineHorizon, TIMELINE_HORIZON_HOURS } from './types';
import { t } from './localize';
import { NWS_EVENT_COLORS } from './nws-colors';

const ALERT_HTML_TAGS = ['a', 'b', 'br', 'em', 'i', 'li', 'ol', 'p', 'strong', 'ul'];

// Enforce safe link attributes after sanitization
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  }
});

export function sanitizeAlertHtml(text: string): string {
  if (!text) return '';
  return DOMPurify.sanitize(text, {
    ALLOWED_TAGS: ALERT_HTML_TAGS,
    ALLOWED_ATTR: ['href'],
  });
}

const WEATHER_ICONS: [readonly string[], string][] = [
  // Severe — specific phrases first
  [['tornado'], 'mdi:weather-tornado'],
  [['tsunami'], 'mdi:tsunami'],
  [['hurricane', 'tropical', 'typhoon', 'cyclone'], 'mdi:weather-hurricane'],
  [['thunderstorm', 'gewitter'], 'mdi:weather-lightning'],
  [['hail', 'hagel'], 'mdi:weather-hail'],
  // Flooding & rain
  [['flood', 'hydrologic', 'storm surge', 'hochwasser'], 'mdi:home-flood'],
  [['rain', 'shower', 'precipitation', 'starkregen', 'dauerregen'], 'mdi:weather-pouring'],
  // Winter weather
  [['snow', 'blizzard', 'winter', 'schnee', 'schneesturm'], 'mdi:weather-snowy-heavy'],
  [['sleet'], 'mdi:weather-snowy-rainy'],
  [['ice', 'freeze', 'frost', 'slippery', 'glätte', 'glatteis'], 'mdi:snowflake'],
  [['thaw'], 'mdi:snowflake-melt'],
  [['cold', 'chill', 'low temperature', 'kälte'], 'mdi:thermometer-low'],
  // Geologic
  [['landslide', 'avalanche', 'lawine'], 'mdi:landslide'],
  [['earthquake'], 'mdi:pulse'],
  [['volcano', 'ashfall', 'vog'], 'mdi:volcano'],
  // Airborne hazards
  [['dust', 'sand'], 'mdi:weather-dust'],
  [['smoke'], 'mdi:smoke'],
  [['air quality', 'air stagnation'], 'mdi:air-filter'],
  // Fire & heat
  [['fire', 'red flag', 'waldbrand'], 'mdi:fire'],
  [['heat', 'high temperature', 'hitze'], 'mdi:weather-sunny-alert'],
  [['drought', 'trockenheit'], 'mdi:water-off'],
  [['fog', 'nebel'], 'mdi:weather-fog'],
  // Wind — "cold"/"chill"/"kälte" must precede "wind" so "Wind Chill" gets thermometer
  [['sheep', 'grazier'], 'mdi:weather-windy-variant'],
  [['gale', 'squall'], 'mdi:weather-windy'],
  [['wind', 'sturm', 'orkan', 'böen'], 'mdi:weather-windy'],
  // Marine & coastal
  [['small craft'], 'mdi:sail-boat'],
  [['rip current'], 'mdi:wave'],
  [['surf', 'marine', 'coastal', 'seas'], 'mdi:waves'],
];

export function getWeatherIcon(event: string): string {
  // Normalize separators to spaces so MeteoAlarm awareness_type labels —
  // which arrive hyphenated/slashed (e.g. "high-temperature", "snow/ice") —
  // match our space-separated keywords.
  const e = event.toLowerCase().replace(/[-/]/g, ' ');
  for (const [patterns, icon] of WEATHER_ICONS) {
    if (patterns.some(p => e.includes(p))) return icon;
  }
  return 'mdi:alert-circle-outline';
}

const CERTAINTY_ICONS: [readonly string[], string][] = [
  [['likely'], 'mdi:check-decagram'],
  [['observed'], 'mdi:eye-check'],
  [['possible', 'unlikely'], 'mdi:help-circle-outline'],
];

export function getCertaintyIcon(certainty: string): string {
  const c = certainty.toLowerCase();
  for (const [patterns, icon] of CERTAINTY_ICONS) {
    if (patterns.some(p => c.includes(p))) return icon;
  }
  return 'mdi:bullseye-arrow';
}

// Broad substring-match fallbacks for NWS event names not present in
// NWS_EVENT_COLORS (the help-map-sourced lookup in ./nws-colors.ts).
// Priority-ordered: more specific phrases before broad fallbacks.
// Used only when the full event name doesn't match a help-map entry.
const NWS_COLOR_FALLBACKS: [readonly string[], string][] = [
  [['tornado'],                                '#FF0000'],
  [['hurricane', 'typhoon', 'tropical storm'], '#DC143C'],
  [['flood'],                                  '#228B22'],
  [['blizzard', 'ice storm'],                  '#FF4500'],
  [['snow', 'winter'],                         '#1E90FF'],
  [['freeze', 'frost', 'ice'],                 '#6495ED'],
  [['wind'],                                   '#D2B48C'],
  [['heat'],                                   '#FF7F50'],
  [['fire', 'red flag'],                       '#FF4500'],
  [['fog'],                                    '#708090'],
  [['tsunami'],                                '#FD6347'],
];

// Reference HA card backgrounds used for computing contrast ratios.
// Matches scripts/generate-nws-colors.mjs — the generated table in
// src/nws-colors.ts stores crLight/crDark computed against these values.
const LIGHT_BG = '#ffffff';
const DARK_BG = '#1c1c1e';

// Contrast mode thresholds. Each mode defines a text tier (drives --wac-fg
// for icon/label/countdown, where font weight backstops legibility) and a
// stricter progress tier (drives --wac-progress-fg for the progress-bar
// fill, which has no weight and only needs help when the tint is nearly
// invisible against the card, e.g. yellow Tornado Watch vs white).
// 'subtle' is the default; 'strict' biases toward WCAG AA for users who
// want stronger guarantees; 'off' disables the whole system.
export const CONTRAST_MODE_THRESHOLDS: Record<Exclude<ContrastMode, 'off'>, { text: number; progress: number }> = {
  subtle: { text: 2.0, progress: 1.3 },
  strict: { text: 3.0, progress: 2.0 },
};

export const DEFAULT_CONTRAST_MODE: ContrastMode = 'subtle';

export function resolveContrastMode(v: ContrastMode | undefined): ContrastMode {
  return v ?? DEFAULT_CONTRAST_MODE;
}

function relativeLuminance(hex: string): number {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16) / 255;
  const g = parseInt(h.slice(2, 4), 16) / 255;
  const b = parseInt(h.slice(4, 6), 16) / 255;
  const lin = (c: number) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(hexA: string, hexB: string): number {
  const la = relativeLuminance(hexA);
  const lb = relativeLuminance(hexB);
  const light = Math.max(la, lb);
  const dark = Math.min(la, lb);
  return (light + 0.05) / (dark + 0.05);
}

interface BoostTags {
  boostLight: boolean;
  boostDark: boolean;
  progressBoostLight: boolean;
  progressBoostDark: boolean;
}

const NO_BOOST: BoostTags = {
  boostLight: false,
  boostDark: false,
  progressBoostLight: false,
  progressBoostDark: false,
};

function tagsFromCrs(crLight: number, crDark: number, mode: ContrastMode): BoostTags {
  if (mode === 'off') return NO_BOOST;
  const { text, progress } = CONTRAST_MODE_THRESHOLDS[mode];
  return {
    boostLight: crLight < text,
    boostDark: crDark < text,
    progressBoostLight: crLight < progress,
    progressBoostDark: crDark < progress,
  };
}

function hexToRgbString(hex: string): string {
  const h = hex.replace('#', '');
  return `${parseInt(h.slice(0, 2), 16)}, ${parseInt(h.slice(2, 4), 16)}, ${parseInt(h.slice(4, 6), 16)}`;
}

// Saturated color pills read cleanest when the label inherits the card
// background color ("knockout" effect) rather than whichever pure black/white
// happens to win the WCAG luminance match. The only case where that falls
// apart is when the badge hex and card bg are nearly the same luminance
// (e.g. yellow on white, dark red on dark), which would collapse the text
// into the background. This threshold of 1.9 keeps tan (~1.97:1 vs white)
// and dark red (~1.7:1 vs dark card) on the "use card-bg" side while
// yanking yellow / near-monochrome cases back to the opposite color.
const BADGE_CARDBG_THRESHOLD = 1.9;

function pickBadgeText(bgHex: string, cardBg: string, opposite: string): string {
  return contrastRatio(bgHex, cardBg) >= BADGE_CARDBG_THRESHOLD ? cardBg : opposite;
}

function getBadgeTextColors(hex: string): { light: string; dark: string } {
  return {
    light: pickBadgeText(hex, LIGHT_BG, '#1a1a1a'),
    dark: pickBadgeText(hex, DARK_BG, '#f5f5f5'),
  };
}

export interface EventColor {
  color: string;
  rgb: string;
  textColorLight: string;
  textColorDark: string;
  boostLight: boolean;
  boostDark: boolean;
  progressBoostLight: boolean;
  progressBoostDark: boolean;
}

function buildEventColor(hex: string, rgb: string, crLight: number, crDark: number, mode: ContrastMode): EventColor {
  const badge = getBadgeTextColors(hex);
  return {
    color: hex,
    rgb,
    textColorLight: badge.light,
    textColorDark: badge.dark,
    ...tagsFromCrs(crLight, crDark, mode),
  };
}

export function getNwsEventColor(event: string, mode: ContrastMode = DEFAULT_CONTRAST_MODE): EventColor | undefined {
  const e = event.toLowerCase();
  const direct = NWS_EVENT_COLORS[e];
  if (direct) {
    return buildEventColor(direct.hex, direct.rgb, direct.crLight, direct.crDark, mode);
  }
  for (const [patterns, hex] of NWS_COLOR_FALLBACKS) {
    if (patterns.some(p => e.includes(p))) {
      return buildEventColor(
        hex,
        hexToRgbString(hex),
        contrastRatio(hex, LIGHT_BG),
        contrastRatio(hex, DARK_BG),
        mode,
      );
    }
  }
  // Not an NWS-shaped event (a DWD or INMET alert on an NWS-themed card):
  // no color, so the card paints it by severity tier instead of a flat grey.
  return undefined;
}

// MeteoAlarm official awareness level colors
const METEOALARM_SEVERITY_COLORS = {
  extreme: '#D8001E',   // Red
  severe:  '#FF9900',   // Orange
  moderate: '#FFC800',  // Yellow
  minor:   '#88C840',   // Green
} as const satisfies Record<string, string>;

// The same palette keyed by the color token EUMETNET members publish in
// `awareness_level` ("2; yellow; Moderate"). The token is the contract; the
// numeric prefix and trailing label vary by member.
const METEOALARM_TOKEN_COLORS: Record<string, string> = {
  red:    METEOALARM_SEVERITY_COLORS.extreme,
  orange: METEOALARM_SEVERITY_COLORS.severe,
  yellow: METEOALARM_SEVERITY_COLORS.moderate,
  green:  METEOALARM_SEVERITY_COLORS.minor,
};

// Resolves a MeteoAlarm `awareness_level` string to the issuer's hex for
// `WeatherAlert.colorHint`, or undefined when the token is missing or not one
// of the four awareness colors. Shared by the native MeteoAlarm adapter and
// the CAP adapter (cap_alerts surfaces the raw CAP parameter map).
/**
 * The awareness color for a bare token (`yellow`, `orange`, `red`, `green`),
 * for issuers that use the Meteoalerta / MeteoAlarm ladder without the
 * `"2; yellow; Moderate"` string (MeteoGal).
 */
export function meteoalarmTokenColorHex(token: unknown): string | undefined {
  return typeof token === 'string' ? METEOALARM_TOKEN_COLORS[token.trim().toLowerCase()] : undefined;
}

export function meteoalarmAwarenessColorHex(awarenessLevel: unknown): string | undefined {
  if (typeof awarenessLevel !== 'string') return undefined;
  const parts = awarenessLevel.split(';');
  if (parts.length < 2) return undefined;
  return METEOALARM_TOKEN_COLORS[(parts[1] ?? '').trim().toLowerCase()];
}

export function getMeteoAlarmColor(severity: string, mode: ContrastMode = DEFAULT_CONTRAST_MODE): EventColor {
  const hex = (METEOALARM_SEVERITY_COLORS as Record<string, string | undefined>)[severity] ?? '#808080';
  return buildEventColor(
    hex,
    hexToRgbString(hex),
    contrastRatio(hex, LIGHT_BG),
    contrastRatio(hex, DARK_BG),
    mode,
  );
}

// ECCC public-alert palette (matches the `--alert-*-bg` palette on
// weather.gc.ca, defined in `/204/css/base.css`), keyed by the `color` tag the
// environment_canada integration publishes. Exported for the ECCC adapter,
// which resolves that tag into a `colorHint` hex.
export const ECCC_COLOR_PALETTE = {
  red:    '#D10000',
  orange: '#FF9500',
  yellow: '#FFFF00',
  grey:   '#656565',
} as const satisfies Record<string, string>;

// The same palette as a severity ladder: `colorTheme: 'eccc'` paints every
// alert by tier from this table, and the ECCC adapter uses it when an alert
// arrives without a `color` tag so an ECCC card never mixes palettes.
const ECCC_SEVERITY_COLORS: Record<string, string> = {
  extreme:  ECCC_COLOR_PALETTE.red,
  severe:   ECCC_COLOR_PALETTE.orange,
  moderate: ECCC_COLOR_PALETTE.yellow,
  minor:    ECCC_COLOR_PALETTE.grey,
  unknown:  ECCC_COLOR_PALETTE.grey,
};

export function ecccTierHex(severity: string): string {
  return ECCC_SEVERITY_COLORS[severity] ?? ECCC_COLOR_PALETTE.grey;
}

export function getEcccColor(severity: string, mode: ContrastMode = DEFAULT_CONTRAST_MODE): EventColor {
  const hex = ecccTierHex(severity);
  return buildEventColor(
    hex,
    hexToRgbString(hex),
    contrastRatio(hex, LIGHT_BG),
    contrastRatio(hex, DARK_BG),
    mode,
  );
}

// `providerColors: true` — the issuer's own published color, when the
// adapter supplied one as a `#rrggbb` hex in `colorHint`. Each adapter resolves
// its issuer's palette itself (ECCC's colour names, MeteoAlarm's awareness
// token, INMET's literal hex), so this only has to validate a hex and run it
// through the same contrast machinery as the NWS and MeteoAlarm palettes.
// Returns undefined when the alert carries no usable hint; the card then paints
// the alert from whichever ladder `colorTheme` selects.
const HEX_COLOR = /^#[0-9a-f]{6}$/;

export function getProviderColor(alert: WeatherAlert, mode: ContrastMode = DEFAULT_CONTRAST_MODE): EventColor | undefined {
  const hint = alert.colorHint?.trim().toLowerCase();
  if (!hint || !HEX_COLOR.test(hint)) return undefined;
  return buildEventColor(
    hint,
    hexToRgbString(hint),
    contrastRatio(hint, LIGHT_BG),
    contrastRatio(hint, DARK_BG),
    mode,
  );
}

// Whether per-alert issuer colors apply. `colorTheme: 'eccc'` predates the
// `providerColors` key and always meant "ECCC's ladder, and each ECCC alert in
// the color ECCC published for it", so under that ladder the override defaults
// on; an explicit `providerColors: false` still wins. Every other ladder
// defaults it off.
export function providerColorsEnabled(config: Pick<WeatherAlertsCardConfig, 'colorTheme' | 'providerColors'>): boolean {
  return config.providerColors ?? config.colorTheme === 'eccc';
}

// The editor's view of a config: the rule above made explicit, so the toggle
// reads on for an `eccc` card and the first write carries the key forward.
export function normalizeColorConfig(config: WeatherAlertsCardConfig): WeatherAlertsCardConfig {
  if (config.providerColors !== undefined || config.colorTheme !== 'eccc') return config;
  return { ...config, providerColors: true };
}

/** `v` when it is an http(s) URL, else ''. A provider string reaches an
 *  `href`, and anything else there (`javascript:`, `data:`) would run or
 *  load on tap, so every link the card renders goes through this. */
export function httpUrl(v: string): string {
  return v.startsWith('http://') || v.startsWith('https://') ? v : '';
}

export function parseTimestamp(raw: string | undefined | null): number {
  if (!raw || raw === 'None' || raw.trim() === '') return 0;
  const d = new Date(raw.trim());
  return isNaN(d.getTime()) ? 0 : d.getTime() / 1000;
}

/**
 * When an alert ends, for a feed that gives two times: the hazard's forecast
 * end and the moment the bulletin itself lapses. Pass 0 for one it lacks.
 * Written for ECCC's GeoMet feed (the built-in `environment_canada` route),
 * where the open-end rule below is known to hold; do not reach for it on a
 * feed whose lapses have not been looked at.
 *
 * The later one wins. The hazard end is a forecast and agencies keep a
 * bulletin up past it (ECCC: a blizzard warning ending 11:00Z, published until
 * 13:05Z), so the earlier one shows a live warning as expired.
 *
 * A bulletin can also lapse before the hazard it announces begins (ECCC: a
 * statement lapsing 13:30Z for snow from 18:00Z). With no hazard end beside
 * it, that lapse is not an end: the result is 0, open-ended, and the feed
 * clears the alert. A lapse at or before `sentTs` is left alone. That is a
 * message issued already dead (ECCC's `transitioned_out` documents), which
 * must stay expired.
 */
export function alertEndTs(sentTs: number, onsetTs: number, hazardEndTs: number, lapseTs: number): number {
  const last = Math.max(hazardEndTs, lapseTs);
  return last > sentTs && last <= onsetTs ? 0 : last;
}

// Great-circle distance in km on a sphere (R = 6371). Lon-first parameter order
// so a `point` tuple destructures straight into it. Spherical, not WGS84: the
// error is under ~0.5%, immaterial for a user-set "within N km" threshold.
export function haversineKm(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

// Shared constructor for `WeatherAlert.point`. Takes coordinate *values*, not
// attribute names, so any provider can reuse it, and returns lon-first to match
// the bbox convention. Malformed or out-of-range coords degrade to "no point"
// (⇒ the alert is never distance-filtered) rather than a garbage distance.
export function extractPoint(lat: unknown, lon: unknown): [number, number] | undefined {
  if (typeof lat !== 'number' || typeof lon !== 'number') return undefined;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return undefined;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return undefined;
  return [lon, lat];
}

// The card's reference point — the origin the maxDistanceKm filter measures
// from, the detail panel's distance row, and (opt-in) the my-location marker on
// the geometry mini-map. `entityId` names a device_tracker / person / zone whose
// `latitude`/`longitude` attributes override HA's configured home. An entity
// that is missing, or momentarily without coordinates (a router-based tracker,
// a phone with GPS off), FALLS BACK to hass.config rather than resolving to
// nothing: a safety filter must not silently switch itself off because a
// tracker blinked. Lon-first, matching `point` / `bbox`. Pure.
export function resolveReferencePoint(
  hass: HomeAssistant | undefined,
  entityId?: string,
): [number, number] | undefined {
  if (!hass) return undefined;
  if (entityId) {
    const attrs = hass.states?.[entityId]?.attributes;
    const fromEntity = extractPoint(attrs?.['latitude'], attrs?.['longitude']);
    if (fromEntity) return fromEntity;
  }
  return extractPoint(hass.config?.latitude, hass.config?.longitude);
}

export type LengthUnit = 'km' | 'mi';

const KM_PER_MILE = 1.609344; // exact, by definition

// Config is always canonical km; only the editor widget converts. Rounding is
// asymmetric on purpose: the km path is an identity so merely opening the editor
// can never rewrite a hand-authored YAML value, while the miles path — which has
// to convert anyway — rounds to keep a mi→km→mi round trip from drifting.
export function kmToDisplay(km: number, unit: LengthUnit): number {
  if (unit !== 'mi') return km;
  return Math.round((km / KM_PER_MILE) * 100) / 100;
}

export function displayToKm(value: number, unit: LengthUnit): number {
  if (unit !== 'mi') return value;
  return Math.round(value * KM_PER_MILE * 1000) / 1000;
}

// Resolves HA's `config.unit_system.length` to a LengthUnit. Anything but an
// explicit 'mi' (including undefined and unrecognised values) is km, so the card
// and the editor only switch to miles on a core that reports US customary.
export function toLengthUnit(raw: unknown): LengthUnit {
  return raw === 'mi' ? 'mi' : 'km';
}

// Human-readable distance for the detail panel: one decimal under 10, a whole
// number from 10 up ("7.5 mi", "12 km", "713 km"). The unit symbol is not
// translated — km is SI everywhere, and mi only appears on a US-customary
// install. Intl handles the decimal separator ("7,5 km" for de).
export function formatDistance(km: number, unit: LengthUnit, lang: string): string {
  const value = kmToDisplay(km, unit);
  const digits = value < 10 ? 1 : 0;
  let text: string;
  try {
    text = cachedNumberFormat(lang, { minimumFractionDigits: 0, maximumFractionDigits: digits }).format(value);
  } catch {
    text = value.toFixed(digits);
  }
  return `${text} ${unit}`;
}

// `nowTs` lets one update share a single clock read across every alert, so a
// render never shows two rows judged at different instants.
export function computeAlertProgress(alert: WeatherAlert, nowTs: number = Date.now() / 1000): AlertProgress {

  const sentTs = alert.sentTs;
  const onsetTsDefault = sentTs > 0 ? sentTs : nowTs;
  let onsetTs = alert.onsetTs;
  if (onsetTs === 0) onsetTs = onsetTsDefault;

  const endsTsDefault = onsetTs + 3600;
  let endsTs = alert.endsTs;
  if (endsTs === 0) endsTs = endsTsDefault;

  const hasEndTime = alert.endsTs > 0;
  const isActive = nowTs >= onsetTs;
  const isExpired = hasEndTime && nowTs >= endsTs;

  let lowTs: number, highTs: number, progressTs: number, phaseText: string;
  if (isExpired) {
    lowTs = onsetTs;
    highTs = endsTs;
    progressTs = endsTs;
    phaseText = 'Expired';
  } else if (isActive) {
    lowTs = onsetTs;
    highTs = endsTs;
    progressTs = nowTs;
    phaseText = 'Active';
  } else {
    lowTs = nowTs;
    highTs = endsTs;
    progressTs = onsetTs;
    phaseText = 'Preparation';
  }

  const rawDuration = highTs - lowTs;
  const safeDuration = rawDuration > 0 ? rawDuration : 1;
  const elapsedSec = progressTs - lowTs;
  const rawPct = (elapsedSec / safeDuration) * 100;
  const progressPct = Math.max(0, Math.min(100, Math.round(rawPct * 10) / 10));

  const remainingHours = Math.round(((endsTs - nowTs) / 3600) * 10) / 10;
  const onsetHours = Math.round(((onsetTs - nowTs) / 3600) * 10) / 10;
  const onsetMinutes = Math.round((onsetTs - nowTs) / 60);

  return {
    isActive,
    isExpired,
    phaseText,
    progressPct,
    remainingHours,
    onsetHours,
    onsetMinutes,
    onsetTs,
    endsTs,
    sentTs,
    nowTs,
    hasEndTime,
  };
}

// Building an Intl formatter is the expensive part of formatting: ICU loads
// locale data and resolves a pattern each time, and every toLocale*String()
// call builds one and throws it away. A push re-renders every alert, and each
// row formats several timestamps, so the card rebuilt dozens per push: reusing
// them took a five-alert push's formatting from ~7 ms to ~0.35 ms (en and de,
// fast x86, unthrottled). A formatter is immutable and its output depends only
// on the locale and options, so one per (locale, options) is reused for the
// page's life. The set is small (a handful of option shapes per locale and
// zone); the size check is a backstop, not an eviction policy.
const FORMATTER_CACHE_MAX = 128;
const dateTimeFormats = new Map<string, Intl.DateTimeFormat>();
const numberFormats = new Map<string, Intl.NumberFormat>();

function cached<F>(cache: Map<string, F>, locale: string | undefined, opts: object, make: () => F): F {
  // Option objects are built in a fixed key order at each call site, so the
  // JSON is a stable key; undefined values drop out, as they do for Intl.
  const key = `${locale ?? ''}\u0000${JSON.stringify(opts)}`;
  let f = cache.get(key);
  if (f === undefined) {
    f = make();  // throws on a bad zone or locale, exactly as the uncached call did
    if (cache.size >= FORMATTER_CACHE_MAX) cache.clear();
    cache.set(key, f);
  }
  return f;
}

export function cachedDateTimeFormat(locale: string | undefined, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  return cached(dateTimeFormats, locale, opts, () => new Intl.DateTimeFormat(locale, opts));
}

export function cachedNumberFormat(locale: string | undefined, opts: Intl.NumberFormatOptions): Intl.NumberFormat {
  return cached(numberFormats, locale, opts, () => new Intl.NumberFormat(locale, opts));
}

interface HaLocale {
  language: string;
  time_format: 'language' | '12' | '24';
  date_format?: 'language' | 'DMY' | 'MDY' | 'YMD';
  timeZone?: string | undefined;  // IANA tz name, e.g. "America/Denver"
}

function timeFormatOptions(locale?: HaLocale): { locale: string | undefined; hour12?: boolean } {
  if (!locale) return { locale: undefined };
  const lang = locale.language;
  if (locale.time_format === '12') return { locale: lang, hour12: true };
  if (locale.time_format === '24') return { locale: lang, hour12: false };
  return { locale: lang };
}

function isSameDay(d1: Date, d2: Date, timeZone?: string): boolean {
  // en-CA gives YYYY-MM-DD, reliable for equality without string parsing
  const fmt = cachedDateTimeFormat('en-CA', {
    year: 'numeric', month: '2-digit', day: '2-digit',
    timeZone,
  });
  return fmt.format(d1) === fmt.format(d2);
}

function getTzAbbr(d: Date, locale?: HaLocale): string {
  if (!locale?.timeZone) return '';
  const parts = cachedDateTimeFormat(locale.language, {
    timeZoneName: 'short',
    timeZone: locale.timeZone,
  }).formatToParts(d);
  return parts.find(p => p.type === 'timeZoneName')?.value ?? '';
}

function formatDate(d: Date, locale?: HaLocale): string {
  const lang = locale?.language;
  const fmt = locale?.date_format;
  const tz = locale?.timeZone;

  // toLocaleDateString(lang, { timeZone }) is this formatter with the date
  // defaults (numeric year, month, day) filled in, which a DateTimeFormat given
  // no date or time fields applies too.
  if (!fmt || fmt === 'language') {
    return cachedDateTimeFormat(lang, { timeZone: tz }).format(d);
  }

  const parts = cachedDateTimeFormat(lang, {
    day: 'numeric', month: 'numeric', year: 'numeric',
    timeZone: tz,
  }).formatToParts(d);

  const day = parts.find(p => p.type === 'day')?.value ?? '';
  const month = parts.find(p => p.type === 'month')?.value ?? '';
  const year = parts.find(p => p.type === 'year')?.value ?? '';

  switch (fmt) {
    case 'DMY': return `${day}/${month}/${year}`;
    case 'MDY': return `${month}/${day}/${year}`;
    case 'YMD': return `${year}/${month}/${day}`;
    default: return cachedDateTimeFormat(lang, { timeZone: tz }).format(d);
  }
}

/** A clock time with minutes. The hour has no leading zero on a 12-hour
 *  clock ("2:00 PM", as Home Assistant writes it) and two digits on a 24-hour
 *  one: 'numeric' there prints "8:05" in every locale but English. With
 *  time_format 'language' the locale decides which clock it is, so Intl is
 *  asked. */
function formatTime(d: Date, locale: HaLocale | undefined): string {
  const fmt = timeFormatOptions(locale);
  const hour12 = fmt.hour12 ?? cachedDateTimeFormat(fmt.locale, { hour: 'numeric' }).resolvedOptions().hour12;
  const opts: Intl.DateTimeFormatOptions = { hour: hour12 ? 'numeric' : '2-digit', minute: '2-digit', timeZone: locale?.timeZone };
  if (fmt.hour12 !== undefined) opts.hour12 = fmt.hour12;
  return cachedDateTimeFormat(fmt.locale, opts).format(d);
}

/** A progress timestamp as the pieces it may wrap between: the clock time,
 *  the zone abbreviation, and the date in brackets when it is not today. `tz`
 *  and `date` are empty when absent; with no timestamp `time` is the "N/A"
 *  text and the rest is empty. */
export interface ProgressTimestampParts { time: string; tz: string; date: string }

export function progressTimestampParts(ts: number, locale?: HaLocale, lang = 'en', nowTs?: number): ProgressTimestampParts {
  if (ts <= 0) return { time: t('progress.na', lang), tz: '', date: '' };
  const d = new Date(ts * 1000);
  const now = nowTs !== undefined ? new Date(nowTs * 1000) : new Date();
  return {
    time: formatTime(d, locale),
    tz: getTzAbbr(d, locale),
    date: isSameDay(d, now, locale?.timeZone) ? '' : `(${formatDate(d, locale)})`,
  };
}

export function formatProgressTimestamp(ts: number, locale?: HaLocale, lang = 'en', nowTs?: number): string {
  const { time, tz, date } = progressTimestampParts(ts, locale, lang, nowTs);
  return [time, tz, date].filter(Boolean).join(' ');
}

export function formatLocalTimestamp(ts: number, locale?: HaLocale, lang = 'en'): string {
  if (ts <= 100) return t('progress.na', lang);
  const d = new Date(ts * 1000);
  const tzAbbr = getTzAbbr(d, locale);
  const time = formatTime(d, locale);
  const timeStr = tzAbbr ? `${time} ${tzAbbr}` : time;
  return `${formatDate(d, locale)}, ${timeStr}`;
}

export function formatRelativeTime(ts: number, nowTs: number = Date.now() / 1000, lang = 'en'): string {
  const diff = ts - nowTs;
  const abs = Math.abs(diff);
  const past = diff < 0;

  if (abs < 60) return past ? t('time.just_now', lang) : t('time.in_less_than_1m', lang);
  if (abs < 3600) {
    const m = Math.floor(abs / 60);
    return past ? t('time.minutes_ago', lang, { m }) : t('time.in_minutes', lang, { m });
  }
  if (abs < 86400) {
    const h = Math.floor(abs / 3600);
    const m = Math.floor((abs % 3600) / 60);
    const dur = m > 0 ? `${h}h ${m}m` : `${h}h`;
    return past ? t('time.hours_ago', lang, { dur }) : t('time.in_hours', lang, { dur });
  }
  const d = Math.floor(abs / 86400);
  return past ? t('time.days_ago', lang, { d }) : t('time.in_days', lang, { d });
}

export function formatDuration(ts: number, nowTs: number = Date.now() / 1000): string {
  const abs = Math.abs(ts - nowTs);
  if (abs < 60) return '<1m';
  if (abs < 3600) {
    const m = Math.floor(abs / 60);
    return `${m}m`;
  }
  if (abs < 86400) {
    const h = Math.floor(abs / 3600);
    const m = Math.floor((abs % 3600) / 60);
    return m > 0 ? `${h}h ${m}m` : `${h}h`;
  }
  const d = Math.floor(abs / 86400);
  const h = Math.floor((abs % 86400) / 3600);
  return h > 0 ? `${d}d ${h}h` : `${d}d`;
}

/**
 * Extract a meaningful headline for display. Returns empty string if the
 * headline doesn't add useful context beyond the event name.
 *
 * @param smart - When true (default), filters out redundant headlines:
 *   - headline starts with event name (NWS boilerplate like "FLOOD WARNING REMAINS IN EFFECT...")
 *   - event name starts with headline (BoM reverse redundancy like headline="Flood Warning",
 *     event="Flood Warning for Bokhara River")
 *   When false, returns all non-empty headlines verbatim.
 */
export function getDisplayHeadline(alert: WeatherAlert, smart = true): string {
  const raw = (alert.headline || '').trim();
  if (!raw) return '';
  if (!smart) return raw;

  const hLower = raw.toLowerCase().replace(/[.\s]+$/, '');
  const eLower = alert.event.toLowerCase();

  // headline starts with event name → NWS boilerplate (timing/status suffix)
  if (hLower.startsWith(eLower)) return '';
  // event starts with headline → reverse redundancy (BoM: less-specific headline)
  if (eLower.startsWith(hLower)) return '';

  return raw;
}

/**
 * Strip hard line wraps (69-char teletype breaks) from NWS-style alert text
 * while preserving paragraph breaks (double newlines) and structured content
 * (bullet lists with · • - markers, section headers ending with ':').
 *
 * NWS uses '* HEADING...' as section bullets with continuation lines — these
 * are joined. Short-form bullets (· • -) used by DWD/others are kept separate.
 */
export function reflowAlertText(text: string): string {
  if (!text) return '';
  // Short bullet: line starts with optional whitespace then · • or - (not * which NWS uses for headings)
  const shortBullet = /^\s*[·•-]\s/;
  // NWS period forecast: line starts with .UPPERCASE (e.g. ".TONIGHT...NW wind 25 kt.")
  const nwsPeriod = /^\.[A-Z]/;
  return text
    .split(/\n{2,}/)
    .map(para => {
      const lines = para.split('\n');
      const merged: string[] = [];
      for (const line of lines) {
        if (merged.length === 0) {
          merged.push(line.trimStart());
        } else if (shortBullet.test(line) || nwsPeriod.test(line.trimStart()) || (merged[merged.length - 1]?.trimEnd().endsWith(':') ?? false)) {
          // Current line is a bullet item or NWS period forecast, or previous line is a header — keep separate
          merged.push(line);
        } else {
          // Join with previous line (strip hard wrap)
          merged[merged.length - 1] += ' ' + line.trimStart();
        }
      }
      return merged.map(l => l.replace(/ {2,}/g, ' ')).map(l => l.trimEnd()).filter(Boolean).join('\n');
    })
    .filter(Boolean)
    .join('\n\n');
}

// Longest area list the detail panel prints in full. Beyond it the row
// collapses to the first name and a count behind a toggle (#322): an ECCC
// Prairie watch names 100+ rural municipalities (~5.6 KB), which made the card
// ~6000 px tall and pushed the mini-map below the fold. Four names fill one
// desktop line of the full-width row, so the collapse only ever hides a list
// that would wrap.
export const AREA_LIST_MAX = 4;

export interface AreaDescSummary {
  first: string;     // the first name, or the whole text when it does not collapse
  more: number;      // names hidden behind the toggle; 0 means render in full
}

/**
 * Split an areaDesc into its names and decide whether it collapses.
 *
 * cap_alerts joins the `<area>` blocks of one alert with ', '
 * (providers/cap.py), while NWS lists counties inside one block with '; '
 * ("Pinellas, FL; Hillsborough, FL") and the card's own dedup merge joins
 * with '; ' too. Semicolons win when present so a county keeps its state;
 * commas are the fallback. Prose (an AU bushfire advice: "people in Malaburra,
 * Wulununjur and Jinyaadi Communities") splits into too few pieces to collapse,
 * which is the guard against a sentence reading as a list.
 *
 * A trailing '…' is cap_alerts cutting an over-budget list at a name boundary
 * (payload.py): it stays on the last name and is never counted or stripped.
 */
export function summarizeAreaDesc(text: string): AreaDescSummary {
  const trimmed = text.trim();
  const separator = trimmed.includes(';') ? /;\s*/ : /,\s*/;
  const parts = trimmed.split(separator).map(p => p.trim()).filter(Boolean);
  if (parts.length <= AREA_LIST_MAX) return { first: trimmed, more: 0 };
  return { first: parts[0] ?? trimmed, more: parts.length - 1 };
}

export function normalizeSeverity(severity: string | undefined): string {
  const s = (severity || '').toLowerCase().replace(/\s/g, '');
  if (['extreme', 'severe', 'moderate', 'minor'].includes(s)) return s;
  return 'unknown';
}

export const SEVERITY_RANK: Record<string, number> = {
  extreme: 0, severe: 1, moderate: 2, minor: 3, unknown: 4,
};

const bySeverityThenOnset = (a: WeatherAlert, b: WeatherAlert): number => {
  const diff = (SEVERITY_RANK[a.severity] ?? 4)
             - (SEVERITY_RANK[b.severity] ?? 4);
  if (diff !== 0) return diff;
  return (a.onsetTs || Infinity) - (b.onsetTs || Infinity);
};

const byOnsetThenSeverity = (a: WeatherAlert, b: WeatherAlert): number => {
  // Two alerts without an onset might cause `Infinity - Infinity = NaN`, so the
  // comparison between potential Infinities must happen before their difference
  // is computed.
  const aOnset = a.onsetTs || Infinity;
  const bOnset = b.onsetTs || Infinity;
  if (aOnset !== bOnset) return aOnset - bOnset;
  return (SEVERITY_RANK[a.severity] ?? 4) - (SEVERITY_RANK[b.severity] ?? 4);
};

/**
 * Order alerts for display. `ref` is the card's resolved reference point
 * (lon-first, from `resolveReferencePoint`) and only `distance` reads it.
 *
 * `distance` lists incidents nearest the reference point first. An alert with
 * no `point` (an area warning) already covers the reference point, so it is
 * closer than any incident with a number on it and sorts ahead of all of
 * them (#305). Ties, which is every pair of area warnings, fall back to
 * severity then onset, the same rule `severity` uses. With no reference
 * point there is no distance to sort on, and the list keeps its default
 * order rather than comparing NaN.
 */
export function sortAlerts(
  alerts: WeatherAlert[],
  order: string,
  ref?: [number, number],
): WeatherAlert[] {
  if (order === 'onset') {
    return [...alerts].sort(byOnsetThenSeverity);
  }
  if (order === 'severity') {
    return [...alerts].sort(bySeverityThenOnset);
  }
  if (order === 'distance' && ref) {
    const km = new Map(alerts.map(a => [
      a, a.point ? haversineKm(a.point[0], a.point[1], ref[0], ref[1]) : -1,
    ]));
    return [...alerts].sort((a, b) => {
      const diff = (km.get(a) ?? -1) - (km.get(b) ?? -1);
      if (diff !== 0) return diff;
      return bySeverityThenOnset(a, b);
    });
  }
  return alerts;
}

export function alertMatchesZones(alert: WeatherAlert, zones: Set<string>): boolean {
  return alert.zones.some(z => zones.has(z.toUpperCase()));
}

/** True when the alert has something the mini-map can draw. */
function carriesGeometry(alert: WeatherAlert): boolean {
  return !!(alert.bbox || alert.geometryRef || alert.point);
}

/**
 * The surviving copy of a cross-provider duplicate, with the fields it lacks
 * taken from the dropped copies: zone and event codes, certainty, urgency,
 * instructions, link and geometry. Only an empty field is filled. Where both
 * copies have a value they may disagree, and the survivor was chosen as the
 * one to believe, so title, text, severity, area, onset and end are never
 * touched. Geometry moves as a set from one copy, never a bbox from one and a
 * point from another.
 *
 * The issued time is left alone too, empty or not: it is part of the
 * dismissal signature, and a DWD row taking NINA's would resurface a
 * dismissed warning whenever the relay arrived, left or was re-sent.
 *
 * The zone and event-code filters run after dedup, so this also keeps a
 * `zones` card from hiding an alert because the copy it kept had no codes.
 */
function fillFromDropped(kept: WeatherAlert, dropped: WeatherAlert[]): WeatherAlert {
  const out = { ...kept };
  for (const d of dropped) {
    if (out.zones.length === 0 && d.zones.length > 0) out.zones = d.zones;
    if (!out.eventCode && d.eventCode) out.eventCode = d.eventCode;
    if (!out.certainty && d.certainty) {
      out.certainty = d.certainty;
      out.certaintyInferred = d.certaintyInferred;
    }
    if (!out.urgency && d.urgency) out.urgency = d.urgency;
    if (!out.instruction && d.instruction) out.instruction = d.instruction;
    if (!out.url && d.url) out.url = d.url;
    if (!carriesGeometry(out) && carriesGeometry(d)) {
      if (d.bbox) out.bbox = d.bbox;
      if (d.geometryRef) out.geometryRef = d.geometryRef;
      if (d.point) out.point = d.point;
    }
  }
  return out;
}

/**
 * What the cross-provider text match compares: headline plus body, with
 * markup, case and whitespace taken out. Empty when the alert has no body,
 * which keeps it out of the match: a headline alone ("Amtliche WARNUNG vor
 * WINDBÖEN") is shared by every wind warning in the country.
 */
function alertTextKey(alert: WeatherAlert): string {
  const flat = (text: string): string =>
    text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  const body = flat(alert.matchText ?? alert.description);
  return body ? `${flat(alert.headline)}\0${body}` : '';
}

export function deduplicateAlerts(
  alerts: WeatherAlert[],
  providerPriority?: AlertProvider[],
  stableIdProviders?: Set<AlertProvider>,
  relayProviders?: Set<AlertProvider>,
): WeatherAlert[] {
  // Phase 0: collapse the same alert observed through more than one source —
  // two cap_alerts devices whose scopes overlap (home zone + GPS tracker), or
  // an entity hand-listed beside the device that owns it. Keyed on provider +
  // upstream id, so two alerts that merely read alike (two earthquakes) stay
  // apart. Only providers whose adapter declares `stableIds` take part: the
  // ones that synthesise ids from event + onset would collide across regions,
  // and those are phase 1's zone merge. First seen wins (config order), and
  // `mergedCount` is deliberately not bumped — that badge means a zone merge,
  // and one alert seen twice is not one.
  let input = alerts;
  if (stableIdProviders && stableIdProviders.size > 0) {
    const seenIds = new Set<string>();
    input = alerts.filter(alert => {
      if (!alert.id || !stableIdProviders.has(alert.provider)) return true;
      const key = `${alert.provider}\0${alert.id}`;
      if (seenIds.has(key)) return false;
      seenIds.add(key);
      return true;
    });
  }

  // Phase 1: merge zone-split alerts within the same provider
  // Every group is created with its first alert, and the tuple type says so,
  // so group[0] is a WeatherAlert without a check at the read.
  const groups = new Map<string, [WeatherAlert, ...WeatherAlert[]]>();
  const order: string[] = [];

  for (const alert of input) {
    const key = `${alert.event}\0${alert.severity}\0${alert.onsetTs}\0${alert.endsTs}\0${alert.provider}`;
    const group = groups.get(key);
    if (group) {
      group.push(alert);
    } else {
      groups.set(key, [alert]);
      order.push(key);
    }
  }

  let result = order.map(key => {
    const group = groups.get(key)!;
    const mergedId = `merged:${key}`;
    // A lone alert keeps its own id, but a dismissal made while it was merged
    // is stored under the group's id: the alias carries it across a group
    // shrinking to one, which is zone-set churn like any other.
    if (group.length === 1) return { ...group[0], dismissAliases: [mergedId] };

    // The representative is the latest-issued member, ties by id, not
    // whichever one upstream emitted first. Its sentTs and phase feed the
    // dismissal signature, so taking group[0] meant a reorder changed the
    // signature and resurfaced a dismissed alert.
    const latest = group.reduce((best, a) =>
      a.sentTs > best.sentTs || (a.sentTs === best.sentTs && a.id < best.id) ? a : best);
    const representative = { ...latest };
    const zoneSet = new Set<string>();
    const areaDescs = new Set<string>();

    for (const alert of group) {
      for (const z of alert.zones) zoneSet.add(z.toUpperCase());
      if (alert.areaDesc) areaDescs.add(alert.areaDesc);
    }

    representative.zones = [...zoneSet];
    representative.areaDesc = [...areaDescs].join('; ');
    representative.mergedCount = group.length;
    // Use a stable id derived from the merge key rather than a member's id.
    // The group key (event/severity/onset/ends/provider) is invariant to the
    // order in which the integration emits zone-split alerts, so browser-local
    // dismissals keyed on this id survive upstream array reordering and
    // zone-set churn (zones are intentionally excluded from the dismissal
    // signature, so identity must not depend on them either). The member ids
    // are aliases for a dismissal made before the group grew past one.
    representative.id = mergedId;
    representative.dismissAliases = group.map(a => a.id);
    return representative;
  });

  // Phases 2 and 3: collapse duplicates across providers. Each pass groups the
  // alerts by a key and keeps only the rows of one provider in a group, so
  // two same-provider alerts that share a key both survive.
  if (providerPriority && providerPriority.length > 1) {
    const rank = new Map<AlertProvider, number>();
    for (const [i, provider] of providerPriority.entries()) {
      if (!rank.has(provider)) rank.set(provider, i);
    }

    // Which provider's rows survive a group: the issuer's own copy over a
    // relay's (NINA starts a DWD warning at the message time, PirateWeather
    // flattens NWS text), then the provider the card collected first. That is
    // a question of whose title, text and times to trust. What the dropped
    // copy alone carried is not lost: see fillFromDropped.
    const cost = (provider: AlertProvider): number =>
      (relayProviders?.has(provider) ? providerPriority.length + 1 : 0)
      + (rank.get(provider) ?? providerPriority.length);

    const keepBestProvider = (keyOf: (alert: WeatherAlert) => string): void => {
      const groups = new Map<string, [WeatherAlert, ...WeatherAlert[]]>();
      for (const alert of result) {
        const key = keyOf(alert);
        if (!key) continue;
        const group = groups.get(key);
        if (group) group.push(alert);
        else groups.set(key, [alert]);
      }

      const dropped = new Set<WeatherAlert>();
      const replaced = new Map<WeatherAlert, WeatherAlert>();
      for (const group of groups.values()) {
        const best = group.reduce((a, b) => (cost(b.provider) < cost(a.provider) ? b : a)).provider;
        const kept = group.filter(a => a.provider === best);
        const others = group.filter(a => a.provider !== best);
        if (others.length === 0) continue;
        for (const alert of others) dropped.add(alert);
        for (const alert of kept) {
          // With two kept rows there is no telling which dropped copy belongs
          // to which (a heat warning repeats word for word from day to day),
          // so only a lone survivor is filled. Every kept row still names the
          // providers it now stands for, including ones an earlier pass
          // folded into a copy dropped here.
          const next = kept.length === 1 ? fillFromDropped(alert, others) : { ...alert };
          const alsoFrom = new Set([
            ...(alert.alsoFrom ?? []),
            ...others.flatMap(o => [o.provider, ...(o.alsoFrom ?? [])]),
          ]);
          alsoFrom.delete(alert.provider);
          next.alsoFrom = [...alsoFrom];
          replaced.set(alert, next);
        }
      }
      result = result.filter(alert => !dropped.has(alert)).map(alert => replaced.get(alert) ?? alert);
    };

    // Phase 2: same event name and same expiry (e.g., NWS + PirateWeather).
    // Alerts with endsTs === 0 are excluded — can't match without an expiry.
    keepBestProvider(alert => (alert.endsTs === 0 ? '' : `${alert.event}\0${alert.endsTs}`));

    // Phase 3: same headline and same body text (DWD + NINA, #234). NINA
    // relays DWD's warnings word for word but titles them differently
    // ("Sturmböen" / "STURMBÖEN"), starts them at the message time, not the
    // hazard's onset, and ends about half of them at a different minute, so
    // phase 2 never sees the pair. Times are deliberately not compared.
    keepBestProvider(alertTextKey);
  }

  return result;
}


// --- Timeline layout (layout: 'timeline') ------------------------------------
// Pure window / bar / tick math. The card passes `nowTs` in so a render never
// reads the clock twice and the tests pin it.

/** Fraction of the forward span shown as lead before now: the now marker sits
 *  at lead / (lead + span) = 1/9 ≈ 11% of the axis. */
export const TIMELINE_LEAD_FRACTION = 1 / 8;
const TIMELINE_AUTO_MIN_S = 6 * 3600;
const TIMELINE_AUTO_MAX_S = 168 * 3600;
/** Auto adds this much past the latest end, so a bar that genuinely ends there
 *  shows its rounded cap with daylight before the edge instead of sitting on
 *  it like a clipped one. */
export const TIMELINE_AUTO_PAD = 0.04;

export interface TimelineWindow {
  startTs: number;
  endTs: number;
  nowTs: number;
  /** Position of now along the axis, 0–100. */
  nowPct: number;
}

/**
 * The axis window. A fixed horizon is the forward span from now; 'auto'
 * (or undefined) fits the latest end or future onset among `alerts` plus a
 * small pad, floored at 6 h so a lone short warning is not a nervous zoom and
 * capped at 7 d so one long watch cannot squash the rest (it clips instead). Open-ended alerts
 * contribute nothing: they run off the right edge whatever the span.
 */
export function computeTimelineWindow(
  alerts: readonly WeatherAlert[],
  horizon: TimelineHorizon | undefined,
  nowTs: number,
): TimelineWindow {
  let span: number;
  if (horizon && horizon !== 'auto') {
    span = TIMELINE_HORIZON_HOURS[horizon] * 3600;
  } else {
    let latest = 0;
    for (const a of alerts) {
      if (a.endsTs > 0) latest = Math.max(latest, a.endsTs);
      if (a.onsetTs > nowTs) latest = Math.max(latest, a.onsetTs);
    }
    span = Math.min(TIMELINE_AUTO_MAX_S, Math.max(TIMELINE_AUTO_MIN_S, (latest - nowTs) * (1 + TIMELINE_AUTO_PAD)));
  }
  const lead = span * TIMELINE_LEAD_FRACTION;
  return {
    startTs: nowTs - lead,
    endTs: nowTs + span,
    nowTs,
    nowPct: (lead / (lead + span)) * 100,
  };
}

export interface TimelineBar {
  /** Left and right edges along the axis, 0–100, already clamped. */
  startPct: number;
  endPct: number;
  /** The bar crosses the window start / end (a chevron marks the cut). */
  clipStart: boolean;
  clipEnd: boolean;
  /** No known end: the bar runs to the right edge, fading out from now. */
  openEnd: boolean;
  /** Open-ended only: where the fade starts (now, or a future onset), as a
   *  percentage of the bar's own width. It runs from there to the edge. */
  fadeFromPct: number | null;
  /** Entirely outside the window: collapses to its chevron at that edge. */
  offAxis: 'start' | 'end' | null;
}

/**
 * Where an alert's bar sits in the window. Works from the resolved progress
 * (onset defaults applied) but branches on `hasEndTime` so the synthesized
 * one-hour end computeAlertProgress uses for its own bar is never drawn.
 */
export function timelineBarGeometry(progress: AlertProgress, win: TimelineWindow): TimelineBar {
  const { startTs, endTs } = win;
  const width = endTs - startTs || 1;
  const pct = (ts: number) => Math.max(0, Math.min(100, ((ts - startTs) / width) * 100));
  const start = progress.onsetTs;
  const openEnd = !progress.hasEndTime;
  const end = openEnd ? Infinity : progress.endsTs;

  if (end <= startTs) {
    return { startPct: 0, endPct: 0, clipStart: true, clipEnd: false, openEnd, fadeFromPct: null, offAxis: 'start' };
  }
  if (start >= endTs) {
    return { startPct: 100, endPct: 100, clipStart: false, clipEnd: !openEnd, openEnd, fadeFromPct: null, offAxis: 'end' };
  }
  const startPct = pct(start);
  const endPct = openEnd ? 100 : pct(end);
  return {
    startPct,
    endPct,
    clipStart: start < startTs,
    clipEnd: !openEnd && end > endTs,
    openEnd,
    fadeFromPct: openEnd ? ((pct(Math.max(start, win.nowTs)) - startPct) / (endPct - startPct || 1)) * 100 : null,
    offAxis: null,
  };
}

// Candidate tick steps, seconds. The first that fits the budget wins; up to a
// day the steps never more than double, so that choice also leaves at least
// half the budget. The two- and three-day steps exist for a narrow lane under
// the seven-day cap, where a day step would overprint eight date labels on
// room for three; both still land on local midnights.
const TIMELINE_TICK_STEPS = [900, 1800, 3600, 7200, 10800, 21600, 43200, 86400, 172800, 259200];
export const TIMELINE_MAX_TICKS = 8;

export interface TimelineTick {
  ts: number;
  pct: number;
  /** Local midnight in the display timezone: labelled with the date. */
  dayBoundary: boolean;
  /** The step is sub-hour, so the label needs minutes. */
  minutes: boolean;
  /** A day mark between coarser labels (two- and three-day steps): drawn
   *  mark-only, so the axis keeps its day rhythm when the labels thin out. */
  minor: boolean;
}

// Wall-clock offset (seconds east of UTC) of `timeZone` at `ts`, so ticks can
// align to local hours and local midnight even for half-hour zones and across
// a DST change. No timezone (or an invalid one) means the browser's.
function tzOffsetSeconds(ts: number, timeZone?: string): number {
  const d = new Date(ts * 1000);
  if (timeZone) {
    try {
      const parts = cachedDateTimeFormat('en-US', {
        timeZone, hourCycle: 'h23',
        year: 'numeric', month: 'numeric', day: 'numeric',
        hour: 'numeric', minute: 'numeric', second: 'numeric',
      }).formatToParts(d);
      const get = (type: string) => Number(parts.find(p => p.type === type)?.value ?? NaN);
      const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second')) / 1000;
      if (!isNaN(asUtc)) return asUtc - Math.floor(ts);
    } catch {
      // Unknown zone: fall through to the browser's offset.
    }
  }
  return -d.getTimezoneOffset() * 60;
}

/**
 * Tick marks for the window, aligned to boundaries in the display timezone.
 * `maxTicks` is how many labels the lane has room for (the card measures it);
 * the finest step that fits wins. The budget is floored at two: the first
 * step to fit two is longer than half the window, so the window always holds
 * at least one of its boundaries. Past a day, the walk stays at a day and the
 * off-step days come back as `minor` marks.
 */
export function computeTimelineTicks(win: TimelineWindow, timeZone?: string, maxTicks = TIMELINE_MAX_TICKS): TimelineTick[] {
  const { startTs, endTs } = win;
  const width = endTs - startTs;
  if (width <= 0) return [];
  const limit = Math.max(2, Math.min(TIMELINE_MAX_TICKS, maxTicks));
  const step = TIMELINE_TICK_STEPS.find(s => width / s <= limit)
    ?? TIMELINE_TICK_STEPS[TIMELINE_TICK_STEPS.length - 1];
  const walk = Math.min(step, 86400);

  // Walk in local wall-clock seconds and convert each candidate back with the
  // offset in force at that instant, so a DST change inside the window shifts
  // the later ticks rather than the whole axis.
  const ticks: TimelineTick[] = [];
  const startOffset = tzOffsetSeconds(startTs, timeZone);
  let local = Math.ceil((startTs + startOffset) / walk) * walk;
  for (let i = 0; i <= TIMELINE_MAX_TICKS * 2; i++, local += walk) {
    const tick = local - tzOffsetSeconds(local - startOffset, timeZone);
    if (tick < startTs) continue;
    if (tick > endTs) break;
    ticks.push({
      ts: tick,
      pct: ((tick - startTs) / width) * 100,
      dayBoundary: local % 86400 === 0,
      minutes: step < 3600,
      minor: local % step !== 0,
    });
  }
  return ticks;
}

export interface TimelineTickMark {
  tick: TimelineTick;
  /** Past `edgePct`: the label hangs leftward so it stays inside the lane. */
  edge: boolean;
  /** Mark only, no text. */
  quiet: boolean;
}

/**
 * Which ticks carry their label. `labelPct` is one label's share of the lane.
 *
 * A tick near the right edge hangs its label leftward; the labelled tick
 * before it keeps its mark but drops its text when the two are closer than two
 * labels' width, so the pair never overprints. A minor tick (a day mark under
 * a coarser label step) is mark-only by definition, and so is any tick within
 * a label of the now head, whose time label wins that space.
 *
 * Those rules can silence every tick at once. On a phone-width lane with a
 * two-day label step, the one labelled day drifts under the now label about
 * half an hour before the next one enters the window, and the axis then
 * carried no date at all. The first mark clear of the now label takes the
 * text, minor or not.
 */
export function labelTimelineTicks(ticks: TimelineTick[], nowPct: number, labelPct: number, edgePct: number): TimelineTickMark[] {
  const labeled = ticks.filter(tick => !tick.minor);
  const marks = ticks.map(tick => {
    const edge = !tick.minor && tick.pct > edgePct;
    const next = labeled.find(other => other.pct > tick.pct);
    const quiet = tick.minor || Math.abs(tick.pct - nowPct) < labelPct
      || (!edge && next !== undefined && next.pct > edgePct && next.pct - tick.pct < 2 * labelPct);
    return { tick, edge, quiet };
  });
  if (marks.every(mark => mark.quiet)) {
    const free = marks.find(mark => Math.abs(mark.tick.pct - nowPct) >= labelPct);
    if (free) {
      free.quiet = false;
      free.edge = free.tick.pct > edgePct;
    }
  }
  return marks;
}

/** The now head's label: the clock time, always with minutes. */
export function formatTimelineNow(ts: number, locale?: HaLocale): string {
  return formatTime(new Date(ts * 1000), locale);
}

/**
 * Axis label for a tick: the weekday and day at local midnight; otherwise the
 * clock time, hour-only where the locale writes a day period ("6 PM") since
 * whole-hour ticks carry no minutes, and HH:MM where it does not ("18:00" is
 * already short and a bare "18" is not a time). An explicit HA date format
 * decides whether the day leads ("16 Mon" under DMY, "Mon 16" otherwise);
 * 'language' keeps the locale's own order.
 */
export function formatTimelineTick(tick: TimelineTick, locale?: HaLocale): string {
  const d = new Date(tick.ts * 1000);
  if (tick.dayBoundary) {
    const parts = cachedDateTimeFormat(locale?.language, {
      weekday: 'short', day: 'numeric', timeZone: locale?.timeZone,
    }).formatToParts(d);
    const fmt = locale?.date_format;
    if (fmt && fmt !== 'language') {
      const weekday = parts.find(p => p.type === 'weekday')?.value ?? '';
      const day = parts.find(p => p.type === 'day')?.value ?? '';
      return fmt === 'DMY' ? `${day} ${weekday}` : `${weekday} ${day}`;
    }
    return parts.map(p => p.value).join('');
  }
  if (!tick.minutes) {
    const fmt = timeFormatOptions(locale);
    const opts: Intl.DateTimeFormatOptions = { hour: 'numeric', timeZone: locale?.timeZone };
    if (fmt.hour12 !== undefined) opts.hour12 = fmt.hour12;
    const parts = cachedDateTimeFormat(fmt.locale, opts).formatToParts(d);
    if (parts.some(p => p.type === 'dayPeriod')) {
      return parts.map(p => p.value).join('').replace(/\s+/g, ' ').trim();
    }
  }
  return formatTime(d, locale);
}

// ---------------------------------------------------------------------------
// Card clock (#393). The card re-renders on its own only when something on
// screen is due to change, so it can ignore hass pushes that touch nothing it
// shows. Pure: the clock is passed in, like the timeline math above.

export const CLOCK_MIN_MS = 1000;
export const CLOCK_MAX_MS = 60_000;
/** Bar width assumed until the card has been measured, a phone-width guess. */
export const CLOCK_UNMEASURED_PX = 400;
// Each tick lands this far past its (whole-second) boundary, so the render sees the new
// minute instead of arriving a hair early and needing another tick at 1 s.
const CLOCK_SLACK_S = 0.05;
// progressPct is rounded to 0.1 %, so a bar never moves in finer steps.
const PROGRESS_RESOLUTION = 0.001;

export interface ClockOptions {
  /** Display timezone: a timestamp gains its date suffix at local midnight. */
  timeZone?: string | undefined;
  /** Width of a progress bar in px. 0 means no bar is on screen. */
  barPx?: number;
  /** layout: 'timeline': the axis span in seconds and the lane width in px. */
  timeline?: { spanS: number; lanePx: number } | undefined;
  /**
   * A moment the card must render at whatever the alerts say, e.g. the end of
   * a source's outage debounce. Honoured with no alerts on screen.
   */
  wakeAtTs?: number | undefined;
}

// Next local midnight in `timeZone`, as epoch seconds. The second offset read
// takes a DST change between now and midnight into account.
function nextLocalMidnight(nowTs: number, timeZone?: string): number {
  const offset = tzOffsetSeconds(nowTs, timeZone);
  const local = Math.floor((nowTs + offset) / 86400) * 86400 + 86400;
  return local - tzOffsetSeconds(local - offset, timeZone);
}

/**
 * Milliseconds until the next moment anything the card shows changes: a
 * phase flip (onset, end), a countdown or relative time rolling over (each
 * alert has its own minute phase, hour resolution past a day), the "now"
 * clock text, the date suffix at local midnight, or a progress bar or
 * timeline marker moving one pixel. Floored at 1 s, capped at 60 s.
 */
export function nextClockDelayMs(
  alerts: readonly WeatherAlert[],
  nowTs: number,
  opts: ClockOptions = {},
): number {
  if (alerts.length === 0 && opts.wakeAtTs === undefined) return CLOCK_MAX_MS;
  let next = nowTs + CLOCK_MAX_MS / 1000;
  const at = (ts: number) => {
    if (ts >= nowTs && ts < next) next = ts;
  };
  if (opts.wakeAtTs !== undefined) at(opts.wakeAtTs);
  // formatDuration / formatRelativeTime change when |ts - now| crosses a
  // whole minute (a whole hour past a day), counted from ts, not the clock.
  const rollover = (ts: number) => {
    const diff = ts - nowTs;
    const unit = Math.abs(diff) < 86400 ? 60 : 3600;
    const r = Math.abs(diff) % unit;
    at(nowTs + (diff > 0 ? r : unit - r));
  };

  const barPx = opts.barPx ?? 0;
  let wallMinute = !!opts.timeline;
  for (const alert of alerts) {
    const p = computeAlertProgress(alert, nowTs);
    at(p.onsetTs);
    rollover(p.onsetTs);
    if (p.hasEndTime) {
      at(p.endsTs);
      rollover(p.endsTs);
    }
    // A pending alert's progress label reads "Now 14:05".
    if (!p.isActive) wallMinute = true;
    if (barPx > 0 && p.hasEndTime && !p.isExpired) {
      const frac = Math.max(1 / barPx, PROGRESS_RESOLUTION);
      const span = Math.max(p.endsTs - p.onsetTs, 1);
      // Active: the fill edge moves at 1/span per second. Pending: the edge
      // sits at (onset - now) / (ends - now), which moves at
      // span / (ends - now)^2.
      const step = p.isActive ? frac * span : (frac * (p.endsTs - nowTs) ** 2) / span;
      at(nowTs + step);
    }
  }
  if (wallMinute) at(Math.floor(nowTs / 60) * 60 + 60);
  at(nextLocalMidnight(nowTs, opts.timeZone));
  if (opts.timeline) {
    const lanePx = opts.timeline.lanePx > 0 ? opts.timeline.lanePx : CLOCK_UNMEASURED_PX;
    at(nowTs + opts.timeline.spanS / lanePx);
  }

  // Snap to the next whole wall-clock second: every card on a dashboard then
  // wakes on the same grid, and cards due in the same second share one frame
  // of style and layout instead of paying for one each. A countdown at minute
  // resolution never shows the second it waits.
  const ms = (Math.ceil(next) - nowTs + CLOCK_SLACK_S) * 1000;
  return Math.min(CLOCK_MAX_MS, Math.max(CLOCK_MIN_MS, ms));
}
