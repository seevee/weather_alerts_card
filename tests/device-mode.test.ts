import { describe, it, expect, vi } from 'vitest';
import type { Connection } from 'home-assistant-js-websocket';

import { WeatherAlertsCard, resolveDeviceAlertEntities } from '../src/weather-alerts-card';
import { DISMISSALS_CHANGED_EVENT, storageKey } from '../src/dismissal';
import { configuredDevices } from '../src/registry';
import { requestActionDetails, resetActionDetails } from '../src/action-details';
import type {
  HomeAssistant,
  EntityRegistryDisplayEntry,
  WeatherAlertsCardConfig,
  DismissalRecord,
} from '../src/types';

const DEVICE = '79aa726d100270b5cdd732f51662d4d0';
const OTHER_DEVICE = 'aa11bb22cc33dd44ee55ff6677889900';

function entry(
  entity_id: string,
  device_id: string | null = DEVICE,
  overrides: Partial<EntityRegistryDisplayEntry> = {},
): EntityRegistryDisplayEntry {
  return { entity_id, device_id, platform: 'cap_alerts', ...overrides };
}

function capAlertAttrs(extra: Record<string, unknown> = {}): Record<string, unknown> {
  // Anchor to Date.now() so the alert is always within its active window;
  // hard-coded ISO strings rot the moment the wall clock crosses `expires`,
  // and `hideExpired` (default true) silently filters them out.
  const now = Date.now();
  return {
    incident_platform_version: '1.0',
    id: 'urn:oid:2.49.0.1.276.0.abc',
    event: 'Frost',
    severity: 'Moderate',
    severity_normalized: 'moderate',
    sent: new Date(now - 9 * 60 * 60 * 1000).toISOString(),
    expires: new Date(now + 3 * 60 * 60 * 1000).toISOString(),
    ...extra,
  };
}

function makeHass(
  entities: EntityRegistryDisplayEntry[],
  states: Record<string, { state: string; attributes: Record<string, unknown> }>,
  devices?: Record<string, { id: string; name?: string | null; name_by_user?: string | null }>,
): HomeAssistant {
  const reg: Record<string, EntityRegistryDisplayEntry> = {};
  for (const e of entities) reg[e.entity_id] = e;
  return {
    states,
    locale: { language: 'en' },
    entities: reg,
    ...(devices ? { devices } : {}),
  } as unknown as HomeAssistant;
}

describe('resolveDeviceAlertEntities', () => {
  it('returns matching per-alert entities under the device', () => {
    const ids = [
      'sensor.cap_alerts_meteoalarm_germany_cap_alert_frost_ccd3fb06',
      'sensor.cap_alerts_meteoalarm_germany_cap_alert_frost_75f375fc',
    ];
    const hass = makeHass(
      ids.map(id => entry(id)),
      Object.fromEntries(ids.map(id => [id, { state: 'moderate', attributes: capAlertAttrs() }])),
    );
    expect(resolveDeviceAlertEntities(hass, DEVICE)).toEqual(ids);
  });

  it('skips diagnostic siblings (count, last_updated) under the same device', () => {
    const alertId = 'sensor.cap_alerts_meteoalarm_germany_cap_alert_frost_ccd3fb06';
    const countId = 'sensor.cap_alerts_meteoalarm_germany_alert_count';
    const updatedId = 'sensor.cap_alerts_meteoalarm_germany_last_updated';
    const hass = makeHass(
      [entry(alertId), entry(countId), entry(updatedId)],
      {
        [alertId]: { state: 'moderate', attributes: capAlertAttrs() },
        [countId]: { state: '4', attributes: { friendly_name: 'Alert count' } },
        [updatedId]: { state: '2026-04-26T01:55:00+00:00', attributes: {} },
      },
    );
    expect(resolveDeviceAlertEntities(hass, DEVICE)).toEqual([alertId]);
  });

  it('ignores entries from other devices', () => {
    const mineId = 'sensor.cap_alerts_meteoalarm_germany_cap_alert_frost_aaa';
    const otherId = 'sensor.cap_alerts_nws_county_cap_alert_tornado_bbb';
    const hass = makeHass(
      [entry(mineId, DEVICE), entry(otherId, OTHER_DEVICE)],
      {
        [mineId]: { state: 'moderate', attributes: capAlertAttrs() },
        [otherId]: { state: 'severe', attributes: capAlertAttrs() },
      },
    );
    expect(resolveDeviceAlertEntities(hass, DEVICE)).toEqual([mineId]);
  });

  it('matches the real CAP Alerts entity_id format from a live install', () => {
    // Format observed in production: device slug prefixed by HA when
    // `_attr_has_entity_name` is True and `suggested_object_id` is set.
    const id = 'sensor.cap_alerts_meteoalarm_germany_cap_alert_frost_ccd3fb06';
    const hass = makeHass(
      [entry(id)],
      { [id]: { state: 'moderate', attributes: capAlertAttrs() } },
    );
    expect(resolveDeviceAlertEntities(hass, DEVICE)).toEqual([id]);
  });

  it('returns [] when hass.entities is undefined', () => {
    const hass = { states: {}, locale: { language: 'en' } } as unknown as HomeAssistant;
    expect(resolveDeviceAlertEntities(hass, DEVICE)).toEqual([]);
  });

  it('returns [] when registry has the entity but state is missing', () => {
    const id = 'sensor.cap_alerts_meteoalarm_germany_cap_alert_frost_ccd3fb06';
    const hass = makeHass([entry(id)], {});
    expect(resolveDeviceAlertEntities(hass, DEVICE)).toEqual([]);
  });

  it('skips entries with null device_id', () => {
    const id = 'sensor.cap_alerts_meteoalarm_germany_cap_alert_frost_ccd3fb06';
    const hass = makeHass(
      [entry(id, null)],
      { [id]: { state: 'moderate', attributes: capAlertAttrs() } },
    );
    expect(resolveDeviceAlertEntities(hass, DEVICE)).toEqual([]);
  });

  it('skips entries whose state attributes are not recognised by any adapter', () => {
    const id = 'sensor.cap_alerts_meteoalarm_germany_cap_alert_frost_ccd3fb06';
    // No incident_platform_version, no Alerts, no warnings — nothing matches.
    const hass = makeHass(
      [entry(id)],
      { [id]: { state: 'moderate', attributes: { friendly_name: 'Frost' } } },
    );
    expect(resolveDeviceAlertEntities(hass, DEVICE)).toEqual([]);
  });
});

// Reach into the card's privates to keep test surface contained while still
// exercising the real wiring of setConfig → _getAllEntities → render.
type CardInternals = Omit<WeatherAlertsCard, never> & {
  setConfig(config: WeatherAlertsCardConfig): void;
  _config?: WeatherAlertsCardConfig;
  _registryEntries: EntityRegistryDisplayEntry[] | null;
  _dismissals: Map<string, DismissalRecord>;
  _dismissalsScope: string;
  _scopeHash: string;
  _getAllEntities(): string[];
  _deviceHasAnyEntity(deviceId: string): boolean;
  _getAlerts(): unknown[];
  _onDismiss(alert: unknown): void;
  _brokenSources(): { name: string | null }[];
};

function makeCard(): CardInternals {
  return new WeatherAlertsCard() as unknown as CardInternals;
}

describe('WeatherAlertsCard._getAllEntities', () => {
  const ALERT_A = 'sensor.cap_alerts_x_cap_alert_frost_aaa';
  const ALERT_B = 'sensor.cap_alerts_x_cap_alert_frost_bbb';
  const ALERT_C = 'sensor.cap_alerts_x_cap_alert_frost_ccc';

  it('returns the full per-device set when only `device` is configured', () => {
    const card = makeCard();
    const ids = [ALERT_A, ALERT_B, ALERT_C];
    card.setConfig({ type: 'custom:weather-alerts-card', device: DEVICE });
    card.hass = makeHass(
      ids.map(id => entry(id)),
      Object.fromEntries(ids.map(id => [id, { state: 'moderate', attributes: capAlertAttrs() }])),
    );
    expect(card._getAllEntities()).toEqual(ids);
  });

  it('merges `entities:` first then device-discovered ids without duplicates', () => {
    const card = makeCard();
    const explicit = ['sensor.explicit_a', 'sensor.explicit_b'];
    const deviceIds = [ALERT_A, ALERT_B];
    card.setConfig({
      type: 'custom:weather-alerts-card',
      entity: explicit[0],
      entities: explicit,
      device: DEVICE,
    });
    card.hass = makeHass(
      deviceIds.map(id => entry(id)),
      Object.fromEntries(
        [...explicit, ...deviceIds].map(id => [id, { state: 'moderate', attributes: capAlertAttrs() }]),
      ),
    );
    // Explicit-first ordering, no duplicate of `entity` which is also in `entities`.
    expect(card._getAllEntities()).toEqual([explicit[0], explicit[1], ALERT_A, ALERT_B]);
  });

  it('drops device ids that are already in `entities:` (dedup)', () => {
    const card = makeCard();
    card.setConfig({
      type: 'custom:weather-alerts-card',
      entity: ALERT_A,
      entities: [ALERT_A, ALERT_B],
      device: DEVICE,
    });
    card.hass = makeHass(
      [entry(ALERT_A), entry(ALERT_B), entry(ALERT_C)],
      Object.fromEntries(
        [ALERT_A, ALERT_B, ALERT_C].map(id => [id, { state: 'moderate', attributes: capAlertAttrs() }]),
      ),
    );
    expect(card._getAllEntities()).toEqual([ALERT_A, ALERT_B, ALERT_C]);
  });

  it('tolerates an empty-string `entity` (the editor wrote one on a cleared picker until 4.0)', () => {
    const card = makeCard();
    card.setConfig({
      type: 'custom:weather-alerts-card',
      entity: '',
      device: DEVICE,
    });
    card.hass = makeHass(
      [entry(ALERT_A)],
      { [ALERT_A]: { state: 'moderate', attributes: capAlertAttrs() } },
    );
    expect(card._getAllEntities()).toEqual([ALERT_A]);
  });

  it('returns [] when neither hass nor config provides anything resolvable', () => {
    const card = makeCard();
    card.setConfig({
      type: 'custom:weather-alerts-card',
      device: DEVICE,
    });
    card.hass = makeHass([], {});
    expect(card._getAllEntities()).toEqual([]);
  });
});

describe('WeatherAlertsCard.setConfig', () => {
  it('accepts a device-only config (no entity, no entities)', () => {
    const card = makeCard();
    expect(() =>
      card.setConfig({ type: 'custom:weather-alerts-card', device: DEVICE }),
    ).not.toThrow();
    expect(card._config?.device).toBe(DEVICE);
    expect(card._config?.entity).toBeUndefined();
  });

  it('accepts an entity-only config', () => {
    const card = makeCard();
    expect(() =>
      card.setConfig({ type: 'custom:weather-alerts-card', entity: 'sensor.x' }),
    ).not.toThrow();
  });

  it('accepts an entities-only config (entity defaults to entities[0])', () => {
    const card = makeCard();
    card.setConfig({
      type: 'custom:weather-alerts-card',
      entities: ['sensor.a', 'sensor.b'],
    });
    expect(card._config?.entity).toBe('sensor.a');
  });

  it('throws when entity, entities, device, and sources are all absent', () => {
    const card = makeCard();
    expect(() =>
      card.setConfig({ type: 'custom:weather-alerts-card' }),
    ).toThrow(/entity, device, or feed/);
  });
});

// ---------------------------------------------------------------
// Render-mode + reactive-update tests (DOM mount)
// ---------------------------------------------------------------

function makeMockConnection(initial: EntityRegistryDisplayEntry[] = []) {
  let snapshot = initial.slice();
  let registryHandler: (() => void) | null = null;
  const conn = {
    sendMessagePromise: async (msg: { type: string }) => {
      if (msg.type === 'config/entity_registry/list') return snapshot.slice();
      return undefined;
    },
    subscribeEvents: async (handler: () => void, _type: string) => {
      registryHandler = handler;
      return () => { registryHandler = null; };
    },
  } as unknown as Connection;
  return {
    conn,
    setSnapshot(next: EntityRegistryDisplayEntry[]) { snapshot = next.slice(); },
    fireEvent() { registryHandler?.(); },
  };
}

async function flushAsync(): Promise<void> {
  // subscribeEntityRegistry chains an awaited subscribeEvents → awaited
  // sendMessagePromise → onChange. Two macrotask ticks comfortably cover
  // both the subscribe round-trip and the trailing fetch.
  await new Promise(r => setTimeout(r, 0));
  await new Promise(r => setTimeout(r, 0));
}

async function mountCard(
  config: WeatherAlertsCardConfig,
  hass: HomeAssistant,
  preview?: boolean,
): Promise<{ card: CardInternals; cleanup: () => void }> {
  const card = document.createElement('weather-alerts-card') as unknown as CardInternals;
  card.setConfig(config);
  card.hass = hass;
  if (preview !== undefined) (card as unknown as { preview: boolean }).preview = preview;
  document.body.appendChild(card);
  await (card as unknown as { updateComplete: Promise<void> }).updateComplete;
  await flushAsync();
  await (card as unknown as { updateComplete: Promise<void> }).updateComplete;
  return {
    card,
    cleanup: () => { card.remove(); },
  };
}

function shadow(card: CardInternals): ShadowRoot {
  const root = (card as unknown as { shadowRoot: ShadowRoot | null }).shadowRoot;
  if (!root) throw new Error('shadowRoot not attached');
  return root;
}

function hasEl(card: CardInternals, selector: string): boolean {
  return shadow(card).querySelector(selector) !== null;
}

describe('WeatherAlertsCard dark-device detection and diagnostic siblings', () => {
  // cap_alerts 0.8 leaves the last-updated sensor at `unknown` until the alert
  // set first changes, so a quiet zero-alert device always has one `unknown`
  // entity. That is a resting state on a diagnostic sibling, not a dark device.
  const COUNT = 'sensor.cap_alerts_meteoalarm_cher_alert_count';
  const LAST = 'sensor.cap_alerts_meteoalarm_cher_last_updated';
  const BUTTON = 'button.cap_alerts_meteoalarm_cher_refresh';
  const quietDevice = (countState: string) => makeHass(
    [
      entry(COUNT, DEVICE, { entity_category: 'diagnostic' }),
      entry(LAST, DEVICE, { entity_category: 'diagnostic' }),
      entry(BUTTON, DEVICE, { entity_category: 'diagnostic' }),
    ],
    {
      [COUNT]: { state: countState, attributes: { friendly_name: 'Cher Alert count' } },
      [LAST]: { state: 'unknown', attributes: { friendly_name: 'Cher Last updated', device_class: 'timestamp' } },
      [BUTTON]: { state: 'unknown', attributes: { friendly_name: 'Cher Refresh' } },
    },
    { [DEVICE]: { id: DEVICE, name: 'CAP Alerts METEOALARM', name_by_user: 'CAP Alerts METEOALARM Cher' } },
  );

  it('does not read `unknown` on a diagnostic sibling as a dark device', async () => {
    const { card, cleanup } = await mountCard(
      { type: 'custom:weather-alerts-card', device: DEVICE },
      quietDevice('0'),
    );
    expect(hasEl(card, '.no-alerts')).toBe(true);
    expect(shadow(card).querySelector('.no-alerts-caveat')).toBeNull();
    expect(shadow(card).querySelector('.degraded-badge')).toBeNull();
    cleanup();
  });

  it('still reads `unavailable` on a diagnostic sibling as a dark device', async () => {
    // A failed poll takes every coordinator entity to `unavailable`; on a
    // zero-alert device the count sensor is the one that says so.
    const { card, cleanup } = await mountCard(
      { type: 'custom:weather-alerts-card', device: DEVICE },
      quietDevice('unavailable'),
    );
    const caveat = shadow(card).querySelector('.no-alerts-caveat')?.textContent || '';
    expect(caveat).toContain('CAP Alerts METEOALARM Cher');
    cleanup();
  });

  it('still reads `unknown` on a non-diagnostic entity with no alert as dark', async () => {
    const ALERT = 'sensor.cap_alerts_meteoalarm_cher_cap_alert_wind_warning_0badf00d';
    const hass = makeHass(
      [entry(ALERT, DEVICE), entry(COUNT, DEVICE, { entity_category: 'diagnostic' })],
      {
        [ALERT]: { state: 'unknown', attributes: {} },
        [COUNT]: { state: '1', attributes: {} },
      },
      { [DEVICE]: { id: DEVICE, name: 'CAP Alerts METEOALARM' } },
    );
    const { card, cleanup } = await mountCard(
      { type: 'custom:weather-alerts-card', device: DEVICE },
      hass,
    );
    const caveat = shadow(card).querySelector('.no-alerts-caveat')?.textContent || '';
    expect(caveat).toContain('CAP Alerts METEOALARM');
    cleanup();
  });
});

describe('WeatherAlertsCard render in device mode', () => {
  const ALERT_ID = 'sensor.cap_alerts_x_cap_alert_frost_aaa';

  it('renders the alert when device resolves ≥1 and states are populated', async () => {
    const hass = makeHass(
      [entry(ALERT_ID)],
      { [ALERT_ID]: { state: 'moderate', attributes: capAlertAttrs({ event: 'Frost' }) } },
    );
    const { card, cleanup } = await mountCard(
      { type: 'custom:weather-alerts-card', device: DEVICE },
      hass,
    );
    expect(hasEl(card, '.preview-label')).toBe(false);
    expect(hasEl(card, '.no-alerts')).toBe(false);
    expect(hasEl(card, '.alert-card')).toBe(true);
    cleanup();
  });

  it('renders "No active alerts" when device is registered but states are empty', async () => {
    // Registry entry exists for the device, but hass.states does not include
    // the per-alert sensor — i.e. the integration cleared all active alerts.
    const hass = makeHass([entry(ALERT_ID)], {});
    const { card, cleanup } = await mountCard(
      { type: 'custom:weather-alerts-card', device: DEVICE },
      hass,
    );
    expect(hasEl(card, '.preview-label')).toBe(false);
    expect(hasEl(card, '.no-alerts')).toBe(true);
    cleanup();
  });

  it('renders preview in the editor when the device has no entries at all', async () => {
    const hass = makeHass([], {});
    const { card, cleanup } = await mountCard(
      { type: 'custom:weather-alerts-card', device: DEVICE },
      hass,
      true,
    );
    expect(hasEl(card, '.preview-label')).toBe(true);
    cleanup();
  });

  it('renders the empty state on a dashboard when the device has no entries at all', async () => {
    const hass = makeHass([], {});
    const { card, cleanup } = await mountCard(
      { type: 'custom:weather-alerts-card', device: DEVICE },
      hass,
      false,
    );
    expect(hasEl(card, '.preview-label')).toBe(false);
    expect(hasEl(card, '.no-alerts')).toBe(true);
    cleanup();
  });

  it('renders an empty shell while no registry has arrived', async () => {
    // Neither hass.entities nor a WS connection: the card cannot know the
    // device's children, so it claims neither samples nor an all-clear.
    const hass = { states: {}, locale: { language: 'en' }, entities: undefined } as unknown as HomeAssistant;
    const { card, cleanup } = await mountCard(
      { type: 'custom:weather-alerts-card', device: DEVICE },
      hass,
      false,
    );
    expect(hasEl(card, 'ha-card')).toBe(true);
    expect(hasEl(card, '.preview-label')).toBe(false);
    expect(hasEl(card, '.no-alerts')).toBe(false);
    cleanup();
  });

  it('names a device the loaded registry no longer has as unavailable', async () => {
    const hass = makeHass([], {}, { other: { id: 'other', name: 'Other' } });
    const { card, cleanup } = await mountCard(
      { type: 'custom:weather-alerts-card', device: DEVICE },
      hass,
      false,
    );
    expect(hasEl(card, '.preview-label')).toBe(false);
    expect(hasEl(card, '.no-alerts')).toBe(true);
    expect(hasEl(card, '.no-alerts-caveat')).toBe(true);
    cleanup();
  });

  it('re-renders when registry subscription delivers entries after initial paint', async () => {
    // Start with empty registry but a live connection so the WS subscription
    // path takes over and `_registryEntries` populates asynchronously.
    const mock = makeMockConnection([]);
    const hass = {
      states: { [ALERT_ID]: { state: 'moderate', attributes: capAlertAttrs({ event: 'Frost' }) } },
      locale: { language: 'en' },
      entities: undefined,  // force fall-through to the WS-cached registry
      connection: mock.conn,
    } as unknown as HomeAssistant;

    const { card, cleanup } = await mountCard(
      { type: 'custom:weather-alerts-card', device: DEVICE },
      hass,
    );
    // The first snapshot is empty: a known registry with no children for the
    // device, so a dashboard reads it as no alerts, never as sample data.
    expect(hasEl(card, '.preview-label')).toBe(false);

    mock.setSnapshot([entry(ALERT_ID)]);
    mock.fireEvent();
    await flushAsync();
    await (card as unknown as { updateComplete: Promise<void> }).updateComplete;

    expect(hasEl(card, '.preview-label')).toBe(false);
    expect(hasEl(card, '.alert-card')).toBe(true);
    cleanup();
  });
});

describe('WeatherAlertsCard reactive registry updates', () => {
  const ALERT_ID_1 = 'sensor.cap_alerts_x_cap_alert_frost_aaa';
  const ALERT_ID_2 = 'sensor.cap_alerts_x_cap_alert_wind_bbb';

  it('renders no-alerts → alert → no-alerts as the registry mutates', async () => {
    const mock = makeMockConnection([]);
    const hass = {
      states: {
        [ALERT_ID_1]: { state: 'moderate', attributes: capAlertAttrs({ event: 'Frost' }) },
        [ALERT_ID_2]: { state: 'moderate', attributes: capAlertAttrs({ event: 'Wind' }) },
      },
      locale: { language: 'en' },
      entities: undefined,
      connection: mock.conn,
    } as unknown as HomeAssistant;

    const { card, cleanup } = await mountCard(
      { type: 'custom:weather-alerts-card', device: DEVICE },
      hass,
    );
    // Phase 1: empty snapshot → no alerts, not sample data.
    expect(hasEl(card, '.preview-label')).toBe(false);

    // Phase 2: one matching entry → alert renders.
    mock.setSnapshot([entry(ALERT_ID_1)]);
    mock.fireEvent();
    await flushAsync();
    await (card as unknown as { updateComplete: Promise<void> }).updateComplete;
    expect(hasEl(card, '.alert-card')).toBe(true);

    // Phase 3: registry now lists an entry whose state is missing — device is
    // still "linked" (deviceHasAnyEntity is true) so we surface "No active
    // alerts" rather than falling back to preview.
    const stripped = {
      ...hass,
      states: {},  // alert state evicted
    };
    card.hass = stripped;
    await (card as unknown as { updateComplete: Promise<void> }).updateComplete;
    expect(hasEl(card, '.no-alerts')).toBe(true);

    cleanup();
  });
});

describe('WeatherAlertsCard dismissal scope stability across registry churn', () => {
  const ALERT_ID_1 = 'sensor.cap_alerts_x_cap_alert_frost_aaa';
  const ALERT_ID_2 = 'sensor.cap_alerts_x_cap_alert_wind_bbb';

  it('keeps the dismissal scope stable when the resolved entity set changes', async () => {
    const mock = makeMockConnection([entry(ALERT_ID_1)]);
    const hass = {
      states: {
        // Distinct CAP `id` per sensor, as real cap_alerts entities carry.
        // Sharing one id collapses both alerts onto a single dismissal key;
        // then, because capAlertAttrs anchors sent/expires to Date.now(), the
        // two alerts' signatures diverge whenever their attribute-build calls
        // straddle a millisecond — that signature "shift" un-dismisses the
        // record and intermittently flakes the size assertion below.
        [ALERT_ID_1]: { state: 'moderate', attributes: capAlertAttrs({ event: 'Frost', id: 'urn:oid:2.49.0.1.276.0.frost' }) },
        [ALERT_ID_2]: { state: 'moderate', attributes: capAlertAttrs({ event: 'Wind', id: 'urn:oid:2.49.0.1.276.0.wind' }) },
      },
      locale: { language: 'en' },
      entities: undefined,
      connection: mock.conn,
    } as unknown as HomeAssistant;

    const { card, cleanup } = await mountCard(
      {
        type: 'custom:weather-alerts-card',
        device: DEVICE,
        allowDismiss: true,
      },
      hass,
    );

    const scopeBefore = card._scopeHash;
    expect(scopeBefore).not.toBe('');

    // Force one alert through to the dismissal map.
    const alerts = card._getAlerts() as { id: string; severity: string; sentTs: number; endsTs: number; phase: string }[];
    expect(alerts.length).toBeGreaterThan(0);
    card._onDismiss(alerts[0]);
    expect(card._dismissals.size).toBe(1);

    // Resolved set grows from 1 → 2 entities. Dismissal scope must NOT
    // recompute (it keys on the *configured* tokens, not resolved ids).
    mock.setSnapshot([entry(ALERT_ID_1), entry(ALERT_ID_2)]);
    mock.fireEvent();
    await flushAsync();
    await (card as unknown as { updateComplete: Promise<void> }).updateComplete;

    expect(card._scopeHash).toBe(scopeBefore);
    expect(card._dismissals.size).toBe(1);
    cleanup();
  });

  it('stops reacting to same-scope dismissal events once disconnected', async () => {
    // Guards the disconnectedCallback unsubscribe contract. The card subscribes
    // to a global window event keyed by dismissal scope; if a removed card kept
    // that listener, it would reload `_dismissals` whenever a later test sharing
    // the same `device:` scope wrote to storage — the cross-test bleed behind
    // the intermittent full-suite failure. After disconnect, a scope-matched
    // notification must NOT mutate the card.
    const mock = makeMockConnection([entry(ALERT_ID_1)]);
    const hass = {
      states: {
        [ALERT_ID_1]: { state: 'moderate', attributes: capAlertAttrs({ event: 'Frost' }) },
      },
      locale: { language: 'en' },
      entities: undefined,
      connection: mock.conn,
    } as unknown as HomeAssistant;

    const { card, cleanup } = await mountCard(
      {
        type: 'custom:weather-alerts-card',
        device: DEVICE,
        allowDismiss: true,
      },
      hass,
    );

    const scope = card._scopeHash;
    const alerts = card._getAlerts() as { id: string }[];
    card._onDismiss(alerts[0]);
    expect(card._dismissals.size).toBe(1);

    // Disconnect the card — disconnectedCallback must remove the listener.
    cleanup();

    // Simulate another writer clearing this scope, then broadcasting the change.
    // A still-subscribed card would reload from the now-empty store (size → 0).
    localStorage.removeItem(storageKey(scope));
    window.dispatchEvent(new CustomEvent(DISMISSALS_CHANGED_EVENT, { detail: { scope } }));

    expect(card._dismissals.size).toBe(1);
  });
});

describe('WeatherAlertsCard degraded signal in device mode (#201 device gap)', () => {
  const COUNT_ID = 'sensor.cap_alerts_meteoalarm_alert_count';
  const UPDATED_ID = 'sensor.cap_alerts_meteoalarm_last_updated';
  const ALERT_ID = 'sensor.cap_alerts_meteoalarm_cap_alert_moderate_thunderstorms_warning_bec19817';

  // A cap_alerts device gone dark: HA restored its entities from their last
  // state, but the integration hasn't re-provided them, so they sit at
  // `unavailable` with the CAP attributes stripped — exactly the live shape
  // that made the alert-resolution path (canHandle-filtered) blind to them.
  const restored = (): Record<string, unknown> => ({
    restored: true, friendly_name: 'Restored', supported_features: 0,
  });
  const DEVICE_NAME = 'MeteoAlarm Germany';
  // A dark device as the frontend hass object presents it: the device registry
  // carries a name even though its entities are unavailable/stripped.
  function darkDeviceHass(withName = true): HomeAssistant {
    return makeHass(
      [entry(COUNT_ID), entry(UPDATED_ID), entry(ALERT_ID)],
      {
        [COUNT_ID]: { state: 'unavailable', attributes: restored() },
        [UPDATED_ID]: { state: 'unavailable', attributes: restored() },
        [ALERT_ID]: { state: 'unavailable', attributes: restored() },
      },
      withName ? { [DEVICE]: { id: DEVICE, name: DEVICE_NAME } } : undefined,
    );
  }
  const caveat = (card: CardInternals): string =>
    (shadow(card).querySelector('.no-alerts-caveat')?.textContent || '').trim();

  it('a fully-dark device surfaces the caveat instead of a bare all-clear', async () => {
    const { card, cleanup } = await mountCard(
      { type: 'custom:weather-alerts-card', device: DEVICE },
      darkDeviceHass(),
    );
    // Previously this was a plain "No active alerts." — the false all-clear #201
    // set out to kill, but which device mode still produced.
    expect(hasEl(card, '.no-alerts')).toBe(true);
    expect(hasEl(card, '.no-alerts-caveat')).toBe(true);
    cleanup();
  });

  it("message mode names the dark device (shows *which* source)", async () => {
    const { card, cleanup } = await mountCard(
      { type: 'custom:weather-alerts-card', device: DEVICE },
      darkDeviceHass(),
    );
    // The whole promise of 'message': name the source, not a generic string.
    expect(caveat(card)).toContain(`${DEVICE_NAME} unavailable`);
    cleanup();
  });

  it('falls back to a generic singular when the device has no registry name', async () => {
    const { card, cleanup } = await mountCard(
      { type: 'custom:weather-alerts-card', device: DEVICE },
      darkDeviceHass(false),
    );
    expect(caveat(card).toLowerCase()).toContain('a source is unavailable');
    cleanup();
  });

  it('_brokenSources names a dark device from the device registry', () => {
    const card = makeCard();
    card.setConfig({ type: 'custom:weather-alerts-card', device: DEVICE });
    card.hass = darkDeviceHass();
    expect(card._brokenSources()).toEqual([{ name: DEVICE_NAME }]);
  });

  it('_brokenSources flags a NINA device whose occupied slot was stripped to `id` (#403)', () => {
    const slot = (n: number): string => `binary_sensor.region_warnung_${n}`;
    const hass = (state: string) => makeHass(
      [entry(slot(1), DEVICE, { platform: 'nina' }), entry(slot(2), DEVICE, { platform: 'nina' })],
      {
        [slot(1)]: {
          state,
          attributes: state === 'on'
            ? { id: 'mow.DE-XX-XX-SE000-20261115-00-000', device_class: 'safety' }
            : { device_class: 'safety' },
        },
        [slot(2)]: { state: 'off', attributes: { device_class: 'safety' } },
      },
      { [DEVICE]: { id: DEVICE, name: DEVICE_NAME } },
    );
    const card = makeCard();
    card.setConfig({ type: 'custom:weather-alerts-card', device: DEVICE });
    card.hass = hass('on');
    expect(card._brokenSources()).toEqual([{ name: DEVICE_NAME }]);
    // Every slot idle: a quiet region, not a dark one.
    card.hass = hass('off');
    expect(card._brokenSources()).toEqual([]);
  });

  it('an idle NINA device is quiet even though its per-field sensors read unavailable', () => {
    // Core 2026.11: an empty slot's headline/severity/... sensors are all
    // `unavailable`. Seen on a live install; that is a resting state.
    const hass = makeHass(
      [
        entry('binary_sensor.region_warnung_1', DEVICE, { platform: 'nina' }),
        entry('sensor.region_headline_1', DEVICE, { platform: 'nina' }),
        entry('sensor.region_severity_1', DEVICE, { platform: 'nina' }),
      ],
      {
        'binary_sensor.region_warnung_1': { state: 'off', attributes: { device_class: 'safety' } },
        'sensor.region_headline_1': { state: 'unavailable', attributes: {} },
        'sensor.region_severity_1': { state: 'unavailable', attributes: {} },
      },
      { [DEVICE]: { id: DEVICE, name: DEVICE_NAME } },
    );
    const card = makeCard();
    card.setConfig({ type: 'custom:weather-alerts-card', device: DEVICE });
    card.hass = hass;
    expect(card._brokenSources()).toEqual([]);
    // The integration failing takes the slot itself down, and that still counts.
    hass.states['binary_sensor.region_warnung_1'] = { state: 'unavailable', attributes: {} };
    card.hass = { ...hass };
    expect(card._brokenSources()).toEqual([{ name: DEVICE_NAME }]);
  });

  it('a dark device stays visible even under hideNoAlerts', async () => {
    const { card, cleanup } = await mountCard(
      { type: 'custom:weather-alerts-card', device: DEVICE, hideNoAlerts: true },
      darkDeviceHass(),
    );
    expect(hasEl(card, '.no-alerts-caveat')).toBe(true);
    expect((card as unknown as HTMLElement).style.display).not.toBe('none');
    cleanup();
  });

  it('unavailableBehavior:hide opts a dark device back out (no caveat)', async () => {
    const { card, cleanup } = await mountCard(
      { type: 'custom:weather-alerts-card', device: DEVICE, unavailableBehavior: 'hide' },
      darkDeviceHass(),
    );
    expect(hasEl(card, '.no-alerts')).toBe(true);
    expect(hasEl(card, '.no-alerts-caveat')).toBe(false);
    cleanup();
  });

  it('a device serving an active alert is not flagged dark, even with an unavailable diagnostic', async () => {
    const hass = makeHass(
      [entry(ALERT_ID), entry(COUNT_ID)],
      {
        [ALERT_ID]: { state: 'moderate', attributes: capAlertAttrs({ event: 'Frost' }) },
        [COUNT_ID]: { state: 'unavailable', attributes: restored() },
      },
    );
    const { card, cleanup } = await mountCard(
      { type: 'custom:weather-alerts-card', device: DEVICE },
      hass,
    );
    expect(hasEl(card, '.alert-card')).toBe(true);
    expect(hasEl(card, '.degraded-badge')).toBe(false);
    expect(hasEl(card, '.degraded-dot')).toBe(false);
    cleanup();
  });

  it('an unknown-state sensor that still carries a valid alert is not dark', async () => {
    // CAP can report state "unknown" while attributes hold a full alert.
    const hass = makeHass(
      [entry(ALERT_ID)],
      { [ALERT_ID]: { state: 'unknown', attributes: capAlertAttrs({ event: 'Beach Hazards' }) } },
    );
    const { card, cleanup } = await mountCard(
      { type: 'custom:weather-alerts-card', device: DEVICE },
      hass,
    );
    expect(hasEl(card, '.alert-card')).toBe(true);
    expect(hasEl(card, '.no-alerts-caveat')).toBe(false);
    cleanup();
  });

  it('a healthy idle device (no alerts, nothing errored) shows a bare all-clear', async () => {
    const hass = makeHass(
      [entry(COUNT_ID), entry(UPDATED_ID)],
      {
        [COUNT_ID]: { state: '0', attributes: { friendly_name: 'Alert count' } },
        [UPDATED_ID]: { state: '2026-04-26T01:55:00+00:00', attributes: {} },
      },
    );
    const { card, cleanup } = await mountCard(
      { type: 'custom:weather-alerts-card', device: DEVICE },
      hass,
    );
    expect(hasEl(card, '.no-alerts')).toBe(true);
    expect(hasEl(card, '.no-alerts-caveat')).toBe(false);
    cleanup();
  });

  // A never-pressed refresh button reads `unknown` — its idle state, not a
  // fault. Counting it as an error state made every zero-alert cap_alerts
  // device look dark, which a GDACS entry (globally filtered, so usually at
  // zero) hit on essentially every render.
  const BUTTON_ID = 'button.cap_alerts_meteoalarm_refresh';

  it('an unpressed refresh button does not make an idle device dark', async () => {
    const hass = makeHass(
      [entry(COUNT_ID), entry(UPDATED_ID), entry(BUTTON_ID)],
      {
        [COUNT_ID]: { state: '0', attributes: { friendly_name: 'Alert count' } },
        [UPDATED_ID]: { state: '2026-04-26T01:55:00+00:00', attributes: {} },
        [BUTTON_ID]: { state: 'unknown', attributes: { friendly_name: 'Refresh' } },
      },
      { [DEVICE]: { id: DEVICE, name: DEVICE_NAME } },
    );
    const { card, cleanup } = await mountCard(
      { type: 'custom:weather-alerts-card', device: DEVICE },
      hass,
    );
    expect(hasEl(card, '.no-alerts')).toBe(true);
    expect(hasEl(card, '.no-alerts-caveat')).toBe(false);
    cleanup();
  });

  it('_brokenSources ignores command entities on an idle device', () => {
    const card = makeCard();
    card.setConfig({ type: 'custom:weather-alerts-card', device: DEVICE });
    card.hass = makeHass(
      [entry(COUNT_ID), entry(BUTTON_ID)],
      {
        [COUNT_ID]: { state: '0', attributes: { friendly_name: 'Alert count' } },
        [BUTTON_ID]: { state: 'unknown', attributes: { friendly_name: 'Refresh' } },
      },
      { [DEVICE]: { id: DEVICE, name: DEVICE_NAME } },
    );
    expect(card._brokenSources()).toEqual([]);
  });

  it('a genuinely dark device is still flagged when it also has a button', () => {
    // The exclusion must not swallow the real signal: the data entities are
    // unavailable here, and the button's presence changes nothing.
    const card = makeCard();
    card.setConfig({ type: 'custom:weather-alerts-card', device: DEVICE });
    card.hass = makeHass(
      [entry(COUNT_ID), entry(UPDATED_ID), entry(BUTTON_ID)],
      {
        [COUNT_ID]: { state: 'unavailable', attributes: restored() },
        [UPDATED_ID]: { state: 'unavailable', attributes: restored() },
        [BUTTON_ID]: { state: 'unknown', attributes: { friendly_name: 'Refresh' } },
      },
      { [DEVICE]: { id: DEVICE, name: DEVICE_NAME } },
    );
    expect(card._brokenSources()).toEqual([{ name: DEVICE_NAME }]);
  });
});

describe('configuredDevices', () => {
  it('returns [] for undefined or empty config', () => {
    expect(configuredDevices(undefined)).toEqual([]);
    expect(configuredDevices({})).toEqual([]);
    expect(configuredDevices({ devices: [] })).toEqual([]);
  });

  it('lists `device` first, then `devices`, dropping empties and repeats', () => {
    expect(configuredDevices({ device: 'a', devices: ['b', '', 'a', 'c'] })).toEqual(['a', 'b', 'c']);
  });

  it('accepts a devices-only config', () => {
    expect(configuredDevices({ devices: ['b'] })).toEqual(['b']);
  });
});

describe('WeatherAlertsCard with multiple devices (#256)', () => {
  const A1 = 'sensor.cap_alerts_zone_cap_alert_frost_aaa';
  const A2 = 'sensor.cap_alerts_zone_cap_alert_wind_bbb';
  const B1 = 'sensor.cap_alerts_gps_cap_alert_frost_ccc';
  const ZONE_NAME = 'NWS Home Zone';
  const GPS_NAME = 'NWS Car';
  const names = {
    [DEVICE]: { id: DEVICE, name: ZONE_NAME },
    [OTHER_DEVICE]: { id: OTHER_DEVICE, name: GPS_NAME },
  };
  const restored = (): Record<string, unknown> => ({ restored: true, friendly_name: 'Restored' });
  const caveat = (card: CardInternals): string =>
    (shadow(card).querySelector('.no-alerts-caveat')?.textContent || '').trim();
  const twoDevices = { type: 'custom:weather-alerts-card', device: DEVICE, devices: [OTHER_DEVICE] } as WeatherAlertsCardConfig;

  it('setConfig accepts a devices-only config', () => {
    const card = makeCard();
    expect(() =>
      card.setConfig({ type: 'custom:weather-alerts-card', devices: [DEVICE] }),
    ).not.toThrow();
    expect(card._config?.device).toBeUndefined();
    expect(card._config?.devices).toEqual([DEVICE]);
  });

  it('_getAllEntities walks every device in config order, without repeats', () => {
    const card = makeCard();
    card.setConfig({
      type: 'custom:weather-alerts-card',
      device: DEVICE,
      devices: [OTHER_DEVICE, DEVICE],
    });
    card.hass = makeHass(
      [entry(A1), entry(A2), entry(B1, OTHER_DEVICE)],
      Object.fromEntries([A1, A2, B1].map(id => [id, { state: 'moderate', attributes: capAlertAttrs() }])),
    );
    expect(card._getAllEntities()).toEqual([A1, A2, B1]);
  });

  it('_getAllEntities honours a devices-only config', () => {
    const card = makeCard();
    card.setConfig({ type: 'custom:weather-alerts-card', devices: [OTHER_DEVICE] });
    card.hass = makeHass(
      [entry(A1), entry(B1, OTHER_DEVICE)],
      Object.fromEntries([A1, B1].map(id => [id, { state: 'moderate', attributes: capAlertAttrs() }])),
    );
    expect(card._getAllEntities()).toEqual([B1]);
  });

  it('renders "No active alerts" when only the second device is registered', async () => {
    // `device` is unknown to the registry; `devices[0]` is registered but idle.
    const { card, cleanup } = await mountCard(twoDevices, makeHass([entry(B1, OTHER_DEVICE)], {}));
    expect(hasEl(card, '.preview-label')).toBe(false);
    expect(hasEl(card, '.no-alerts')).toBe(true);
    cleanup();
  });

  it('collapses the same CAP alert seen through two devices to one row', async () => {
    // capAlertAttrs() carries one fixed CAP id, so A1 and B1 are the same alert
    // observed from a zone device and a GPS device whose scopes overlap.
    const hass = makeHass(
      [entry(A1), entry(B1, OTHER_DEVICE)],
      {
        [A1]: { state: 'moderate', attributes: capAlertAttrs({ event: 'Frost' }) },
        [B1]: { state: 'moderate', attributes: capAlertAttrs({ event: 'Frost' }) },
      },
    );
    const { card, cleanup } = await mountCard(twoDevices, hass);
    const alerts = card._getAlerts() as { id: string; sourceEntityId?: string; mergedCount?: number }[];
    expect(alerts).toHaveLength(1);
    expect(alerts[0].sourceEntityId).toBe(A1);
    expect(alerts[0].mergedCount).toBeUndefined();
    expect(shadow(card).querySelectorAll('.alert-card')).toHaveLength(1);
    cleanup();
  });

  it('keeps two different CAP alerts from two devices', async () => {
    const hass = makeHass(
      [entry(A1), entry(B1, OTHER_DEVICE)],
      {
        [A1]: { state: 'moderate', attributes: capAlertAttrs({ id: 'urn:oid:zone', event: 'Frost' }) },
        [B1]: { state: 'severe', attributes: capAlertAttrs({ id: 'urn:oid:gps', event: 'Wind', severity_normalized: 'severe' }) },
      },
    );
    const { card, cleanup } = await mountCard(twoDevices, hass);
    expect(shadow(card).querySelectorAll('.alert-card')).toHaveLength(2);
    cleanup();
  });

  it('_brokenSources names only the dark device of two', () => {
    const card = makeCard();
    card.setConfig(twoDevices);
    card.hass = makeHass(
      [entry(A1), entry(B1, OTHER_DEVICE)],
      {
        [A1]: { state: 'unavailable', attributes: restored() },
        [B1]: { state: 'moderate', attributes: capAlertAttrs() },
      },
      names,
    );
    expect(card._brokenSources()).toEqual([{ name: ZONE_NAME }]);
  });

  it('_brokenSources lists each dark device, in config order', () => {
    const card = makeCard();
    card.setConfig(twoDevices);
    card.hass = makeHass(
      [entry(A1), entry(B1, OTHER_DEVICE)],
      {
        [A1]: { state: 'unavailable', attributes: restored() },
        [B1]: { state: 'unavailable', attributes: restored() },
      },
      names,
    );
    expect(card._brokenSources()).toEqual([{ name: ZONE_NAME }, { name: GPS_NAME }]);
  });

  it('the empty-state caveat counts two dark devices', async () => {
    const hass = makeHass(
      [entry(A1), entry(B1, OTHER_DEVICE)],
      {
        [A1]: { state: 'unavailable', attributes: restored() },
        [B1]: { state: 'unavailable', attributes: restored() },
      },
      names,
    );
    const { card, cleanup } = await mountCard(twoDevices, hass);
    expect(caveat(card)).toContain('2 sources unavailable');
    cleanup();
  });

  it('subscribes to the entity registry for a devices-only config', async () => {
    // The registry subscription is what resolves device children; the gate
    // must open on `devices` alone, not only on `device`.
    const mock = makeMockConnection([]);
    const hass = {
      states: { [A1]: { state: 'moderate', attributes: capAlertAttrs({ event: 'Frost' }) } },
      locale: { language: 'en' },
      entities: undefined,
      connection: mock.conn,
    } as unknown as HomeAssistant;
    const { card, cleanup } = await mountCard(
      { type: 'custom:weather-alerts-card', devices: [DEVICE] },
      hass,
    );
    expect(hasEl(card, '.preview-label')).toBe(false);

    mock.setSnapshot([entry(A1)]);
    mock.fireEvent();
    await flushAsync();
    await (card as unknown as { updateComplete: Promise<void> }).updateComplete;
    expect(hasEl(card, '.alert-card')).toBe(true);
    cleanup();
  });
});

// MeteoGal's action answers for a location even when it has no warning, so an
// answered empty list is a quiet source. Pending and failed calls stay dark.
describe('WeatherAlertsCard._brokenSources: MeteoGal', () => {
  const NOW = 'sensor.a_coruna_warning_level';
  const MG_DEVICE = '0a1b2c3d4e5f60718293a4b5c6d7e8f9';
  const quiet = { state: 'none', attributes: { device_class: 'enum', options: ['none', 'yellow', 'orange', 'red'], attribution: 'MeteoGalicia · Xunta de Galicia', friendly_name: 'A Coruña Warning level' } };
  const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
  function mgHass(respond: () => Promise<unknown>): HomeAssistant {
    const hass = makeHass(
      [entry(NOW, MG_DEVICE, { platform: 'meteogal' })],
      { [NOW]: quiet },
      { [MG_DEVICE]: { id: MG_DEVICE, name: 'A Coruña' } },
    ) as unknown as Record<string, unknown>;
    hass['connection'] = { sendMessagePromise: respond };
    return hass as unknown as HomeAssistant;
  }

  it('reads an answered empty location as quiet, by entity and by device', async () => {
    resetActionDetails();
    const hass = mgHass(() => Promise.resolve({ response: { [NOW]: { warnings: [] } } }));
    const byEntity = makeCard();
    byEntity.setConfig({ type: 'custom:weather-alerts-card', entity: NOW });
    byEntity.hass = hass;
    const byDevice = makeCard();
    byDevice.setConfig({ type: 'custom:weather-alerts-card', device: MG_DEVICE });
    byDevice.hass = hass;
    // Asked, not answered yet: dark.
    requestActionDetails(hass, [NOW]);
    expect(byEntity._brokenSources()).toHaveLength(1);
    expect(byDevice._brokenSources()).toEqual([{ name: 'A Coruña' }]);
    await settle();
    expect(byEntity._brokenSources()).toEqual([]);
    expect(byDevice._brokenSources()).toEqual([]);
  });

  it('keeps a location whose call failed dark', async () => {
    resetActionDetails();
    const hass = mgHass(() => Promise.reject(new Error('Update failed')));
    const card = makeCard();
    card.setConfig({ type: 'custom:weather-alerts-card', entity: NOW });
    card.hass = hass;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    requestActionDetails(hass, [NOW]);
    await settle();
    warn.mockRestore();
    expect(card._brokenSources()).toHaveLength(1);
  });
});
