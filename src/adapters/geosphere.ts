import { AlertAdapter, AlertProvider, AlertSeverity, WeatherAlert } from '../types';
import { parseTimestamp } from '../utils';

// GeoSphere Austria, through Home Assistant's built-in
// `geosphere_austria_warnings` integration (municipality level).
//
// The integration publishes no warning list on its entities. Each of its two
// level sensors ("Active warning level", "Advance warning level") carries one
// warning's `type`, `level`, `start`, `end` and `warning_id`, the one the
// integration ranks first, and nothing while its bucket is empty. The full
// lists with their texts come from the `get_warnings` action (core 2026.12,
// home-assistant/core#191542), which `action-details.ts` calls and lays over
// the sensor as `geosphere_warnings`. That name is this card's own: BoM
// already reads `warnings`.

const ATTRIBUTION_FRAGMENT = 'geosphere austria';
const WARNINGS_URL = 'https://warnungen.zamg.at/';

/** The key `action-details.ts` lays a sensor's fetched list under. */
export const GEOSPHERE_WARNINGS_KEY = 'geosphere_warnings';

/** Level sensor (registry translation key) → its list in the action response. */
export const GEOSPHERE_LISTS: Record<string, string> = {
  active_warning_level: 'active_warnings',
  advance_warning_level: 'advance_warnings',
};

const LEVELS: Record<string, { severity: AlertSeverity; label: string }> = {
  yellow: { severity: 'moderate', label: 'Yellow' },
  orange: { severity: 'severe', label: 'Orange' },
  red: { severity: 'extreme', label: 'Red' },
};

// `type` slug → an English name, used for the icon lookup and as the event
// name when the warning's own title line is missing.
const TYPES: Record<string, { name: string; icon: string }> = {
  // GeoSphere's own word for this type is wind ("Windwarnung").
  storm: { name: 'Wind warning', icon: 'wind' },
  rain: { name: 'Rain warning', icon: 'rain' },
  snow: { name: 'Snow warning', icon: 'snow' },
  black_ice: { name: 'Black ice warning', icon: 'ice' },
  thunderstorm: { name: 'Thunderstorm warning', icon: 'thunderstorm' },
  heat: { name: 'Heat warning', icon: 'heat' },
  cold: { name: 'Cold warning', icon: 'cold' },
};

function isGeoSphere(attributes: Record<string, unknown>): boolean {
  const attribution = attributes['attribution'];
  return typeof attribution === 'string' && attribution.toLowerCase().includes(ATTRIBUTION_FRAGMENT);
}

function hasWarningId(attributes: Record<string, unknown>): boolean {
  const id = attributes['warning_id'];
  return typeof id === 'number' || (typeof id === 'string' && id !== '');
}

/**
 * The warning a GeoSphere level sensor shows now, as one string that changes
 * when it does, or null when the entity is not such a sensor or its bucket is
 * empty.
 *
 * The sensor shows one warning, the list can hold more. A second warning that
 * arrives or changes behind an unchanged first one does not move this key; the
 * periodic re-ask in `action-details.ts` is what picks it up.
 */
export function geosphereWarningKey(attributes: Record<string, unknown>): string | null {
  if (!isGeoSphere(attributes) || !hasWarningId(attributes)) return null;
  return ['warning_id', 'type', 'level', 'start', 'end']
    .map(field => text(attributes[field]))
    .join('|');
}

export class GeoSphereAdapter implements AlertAdapter {
  provider: AlertProvider = 'geosphere';
  // The id is GeoSphere's `warning_id` and start, so the same warning read
  // through two sensors collapses to one row.
  stableIds = true;

  canHandle(attributes: Record<string, unknown>): boolean {
    if (!isGeoSphere(attributes)) return false;
    // Every entity of the integration carries the attribution. The level
    // sensors are the enum ones; the two count sensors hold nothing to read.
    const options = attributes['options'];
    return hasWarningId(attributes) || (Array.isArray(options) && options.includes('yellow'));
  }

  parseAlerts(attributes: Record<string, unknown>): WeatherAlert[] {
    const raw = attributes[GEOSPHERE_WARNINGS_KEY];
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((w): w is Record<string, unknown> => typeof w === 'object' && w !== null && !Array.isArray(w))
      .map(w => this._normalize(w));
  }

  private _normalize(w: Record<string, unknown>): WeatherAlert {
    const type = text(w['type']);
    const level = text(w['level']).toLowerCase();
    const known = TYPES[type];
    const tier = LEVELS[level];
    // `text` comes in two forms. A forecaster's warning has a title line with
    // the validity window appended ("Gelbe Schneewarnung von Do, 26.11.2026
    // 00:00 bis Fr, 27.11.2026 08:00" from the API in German; core asks for
    // English), and the part before the window is the event name. An automatic
    // thunderstorm warning has a sentence ("Expect Thunderstorms."), which is a
    // headline, so the event is named from the type.
    const title = text(w['text']).trim();
    const [beforeWindow, window] = title.split(/\s+(?:von|from)\s+/i, 2);
    const event = (window !== undefined && beforeWindow) || known?.name || title || type;
    const onsetTs = parseTimestamp(text(w['start']));
    const impacts = body(w['impacts']);
    const meteoText = body(w['meteo_text']);
    const upstream = [impacts, meteoText].filter(Boolean).join('\n\n');
    const description = [bullets(impacts), meteoText].filter(Boolean).join('\n\n');

    return {
      // `warning_id` alone is not unique: the automatic thunderstorm warnings
      // of one afternoon all carry the same one, an hour apart.
      id: `geosphere_${text(w['warning_id']) || type}_${onsetTs}`,
      event,
      severity: tier?.severity ?? 'unknown',
      severityLabel: tier?.label ?? '',
      certainty: '',
      urgency: '',
      sentTs: 0,
      onsetTs,
      endsTs: parseTimestamp(text(w['end'])),
      description,
      instruction: bullets(body(w['recommendations'])),
      url: WARNINGS_URL,
      headline: title,
      areaDesc: '',
      zones: [],
      eventCode: type,
      provider: 'geosphere',
      phase: '',
      severityInferred: !tier,
      certaintyInferred: false,
      iconHint: known?.icon ?? type,
      // Only when the bullets were rewritten: the cross-provider text match
      // compares the feed's own text.
      ...(description !== upstream ? { matchText: upstream } : {}),
    };
  }
}

function text(v: unknown): string {
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
}

// The feed's text blocks use `\r\n`.
function body(v: unknown): string {
  return text(v).replace(/\r\n?/g, '\n').trim();
}

// `impacts` and `recommendations` are lists marked with `*`. The card's text
// reflow reads a leading `*` as an NWS section heading and joins the lines, so
// the items get the bullet it keeps apart.
function bullets(v: string): string {
  return v.replace(/^[ \t]*\*[ \t]+/gm, '• ');
}
