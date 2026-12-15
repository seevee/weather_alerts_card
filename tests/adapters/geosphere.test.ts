import { describe, it, expect } from 'vitest';
import { reflowAlertText } from '../../src/utils';
import { GeoSphereAdapter, GEOSPHERE_WARNINGS_KEY, geosphereWarningKey } from '../../src/adapters/geosphere';

// Shapes follow core 2026.12's `geosphere_austria_warnings`: the level sensor's
// attributes and one `get_warnings` record. The texts are the Vienna snow
// warning of 2026-11-26, as the GeoSphere API served it.
const ATTRIBUTION = 'Data provided by GeoSphere Austria';
const OPTIONS = ['none', 'yellow', 'orange', 'red'];
const SENSOR = {
  type: 'snow',
  level: 'yellow',
  start: '2026-11-25T23:00:00+00:00',
  end: '2026-11-27T07:00:00+00:00',
  warning_id: 4876,
  device_class: 'enum',
  options: OPTIONS,
  attribution: ATTRIBUTION,
};
const IDLE = { device_class: 'enum', options: OPTIONS, attribution: ATTRIBUTION };
const COUNT = { state_class: 'measurement', unit_of_measurement: 'warnings', attribution: ATTRIBUTION };
const RECORD = {
  warning_id: 4876,
  change_id: 9,
  course_id: 1,
  type: 'snow',
  level: 'yellow',
  start: '2026-11-25T23:00:00+00:00',
  end: '2026-11-27T07:00:00+00:00',
  text: 'Gelbe Schneewarnung von Do, 26.11.2026 00:00 bis Fr, 27.11.2026 08:00',
  impacts: '* Schneeglätte auf den Straßen\r\n* Behinderungen im Verkehr',
  recommendations: '* Fahrweise anpassen\r\n* Mehr Zeit einplanen',
  meteo_text: 'Update Donnerstagabend: Der Schneefall lässt in der Nacht nach.',
  update_reason: '',
};
const withList = (...records: unknown[]): Record<string, unknown> => ({ ...SENSOR, [GEOSPHERE_WARNINGS_KEY]: records });

describe('GeoSphereAdapter', () => {
  const adapter = new GeoSphereAdapter();

  it('detects a level sensor, warned or idle', () => {
    expect(adapter.canHandle(SENSOR)).toBe(true);
    expect(adapter.canHandle(IDLE)).toBe(true);
  });

  it('does not claim the count sensors or another integration', () => {
    // Every entity of the integration carries the attribution.
    expect(adapter.canHandle(COUNT)).toBe(false);
    expect(adapter.canHandle({ ...SENSOR, attribution: 'Data provided by someone else' })).toBe(false);
    expect(adapter.canHandle({ warning_id: 1, type: 'snow' })).toBe(false);
  });

  it('keys a level sensor on the warning it shows', () => {
    expect(geosphereWarningKey(SENSOR)).toBe('4876|snow|yellow|2026-11-25T23:00:00+00:00|2026-11-27T07:00:00+00:00');
    expect(geosphereWarningKey({ ...SENSOR, level: 'orange' })).not.toBe(geosphereWarningKey(SENSOR));
    expect(geosphereWarningKey(IDLE)).toBeNull();
    expect(geosphereWarningKey(COUNT)).toBeNull();
    expect(geosphereWarningKey({ ...SENSOR, attribution: undefined })).toBeNull();
  });

  it('has nothing to show until the list is in hand', () => {
    expect(adapter.parseAlerts(SENSOR)).toEqual([]);
    expect(adapter.parseAlerts(IDLE)).toEqual([]);
  });

  it('parses a warning from the fetched list', () => {
    const [alert] = adapter.parseAlerts(withList(RECORD));
    expect(alert).toMatchObject({
      id: `geosphere_4876_${Date.parse(RECORD.start) / 1000}`,
      event: 'Gelbe Schneewarnung',
      headline: RECORD.text,
      severity: 'moderate',
      severityLabel: 'Yellow',
      severityInferred: false,
      onsetTs: Date.parse(RECORD.start) / 1000,
      endsTs: Date.parse(RECORD.end) / 1000,
      sentTs: 0,
      eventCode: 'snow',
      iconHint: 'snow',
      provider: 'geosphere',
      url: 'https://warnungen.zamg.at/',
    });
    expect(alert?.description).toBe(
      '• Schneeglätte auf den Straßen\n• Behinderungen im Verkehr\n\nUpdate Donnerstagabend: Der Schneefall lässt in der Nacht nach.',
    );
    expect(alert?.instruction).toBe('• Fahrweise anpassen\n• Mehr Zeit einplanen');
  });

  // The reflow joins `*` lines as NWS section headings; the feed means a list.
  it('keeps the list items apart through the text reflow', () => {
    const [alert] = adapter.parseAlerts(withList(RECORD));
    expect(reflowAlertText(alert?.instruction ?? '')).toBe('• Fahrweise anpassen\n• Mehr Zeit einplanen');
    expect(reflowAlertText(alert?.description ?? '').split('\n')).toHaveLength(4);
    // The text match against another provider's copy uses the feed's own text.
    expect(alert?.matchText).toBe(
      '* Schneeglätte auf den Straßen\n* Behinderungen im Verkehr\n\nUpdate Donnerstagabend: Der Schneefall lässt in der Nacht nach.',
    );
    const [plain] = adapter.parseAlerts(withList({ ...RECORD, impacts: '' }));
    expect(plain?.matchText).toBeUndefined();
  });

  it('maps the three levels and marks an unknown one inferred', () => {
    const severity = (level: string): [string, boolean] => {
      const [alert] = adapter.parseAlerts(withList({ ...RECORD, level }));
      return [alert?.severity ?? '', alert?.severityInferred ?? false];
    };
    expect(severity('yellow')).toEqual(['moderate', false]);
    expect(severity('orange')).toEqual(['severe', false]);
    expect(severity('red')).toEqual(['extreme', false]);
    expect(severity('violet')).toEqual(['unknown', true]);
  });

  it('names the event from the type when the title line is missing', () => {
    const [alert] = adapter.parseAlerts(withList({ ...RECORD, text: '', type: 'black_ice' }));
    expect(alert?.event).toBe('Black ice warning');
    expect(alert?.iconHint).toBe('ice');
    expect(alert?.headline).toBe('');
  });

  // Schildorn, 2026-12-12: two automatic thunderstorm warnings an hour apart,
  // as core 2026.12.2's serializer returned them. Same `warning_id`, a sentence
  // for `text`, every other text field empty.
  it('keeps automatic thunderstorm warnings that share a warning id apart', () => {
    const auto = {
      warning_id: 5, change_id: 0, course_id: 0, type: 'thunderstorm', level: 'yellow',
      text: 'Expect Thunderstorms.', impacts: '', recommendations: '', meteo_text: '', update_reason: '',
    };
    const alerts = adapter.parseAlerts(withList(
      { ...auto, start: '2026-12-12T14:00:00+00:00', end: '2026-12-12T15:00:00+00:00' },
      { ...auto, start: '2026-12-12T15:00:00+00:00', end: '2026-12-12T16:00:00+00:00' },
    ));
    expect(alerts.map(a => a.id)).toEqual(['geosphere_5_1797084000', 'geosphere_5_1797087600']);
    expect(alerts[0]).toMatchObject({
      event: 'Thunderstorm warning',
      headline: 'Expect Thunderstorms.',
      description: '',
      instruction: '',
      severity: 'moderate',
      iconHint: 'thunderstorm',
    });
  });

  it('keeps an English title line whole up to its window', () => {
    const [alert] = adapter.parseAlerts(withList({ ...RECORD, text: 'Yellow snow warning from Thu, 26.11.2026 00:00 to Fri, 27.11.2026 08:00' }));
    expect(alert?.event).toBe('Yellow snow warning');
  });

  // Wien-Innere Stadt, captured from the GeoSphere API 2026-12-11T06:52Z and
  // passed through pygeosphere-warnings 0.2.1 and core 2026.12.2's serializer.
  // The API was asked for German; core asks for English.
  it('parses a real forecaster warning', () => {
    const real = {
      "warning_id": 4890,
      "change_id": 0,
      "course_id": 1,
      "type": "storm",
      "level": "yellow",
      "start": "2026-12-11T06:00:00+00:00",
      "end": "2026-12-11T19:00:00+00:00",
      "text": "Gelbe Windwarnung von Fr, 11.12.2026 07:00 bis Fr, 11.12.2026 20:00",
      "impacts": "*  Äste können herabstürzen und Gegenstände herumgewirbelt werden.\r\n*  Erhöhte Unfallgefahr durch starken Seitenwind auf Brücken und exponierten Straßenzügen, insbesondere für LKW oder bei Fahrten mit großen Anhängern",
      "recommendations": "*  Seien Sie in Wäldern, Parks und Alleen achtsam, rechnen Sie mit herabstürzenden Ästen!\r\n*  Reduzieren Sie im Straßenverkehr auf Brücken und exponierten Straßenzügen die Geschwindigkeit, vermeiden Sie Überholmanöver und halten Sie Abstand!",
      "meteo_text": "Mit markantem Luftmassenwechsel und Kaltliftvorstoss verstärkte Böen bis 80 km/h",
      "update_reason": ""
    };
    const [alert] = adapter.parseAlerts(withList(real));
    expect(alert).toMatchObject({
      id: 'geosphere_4890_1796968800',
      event: 'Gelbe Windwarnung',
      headline: real.text,
      severity: 'moderate',
      eventCode: 'storm',
      iconHint: 'wind',
      endsTs: 1797015600,
    });
    // The feed puts two spaces after its list marker.
    expect(reflowAlertText(alert?.description ?? '').split('\n')).toEqual([
      '• Äste können herabstürzen und Gegenstände herumgewirbelt werden.',
      '• Erhöhte Unfallgefahr durch starken Seitenwind auf Brücken und exponierten Straßenzügen, insbesondere für LKW oder bei Fahrten mit großen Anhängern',
      '',
      'Mit markantem Luftmassenwechsel und Kaltliftvorstoss verstärkte Böen bis 80 km/h',
    ]);
    expect(reflowAlertText(alert?.instruction ?? '').split('\n')).toHaveLength(2);
  });

  it('keeps every warning of a list and skips what is not a record', () => {
    const alerts = adapter.parseAlerts(withList(RECORD, null, 'x', { ...RECORD, warning_id: 4901, type: 'storm', level: 'orange' }));
    expect(alerts.map(a => a.id.split('_')[1])).toEqual(['4876', '4901']);
    expect(alerts[1]?.iconHint).toBe('wind');
  });

  it('opts into same-id collapse', () => {
    expect(adapter.stableIds).toBe(true);
  });
});
