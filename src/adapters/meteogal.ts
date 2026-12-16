import { AlertAdapter, AlertProvider, AlertSeverity, WeatherAlert } from '../types';
import { meteoalarmTokenColorHex, parseTimestamp } from '../utils';

// MeteoGalicia (Galicia, Spain), through the MeteoGal custom integration
// (iago-veiga/ha-meteogal), one device per location (concello) or marine zone.
//
// Same shape as core GeoSphere Austria. Each "warning level" sensor is an enum
// (`none`/`yellow`/`orange`/`red`) that carries only its main warning (`type`,
// `level`, `start`, `end`, `warning_id`, `description`, `zone`) and nothing
// when it has none. The full list comes from the `meteogal.get_warnings` entity
// action, which answers for either level sensor with every warning of its
// location, active and upcoming, so one sensor per location is enough:
// `action-details.ts` calls it and lays the list over the sensor under
// `meteogal_warnings`. The current and the upcoming sensor of one location
// return the same list; `stableIds` collapses the copies.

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
 * What a MeteoGal level sensor shows now, as one string that changes when it
 * does, or null when the entity is not such a sensor.
 *
 * Unlike GeoSphere's this is not null for a sensor with no warning of its own:
 * the action answers for the whole location, so the "now" sensor in `none`
 * still brings tomorrow's warnings. A change behind an unchanged main warning
 * does not move the key; the periodic re-ask in `action-details.ts` picks it up.
 */
export function meteogalWarningKey(state: string, attributes: Record<string, unknown>): string | null {
  if (!isLevelSensor(attributes)) return null;
  return [state, ...['warning_id', 'type', 'level', 'start', 'end'].map(field => text(attributes[field]))].join('|');
}

export class MeteoGalAdapter implements AlertAdapter {
  provider: AlertProvider = 'meteogal';
  // The id is MeteoGal's `warning_id`, so the same warning read through the
  // current and the upcoming sensor collapses to one row.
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
    const colorHint = meteoalarmTokenColorHex(level);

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
      headline: zone ? `${event} · ${zone}` : event,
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
