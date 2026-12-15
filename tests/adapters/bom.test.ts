import { describe, it, expect } from 'vitest';
import { BomAdapter } from '../../src/adapters/bom';
import type { BomWarning } from '../../src/types';
import type { Overrides } from '../types';

function makeBomAttributes(warnings: Overrides<BomWarning>[] = []): Record<string, unknown> {
  const defaults: BomWarning = {
    id: 'NSW_IDN12345',
    area_id: 'NSW_ME001',
    type: 'severe_thunderstorm_warning',
    title: 'Severe Thunderstorm Warning for Metropolitan',
    short_title: 'Severe Thunderstorm',
    state: 'NSW',
    warning_group_type: 'major',
    issue_time: '2026-03-06T14:30:00Z',
    expiry_time: '2026-03-06T20:00:00Z',
    phase: 'new',
  };

  return {
    warnings: warnings.map(w => ({ ...defaults, ...w })),
    attribution: 'Data provided by the Australian Bureau of Meteorology',
    metadata: { response_timestamp: '2026-03-06T15:00:00Z' },
  };
}

describe('BomAdapter', () => {
  const adapter = new BomAdapter();

  describe('canHandle', () => {
    it('returns true for attributes with BoM-shaped warnings', () => {
      expect(adapter.canHandle(makeBomAttributes([{}]))).toBe(true);
    });

    it('returns true for empty warnings with BoM attribution', () => {
      expect(adapter.canHandle({
        warnings: [],
        attribution: 'Data provided by the Australian Bureau of Meteorology',
      })).toBe(true);
    });

    it('returns false for empty warnings without BoM attribution', () => {
      expect(adapter.canHandle({ warnings: [] })).toBe(false);
    });

    it('returns false for NWS-shaped attributes', () => {
      expect(adapter.canHandle({
        Alerts: [{ Event: 'Tornado', Severity: 'Extreme' }],
      })).toBe(false);
    });

    it('returns false for missing warnings', () => {
      expect(adapter.canHandle({})).toBe(false);
    });
  });

  describe('parseAlerts', () => {
    it('normalizes BoM warnings to WeatherAlert format', () => {
      const attrs = makeBomAttributes([{}]);
      const alerts = adapter.parseAlerts(attrs);
      expect(alerts).toHaveLength(1);
      const a = alerts[0];
      expect(a.id).toBe('NSW_IDN12345');
      expect(a.event).toBe('Severe Thunderstorm Warning for Metropolitan');
      expect(a.provider).toBe('bom');
      expect(a.phase).toBe('New');
      expect(a.severityInferred).toBe(true);
      expect(a.certaintyInferred).toBe(false);
    });

    it('maps severity from title keywords', () => {
      const attrs = makeBomAttributes([
        { id: '1', title: 'Major Flood Warning for the Georgina River' },
        { id: '2', title: 'Minor Flood Warning for the Paroo River' },
        { id: '3', title: 'Moderate Flood Warning for the Diamantina River' },
        { id: '4', title: 'Severe Thunderstorm Warning for Metropolitan' },
        { id: '5', title: 'Initial Minor Flood Warning for the Herbert River' },
      ]);
      const alerts = adapter.parseAlerts(attrs);
      expect(alerts[0].severity).toBe('severe');     // "Major" in title
      expect(alerts[0].severityLabel).toBe('Major');
      expect(alerts[1].severity).toBe('minor');      // "Minor" in title
      expect(alerts[1].severityLabel).toBe('Minor');
      expect(alerts[2].severity).toBe('moderate');   // "Moderate" in title
      expect(alerts[2].severityLabel).toBe('Moderate');
      expect(alerts[3].severity).toBe('severe');     // "Severe" in title
      expect(alerts[3].severityLabel).toBe('Severe');
      expect(alerts[4].severity).toBe('minor');      // "Minor" in title
      expect(alerts[4].severityLabel).toBe('Minor');
    });

    it('maps severity from title for tropical cyclone', () => {
      const attrs = makeBomAttributes([
        { id: '1', title: 'Tropical Cyclone Warning for Cairns' },
      ]);
      const a = adapter.parseAlerts(attrs)[0];
      expect(a.severity).toBe('extreme');
      expect(a.severityLabel).toBe('Extreme');
    });

    it('falls back to type when title has no severity keyword', () => {
      const attrs = makeBomAttributes([
        { id: '1', title: 'Flood Warning for the Nicholson and Albert Rivers', type: 'flood_warning', warning_group_type: 'major' },
        { id: '2', title: 'Flood Warning for the Inland Rivers SA', type: 'flood_warning', warning_group_type: 'minor' },
      ]);
      const alerts = adapter.parseAlerts(attrs);
      expect(alerts[0].severity).toBe('moderate');   // no keyword in title, major group fallback
      expect(alerts[0].severityLabel).toBe('Major'); // title-cased warning_group_type
      expect(alerts[1].severity).toBe('minor');      // no keyword in title, minor group fallback
      expect(alerts[1].severityLabel).toBe('Minor'); // title-cased warning_group_type
    });

    it('falls back to type field for severity when title is empty', () => {
      const attrs = makeBomAttributes([
        { id: '1', title: '', short_title: '', type: 'severe_thunderstorm_warning', warning_group_type: 'major' },
        { id: '2', title: '', short_title: '', type: 'fire_weather_warning', warning_group_type: 'major' },
        { id: '3', title: '', short_title: '', type: 'tropical_cyclone_warning', warning_group_type: 'major' },
        { id: '4', title: '', short_title: '', type: 'frost_warning', warning_group_type: 'minor' },
      ]);
      const alerts = adapter.parseAlerts(attrs);
      expect(alerts[0].severity).toBe('severe');     // "severe" in type-derived title
      expect(alerts[1].severity).toBe('severe');     // "fire_weather" in type fallback
      expect(alerts[2].severity).toBe('extreme');    // "tropical cyclone" in type-derived title
      expect(alerts[3].severity).toBe('minor');      // minor group fallback
    });

    it('parses ISO 8601 timestamps with timezone offsets', () => {
      const attrs = makeBomAttributes([{
        issue_time: '2026-03-06T14:30:00+10:00',
        expiry_time: '2026-03-06T20:00:00+10:00',
      }]);
      const alerts = adapter.parseAlerts(attrs);
      expect(alerts[0].sentTs).toBeGreaterThan(0);
      expect(alerts[0].onsetTs).toBe(alerts[0].sentTs); // BoM: onset = issue time
      expect(alerts[0].endsTs).toBeGreaterThan(alerts[0].sentTs);
    });

    it('filters out cancelled warnings', () => {
      const attrs = makeBomAttributes([
        { id: 'active', phase: 'new' },
        { id: 'cancelled', phase: 'cancelled' },
      ]);
      const alerts = adapter.parseAlerts(attrs);
      expect(alerts).toHaveLength(1);
      expect(alerts[0].id).toBe('active');
    });

    it('constructs direct warning URL from area_id and type', () => {
      const attrs = makeBomAttributes([{
        id: 'NSW_FL049_IDN36503',
        area_id: 'NSW_FL049',
        type: 'flood_watch',
      }]);
      const alerts = adapter.parseAlerts(attrs);
      expect(alerts[0].url).toBe('https://www.bom.gov.au/warning/flood-watch/IDN36503');
    });

    it('falls back to warnings landing page when area_id is absent', () => {
      const attrs = makeBomAttributes([{ area_id: undefined, state: 'NSW' }]);
      const alerts = adapter.parseAlerts(attrs);
      expect(alerts[0].url).toBe('https://www.bom.gov.au/weather-and-climate/warnings-and-alerts');
    });

    it('handles missing expiry_time', () => {
      const attrs = makeBomAttributes([{ expiry_time: '' }]);
      const alerts = adapter.parseAlerts(attrs);
      expect(alerts[0].endsTs).toBe(0);
    });

    it('returns empty array for missing warnings attribute', () => {
      expect(adapter.parseAlerts({})).toEqual([]);
    });

    it('maps area_id to uppercase zones array', () => {
      const attrs = makeBomAttributes([{ area_id: 'NSW_FL049' }]);
      const alerts = adapter.parseAlerts(attrs);
      expect(alerts[0].zones).toEqual(['NSW_FL049']);
    });

    it('produces empty zones when area_id is absent', () => {
      const attrs = makeBomAttributes([{ area_id: undefined }]);
      const alerts = adapter.parseAlerts(attrs);
      expect(alerts[0].zones).toEqual([]);
    });

    it('passes description and advice through when the sensor sends them (#446)', () => {
      const a = adapter.parseAlerts(makeBomAttributes([{
        description: 'parts of the Metropolitan area.',
        advice: 'Move or stay indoors.',
        instructions: 'Ignored while advice is present.',
      }]))[0];
      expect(a.description).toBe('parts of the Metropolitan area.');
      expect(a.instruction).toBe('Move or stay indoors.');
    });

    it('falls back to instructions when advice is absent', () => {
      const a = adapter.parseAlerts(makeBomAttributes([{ instructions: 'Close doors and windows.' }]))[0];
      expect(a.instruction).toBe('Close doors and windows.');
    });

    it('leaves the text empty when the sensor sends none', () => {
      const a = adapter.parseAlerts(makeBomAttributes([{}]))[0];
      expect(a.description).toBe('');
      expect(a.instruction).toBe('');
    });

    it('uses area_name for the area, else the state', () => {
      expect(adapter.parseAlerts(makeBomAttributes([{ area_name: 'Metropolitan' }]))[0].areaDesc).toBe('Metropolitan');
      expect(adapter.parseAlerts(makeBomAttributes([{}]))[0].areaDesc).toBe('NSW');
    });

    it('uses title fallback chain', () => {
      const attrs = makeBomAttributes([{ title: '', short_title: 'Short', type: 'flood_watch' }]);
      const alerts = adapter.parseAlerts(attrs);
      expect(alerts[0].event).toBe('Short');

      const attrs2 = makeBomAttributes([{ title: '', short_title: '', type: 'flood_watch' }]);
      const alerts2 = adapter.parseAlerts(attrs2);
      expect(alerts2[0].event).toBe('flood watch');
    });
  });
});

// bureau_of_meteorology 2.0 reads BoM's new API: no warning_group_type,
// short_title, area_id or state, and markup in some titles (#494). The shape
// is the integration's mapped list item, the title the one in the report.
describe('BomAdapter on a bureau_of_meteorology 2.0 sensor', () => {
  const adapter = new BomAdapter();
  const v2 = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
    warnings: [{
      id: 'IDN21033',
      issue_datetime_utc: '2026-12-15T04:56:00Z',
      expires_datetime_utc: '2026-12-15T07:56:00Z',
      issue_time: '2026-12-15T04:56:00Z',
      expiry_time: '2026-12-15T07:56:00Z',
      title: '<p>Detailed Severe Thunderstorm Warning</p> <p>for INTENSE RAINFALL, DAMAGING WINDS and LARGE HAILSTONES</p>',
      sub_title: null,
      severity_code: ['STD'],
      issue_type: 'Update',
      phase: 'update',
      type: 'severe_thunderstorm_warning',
      area_state_code: 'NSW',
      ...over,
    }],
    attribution: 'Data provided by the Australian Bureau of Meteorology',
  });

  it('detects the sensor while it holds a warning', () => {
    expect(adapter.canHandle(v2())).toBe(true);
  });

  it('still refuses a warnings list that is not BoM-shaped', () => {
    expect(adapter.canHandle({ warnings: [{ id: 'x', issue_time: '2026-12-15T04:56:00Z' }] })).toBe(false);
  });

  it('reads a marked-up title as the name and its phenomena line', () => {
    const a = adapter.parseAlerts(v2())[0];
    expect(a.event).toBe('Detailed Severe Thunderstorm Warning');
    expect(a.headline).toBe('for INTENSE RAINFALL, DAMAGING WINDS and LARGE HAILSTONES');
    expect(a.severity).toBe('severe');
    expect(a.phase).toBe('Updated');
  });

  it('keeps a one-paragraph title whole, with the title as its headline', () => {
    const a = adapter.parseAlerts(v2({ title: '<p>Severe Weather Warning</p>\n<p></p>' }))[0];
    expect(a.event).toBe('Severe Weather Warning');
    expect(a.headline).toBe('Severe Weather Warning');
  });

  it('labels a first issue, which 2.0 calls "alert", as New', () => {
    expect(adapter.parseAlerts(v2({ issue_type: 'Alert', phase: 'alert' }))[0].phase).toBe('New');
  });

  it('takes the tier from severity_code when it names one', () => {
    const heat = (codes: unknown) => adapter.parseAlerts(v2({ title: 'Heatwave warning', type: 'heatwave_warning', severity_code: codes }))[0];
    expect(heat(['SEV'])).toMatchObject({ severity: 'severe', severityLabel: 'Severe', severityInferred: false });
    expect(heat(['EXT', 'SEV'])).toMatchObject({ severity: 'extreme', severityInferred: false });
    expect(heat('sev').severity).toBe('severe');
  });

  it('falls back to the title for a code that names no tier', () => {
    expect(adapter.parseAlerts(v2())[0]).toMatchObject({ severity: 'severe', severityInferred: true });
    const marine = adapter.parseAlerts(v2({ title: 'Marine Wind Warning', type: 'marine_wind_warning', severity_code: ['STR'] }))[0];
    expect(marine).toMatchObject({ severity: 'minor', severityInferred: true });
    expect(adapter.parseAlerts(v2({ title: 'Heatwave warning', severity_code: null }))[0].severityInferred).toBe(true);
  });

  it('uses sub_title for the area, the state code without one', () => {
    expect(adapter.parseAlerts(v2())[0].areaDesc).toBe('NSW');
    expect(adapter.parseAlerts(v2({ sub_title: 'Queensland' }))[0].areaDesc).toBe('Queensland');
    expect(adapter.parseAlerts(v2({
      sub_title: '<p>Noosa and parts of Gympie and Somerset Council Areas.</p>\n<p></p>',
    }))[0].areaDesc).toBe('Noosa and parts of Gympie and Somerset Council Areas.');
  });

  it('links the warning\'s own page from the product id and kind', () => {
    expect(adapter.parseAlerts(v2())[0].url)
      .toBe('https://www.bom.gov.au/warning/severe-thunderstorm-warning/IDN21033');
    // An API code the integration did not map back to a name.
    expect(adapter.parseAlerts(v2({ id: 'IDQ21013', type: 'WHW' }))[0].url)
      .toBe('https://www.bom.gov.au/warning/heatwave-warning/IDQ21013');
  });

  it('links the landing page for a kind with no page, or an id that is no product code', () => {
    const landing = 'https://www.bom.gov.au/weather-and-climate/warnings-and-alerts';
    expect(adapter.parseAlerts(v2({ type: 'WTC' }))[0].url).toBe(landing);
    expect(adapter.parseAlerts(v2({ id: 'x/../y' }))[0].url).toBe(landing);
  });

  it('decodes entities and drops inline tags in a one-line field', () => {
    const a = adapter.parseAlerts(v2({
      title: 'Flood Watch &amp; Act <b>Hawkesbury</b> &#8211; Nepean',
      area_name: '<p>Metropolitan</p>\n<p></p>',
    }))[0];
    expect(a.event).toBe('Flood Watch & Act Hawkesbury \u2013 Nepean');
    expect(a.areaDesc).toBe('Metropolitan');
  });

  it('leaves a title without markup as sent', () => {
    expect(adapter.parseAlerts(v2({ title: 'Winds < 40 km/h, gusts > 60' }))[0].event)
      .toBe('Winds < 40 km/h, gusts > 60');
  });

  // The card renders body text through sanitizeAlertHtml(), markup included.
  it('passes description and advice through with their markup', () => {
    const a = adapter.parseAlerts(v2({
      description: '<p>Storms near A &amp; B.</p>',
      advice: '<ul><li>Move <b>indoors</b>.</li></ul>',
    }))[0];
    expect(a.description).toBe('<p>Storms near A &amp; B.</p>');
    expect(a.instruction).toBe('<ul><li>Move <b>indoors</b>.</li></ul>');
  });
});

// ha_bom_australia 2.x reads the same API and reshapes it: `type` and
// `warning_group_type` are both a slug of the title, `state` keeps its old
// name, and severity_code is dropped. Captured from a live sensor.
describe('BomAdapter on an ha_bom_australia 2.x sensor', () => {
  const adapter = new BomAdapter();
  const attrs = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
    warnings: [{
      id: 'IDN21013',
      title: 'Heatwave warning',
      type: 'heatwave_warning',
      warning_group_type: 'heatwave_warning',
      phase: 'new',
      issue_time: '2026-12-15T04:03:59Z',
      expiry_time: '2026-12-16T10:03:59Z',
      sub_title: 'New South Wales',
      state: 'NSW',
      ...over,
    }],
    attribution: 'Data provided by the Australian Bureau of Meteorology',
  });

  it('reads the live shape', () => {
    expect(adapter.canHandle(attrs())).toBe(true);
    expect(adapter.parseAlerts(attrs())[0]).toMatchObject({
      event: 'Heatwave warning',
      areaDesc: 'New South Wales',
      phase: 'New',
      severity: 'minor',
      severityInferred: true,
      url: 'https://www.bom.gov.au/warning/heatwave-warning/IDN21013',
    });
  });

  it('finds the kind inside a type slugged from a long title', () => {
    const a = adapter.parseAlerts(attrs({
      id: 'IDN36632',
      title: 'Final Flood Warning for the Paroo River (NSW)',
      type: 'final_flood_warning_for_the_paroo_river_nsw',
      warning_group_type: 'final_flood_warning_for_the_paroo_river_nsw',
      sub_title: 'at Willara Crossing and Wanaaring',
    }))[0];
    expect(a.url).toBe('https://www.bom.gov.au/warning/flood-warning/IDN36632');
    expect(a.areaDesc).toBe('at Willara Crossing and Wanaaring');
  });

  it('splits the same marked-up title', () => {
    const a = adapter.parseAlerts(attrs({
      title: '<p>Detailed Severe Thunderstorm Warning</p> <p>for LARGE HAILSTONES</p>',
      type: 'p_detailed_severe_thunderstorm_warning_p_p_for_large_hailstones_p',
    }))[0];
    expect(a.event).toBe('Detailed Severe Thunderstorm Warning');
    expect(a.headline).toBe('for LARGE HAILSTONES');
    expect(a.severity).toBe('severe');
  });
});

// Review finding 7: parsing runs inside the card's render, so a malformed
// warning must degrade, never throw.
describe('BomAdapter on a malformed feed', () => {
  const adapter = new BomAdapter();
  const base = {
    id: 'NSW_IDN1', area_id: 'NSW_ME001', type: 'flood_warning', title: 'Minor Flood Warning',
    short_title: 'Flood', state: 'NSW', warning_group_type: 'minor',
    issue_time: '2026-03-06T14:30:00Z', expiry_time: '2026-03-06T20:00:00Z', phase: 'new',
  };
  const parse = (...warnings: Record<string, unknown>[]) => adapter.parseAlerts({ warnings });
  const without = (keys: string[]) => Object.fromEntries(Object.entries(base).filter(([k]) => !keys.includes(k)));

  it('keeps a warning that lacks type, titles and group type', () => {
    const alerts = parse(without(['type', 'title', 'short_title', 'warning_group_type']));
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.id).toBe('NSW_IDN1');
    expect(alerts[0]?.severity).toBe('minor');
  });

  it('reads a non-string field as absent', () => {
    const alerts = parse({ ...base, type: 42, phase: null, title: ['x'], area_id: {} });
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.phase).toBe('');
    expect(alerts[0]?.zones).toEqual([]);
  });

  it('drops a warning with no id and keeps its siblings', () => {
    expect(parse(without(['id']), { ...base, id: 'NSW_IDN2' }).map(a => a.id)).toEqual(['NSW_IDN2']);
  });
});
