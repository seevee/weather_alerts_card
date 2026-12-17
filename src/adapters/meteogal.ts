import { AlertAdapter, AlertProvider, AlertSeverity, WeatherAlert } from '../types';
import { parseTimestamp } from '../utils';

// MeteoGalicia (Galicia, Spain), through the MeteoGal custom integration
// (iago-veiga/ha-meteogal), one device per location (concello) or marine zone.
//
// Same shape as core GeoSphere Austria. Each "warning level" sensor is an enum
// (`none`/`yellow`/`orange`/`red`) that carries only its main warning (`type`,
// `level`, `start`, `end`, `warning_id`, `description`, `zone`) and nothing
// when it has none. The full lists come from the `meteogal.get_warnings`
// entity action, which answers with every warning of the location, in force and
// ahead. `action-details.ts` calls it for a sensor that shows a warning and lays
// that sensor's own part over it under `meteogal_warnings`: the current sensor
// gets the warnings in force, the upcoming sensor the ones ahead (which is
// which comes from the registry's translation key). A sensor in `none` is not
// asked: its part is empty.

const ATTRIBUTION_FRAGMENT = 'meteogalicia';
const WARNINGS_URL = 'https://www.meteogalicia.gal/web/predicion/avisos/1';

/** The key `action-details.ts` lays a sensor's fetched list under. */
export const METEOGAL_WARNINGS_KEY = 'meteogal_warnings';

// MeteoGalicia's levels are Meteoalerta's (AEMET), the same yellow, orange and
// red as MeteoAlarm.
const LEVELS: Record<string, { severity: AlertSeverity; label: string }> = {
  yellow: { severity: 'moderate', label: 'Yellow' },
  orange: { severity: 'severe', label: 'Orange' },
  red: { severity: 'extreme', label: 'Red' },
};

// The colors MeteoGalicia paints each level with in its warnings RSS, for
// `colorHint` (the issuer's own color, used under `providerColors`).
const LEVEL_COLORS: Record<string, string> = {
  yellow: '#E0D700',
  orange: '#FF9900',
  red: '#D23333',
};

// `type` slug → an English name, used for the icon lookup and as the event name
// when the record has no `event` (MeteoGal before it sent one, or a type the
// bulletin no longer carries).
const TYPES: Record<string, { name: string; icon: string }> = {
  high_temperature: { name: 'High temperature', icon: 'heat' },
  low_temperature: { name: 'Low temperature', icon: 'cold' },
  rain_1h: { name: 'Rain in 1 hour', icon: 'rain' },
  rain_12h: { name: 'Rain in 12 hours', icon: 'rain' },
  fog: { name: 'Fog', icon: 'fog' },
  snow: { name: 'Snow', icon: 'snow' },
  thunderstorm: { name: 'Thunderstorm', icon: 'thunderstorm' },
  wind_gust: { name: 'Wind gusts', icon: 'wind' },
  wind_at_sea: { name: 'Wind at sea', icon: 'gale' },
  waves: { name: 'Waves', icon: 'seas' },
};

function isMeteoGal(attributes: Record<string, unknown>): boolean {
  const attribution = attributes['attribution'];
  return typeof attribution === 'string' && attribution.toLowerCase().includes(ATTRIBUTION_FRAGMENT);
}

/** A MeteoGal warning level sensor: the enum ones with the warning levels. */
function isLevelSensor(attributes: Record<string, unknown>): boolean {
  if (!isMeteoGal(attributes)) return false;
  // Every entity of the integration carries the attribution. The air quality
  // sensor is an enum too, with other options; the count sensors have none.
  const options = attributes['options'];
  return Array.isArray(options) && options.includes('yellow') && options.includes('red');
}

/**
 * The warning a MeteoGal level sensor shows, as one string that changes when
 * it does, or null when the entity is not such a sensor or shows no warning.
 * As with GeoSphere, a change behind an unchanged main warning does not move
 * the key; the periodic re-ask in `action-details.ts` picks it up.
 */
export function meteogalWarningKey(attributes: Record<string, unknown>): string | null {
  if (!isLevelSensor(attributes) || text(attributes['warning_id']) === '') return null;
  return ['warning_id', 'type', 'level', 'start', 'end'].map(field => text(attributes[field])).join('|');
}

export class MeteoGalAdapter implements AlertAdapter {
  provider: AlertProvider = 'meteogal';
  // The id is MeteoGal's `warning_id`, the same in every answer.
  stableIds = true;

  canHandle(attributes: Record<string, unknown>): boolean {
    return isLevelSensor(attributes);
  }

  parseAlerts(attributes: Record<string, unknown>): WeatherAlert[] {
    const raw = attributes[METEOGAL_WARNINGS_KEY];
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
    // MeteoGalicia's own name for the type, in Galician or Spanish like the
    // description ("Vento no mar").
    const event = text(w['event']).trim() || known?.name || type;
    const zone = text(w['zone']).trim();
    const colorHint = LEVEL_COLORS[level];

    return {
      id: `meteogal_${text(w['warning_id']) || `${type}_${text(w['start'])}`}`,
      event,
      severity: tier?.severity ?? 'unknown',
      severityLabel: tier?.label ?? '',
      certainty: '',
      urgency: '',
      sentTs: 0,
      onsetTs: parseTimestamp(text(w['start'])),
      endsTs: parseTimestamp(text(w['end'])),
      description: text(w['description']).trim(),
      instruction: '',
      url: WARNINGS_URL,
      // Event and zone are already the title and the area.
      headline: '',
      areaDesc: zone,
      zones: [],
      // MeteoGal's type is the integration's own slug, not an issuer code;
      // shown as a badge it only repeats the event name in English.
      eventCode: '',
      provider: 'meteogal',
      phase: '',
      severityInferred: !tier,
      certaintyInferred: false,
      iconHint: known?.icon ?? type,
      ...(colorHint !== undefined && { colorHint }),
    };
  }
}

function text(v: unknown): string {
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
}
