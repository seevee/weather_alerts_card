import { describe, it, expect } from 'vitest';
import { MeteoGalAdapter, METEOGAL_WARNINGS_KEY, meteogalWarningKey } from '../../src/adapters/meteogal';

// Shapes follow MeteoGal (iago-veiga/ha-meteogal): the warning level sensor's
// attributes and `meteogal.get_warnings` records. The warnings are MeteoGalicia's
// bulletin of 2026-12-16 07:23Z, as served for A Coruña and the Coruña Noroeste
// marine zone.
const ATTRIBUTION = 'MeteoGalicia · Xunta de Galicia';
const OPTIONS = ['none', 'yellow', 'orange', 'red'];
const SENSOR = {
  type: 'wind_at_sea',
  level: 'yellow',
  start: '2026-12-17T15:00:00+01:00',
  end: '2026-12-18T00:00:00+01:00',
  warning_id: 3418221100,
  description: 'Vientos del sudoeste con intervalos de fuerza 7.',
  zone: 'Coruña Noroeste (mar)',
  device_class: 'enum',
  options: OPTIONS,
  attribution: ATTRIBUTION,
};
const IDLE = { device_class: 'enum', options: OPTIONS, attribution: ATTRIBUTION };
const COUNT = { state_class: 'measurement', attribution: ATTRIBUTION };
const AIR = { device_class: 'enum', options: ['good', 'fair', 'moderate', 'poor', 'very_poor', 'extremely_poor'], attribution: ATTRIBUTION };
const SEA = {
  type: 'wind_at_sea',
  level: 'yellow',
  start: '2026-12-17T15:00:00+01:00',
  end: '2026-12-18T00:00:00+01:00',
  warning_id: 3418221100,
  description: 'Vientos del sudoeste con intervalos de fuerza 7.',
  zone: 'Coruña Noroeste (mar)',
  event: 'Viento en el mar',
  active: false,
};
const GUST = {
  type: 'wind_gust',
  level: 'yellow',
  start: '2026-12-17T18:00:00+01:00',
  end: '2026-12-17T21:00:00+01:00',
  warning_id: 1045489323,
  description: 'Rachas superiores a los 80 km/h',
  zone: 'Noroeste de A Coruña',
  event: 'Racha máxima de viento',
  active: false,
};
const withList = (...records: unknown[]): Record<string, unknown> => ({ ...SENSOR, [METEOGAL_WARNINGS_KEY]: records });

describe('MeteoGalAdapter', () => {
  const adapter = new MeteoGalAdapter();

  it('detects a level sensor, warned or idle', () => {
    expect(adapter.canHandle(SENSOR)).toBe(true);
    expect(adapter.canHandle(IDLE)).toBe(true);
  });

  it('does not claim the count and air quality sensors or another integration', () => {
    expect(adapter.canHandle(COUNT)).toBe(false);
    expect(adapter.canHandle(AIR)).toBe(false);
    expect(adapter.canHandle({ ...SENSOR, attribution: 'Data provided by GeoSphere Austria' })).toBe(false);
  });

  it('keys a level sensor by the warning it shows, and not one that shows none', () => {
    expect(meteogalWarningKey(SENSOR)).toBe(
      '3418221100|wind_at_sea|yellow|2026-12-17T15:00:00+01:00|2026-12-18T00:00:00+01:00',
    );
    expect(meteogalWarningKey({ ...SENSOR, warning_id: 7 })).not.toBe(meteogalWarningKey(SENSOR));
    // No warning of its own: nothing to ask, a quiet sensor.
    expect(meteogalWarningKey(IDLE)).toBeNull();
    expect(meteogalWarningKey(COUNT)).toBeNull();
    expect(meteogalWarningKey(AIR)).toBeNull();
  });

  it('reads nothing before the list is fetched', () => {
    expect(adapter.parseAlerts(SENSOR)).toEqual([]);
  });

  it('normalizes a record', () => {
    const [alert] = adapter.parseAlerts(withList(SEA));
    expect(alert).toEqual({
      id: 'meteogal_3418221100',
      event: 'Viento en el mar',
      severity: 'moderate',
      severityLabel: 'Yellow',
      certainty: '',
      urgency: '',
      sentTs: 0,
      onsetTs: Date.parse('2026-12-17T14:00:00Z') / 1000,
      endsTs: Date.parse('2026-12-17T23:00:00Z') / 1000,
      description: 'Vientos del sudoeste con intervalos de fuerza 7.',
      instruction: '',
      url: 'https://www.meteogalicia.gal/web/predicion/avisos/1',
      headline: 'Viento en el mar · Coruña Noroeste (mar)',
      areaDesc: 'Coruña Noroeste (mar)',
      zones: [],
      eventCode: '',
      provider: 'meteogal',
      phase: '',
      severityInferred: false,
      certaintyInferred: false,
      iconHint: 'gale',
      colorHint: '#FFC800',
    });
  });

  it('maps the three levels and keeps every warning of the location', () => {
    const alerts = adapter.parseAlerts(withList(
      SEA,
      { ...GUST, level: 'orange' },
      { ...GUST, warning_id: 7, level: 'red' },
    ));
    expect(alerts.map(a => [a.severity, a.colorHint])).toEqual([
      ['moderate', '#FFC800'],
      ['severe', '#FF9900'],
      ['extreme', '#D8001E'],
    ]);
    expect(alerts[1]?.event).toBe('Racha máxima de viento');
    expect(alerts[1]?.iconHint).toBe('wind');
  });

  it('names the event from the type when MeteoGal sends no name', () => {
    const noName: Record<string, unknown> = { ...SEA };
    delete noName['event'];
    const noZone: Record<string, unknown> = { ...GUST, event: '' };
    delete noZone['zone'];
    const [sea, gust] = adapter.parseAlerts(withList(noName, noZone));
    expect(sea?.event).toBe('Wind at sea');
    expect(gust?.event).toBe('Wind gusts');
    expect(gust?.headline).toBe('Wind gusts');
    expect(gust?.areaDesc).toBe('');
  });

  it('flags an unknown level instead of guessing', () => {
    const [alert] = adapter.parseAlerts(withList({ ...SEA, level: 'none' }));
    expect(alert?.severity).toBe('unknown');
    expect(alert?.severityInferred).toBe(true);
    expect(alert?.colorHint).toBeUndefined();
  });
});
