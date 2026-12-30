import { describe, it, expect, vi } from 'vitest';

import '../src/weather-alerts-card';
import { resetActionDetails } from '../src/action-details';
import type { HomeAssistant, WeatherAlertsCardConfig } from '../src/types';

interface CardInternals extends HTMLElement {
  setConfig(config: WeatherAlertsCardConfig): void;
  hass: HomeAssistant;
  remove(): void;
}

function nwsAlert(event: string, severity: string) {
  const now = Date.now();
  return {
    ID: `${event}-${severity}`,
    Event: event,
    Severity: severity,
    Sent: new Date(now - 2 * 3600 * 1000).toISOString(),
    Onset: new Date(now - 1 * 3600 * 1000).toISOString(),
    Ends: new Date(now + 3 * 3600 * 1000).toISOString(),
    Expires: new Date(now + 3 * 3600 * 1000).toISOString(),
    Description: 'd',
    Instruction: '',
    URL: '',
    Headline: '',
  };
}

function makeHass(alerts: Record<string, unknown>[]): HomeAssistant {
  return {
    states: { 'sensor.nws_alerts': { state: String(alerts.length), attributes: { Alerts: alerts } } },
    locale: { language: 'en' },
  } as unknown as HomeAssistant;
}

async function mountCard(config: WeatherAlertsCardConfig, hass: HomeAssistant): Promise<{ card: CardInternals; cleanup: () => void }> {
  const card = document.createElement('weather-alerts-card') as unknown as CardInternals;
  card.setConfig(config);
  card.hass = hass;
  document.body.appendChild(card);
  await (card as unknown as { updateComplete: Promise<void> }).updateComplete;
  return { card, cleanup: () => card.remove() };
}

function alertTitles(card: CardInternals): string[] {
  const root = (card as unknown as { shadowRoot: ShadowRoot | null }).shadowRoot;
  if (!root) throw new Error('no shadowRoot');
  return [...root.querySelectorAll('.alert-title')].map(el => (el.textContent || '').trim());
}

describe('minSeverity filter', () => {
  it('keeps unknown-severity alerts but drops below-threshold classified ones', async () => {
    const hass = makeHass([
      nwsAlert('Mystery Alert', ''),            // → severity 'unknown'
      nwsAlert('Small Craft Advisory', 'Minor'), // → 'minor'
      nwsAlert('Tornado Warning', 'Extreme'),    // → 'extreme'
    ]);
    const { card, cleanup } = await mountCard(
      { type: 'custom:weather-alerts-card', entity: 'sensor.nws_alerts', minSeverity: 'severe' },
      hass,
    );
    const titles = alertTitles(card);
    // 'extreme' passes the floor; 'unknown' is never silently dropped; 'minor'
    // is below 'severe' and is filtered.
    expect(titles).toContain('Tornado Warning');
    expect(titles).toContain('Mystery Alert');
    expect(titles).not.toContain('Small Craft Advisory');
    cleanup();
  });
});

describe('hideTestAlerts', () => {
  const config: WeatherAlertsCardConfig = { type: 'custom:weather-alerts-card', entity: 'sensor.nws_alerts' };
  const test = { ...nwsAlert('Tsunami Warning', 'Extreme'), NWSCode: 'TSW', Status: 'Test' };

  it.each([undefined, true])('hides test alerts with the setting %s', async hideTestAlerts => {
    const options = hideTestAlerts === undefined ? config : { ...config, hideTestAlerts };
    const { card, cleanup } = await mountCard(options, makeHass([test]));
    expect(alertTitles(card)).toEqual([]);
    cleanup();
  });

  it('keeps test alerts when the setting is false', async () => {
    const { card, cleanup } = await mountCard({ ...config, hideTestAlerts: false }, makeHass([test]));
    expect(alertTitles(card)).toEqual(['Tsunami Warning']);
    cleanup();
  });

  it('hides the card when no qualifying alerts remain and shows it again on a real warning', async () => {
    const minor = nwsAlert('Small Craft Advisory', 'Minor');
    const { card, cleanup } = await mountCard(
      { ...config, minSeverity: 'severe', hideNoAlerts: true },
      makeHass([test, minor]),
    );
    expect(card.style.display).toBe('none');
    expect(alertTitles(card)).toEqual([]);

    card.hass = makeHass([test, minor, { ...nwsAlert('Tornado Warning', 'Severe'), Status: 'Actual' }]);
    await (card as unknown as { updateComplete: Promise<void> }).updateComplete;
    expect(card.style.display).toBe('');
    expect(alertTitles(card)).toEqual(['Tornado Warning']);
    cleanup();
  });

  it('filters CAP test alerts by default, but shows them when opted out', async () => {
    const hass = makeHass([]);
    hass.states['sensor.cap_alert_tsunami'] = {
      state: 'on',
      attributes: {
        incident_platform_version: '1.0', id: 'cap-tsunami', event: test.Event,
        severity: 'Extreme', ends: test.Ends, status: 'Test',
      },
    };
    const capConfig = { type: 'custom:weather-alerts-card', entity: 'sensor.cap_alert_tsunami', hideNoAlerts: true };
    const { card, cleanup } = await mountCard(capConfig, hass);
    expect(card.style.display).toBe('none');
    expect(alertTitles(card)).toEqual([]);
    card.setConfig({ ...capConfig, hideTestAlerts: false });
    await (card as unknown as { updateComplete: Promise<void> }).updateComplete;
    expect(card.style.display).toBe('');
    expect(alertTitles(card)).toEqual(['Tsunami Warning']);
    cleanup();
  });

  it('removes both NWS and CAP tests before dedup without hiding a matching actual CAP alert', async () => {
    const hass = makeHass([test]);
    hass.states['sensor.cap_alert_tsunami'] = {
      state: 'on',
      attributes: {
        incident_platform_version: '1.0', id: 'cap-tsunami', event: test.Event,
        severity: 'Extreme', ends: test.Ends, status: 'Test',
      },
    };
    hass.states['sensor.cap_alert_actual'] = {
      state: 'on',
      attributes: {
        incident_platform_version: '1.0', id: 'cap-actual', event: test.Event,
        severity: 'Extreme', ends: test.Ends, status: 'Actual',
      },
    };
    const { card, cleanup } = await mountCard({
      ...config, entities: ['sensor.cap_alert_tsunami', 'sensor.cap_alert_actual'], showProvider: true,
    }, hass);
    expect(alertTitles(card)).toEqual(['Tsunami Warning']);
    expect(card.shadowRoot?.querySelector('.icon-box .provider-tag')?.textContent?.trim()).toBe('CAP');
    cleanup();
  });
});

describe('degraded badge (#201)', () => {
  const root = (card: CardInternals): ShadowRoot => {
    const r = (card as unknown as { shadowRoot: ShadowRoot | null }).shadowRoot;
    if (!r) throw new Error('no shadowRoot');
    return r;
  };
  // Availability caption, wherever it currently lives: the in-flow strip (alerts
  // present, 'message') or the empty-state caveat (no alerts to anchor to).
  const availabilityText = (card: CardInternals): string =>
    (root(card).querySelector('.degraded-badge, .no-alerts-caveat')?.textContent || '').trim();

  // A cap_alerts per-alert sensor can report state "unknown" while its
  // attributes carry a fully valid alert. It must render the alert and NOT be
  // counted as a broken data source.
  function capUnknownStateHass(): HomeAssistant {
    return {
      states: {
        'sensor.cap_alerts_beach_hazards': {
          state: 'unknown',
          attributes: {
            incident_platform_version: '1.0',
            id: 'fefdc9427295',
            event: 'Beach Hazards Statement',
            severity: 'Moderate',
            certainty: 'Likely',
            urgency: 'Expected',
            description: 'High wave action and dangerous swimming conditions.',
            headline: 'Beach Hazards Statement',
          },
        },
      },
      locale: { language: 'en' },
    } as unknown as HomeAssistant;
  }

  it('renders a CAP alert whose sensor sits at state "unknown" and shows no badge', async () => {
    const { card, cleanup } = await mountCard(
      { type: 'custom:weather-alerts-card', entity: 'sensor.cap_alerts_beach_hazards' },
      capUnknownStateHass(),
    );
    expect(alertTitles(card)).toContain('Beach Hazards Statement');
    // The unknown-with-valid-alert sensor is not broken → no degraded badge.
    expect(root(card).querySelector('.degraded-badge')).toBeNull();
    cleanup();
  });

  // A single broken sensor with empty attrs — the reporter's scenario (#187).
  function brokenSensorHass(): HomeAssistant {
    return {
      states: { 'sensor.nws_alerts': { state: 'unavailable', attributes: {} } },
      locale: { language: 'en' },
    } as unknown as HomeAssistant;
  }

  // NINA on HA 2026.11+: the slot is `on` with a live warning, but core left
  // only `id` on it (#403). Must read as a dark source, not an all-clear.
  function strippedNinaHass(state: string): HomeAssistant {
    const attributes = state === 'on'
      ? { id: 'mow.DE-XX-XX-SE000-20261115-00-000', device_class: 'safety', friendly_name: 'xxxx Warnung 1' }
      : { device_class: 'safety', friendly_name: 'xxxx Warnung 1' };
    return {
      states: { 'binary_sensor.region_warnung_1': { state, attributes } },
      locale: { language: 'en' },
    } as unknown as HomeAssistant;
  }

  it('an occupied NINA slot stripped to `id` gets the caveat, with or without provider: nina', async () => {
    for (const provider of [undefined, 'nina'] as const) {
      const { card, cleanup } = await mountCard(
        { type: 'custom:weather-alerts-card', entity: 'binary_sensor.region_warnung_1', ...(provider ? { provider } : {}) },
        strippedNinaHass('on'),
      );
      expect(root(card).querySelector('.no-alerts-caveat')?.textContent).toContain('xxxx Warnung 1');
      cleanup();
    }
  });

  it('shows the warning once nina.get_details answers', async () => {
    resetActionDetails();
    const hass = strippedNinaHass('on');
    const send = vi.fn().mockResolvedValue({
      response: {
        'binary_sensor.region_warnung_1': {
          headline: 'Schaden an der Trinkwasserversorgung',
          description: 'Bitte kochen Sie das Leitungswasser ab.',
          sender: 'Leitstelle',
          severity: 'Minor',
          recommended_actions: 'Wasser abkochen.',
          affected_areas: 'Stadt xxxx',
          web: '',
          id: 'mow.DE-XX-XX-SE000-20261115-00-000',
          sent: new Date(Date.now() - 3600_000).toISOString(),
          start: '',
          expires: '',
        },
      },
    });
    (hass as unknown as { connection: unknown }).connection = { sendMessagePromise: send };
    const { card, cleanup } = await mountCard(
      { type: 'custom:weather-alerts-card', entity: 'binary_sensor.region_warnung_1' },
      hass,
    );
    await new Promise((r) => setTimeout(r, 0));
    await (card as unknown as { updateComplete: Promise<void> }).updateComplete;
    expect(alertTitles(card)).toEqual(['Schaden an der Trinkwasserversorgung']);
    expect(root(card).querySelector('.no-alerts-caveat')).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
    cleanup();
    resetActionDetails();
  });

  // Core `environment_canada`: a count sensor with titles only (#205).
  function coreEcccHass(answer: 'records' | 'fails'): HomeAssistant {
    const id = 'sensor.region_advisories';
    const send = vi.fn().mockImplementation((m: Record<string, unknown>) => {
      if (m['type'] === 'config/entity_registry/get') return Promise.resolve({ config_entry_id: 'entry1', translation_key: 'advisories' });
      if (answer === 'fails') return Promise.reject(new Error('not connected'));
      return Promise.resolve({ response: { advisories: [{
        title: 'Fog Advisory',
        date: new Date(Date.now() - 3600_000).toISOString(),
        alert_colour_level: 'yellow',
        expiry_time: new Date(Date.now() + 6 * 3600_000).toISOString(),
        text: 'Near-zero visibility in fog.',
        area: 'Region near Somewhere',
        status: 'continued',
        confidence: 'High',
        impact: 'Moderate',
        alert_code: 'FGA',
      }] } });
    });
    return {
      states: { [id]: { state: '1', attributes: { alert_1: 'Fog Advisory', alert_time_1: 'x', attribution: 'Data provided by Environment Canada', friendly_name: 'Region Advisories' } } },
      entities: { [id]: { entity_id: id, platform: 'environment_canada' } },
      connection: { sendMessagePromise: send },
      locale: { language: 'en' },
    } as unknown as HomeAssistant;
  }
  const afterFetch = async (card: CardInternals): Promise<void> => {
    for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0));
    await (card as unknown as { updateComplete: Promise<void> }).updateComplete;
  };

  it('shows a core Environment Canada alert once get_alerts answers', async () => {
    resetActionDetails();
    const { card, cleanup } = await mountCard(
      { type: 'custom:weather-alerts-card', entity: 'sensor.region_advisories' },
      coreEcccHass('records'),
    );
    await afterFetch(card);
    expect(alertTitles(card)).toEqual(['Fog Advisory']);
    expect(root(card).querySelector('.no-alerts-caveat')).toBeNull();
    cleanup();
    resetActionDetails();
  });

  it('names the core sensor as unavailable while get_alerts fails, never an all-clear', async () => {
    resetActionDetails();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { card, cleanup } = await mountCard(
      { type: 'custom:weather-alerts-card', entity: 'sensor.region_advisories' },
      coreEcccHass('fails'),
    );
    await afterFetch(card);
    expect(alertTitles(card)).toEqual([]);
    expect(root(card).querySelector('.no-alerts-caveat')?.textContent).toContain('Region Advisories');
    cleanup();
    warn.mockRestore();
    resetActionDetails();
  });

  it('an idle NINA slot is still a plain all-clear', async () => {
    const { card, cleanup } = await mountCard(
      { type: 'custom:weather-alerts-card', entity: 'binary_sensor.region_warnung_1' },
      strippedNinaHass('off'),
    );
    expect(root(card).querySelector('.no-alerts')).not.toBeNull();
    expect(root(card).querySelector('.no-alerts-caveat')).toBeNull();
    cleanup();
  });

  it('all-broken + default (message), 0 alerts → qualified empty state, no strip/dot', async () => {
    const { card, cleanup } = await mountCard(
      { type: 'custom:weather-alerts-card', entity: 'sensor.nws_alerts' },
      brokenSensorHass(),
    );
    // No alerts to anchor to → the caveat lives in the empty state, not a strip.
    expect(root(card).querySelector('.degraded-badge')).toBeNull();
    expect(root(card).querySelector('.degraded-dot')).toBeNull();
    expect(root(card).querySelector('.no-alerts')).not.toBeNull();
    expect(root(card).querySelector('.no-alerts-caveat')).not.toBeNull();
    expect((card as unknown as HTMLElement).style.display).not.toBe('none');
    cleanup();
  });

  it('all-broken + compact, 0 alerts → same qualified empty state (no dot)', async () => {
    const { card, cleanup } = await mountCard(
      { type: 'custom:weather-alerts-card', entity: 'sensor.nws_alerts', unavailableBehavior: 'compact' },
      brokenSensorHass(),
    );
    // With no alerts, 'compact' collapses to the same caveat empty state as
    // 'message' — an overlay dot has no host to annotate.
    expect(root(card).querySelector('.degraded-dot')).toBeNull();
    expect(root(card).querySelector('.degraded-badge')).toBeNull();
    const caveat = root(card).querySelector('.no-alerts-caveat');
    expect(caveat).not.toBeNull();
    // The accessible caption is still present.
    expect(caveat!.textContent?.trim()).toBeTruthy();
    cleanup();
  });

  it('all-broken + hide alone does NOT hide the card (needs hideNoAlerts too)', async () => {
    const { card, cleanup } = await mountCard(
      { type: 'custom:weather-alerts-card', entity: 'sensor.nws_alerts', unavailableBehavior: 'hide' },
      brokenSensorHass(),
    );
    // Badge suppressed, but hideNoAlerts is off → the empty state shows.
    expect(root(card).querySelector('.degraded-badge')).toBeNull();
    expect((card as unknown as HTMLElement).style.display).not.toBe('none');
    expect(root(card).querySelector('.no-alerts')).not.toBeNull();
    cleanup();
  });

  it('all-broken + hide + hideNoAlerts fully hides the card', async () => {
    const { card, cleanup } = await mountCard(
      {
        type: 'custom:weather-alerts-card',
        entity: 'sensor.nws_alerts',
        unavailableBehavior: 'hide',
        hideNoAlerts: true,
      },
      brokenSensorHass(),
    );
    expect((card as unknown as HTMLElement).style.display).toBe('none');
    expect(root(card).querySelector('.degraded-badge')).toBeNull();
    cleanup();
  });

  // Partial breakage: one source down, one quiet. The working source must never
  // be masked, and the badge must warn a source is dark.
  function partialHass(): HomeAssistant {
    return {
      states: {
        'sensor.nws_broken': { state: 'unavailable', attributes: {} },
        'sensor.nws_quiet': { state: '0', attributes: { Alerts: [] } },
      },
      locale: { language: 'en' },
    } as unknown as HomeAssistant;
  }
  const partialConfig = (extra: Partial<WeatherAlertsCardConfig>): WeatherAlertsCardConfig => ({
    type: 'custom:weather-alerts-card',
    entity: 'sensor.nws_broken',
    entities: ['sensor.nws_quiet'],
    ...extra,
  });

  it('partial (0 alerts) + default → qualified empty state, card visible', async () => {
    const { card, cleanup } = await mountCard(partialConfig({}), partialHass());
    // The all-clear is qualified by the caveat, never a bare strip with no host.
    expect(root(card).querySelector('.no-alerts-caveat')).not.toBeNull();
    expect(root(card).querySelector('.degraded-badge')).toBeNull();
    expect((card as unknown as HTMLElement).style.display).not.toBe('none');
    cleanup();
  });

  it('partial + hideNoAlerts still surfaces the caveat (breakage overrides the hide)', async () => {
    const { card, cleanup } = await mountCard(partialConfig({ hideNoAlerts: true }), partialHass());
    expect(root(card).querySelector('.no-alerts-caveat')).not.toBeNull();
    expect((card as unknown as HTMLElement).style.display).not.toBe('none');
    cleanup();
  });

  it('partial + hide restores prior behavior (no badge, all-clear shown)', async () => {
    const { card, cleanup } = await mountCard(partialConfig({ unavailableBehavior: 'hide' }), partialHass());
    expect(root(card).querySelector('.degraded-badge')).toBeNull();
    expect(root(card).querySelector('.no-alerts')).not.toBeNull();
    cleanup();
  });

  it('partial + hide + hideNoAlerts hides the card', async () => {
    const { card, cleanup } = await mountCard(
      partialConfig({ unavailableBehavior: 'hide', hideNoAlerts: true }),
      partialHass(),
    );
    expect((card as unknown as HTMLElement).style.display).toBe('none');
    cleanup();
  });

  // With alerts to anchor to, the availability signal takes its anchored form.
  function brokenPlusActiveHass(): HomeAssistant {
    return {
      states: {
        'sensor.nws_broken': { state: 'unavailable', attributes: {} },
        'sensor.nws_active': { state: '1', attributes: { Alerts: [nwsAlert('Tornado Warning', 'Extreme')] } },
      },
      locale: { language: 'en' },
    } as unknown as HomeAssistant;
  }

  it('partial + active alert + message → strip above the rendered alert (no dot)', async () => {
    const { card, cleanup } = await mountCard(
      partialConfig({ entity: 'sensor.nws_broken', entities: ['sensor.nws_active'] }),
      brokenPlusActiveHass(),
    );
    expect(root(card).querySelector('.degraded-badge')).not.toBeNull();
    expect(root(card).querySelector('.degraded-dot')).toBeNull();
    expect(alertTitles(card)).toContain('Tornado Warning');
    cleanup();
  });

  it('partial + active alert + compact → corner dot over the alert (no strip)', async () => {
    const { card, cleanup } = await mountCard(
      partialConfig({ entity: 'sensor.nws_broken', entities: ['sensor.nws_active'], unavailableBehavior: 'compact' }),
      brokenPlusActiveHass(),
    );
    const dot = root(card).querySelector('.degraded-dot');
    expect(dot).not.toBeNull();
    expect(root(card).querySelector('.degraded-badge')).toBeNull();
    // The dot annotates real content, not the empty state.
    expect(root(card).querySelector('.no-alerts')).toBeNull();
    expect(alertTitles(card)).toContain('Tornado Warning');
    // Accessible caption rides on the dot.
    expect(dot!.getAttribute('aria-label')).toBeTruthy();
    cleanup();
  });

  it('row 4 (all up, 0 alerts) shows no badge and the normal empty state', async () => {
    const hass = {
      states: {
        'sensor.nws_quiet': { state: '0', attributes: { Alerts: [] } },
        'sensor.nws_quiet_2': { state: '0', attributes: { Alerts: [] } },
      },
      locale: { language: 'en' },
    } as unknown as HomeAssistant;
    const { card, cleanup } = await mountCard(
      { type: 'custom:weather-alerts-card', entity: 'sensor.nws_quiet', entities: ['sensor.nws_quiet_2'] },
      hass,
    );
    expect(root(card).querySelector('.degraded-badge')).toBeNull();
    expect(root(card).querySelector('.no-alerts')).not.toBeNull();
    cleanup();
  });

  it('names the broken source by friendly_name, else the entity id', async () => {
    const named = {
      states: {
        'sensor.nws_broken': { state: 'unavailable', attributes: { friendly_name: 'NWS Boulder' } },
        'sensor.nws_quiet': { state: '0', attributes: { Alerts: [] } },
      },
      locale: { language: 'en' },
    } as unknown as HomeAssistant;
    const r1 = await mountCard(partialConfig({}), named);
    expect(availabilityText(r1.card)).toContain('NWS Boulder');
    r1.cleanup();

    // Empty attrs (#187) → fall back to the entity id.
    const r2 = await mountCard(partialConfig({}), partialHass());
    expect(availabilityText(r2.card)).toContain('sensor.nws_broken');
    r2.cleanup();
  });

  it('counts broken sources when more than one is down', async () => {
    const hass = {
      states: {
        'sensor.nws_broken': { state: 'unavailable', attributes: {} },
        'sensor.dwd_broken': { state: 'unknown', attributes: {} },
        'sensor.nws_quiet': { state: '0', attributes: { Alerts: [] } },
      },
      locale: { language: 'en' },
    } as unknown as HomeAssistant;
    const { card, cleanup } = await mountCard(
      partialConfig({ entities: ['sensor.dwd_broken', 'sensor.nws_quiet'] }),
      hass,
    );
    expect(availabilityText(card)).toContain('2');
    cleanup();
  });
});

describe('provider label on a cross-provider duplicate (#234)', () => {
  const BODY = 'Es treten Sturmböen mit Geschwindigkeiten bis 80 km/h aus südwestlicher Richtung auf.';
  const iso = (hours: number): string => new Date(Date.now() + hours * 3600 * 1000).toISOString();
  const states = {
    'sensor.dwd_current': {
      state: '2',
      attributes: {
        warning_count: 1,
        region_name: 'Märkischer Kreis',
        warning_1: {
          start_time: iso(5), end_time: iso(17), event: 'STURMBÖEN', event_code: 52,
          headline: 'Amtliche WARNUNG vor STURMBÖEN', description: BODY, instruction: '',
          level: 2, color: '#fb8c00',
        },
      },
    },
    'binary_sensor.nina_warning_1': {
      state: 'on',
      attributes: {
        id: 'dwd.relay.1', headline: 'Amtliche WARNUNG vor STURMBÖEN', description: BODY,
        sender: 'Deutscher Wetterdienst', severity: 'Moderate', recommended_actions: '',
        affected_areas: 'Stadt Medebach', web: '', sent: iso(-7), start: iso(-7), expires: iso(18),
      },
    },
  };
  const hass = { states, locale: { language: 'en' } } as unknown as HomeAssistant;
  const hints = (card: CardInternals): string[] => {
    const root = (card as unknown as { shadowRoot: ShadowRoot | null }).shadowRoot;
    if (!root) throw new Error('no shadowRoot');
    return [...root.querySelectorAll('.icon-box .provider-tag')].map(el => (el.textContent || '').trim());
  };

  it.each([
    ['DWD listed first', 'sensor.dwd_current', 'binary_sensor.nina_warning_1'],
    ['NINA listed first', 'binary_sensor.nina_warning_1', 'sensor.dwd_current'],
  ])('shows one DWD row labeled with both providers, %s', async (_name, entity, extra) => {
    const { card, cleanup } = await mountCard(
      { type: 'custom:weather-alerts-card', entity, entities: [extra], showProvider: true },
      hass,
    );
    expect(alertTitles(card)).toEqual(['STURMBÖEN']);
    expect(hints(card)).toEqual(['DWD+1']);
    const root = (card as unknown as { shadowRoot: ShadowRoot }).shadowRoot;
    expect(root.querySelector('.provider-tag')?.getAttribute('title')).toBe('DWD + NINA');
    // The tag sits on the icon so the title keeps its width (#423).
    expect(root.querySelector('.alert-title')?.querySelector('.provider-tag')).toBeNull();
    expect(root.querySelector('.provider-hint')).toBeNull();
    cleanup();
  });

  it('names every source in full in the expanded details, and not with showProvider off', async () => {
    const base = { type: 'custom:weather-alerts-card', entity: 'sensor.dwd_current', entities: ['binary_sensor.nina_warning_1'] };
    const sourceRow = async (card: CardInternals): Promise<string | undefined> => {
      const root = (card as unknown as { shadowRoot: ShadowRoot }).shadowRoot;
      root.querySelector<HTMLElement>('.details-summary')!.click();
      await (card as unknown as { updateComplete: Promise<unknown> }).updateComplete;
      return root.querySelector('.source-row .meta-value')?.textContent?.trim();
    };
    const on = await mountCard({ ...base, showProvider: true }, hass);
    expect(await sourceRow(on.card)).toBe('DWD + NINA');
    on.cleanup();
    const off = await mountCard({ ...base, showProvider: false }, hass);
    expect(await sourceRow(off.card)).toBeUndefined();
    off.cleanup();
    // Left unset, a row two providers were merged into shows its sources too.
    const auto = await mountCard(base, hass);
    expect(await sourceRow(auto.card)).toBe('DWD + NINA');
    auto.cleanup();
  });

  // showProvider left unset: the provider is shown once the alerts on screen
  // come from more than one. Until 4.0 unset meant never.
  describe('showProvider left unset', () => {
    const DWD = 'sensor.dwd_current';
    const NINA = 'binary_sensor.nina_warning_1';
    const cfg = (extra: Record<string, unknown>) => ({ type: 'custom:weather-alerts-card', entity: DWD, ...extra });

    it('shows no tag while every alert comes from one provider', async () => {
      const { card, cleanup } = await mountCard(cfg({}), hass);
      expect(alertTitles(card).length).toBeGreaterThan(0);
      expect(hints(card)).toEqual([]);
      cleanup();
    });

    it('tags every alert once two providers are on screen', async () => {
      const { card, cleanup } = await mountCard(cfg({ entities: [NINA], deduplicate: false }), hass);
      expect(hints(card)).toEqual(['DWD', 'NINA']);
      cleanup();
    });

    it('counts a row merged from two providers as two', async () => {
      const { card, cleanup } = await mountCard(cfg({ entities: [NINA] }), hass);
      expect(alertTitles(card)).toHaveLength(1);
      expect(hints(card)).toEqual(['DWD+1']);
      cleanup();
    });

    it('is overruled by an explicit value, either way', async () => {
      const never = await mountCard(cfg({ entities: [NINA], deduplicate: false, showProvider: false }), hass);
      expect(hints(never.card)).toEqual([]);
      never.cleanup();
      const always = await mountCard(cfg({ showProvider: true }), hass);
      expect(hints(always.card)).toEqual(['DWD']);
      always.cleanup();
    });
  });

  it('tags the timeline icon the same way, with the list as tooltip', async () => {
    const { card, cleanup } = await mountCard(
      {
        type: 'custom:weather-alerts-card', entity: 'binary_sensor.nina_warning_1',
        entities: ['sensor.dwd_current'], showProvider: true, layout: 'timeline',
      },
      hass,
    );
    const root = (card as unknown as { shadowRoot: ShadowRoot }).shadowRoot;
    const hint = root.querySelector('.timeline-row .icon-box .provider-tag');
    expect((hint?.textContent || '').trim()).toBe('DWD+1');
    expect(hint?.getAttribute('title')).toBe('DWD + NINA');
    cleanup();
  });

  it('shows both rows, each with its own label, when deduplicate is off', async () => {
    const { card, cleanup } = await mountCard(
      {
        type: 'custom:weather-alerts-card', entity: 'sensor.dwd_current',
        entities: ['binary_sensor.nina_warning_1'], showProvider: true, deduplicate: false,
      },
      hass,
    );
    expect(hints(card)).toEqual(['DWD', 'NINA']);
    cleanup();
  });
});

// nws_alerts 6.9+ keeps its alert sensor available through an API outage and
// reports the outage on a connectivity sibling. The card reads that sibling so
// the outage does not end at a plain all-clear.
describe('outage signal from the API Status sibling (nws_alerts 6.9+)', () => {
  const ALERTS = 'sensor.nws_alerts';
  const STATUS = 'binary_sensor.nws_alerts_api_status';
  const MIN = 60 * 1000;
  const root = (card: CardInternals): ShadowRoot =>
    (card as unknown as { shadowRoot: ShadowRoot }).shadowRoot;
  const availabilityText = (card: CardInternals): string =>
    (root(card).querySelector('.degraded-badge, .no-alerts-caveat')?.textContent || '').trim();

  // `offForMs`: how long the sibling has been off; null leaves it on.
  function outageHass(alerts: Record<string, unknown>[], offForMs: number | null, platform = 'nws_alerts'): HomeAssistant {
    return {
      states: {
        [ALERTS]: { state: String(alerts.length), attributes: { Alerts: alerts, friendly_name: 'NWS Boulder' } },
        [STATUS]: {
          state: offForMs === null ? 'on' : 'off',
          attributes: { device_class: 'connectivity' },
          last_changed: new Date(Date.now() - (offForMs ?? 0)).toISOString(),
        },
      },
      entities: {
        [ALERTS]: { entity_id: ALERTS, device_id: 'dev1', platform },
        [STATUS]: { entity_id: STATUS, device_id: 'dev1', platform },
      },
      locale: { language: 'en' },
    } as unknown as HomeAssistant;
  }
  const config = (extra: Partial<WeatherAlertsCardConfig> = {}): WeatherAlertsCardConfig =>
    ({ type: 'custom:weather-alerts-card', entity: ALERTS, ...extra });

  it('names the source as not updating above the alerts it still holds', async () => {
    const { card, cleanup } = await mountCard(config(), outageHass([nwsAlert('Tornado Warning', 'Extreme')], 6 * MIN));
    expect(alertTitles(card)).toEqual(['Tornado Warning']);
    expect(root(card).querySelector('.degraded-badge')).not.toBeNull();
    expect(availabilityText(card)).toBe('NWS Boulder not updating');
    cleanup();
  });

  it('names the device, not the sensor, when the registry has it', async () => {
    const hass = outageHass([nwsAlert('Tornado Warning', 'Extreme')], 6 * MIN);
    hass.devices = { dev1: { id: 'dev1', name: 'NWS Alerts (Zone: COZ039)' } };
    const { card, cleanup } = await mountCard(config(), hass);
    expect(availabilityText(card)).toBe('NWS Alerts (Zone: COZ039) not updating');
    cleanup();
  });

  it('qualifies the empty state once the held alerts are gone', async () => {
    const { card, cleanup } = await mountCard(config({ hideNoAlerts: true }), outageHass([], 6 * MIN));
    expect(root(card).querySelector('.no-alerts')).not.toBeNull();
    expect(root(card).querySelector('.no-alerts-caveat')?.textContent).toContain('NWS Boulder not updating');
    expect((card as unknown as HTMLElement).style.display).not.toBe('none');
    cleanup();
  });

  it('shows the corner dot under compact', async () => {
    const { card, cleanup } = await mountCard(
      config({ unavailableBehavior: 'compact' }), outageHass([nwsAlert('Tornado Warning', 'Extreme')], 6 * MIN),
    );
    expect(root(card).querySelector('.degraded-dot')?.getAttribute('title')).toBe('NWS Boulder not updating');
    cleanup();
  });

  it('stays quiet through a short blip', async () => {
    const { card, cleanup } = await mountCard(config(), outageHass([nwsAlert('Tornado Warning', 'Extreme')], 1 * MIN));
    expect(root(card).querySelector('.degraded-badge')).toBeNull();
    cleanup();
  });

  it.each([
    ['the sibling is on', outageHass([], null)],
    ['the sensor belongs to another integration', outageHass([], 6 * MIN, 'rest')],
  ])('shows a plain all-clear when %s', async (_name, hass) => {
    const { card, cleanup } = await mountCard(config(), hass);
    expect(root(card).querySelector('.no-alerts')).not.toBeNull();
    expect(root(card).querySelector('.no-alerts-caveat')).toBeNull();
    cleanup();
  });

  it('says nothing under unavailableBehavior: hide', async () => {
    const { card, cleanup } = await mountCard(
      config({ unavailableBehavior: 'hide' }), outageHass([nwsAlert('Tornado Warning', 'Extreme')], 6 * MIN),
    );
    expect(root(card).querySelector('.degraded-badge, .degraded-dot')).toBeNull();
    cleanup();
  });

  it('counts a stale source with an unavailable one', async () => {
    const hass = outageHass([], 6 * MIN);
    hass.states['sensor.other'] = { state: 'unavailable', attributes: {} };
    const { card, cleanup } = await mountCard(config({ entities: ['sensor.other'] }), hass);
    expect(availabilityText(card)).toBe('2 sources unavailable');
    cleanup();
  });
});

// #527. A card that hides itself with `display: none` alone keeps its slot in
// HA's layout. `hui-card` drops the slot when the element carries `hidden`
// and fires `card-visibility-changed` (what core's entity-filter card does),
// and reads `connectedWhileHidden` to decide whether to detach it meanwhile.
describe('telling HA the card is hidden', () => {
  type Signalling = CardInternals & {
    preview?: boolean;
    connectedWhileHidden: boolean;
    updateComplete: Promise<void>;
  };
  const config: WeatherAlertsCardConfig = {
    type: 'custom:weather-alerts-card', entity: 'sensor.nws_alerts', hideNoAlerts: true,
  };

  async function mountWithin(cfg: WeatherAlertsCardConfig, hass: HomeAssistant, preview: boolean) {
    // The parent stands in for hui-card, which listens on the element.
    const parent = document.createElement('div');
    const events: boolean[] = [];
    parent.addEventListener('card-visibility-changed', ev => events.push((ev as CustomEvent).detail.value));
    const card = document.createElement('weather-alerts-card') as unknown as Signalling;
    card.setConfig(cfg);
    card.hass = hass;
    card.preview = preview;
    parent.appendChild(card);
    document.body.appendChild(parent);
    await card.updateComplete;
    return { card, events, cleanup: () => parent.remove() };
  }

  it('sets hidden and fires the event once when it has nothing to show', async () => {
    const { card, events, cleanup } = await mountWithin(config, makeHass([]), false);
    expect(card.hidden).toBe(true);
    expect(card.connectedWhileHidden).toBe(true);
    expect(events).toEqual([false]);

    // A second quiet push changes nothing, so nothing is fired.
    card.hass = makeHass([]);
    await card.updateComplete;
    expect(events).toEqual([false]);
    cleanup();
  });

  it('comes back when an alert arrives', async () => {
    const { card, events, cleanup } = await mountWithin(config, makeHass([]), false);
    card.hass = makeHass([nwsAlert('Tornado Warning', 'Extreme')]);
    await card.updateComplete;
    expect(card.hidden).toBe(false);
    expect(card.connectedWhileHidden).toBe(false);
    expect(events).toEqual([false, true]);
    expect(alertTitles(card)).toEqual(['Tornado Warning']);
    cleanup();
  });

  it('covers a card emptied by a filter, which no state condition can see', async () => {
    const { card, events, cleanup } = await mountWithin(
      { ...config, minSeverity: 'severe' }, makeHass([nwsAlert('Small Craft Advisory', 'Minor')]), false,
    );
    expect(card.hidden).toBe(true);
    expect(events).toEqual([false]);
    cleanup();
  });

  it('stays quiet in the editor, where a hidden card could not be clicked', async () => {
    const { card, events, cleanup } = await mountWithin(config, makeHass([]), true);
    expect(card.hidden).toBe(false);
    expect(events).toEqual([]);

    // Leaving edit mode hides it, entering again brings it back.
    card.preview = false;
    await card.updateComplete;
    expect(card.hidden).toBe(true);
    card.preview = true;
    await card.updateComplete;
    expect(card.hidden).toBe(false);
    expect(events).toEqual([false, true]);
    cleanup();
  });

  it('never signals without hideNoAlerts', async () => {
    const { card, events, cleanup } = await mountWithin(
      { type: 'custom:weather-alerts-card', entity: 'sensor.nws_alerts' }, makeHass([]), false,
    );
    expect(card.hidden).toBe(false);
    expect(card.connectedWhileHidden).toBe(false);
    expect(events).toEqual([]);
    cleanup();
  });
});
