import { describe, it, expect } from 'vitest';
import { NwsAdapter } from '../../src/adapters/nws';
import type { NwsAlert } from '../../src/types';
import type { Overrides } from '../types';

function makeNwsAttributes(alerts: Overrides<NwsAlert>[] = []): Record<string, unknown> {
  const defaults: NwsAlert = {
    ID: 'urn:oid:2.49.0.1.840.0.test',
    Event: 'Tornado Warning',
    Severity: 'Extreme',
    Certainty: 'Observed',
    Urgency: 'Immediate',
    Sent: '2026-03-06T10:00:00-07:00',
    Onset: '2026-03-06T12:00:00-07:00',
    Ends: '2026-03-06T18:00:00-07:00',
    Expires: '',
    Description: 'A tornado has been sighted.',
    Instruction: 'Take shelter immediately.',
    URL: 'https://alerts.weather.gov/test',
    Headline: 'Tornado Warning issued March 6',
    AreaDesc: 'Denver County',
    AffectedZones: ['https://api.weather.gov/zones/forecast/COZ039'],
    Geocode: { UGC: ['COZ039'], SAME: ['008059'] },
  };

  return {
    Alerts: alerts.map(a => ({ ...defaults, ...a })),
  };
}

describe('NwsAdapter', () => {
  const adapter = new NwsAdapter();

  describe('canHandle', () => {
    it('returns true for attributes with Alerts array containing NWS-shaped objects', () => {
      expect(adapter.canHandle(makeNwsAttributes([{}]))).toBe(true);
    });

    it('returns true for empty Alerts array', () => {
      expect(adapter.canHandle({ Alerts: [] })).toBe(true);
    });

    it('returns false for non-array Alerts', () => {
      expect(adapter.canHandle({ Alerts: 'none' })).toBe(false);
    });

    it('returns false for missing Alerts', () => {
      expect(adapter.canHandle({})).toBe(false);
    });

    it('returns false for BoM-shaped warnings', () => {
      expect(adapter.canHandle({
        warnings: [{ warning_group_type: 'major', issue_time: '2026-03-06T10:00:00Z' }],
      })).toBe(false);
    });
  });

  describe('parseAlerts', () => {
    it('normalizes NWS alerts to WeatherAlert format', () => {
      const attrs = makeNwsAttributes([{ ID: 'test-1', Event: 'Tornado Warning', Severity: 'Extreme' }]);
      const alerts = adapter.parseAlerts(attrs);
      expect(alerts).toHaveLength(1);
      const a = alerts[0];
      expect(a.id).toBe('test-1');
      expect(a.event).toBe('Tornado Warning');
      expect(a.severity).toBe('extreme');
      expect(a.severityLabel).toBe('Extreme');
      expect(a.provider).toBe('nws');
      expect(a.phase).toBe('');
      expect(a.severityInferred).toBe(false);
      expect(a.certaintyInferred).toBe(false);
    });

    it('preserves original Severity casing in severityLabel', () => {
      const attrs = makeNwsAttributes([{ Severity: 'Moderate' }]);
      const alerts = adapter.parseAlerts(attrs);
      expect(alerts[0].severityLabel).toBe('Moderate');
    });

    it('falls back to title-cased enum when Severity is invalid', () => {
      const attrs = makeNwsAttributes([{ Severity: 'bogus' }]);
      const alerts = adapter.parseAlerts(attrs);
      expect(alerts[0].severity).toBe('unknown');
      expect(alerts[0].severityLabel).toBe('Unknown');
      expect(alerts[0].severityInferred).toBe(true);
    });

    it('falls back to title-cased enum when Severity is empty', () => {
      const attrs = makeNwsAttributes([{ Severity: '' }]);
      const alerts = adapter.parseAlerts(attrs);
      expect(alerts[0].severity).toBe('unknown');
      expect(alerts[0].severityLabel).toBe('Unknown');
      expect(alerts[0].severityInferred).toBe(true);
    });

    it('collects zones from AffectedZones and Geocode.UGC', () => {
      const attrs = makeNwsAttributes([{
        AffectedZones: ['https://api.weather.gov/zones/forecast/COZ039'],
        Geocode: { UGC: ['COC059', 'COZ039'] },
      }]);
      const alerts = adapter.parseAlerts(attrs);
      expect(alerts[0].zones).toContain('COZ039');
      expect(alerts[0].zones).toContain('COC059');
      // COZ039 should not be duplicated
      expect(alerts[0].zones.filter(z => z === 'COZ039')).toHaveLength(1);
    });

    it('reads Geometry into the polygon and the box that frames it', () => {
      const ring = [[-105.3, 39.9], [-105.1, 39.9], [-105.1, 40.1], [-105.3, 40.1], [-105.3, 39.9]];
      const attrs = makeNwsAttributes([{ Geometry: { type: 'Polygon', coordinates: [ring] } }]);
      const [alert] = adapter.parseAlerts(attrs);
      expect(alert.polygon).toEqual({ type: 'Polygon', coordinates: [ring] });
      expect(alert.bbox).toEqual([-105.3, 39.9, -105.1, 40.1]);
      // Nothing to fetch, and an area is not a point.
      expect(alert.geometryRef).toBeUndefined();
      expect(alert.point).toBeUndefined();
    });

    it.each([
      ['null, a zone-based alert', null],
      ['absent, an older integration', undefined],
      ['malformed', { type: 'Polygon', coordinates: 'x' }],
      ['not a polygon', { type: 'Point', coordinates: [-105.2, 40.0] }],
    ])('keeps the alert and gives it no map when Geometry is %s', (_name, Geometry) => {
      const alerts = adapter.parseAlerts(makeNwsAttributes([{ Geometry }]));
      expect(alerts).toHaveLength(1);
      expect(alerts[0].event).toBe('Tornado Warning');
      expect('polygon' in alerts[0]).toBe(false);
      expect('bbox' in alerts[0]).toBe(false);
    });

    it('skips non-string zone entries without throwing', () => {
      const attrs = makeNwsAttributes([{
        // Malformed payload: null / numeric entries mixed with valid ones.
        AffectedZones: ['https://api.weather.gov/zones/forecast/COZ039', null, 42] as unknown as string[],
        Geocode: { UGC: ['COC059', null] as unknown as string[] },
      }]);
      const alerts = adapter.parseAlerts(attrs);
      expect(alerts[0].zones).toContain('COZ039');
      expect(alerts[0].zones).toContain('COC059');
      expect(alerts[0].zones).toHaveLength(2);
    });

    it('skips non-object entries in the Alerts array', () => {
      const valid = makeNwsAttributes([{ Event: 'Tornado Warning' }]);
      const attrs = { Alerts: [null, 'oops', (valid.Alerts as unknown[])[0]] };
      const alerts = adapter.parseAlerts(attrs);
      expect(alerts).toHaveLength(1);
      expect(alerts[0].event).toBe('Tornado Warning');
    });

    it('parses timestamps to Unix seconds', () => {
      const attrs = makeNwsAttributes([{
        Sent: '2026-03-06T10:00:00Z',
        Onset: '2026-03-06T12:00:00Z',
        Ends: '2026-03-06T18:00:00Z',
      }]);
      const alerts = adapter.parseAlerts(attrs);
      expect(alerts[0].sentTs).toBeGreaterThan(0);
      expect(alerts[0].onsetTs).toBeGreaterThan(0);
      expect(alerts[0].endsTs).toBeGreaterThan(0);
      expect(alerts[0].onsetTs).toBeGreaterThan(alerts[0].sentTs);
    });

    it('falls back to Expires when Ends is empty', () => {
      const attrs = makeNwsAttributes([{
        Ends: '',
        Expires: '2026-03-06T20:00:00Z',
      }]);
      const alerts = adapter.parseAlerts(attrs);
      expect(alerts[0].endsTs).toBeGreaterThan(0);
      expect(alerts[0].endsAtHazardEnd).toBe(false);
    });

    it('marks an end taken from Ends as the hazard end', () => {
      const attrs = makeNwsAttributes([{
        Ends: '2026-03-06T18:00:00Z',
        Expires: '2026-03-06T14:00:00Z',
      }]);
      const alert = adapter.parseAlerts(attrs)[0];
      expect(alert.endsTs).toBe(Date.parse('2026-03-06T18:00:00Z') / 1000);
      expect(alert.endsAtHazardEnd).toBe(true);
    });

    it('returns empty array for missing Alerts attribute', () => {
      expect(adapter.parseAlerts({})).toEqual([]);
    });

    describe('nws_alerts integration compatibility (optional fields)', () => {
      it('marks only the exact CAP Test status as a test bulletin', () => {
        const attrs = makeNwsAttributes([
          { Status: 'Test' }, { Status: 'Actual' }, { Status: 'Exercise' },
          { Status: 'test' }, { Status: ' Test ' }, {},
        ]);
        expect(adapter.parseAlerts(attrs).map(a => a.isTest)).toEqual([true, false, false, false, false, false]);
      });

      it('falls back to AreasAffected when AreaDesc is absent', () => {
        const attrs = makeNwsAttributes([{
          AreaDesc: undefined,
          AreasAffected: 'Denver County; Adams County',
        }]);
        const alerts = adapter.parseAlerts(attrs);
        expect(alerts[0].areaDesc).toBe('Denver County; Adams County');
      });

      it('prefers AreaDesc over AreasAffected when both are present', () => {
        const attrs = makeNwsAttributes([{
          AreaDesc: 'Denver County',
          AreasAffected: 'Denver County; Adams County',
        }]);
        const alerts = adapter.parseAlerts(attrs);
        expect(alerts[0].areaDesc).toBe('Denver County');
      });

      it('returns empty areaDesc when both AreaDesc and AreasAffected are absent', () => {
        const attrs = makeNwsAttributes([{
          AreaDesc: undefined,
          AreasAffected: undefined,
        }]);
        const alerts = adapter.parseAlerts(attrs);
        expect(alerts[0].areaDesc).toBe('');
      });

      it('handles missing Certainty and Urgency', () => {
        const attrs = makeNwsAttributes([{
          Certainty: undefined,
          Urgency: undefined,
        }]);
        const alerts = adapter.parseAlerts(attrs);
        expect(alerts[0].certainty).toBe('');
        expect(alerts[0].urgency).toBe('');
      });

      it('passes through NWSCode as eventCode (v6.6+)', () => {
        const attrs = makeNwsAttributes([{ NWSCode: 'TOW' }]);
        const alerts = adapter.parseAlerts(attrs);
        expect(alerts[0].eventCode).toBe('TOW');
      });

      it('returns empty eventCode when NWSCode is absent (pre-v6.6)', () => {
        const attrs = makeNwsAttributes([{ NWSCode: undefined }]);
        const alerts = adapter.parseAlerts(attrs);
        expect(alerts[0].eventCode).toBe('');
      });

      describe('VTEC phase (v6.9+)', () => {
        const vtec = (action: string): string =>
          `/O.${action}.KPSR.EH.W.0006.240719T1700Z-240721T0300Z/`;

        it.each([
          ['NEW', 'New'],
          ['CON', 'Continued'],
          ['EXT', 'Extended'],
          ['EXB', 'Extended'],
          ['EXA', 'Expanded'],
          ['COR', 'Corrected'],
          ['EXP', 'Expiring'],
          ['ROU', ''],
          ['ZZZ', ''],
        ])('maps the %s action to "%s"', (action, label) => {
          const alerts = adapter.parseAlerts(makeNwsAttributes([{ VTEC: [vtec(action)] }]));
          expect(alerts[0].phase).toBe(label);
        });

        it.each([
          ['absent (pre-v6.9)', undefined],
          ['empty (non-VTEC product)', []],
          ['not an array', '/O.CON.KPSR.EH.W.0006.240719T1700Z-240721T0300Z/'],
          ['malformed strings', ['', 'O.CON', 42, null]],
        ])('leaves phase empty when VTEC is %s', (_name, value) => {
          const attrs = makeNwsAttributes([{}]);
          (attrs['Alerts'] as Record<string, unknown>[])[0]['VTEC'] = value;
          const alerts = adapter.parseAlerts(attrs);
          expect(alerts).toHaveLength(1);
          expect(alerts[0].phase).toBe('');
        });

        it('skips unparseable entries to reach the action', () => {
          const alerts = adapter.parseAlerts(makeNwsAttributes([{ VTEC: ['garbage', vtec('EXT')] }]));
          expect(alerts[0].phase).toBe('Extended');
        });

        it('drops cancelled and upgraded-away rows and keeps their siblings', () => {
          const alerts = adapter.parseAlerts(makeNwsAttributes([
            { ID: 'cancelled', VTEC: [vtec('CAN')] },
            { ID: 'live', VTEC: [vtec('CON')] },
            { ID: 'upgraded', VTEC: [vtec('UPG')] },
          ]));
          expect(alerts.map(a => a.id)).toEqual(['live']);
        });

        it('keeps a row that pairs an upgrade with its replacement event', () => {
          const alerts = adapter.parseAlerts(makeNwsAttributes([
            { ID: 'replacement', VTEC: [vtec('UPG'), vtec('NEW')] },
          ]));
          expect(alerts.map(a => a.id)).toEqual(['replacement']);
          expect(alerts[0].phase).toBe('New');
        });
      });

      it('returns empty zones when AffectedZones and Geocode are absent', () => {
        const attrs = makeNwsAttributes([{
          AffectedZones: undefined,
          Geocode: undefined,
        }]);
        const alerts = adapter.parseAlerts(attrs);
        expect(alerts[0].zones).toEqual([]);
      });
    });
  });
});
