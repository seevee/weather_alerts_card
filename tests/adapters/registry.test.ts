import { describe, it, expect } from 'vitest';
import { getAdapter, canHandleAny, ENTITY_NAME_PATTERNS, pointCapableProviders } from '../../src/adapters';

describe('getAdapter', () => {
  it('returns NWS adapter for explicit nws provider', () => {
    const adapter = getAdapter('nws', {});
    expect(adapter.provider).toBe('nws');
  });

  it('routes a CAP Alerts entity to the CAP adapter over an explicit provider', () => {
    // `provider: eccc` on a cap_alerts device was the docs' own advice; the
    // env_canada adapter reads `alerts` and returned [], a false all-clear.
    const cap = { incident_platform_version: '1.0', id: 'urn:oid:x' };
    expect(getAdapter('eccc', cap).provider).toBe('cap');
    expect(getAdapter('nws', cap).provider).toBe('cap');
    expect(getAdapter('cap', cap).provider).toBe('cap');
  });

  it('keeps an explicit provider for an entity that is not CAP Alerts', () => {
    const envCanada = { attribution: 'Data provided by Environment Canada', alerts: [] };
    expect(getAdapter('eccc', envCanada).provider).toBe('eccc');
    // A bare id is not the marker: the version string must be there too.
    expect(getAdapter('eccc', { id: 'x' }).provider).toBe('eccc');
  });

  it('returns BoM adapter for explicit bom provider', () => {
    const adapter = getAdapter('bom', {});
    expect(adapter.provider).toBe('bom');
  });

  it('auto-detects NWS from Alerts attribute', () => {
    const adapter = getAdapter(undefined, {
      Alerts: [{ Event: 'Tornado Warning', Severity: 'Extreme' }],
    });
    expect(adapter.provider).toBe('nws');
  });

  it('auto-detects BoM from warnings attribute', () => {
    const adapter = getAdapter(undefined, {
      warnings: [{ warning_group_type: 'major', issue_time: '2026-03-06T10:00:00Z' }],
    });
    expect(adapter.provider).toBe('bom');
  });

  it('returns MeteoAlarm adapter for explicit meteoalarm provider', () => {
    const adapter = getAdapter('meteoalarm', {});
    expect(adapter.provider).toBe('meteoalarm');
  });

  it('auto-detects MeteoAlarm from attribution', () => {
    const adapter = getAdapter(undefined, {
      attribution: 'Information provided by MeteoAlarm',
      awareness_level: '3; orange; Severe',
      awareness_type: '1; Wind',
      event: 'Wind warning',
    });
    expect(adapter.provider).toBe('meteoalarm');
  });

  it('returns PirateWeather adapter for explicit pirateweather provider', () => {
    const adapter = getAdapter('pirateweather', {});
    expect(adapter.provider).toBe('pirateweather');
  });

  it('auto-detects PirateWeather from attribution', () => {
    const adapter = getAdapter(undefined, {
      attribution: 'Data provided by Pirate Weather',
      title: 'Wind Advisory',
      severity: 'Moderate',
    });
    expect(adapter.provider).toBe('pirateweather');
  });

  it('returns GeoSphere adapter for explicit geosphere provider', () => {
    expect(getAdapter('geosphere', {}).provider).toBe('geosphere');
  });

  it('auto-detects a GeoSphere level sensor, and leaves its count sensor alone', () => {
    const attribution = 'Data provided by GeoSphere Austria';
    const level = { attribution, device_class: 'enum', options: ['none', 'yellow', 'orange', 'red'] };
    expect(getAdapter(undefined, level).provider).toBe('geosphere');
    expect(canHandleAny(level)).toBe(true);
    expect(canHandleAny({ attribution, state_class: 'measurement' })).toBe(false);
  });

  it('returns MeteoGal adapter for explicit meteogal provider', () => {
    expect(getAdapter('meteogal', {}).provider).toBe('meteogal');
  });

  it('auto-detects a MeteoGal level sensor, and leaves its other sensors alone', () => {
    const attribution = 'MeteoGalicia · Xunta de Galicia';
    const level = { attribution, device_class: 'enum', options: ['none', 'yellow', 'orange', 'red'] };
    expect(getAdapter(undefined, level).provider).toBe('meteogal');
    expect(canHandleAny(level)).toBe(true);
    expect(canHandleAny({ attribution, state_class: 'measurement' })).toBe(false);
    expect(canHandleAny({ attribution, device_class: 'enum', options: ['good', 'fair', 'moderate'] })).toBe(false);
  });

  it('returns MSN adapter for explicit msn provider', () => {
    const adapter = getAdapter('msn', {});
    expect(adapter.provider).toBe('msn');
  });

  it('auto-detects MSN Weather from attribution + alerts list', () => {
    const adapter = getAdapter(undefined, {
      attribution: 'Data provided by MSN Weather (Microsoft)',
      alerts: [],
    });
    expect(adapter.provider).toBe('msn');
  });

  it('returns DWD adapter for explicit dwd provider', () => {
    const adapter = getAdapter('dwd', {});
    expect(adapter.provider).toBe('dwd');
  });

  it('returns CAP adapter for explicit cap provider', () => {
    const adapter = getAdapter('cap', {});
    expect(adapter.provider).toBe('cap');
  });

  it('auto-detects CAP from incident_platform_version', () => {
    const adapter = getAdapter(undefined, {
      incident_platform_version: '1.0',
      id: 'urn:oid:abc',
      event: 'Tornado Warning',
      severity: 'Severe',
      severity_normalized: 'severe',
    });
    expect(adapter.provider).toBe('cap');
  });

  it('auto-detects DWD from warning_count and region_name', () => {
    const adapter = getAdapter(undefined, {
      warning_count: 1,
      region_name: 'Stadt Hamburg',
      region_id: '813073047',
      warning_1: {
        headline: 'Amtliche WARNUNG vor WINDBÖEN',
        level: 1,
        color: '#FFFF00',
        event: 'WINDBÖEN',
        event_code: 31,
        start_time: '2026-04-01T08:00:00+02:00',
        end_time: '2026-04-01T18:00:00+02:00',
      },
    });
    expect(adapter.provider).toBe('dwd');
  });

  it('returns MeteoSwiss adapter for explicit meteoswiss provider', () => {
    const adapter = getAdapter('meteoswiss', {});
    expect(adapter.provider).toBe('meteoswiss');
  });

  it('auto-detects MeteoSwiss from the parallel-array triple', () => {
    const adapter = getAdapter(undefined, {
      attribution: 'Source: MeteoSwiss',
      warning_types: ['Wind'],
      warning_levels: ['Severe hazard'],
      warning_levels_numeric: [4],
      warning_valid_from: ['2026-06-04T08:00:00+00:00'],
      warning_valid_to: ['2026-06-04T18:00:00+00:00'],
      warning_texts: ['Strong wind gusts.'],
    });
    expect(adapter.provider).toBe('meteoswiss');
  });

  it('returns ECCC adapter for explicit eccc provider', () => {
    const adapter = getAdapter('eccc', {});
    expect(adapter.provider).toBe('eccc');
  });

  it('auto-detects ECCC from English attribution', () => {
    const adapter = getAdapter(undefined, {
      attribution: 'Data provided by Environment Canada',
      alerts: [],
    });
    expect(adapter.provider).toBe('eccc');
  });

  it('auto-detects ECCC from French attribution', () => {
    const adapter = getAdapter(undefined, {
      attribution: 'Données fournies par Environnement Canada',
      alerts: [],
    });
    expect(adapter.provider).toBe('eccc');
  });

  it('returns NSW RFS adapter for explicit nsw_rfs provider', () => {
    const adapter = getAdapter('nsw_rfs', {});
    expect(adapter.provider).toBe('nsw_rfs');
  });

  it('auto-detects NSW RFS from category + status + responsible_agency', () => {
    const adapter = getAdapter(undefined, {
      category: 'Advice',
      status: 'Being controlled',
      responsible_agency: 'Rural Fire Service',
      type: 'Bush Fire',
      external_id: 'https://www.rfs.nsw.gov.au/incident/1234',
    });
    expect(adapter.provider).toBe('nsw_rfs');
  });

  it('returns INMET adapter for explicit inmet provider', () => {
    const adapter = getAdapter('inmet', {});
    expect(adapter.provider).toBe('inmet');
  });

  it('auto-detects INMET from source + alert attributes', () => {
    const adapter = getAdapter(undefined, {
      source: 'inmet',
      alert_id: 12345,
      description: 'Chuvas Intensas',
      severity: 'Perigo',
    });
    expect(adapter.provider).toBe('inmet');
  });

  it('returns NINA adapter for explicit nina provider', () => {
    const adapter = getAdapter('nina', {});
    expect(adapter.provider).toBe('nina');
  });

  it('auto-detects NINA from recommended_actions + affected_areas + id', () => {
    const adapter = getAdapter(undefined, {
      headline: 'Amtliche WARNUNG vor extremer HITZE',
      recommended_actions: 'Trinken Sie ausreichend Wasser.',
      affected_areas: 'Stadt Roßwein, Gemeinde Rossau und 1144 weitere.',
      id: 'dwd.2.49.0.0.276.0.DWD.PVW.1785741840000.081e027b.MUL',
    });
    expect(adapter.provider).toBe('nina');
  });

  it('defaults to NWS when attributes are ambiguous', () => {
    const adapter = getAdapter(undefined, {});
    expect(adapter.provider).toBe('nws');
  });
});

describe('canHandleAny', () => {
  it('returns true for NWS attributes with alerts', () => {
    expect(canHandleAny({ Alerts: [{ Event: 'Tornado Warning', Severity: 'Extreme' }] })).toBe(true);
  });

  it('returns true for empty NWS Alerts array', () => {
    expect(canHandleAny({ Alerts: [] })).toBe(true);
  });

  it('returns true for BoM attributes', () => {
    expect(canHandleAny({
      warnings: [{ warning_group_type: 'major', issue_time: '2026-03-06T10:00:00Z' }],
    })).toBe(true);
  });

  it('returns true for MeteoAlarm attributes', () => {
    expect(canHandleAny({
      awareness_level: '3; orange; Severe',
      awareness_type: '1; Wind',
    })).toBe(true);
  });

  it('returns true for PirateWeather attributes', () => {
    expect(canHandleAny({ attribution: 'Data provided by Pirate Weather' })).toBe(true);
  });

  it('returns true for MSN Weather alert entities', () => {
    const attribution = 'Data provided by MSN Weather (Microsoft)';
    expect(canHandleAny({ attribution, alerts: [] })).toBe(true);
    expect(canHandleAny({ attribution, all_alerts: [] })).toBe(true);
  });

  it('returns false for MSN Weather entities that carry no alert list', () => {
    expect(canHandleAny({
      attribution: 'Data provided by MSN Weather (Microsoft)',
      device_class: 'temperature',
    })).toBe(false);
  });

  it('returns true for CAP Alerts attributes', () => {
    expect(canHandleAny({
      incident_platform_version: '1.0',
      id: 'urn:oid:abc',
    })).toBe(true);
  });

  it('returns true for ECCC attributes (English attribution)', () => {
    expect(canHandleAny({ attribution: 'Data provided by Environment Canada' })).toBe(true);
  });

  it('returns true for ECCC attributes (French attribution)', () => {
    expect(canHandleAny({ attribution: 'Données fournies par Environnement Canada' })).toBe(true);
  });

  it('returns true for MeteoSwiss attributes', () => {
    expect(canHandleAny({
      warning_types: [],
      warning_levels_numeric: [],
      warning_valid_from: [],
    })).toBe(true);
  });

  it('returns true for NSW RFS attributes', () => {
    expect(canHandleAny({
      category: 'Advice',
      status: 'Being controlled',
      responsible_agency: 'Rural Fire Service',
    })).toBe(true);
  });

  it('returns true for INMET attributes', () => {
    expect(canHandleAny({
      source: 'inmet',
      alert_id: '12345',
      description: 'Chuvas Intensas',
      severity: 'Perigo',
    })).toBe(true);
  });

  it('returns true for NINA attributes', () => {
    expect(canHandleAny({
      recommended_actions: 'Trinken Sie ausreichend Wasser.',
      affected_areas: 'Stadt Roßwein und 1144 weitere.',
      id: 'dwd.2.49.0.0.276.0.DWD.PVW.1785741840000.081e027b.MUL',
    })).toBe(true);
  });

  it('returns false for an idle NINA warning slot', () => {
    // Empty attributes must stay unrecognised so device-mode collection reads
    // an all-idle NINA region as "no active alerts", not as a dark source.
    expect(canHandleAny({})).toBe(false);
  });

  it('returns false for a generic geo_location quake entity', () => {
    expect(canHandleAny({ external_id: 'us7000abcd', magnitude: 5.1 })).toBe(false);
  });

  it('returns false for unrelated attributes', () => {
    expect(canHandleAny({ temperature: 72, humidity: 45 })).toBe(false);
  });
});

describe('ENTITY_NAME_PATTERNS', () => {
  const matches = (id: string) => ENTITY_NAME_PATTERNS.some(p => p.test(id));

  it('matches NWS alert entity names', () => {
    expect(matches('sensor.nws_alerts')).toBe(true);
    expect(matches('sensor.nws_alerts_alerts')).toBe(true);
  });

  it('matches warning entity names', () => {
    expect(matches('sensor.bom_brisbane_warnings')).toBe(true);
  });

  it('matches ECCC alert entity names', () => {
    expect(matches('sensor.marathon_alerts')).toBe(true);
  });

  it('matches MeteoAlarm binary sensor', () => {
    expect(matches('binary_sensor.meteoalarm_wind')).toBe(true);
  });

  it('matches NINA warning slots in both name languages', () => {
    // HA slugs the entity_id from the name it translated at creation time, so
    // the slot reads `warning_1` on an English instance and `warnung_1` on a
    // German one. Idle slots publish no attributes, so this pattern is the only
    // thing keeping them selectable in the editor before a warning lands.
    expect(matches('binary_sensor.mittelfranken_warning_1')).toBe(true);
    expect(matches('binary_sensor.mittelfranken_warnung_1')).toBe(true);
    expect(matches('binary_sensor.stadt_und_landkreis_hof_warnung_10')).toBe(true);
  });

  it('does not match the NINA per-field diagnostic sensors', () => {
    expect(matches('sensor.mittelfranken_headline_1')).toBe(false);
    expect(matches('sensor.mittelfranken_severity_1')).toBe(false);
  });

  it('does not match unrelated sensors', () => {
    expect(matches('sensor.temperature')).toBe(false);
    expect(matches('sensor.nws_forecast')).toBe(false);
  });

  it('matches DWD weather warnings entity', () => {
    expect(matches('sensor.dwd_weather_warnings_hamburg_current')).toBe(true);
  });

  it('matches MeteoSwiss weather warnings entity', () => {
    expect(matches('sensor.weather_warnings_at_8000')).toBe(true);
  });

  it('matches CAP Alerts per-alert entity (device-slug prefixed form)', () => {
    expect(matches('sensor.cap_alerts_meteoalarm_germany_cap_alert_frost_ccd3fb06')).toBe(true);
    expect(matches('sensor.cap_alerts_nws_pkz730_cap_alert_tornado_warning_a1b2c3d4')).toBe(true);
  });

  it('matches CAP Alerts per-alert entity (bare suggested-object-id form)', () => {
    expect(matches('sensor.cap_alert_tornado_warning_a1b2c3d4')).toBe(true);
  });

  it('does not match CAP Alerts diagnostic entities', () => {
    expect(matches('sensor.cap_alerts_meteoalarm_germany_alert_count')).toBe(false);
    expect(matches('sensor.cap_alerts_meteoalarm_germany_last_updated')).toBe(false);
    expect(matches('sensor.cap_alerts_count')).toBe(false);
    expect(matches('sensor.cap_alerts_last_updated')).toBe(false);
  });

  it('does not match metadata entities with alert in the middle', () => {
    expect(matches('sensor.nws_alerts_last_updated')).toBe(false);
  });
});

describe('pointCapableProviders', () => {
  it('lists exactly the adapters that can populate WeatherAlert.point', () => {
    // INMET populates `point` but its coordinates are the configured city,
    // not the alert, so it is deliberately absent here.
    expect([...pointCapableProviders()].sort()).toEqual(['cap', 'nsw_rfs']);
  });
});
