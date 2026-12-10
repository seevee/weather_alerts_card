import { describe, it, expect } from 'vitest';
import { NinaAdapter, isStrippedNinaSlot, ninaCivilIcon } from '../../src/adapters/nina';
import { getDisplayHeadline, getWeatherIcon, parseTimestamp } from '../../src/utils';

// Verbatim attributes of an active `binary_sensor` warning slot, contributed by
// @duczz on #234 (region name redacted upstream). Real DWD heat warning routed
// through NINA; `affected_areas` is truncated by the integration exactly as
// shown.
const SAMPLE: Record<string, unknown> = {
  headline: 'Amtliche WARNUNG vor extremer HITZE',
  description: 'Am Dienstag wird eine extreme Wärmebelastung erwartet.',
  sender: 'Zentrum für Medizin-Meteorologische Forschung',
  severity: 'Severe',
  recommended_actions: 'Hitzebelastung kann für den menschlichen Körper gefährlich werden und zu einer Vielzahl von gesundheitlichen Problemen führen. Vermeiden Sie nach Möglichkeit die Hitze, trinken Sie ausreichend Wasser und halten Sie die Innenräume kühl.',
  affected_areas: 'gemeindefreies Gebiet Zerzabelshofer Forst, gemeindefreies Gebiet Winkelhaid, Stadt Roßwein, Gemeinde Rossau, Stadt Weismain, Gemeinde Striegistal und 1144 weitere.',
  web: 'https://dwd.de/warnungen',
  id: 'dwd.2.49.0.0.276.0.DWD.PVW.1785741840000.081e027b-8b91-4e98-8c8d-ecbca01b9952.MUL',
  sent: '2026-08-03T09:23:29+02:00',
  start: '2026-08-03T09:24:00+02:00',
  expires: '2026-08-04T19:00:00+02:00',
  device_class: 'safety',
  friendly_name: 'xxxx Warnung 1',
};

function makeWarning(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...SAMPLE, ...overrides };
}

describe('NinaAdapter', () => {
  const adapter = new NinaAdapter();

  describe('canHandle', () => {
    it('accepts the contributed sample', () => {
      expect(adapter.canHandle(SAMPLE)).toBe(true);
    });

    it('accepts a warning with empty recommended_actions', () => {
      expect(adapter.canHandle(makeWarning({ recommended_actions: '' }))).toBe(true);
    });

    it('rejects an idle slot (empty attributes)', () => {
      // The integration returns {} from extra_state_attributes when is_on is
      // False — this is the guard that keeps an idle NINA region reading as
      // "no active alerts" rather than a degraded source.
      expect(adapter.canHandle({})).toBe(false);
    });

    it('rejects a slot missing affected_areas', () => {
      const attrs = makeWarning();
      delete attrs['affected_areas'];
      expect(adapter.canHandle(attrs)).toBe(false);
    });

    it('rejects a slot missing recommended_actions', () => {
      const attrs = makeWarning();
      delete attrs['recommended_actions'];
      expect(adapter.canHandle(attrs)).toBe(false);
    });

    it('rejects a NINA per-field diagnostic sensor', () => {
      // sensor.<region>_headline_1 and friends sit on the same device but hold
      // a single value with no alert attributes; device-mode collection must
      // skip them.
      expect(adapter.canHandle({ friendly_name: 'xxxx Headline 1' })).toBe(false);
    });

    it('rejects a CAP Alerts entity', () => {
      expect(adapter.canHandle({
        incident_platform_version: '1.0',
        id: 'urn:oid:2.49.0.1.276.0',
        instruction: 'Take shelter',
        area_desc: 'Berlin',
      })).toBe(false);
    });
  });

  // HA 2026.11 removed every attribute but `id` (core#161882). The shape below
  // is the reporter's occupied slot from #403.
  describe('isStrippedNinaSlot', () => {
    const STRIPPED = { id: SAMPLE['id'], device_class: 'safety', friendly_name: 'xxxx Warnung 1' };

    it('flags an occupied slot that carries only id', () => {
      expect(isStrippedNinaSlot('on', STRIPPED)).toBe(true);
      expect(adapter.parseAlerts(STRIPPED)).toEqual([]);
    });

    it('leaves an idle slot alone', () => {
      expect(isStrippedNinaSlot('off', { device_class: 'safety', friendly_name: 'xxxx Warnung 1' })).toBe(false);
    });

    it('leaves a full pre-2026.11 slot alone', () => {
      expect(isStrippedNinaSlot('on', SAMPLE)).toBe(false);
    });

    it('leaves an `on` binary sensor without an id alone', () => {
      expect(isStrippedNinaSlot('on', { device_class: 'safety', friendly_name: 'Smoke' })).toBe(false);
    });

    it('leaves a MeteoAlarm binary sensor alone', () => {
      expect(isStrippedNinaSlot('on', { awareness_level: '3; orange; Severe', awareness_type: '1; Wind', event: 'Wind' })).toBe(false);
    });
  });

  describe('parseAlerts', () => {
    it('returns nothing for an idle slot', () => {
      expect(adapter.parseAlerts({})).toEqual([]);
    });

    it('returns nothing when id is empty', () => {
      expect(adapter.parseAlerts(makeWarning({ id: '' }))).toEqual([]);
    });

    it('normalizes the contributed sample', () => {
      const [alert] = adapter.parseAlerts(SAMPLE);
      expect(alert.id).toBe(SAMPLE['id']);
      expect(alert.provider).toBe('nina');
      expect(alert.severity).toBe('severe');
      expect(alert.severityLabel).toBe('Severe');
      expect(alert.severityInferred).toBe(false);
      expect(alert.certainty).toBe('');
      expect(alert.urgency).toBe('');
      expect(alert.eventCode).toBe('');
      expect(alert.phase).toBe('');
      expect(alert.zones).toEqual([]);
      expect(alert.url).toBe('https://dwd.de/warnungen');
      expect(alert.areaDesc).toBe(SAMPLE['affected_areas']);
      expect(alert.instruction).toBe(SAMPLE['recommended_actions']);
    });

    it('maps sent/start/expires onto the progress timestamps', () => {
      const [alert] = adapter.parseAlerts(SAMPLE);
      expect(alert.sentTs).toBe(parseTimestamp('2026-08-03T09:23:29+02:00'));
      expect(alert.onsetTs).toBe(parseTimestamp('2026-08-03T09:24:00+02:00'));
      expect(alert.endsTs).toBe(parseTimestamp('2026-08-04T19:00:00+02:00'));
      expect(alert.endsTs).toBeGreaterThan(alert.onsetTs);
    });

    it('falls back to sent when start is empty', () => {
      // The integration writes '' (not null) when the message omits start.
      const [alert] = adapter.parseAlerts(makeWarning({ start: '' }));
      expect(alert.onsetTs).toBe(alert.sentTs);
      expect(alert.onsetTs).toBeGreaterThan(0);
    });

    it('leaves endsTs at 0 when expires is empty', () => {
      // 0 → hasEndTime false → the card's honest "ongoing", no fabricated bar.
      const [alert] = adapter.parseAlerts(makeWarning({ expires: '' }));
      expect(alert.endsTs).toBe(0);
    });

    it('appends the sender as an attribution paragraph', () => {
      const [alert] = adapter.parseAlerts(SAMPLE);
      expect(alert.description).toBe(
        'Am Dienstag wird eine extreme Wärmebelastung erwartet.'
        + '\n\nHerausgeber: Zentrum für Medizin-Meteorologische Forschung',
      );
    });

    it('emits the attribution alone when the message has no description', () => {
      const [alert] = adapter.parseAlerts(makeWarning({ description: '' }));
      expect(alert.description).toBe('Herausgeber: Zentrum für Medizin-Meteorologische Forschung');
    });

    it('leaves the description untouched when sender is empty', () => {
      const [alert] = adapter.parseAlerts(makeWarning({ sender: '' }));
      expect(alert.description).toBe('Am Dienstag wird eine extreme Wärmebelastung erwartet.');
    });

    it('drops a non-http web value', () => {
      expect(adapter.parseAlerts(makeWarning({ web: '' }))[0].url).toBe('');
      expect(adapter.parseAlerts(makeWarning({ web: 'javascript:alert(1)' }))[0].url).toBe('');
    });

    it('maps every NINA severity onto the card tiers', () => {
      const cases: [string, string, string][] = [
        ['Extreme', 'extreme', 'Extreme'],
        ['Severe', 'severe', 'Severe'],
        ['Moderate', 'moderate', 'Moderate'],
        ['Minor', 'minor', 'Minor'],
        ['Unknown', 'unknown', 'Unknown'],
      ];
      for (const [raw, severity, label] of cases) {
        const [alert] = adapter.parseAlerts(makeWarning({ severity: raw }));
        expect(alert.severity).toBe(severity);
        expect(alert.severityLabel).toBe(label);
        // The integration substitutes 'Unknown' itself, so nothing here is
        // adapter-inferred — the badge must never render the tilde.
        expect(alert.severityInferred).toBe(false);
      }
    });
  });

  describe('event derivation', () => {
    it('strips the DWD headline template down to the hazard', () => {
      const [alert] = adapter.parseAlerts(SAMPLE);
      expect(alert.event).toBe('Extremer Hitze');
      expect(alert.headline).toBe('Amtliche WARNUNG vor extremer HITZE');
    });

    it('keeps the full headline as the secondary line', () => {
      // event and headline differ, so the smart-dedup filter must not swallow
      // the headline row.
      const [alert] = adapter.parseAlerts(SAMPLE);
      expect(getDisplayHeadline(alert)).toBe('Amtliche WARNUNG vor extremer HITZE');
    });

    it.each([
      ['Amtliche UNWETTERWARNUNG vor SCHWEREM GEWITTER', 'Schwerem Gewitter'],
      ['Amtliche EXTREME UNWETTERWARNUNG vor ORKANBÖEN', 'Orkanböen'],
      ['Amtliche WARNUNG vor GLATTEIS', 'Glatteis'],
      ['Vorabinformation SCHWERES GEWITTER', 'Schweres Gewitter'],
      ['Warnung vor Waldbrandgefahr', 'Waldbrandgefahr'],
    ])('strips %s', (headline, expected) => {
      expect(adapter.parseAlerts(makeWarning({ headline }))[0].event).toBe(expected);
    });

    it('passes non-DWD sender headlines through verbatim', () => {
      // NINA also carries LHP, MoWaS, KATWARN and BIWAPP messages, whose
      // headlines are free prose with no template to strip.
      const headline = 'Bombenfund in der Innenstadt - Evakuierung';
      const [alert] = adapter.parseAlerts(makeWarning({ headline }));
      expect(alert.event).toBe(headline);
      // event === headline, so the headline row collapses instead of repeating.
      expect(getDisplayHeadline(alert)).toBe('');
    });

    it('keeps the headline when the template leaves nothing behind', () => {
      const [alert] = adapter.parseAlerts(makeWarning({ headline: 'Amtliche WARNUNG' }));
      expect(alert.event).toBe('Amtliche WARNUNG');
    });

    it('falls back to a generic event when the headline is empty', () => {
      const [alert] = adapter.parseAlerts(makeWarning({ headline: '' }));
      expect(alert.event).toBe('Warnung');
    });
  });

  describe('icon resolution', () => {
    it.each([
      ['Amtliche WARNUNG vor extremer HITZE', 'mdi:weather-sunny-alert'],
      ['Amtliche UNWETTERWARNUNG vor SCHWEREM GEWITTER', 'mdi:weather-lightning'],
      ['Amtliche WARNUNG vor GLATTEIS', 'mdi:snowflake'],
      ['Amtliche WARNUNG vor HOCHWASSER', 'mdi:home-flood'],
      ['Amtliche WARNUNG vor ORKANBÖEN', 'mdi:weather-windy'],
    ])('resolves %s via the German keyword dictionary', (headline, icon) => {
      // No providerIcon is set — the derived event has to hit the dictionary's
      // German keywords, which the DWD adapter already seeded.
      const [alert] = adapter.parseAlerts(makeWarning({ headline }));
      expect(alert.providerIcon).toBeUndefined();
      expect(getWeatherIcon(alert.iconHint || alert.event)).toBe(icon);
    });

    // The weather dictionary has nothing for a civil-protection message, so
    // the adapter names the icon itself (#423).
    it('gives a civil-protection message its own icon, past the weather dictionary', () => {
      const [alert] = adapter.parseAlerts(makeWarning({ id: 'mow.DE-NW-X-1', headline: 'Bombenfund - Evakuierung' }));
      expect(getWeatherIcon(alert.event)).toBe('mdi:alert-circle-outline');
      expect(alert.providerIcon).toBe('mdi:bomb');
    });

    it('leaves a relayed DWD weather warning to the weather dictionary', () => {
      const [alert] = adapter.parseAlerts(makeWarning());
      expect(alert).not.toHaveProperty('providerIcon');
    });
  });
});

// NINA carries no hazard code through pynina, so the icon is read off the
// German headline. The headlines here are live MoWaS, LHP and DWD messages
// from 2026-12-10 where marked, typical ones otherwise.
describe('ninaCivilIcon', () => {
  it.each([
    ['mow', 'Abkochempfehlung wegen einer Verunreinigung des Trinkwassers - Biedenkopf-Dexbach', 'mdi:water-alert'],        // live
    ['mow', 'Entwarnung: Unterbrechung der Trinkwasserversorgung - Wachenhausen', 'mdi:water-alert'],                      // live
    ['mow', 'Rauchgase - Unna Afferde Dortmunderstraße', 'mdi:smoke'],                                                      // live
    ['mow', 'Entwarnung: NOTRUF 112 WIEDER ERREICHBAR - LANDKREISE OBERHAVE, UCKERMARK, BARNIM', 'mdi:phone-alert'],        // live
    ['mow', 'Entwarnung: Kreisweiter Test der Warnsysteme - Landkreis Heilbronn', 'mdi:alarm-light-outline'],               // live
    ['lhp', 'Vorwarnung Hochwassergefahr', 'mdi:home-flood'],                                                               // live
    ['biw', 'Großbrand in einer Lagerhalle', 'mdi:fire'],
    ['kat', 'Evakuierung des Stadtteils Süd', 'mdi:exit-run'],
    ['mow', 'Gefahrstoffaustritt nach Betriebsunfall', 'mdi:chemical-weapon'],
    ['biw', 'Stromausfall im Stadtgebiet', 'mdi:power-plug-off'],
    ['pol', 'Vermisste Person: Hinweise erbeten', 'mdi:account-search'],
    ['kat', 'Ausbruch der Geflügelpest - Sperrbezirk eingerichtet', 'mdi:virus-outline'],
    ['biw', 'Vollsperrung der B27 nach Unfall', 'mdi:traffic-cone'],
    ['mow', 'Erdbeben der Stärke 4,1', 'mdi:pulse'],
    ['mow', 'Störfall im kerntechnischen Bereich', 'mdi:radioactive'],
  ])('%s: %s', (source, headline, icon) => {
    expect(ninaCivilIcon(`${source}.DE-TEST-1`, headline)).toBe(icon);
  });

  it('names the nearer hazard when a headline holds two', () => {
    // Smoke is what reaches the reader; the fire is where it comes from.
    expect(ninaCivilIcon('mow.x', 'Starke Rauchentwicklung durch Großbrand in Zörnitz')).toBe('mdi:smoke');   // live
    expect(ninaCivilIcon('mow.x', 'Entwarnung: Gefährdung durch Brandgase - Mausheim')).toBe('mdi:smoke');    // live
    // A bomb is why the street is cleared.
    expect(ninaCivilIcon('mow.x', 'Bombenfund - Evakuierung der Innenstadt')).toBe('mdi:bomb');
  });

  it('does not fire on a keyword inside another word', () => {
    // "-gasse" is a street, not a gas leak; a protest is not a test.
    expect(ninaCivilIcon('mow.x', 'Wasserrohrbruch in der Bahnhofgasse')).toBe('mdi:bullhorn-outline');
    expect(ninaCivilIcon('mow.x', 'Protestaktion auf dem Marktplatz')).toBe('mdi:bullhorn-outline');
  });

  it('falls back to the source when no keyword matches', () => {
    expect(ninaCivilIcon('mow.DE-1', 'Information der Kreisverwaltung')).toBe('mdi:bullhorn-outline');
    expect(ninaCivilIcon('kat.1', 'Hinweis')).toBe('mdi:bullhorn-outline');
    expect(ninaCivilIcon('biw.1', 'Hinweis')).toBe('mdi:bullhorn-outline');
    expect(ninaCivilIcon('pol.1', 'Hinweis')).toBe('mdi:police-badge-outline');
    expect(ninaCivilIcon('lhp.1', 'Lagebericht')).toBe('mdi:home-flood');
  });

  it('returns nothing for DWD weather, so the weather dictionary decides', () => {
    expect(ninaCivilIcon('dwd.2.49.0.0.276.0.DWD.PVW.1', 'Amtliche WARNUNG vor STURMBÖEN')).toBeUndefined();
    expect(ninaCivilIcon('dwd.2.49', 'Amtliche UNWETTERWARNUNG vor STARKEM SCHNEEFALL')).toBeUndefined();
    expect(ninaCivilIcon('dwd.2.49', 'Amtliche WARNUNG vor HOCHWASSER')).toBeUndefined();
    expect(ninaCivilIcon('', 'Irgendetwas')).toBeUndefined();
  });
});
