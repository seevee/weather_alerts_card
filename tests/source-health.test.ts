import { describe, it, expect } from 'vitest';

import { staleSinceTs, isStale, STALE_AFTER_S } from '../src/source-health';
import type { EntityRegistryDisplayEntry, HassEntity, HomeAssistant } from '../src/types';

// The outage signal for integrations that hold their alerts through an outage
// (nws_alerts 6.9+): the alert sensor stays available, a connectivity sibling
// on the same device goes off.

const ALERTS = 'sensor.nws_alerts_alerts';
const STATUS = 'binary_sensor.nws_alerts_api_status';
const SINCE = '2026-12-03T21:51:18.380000+00:00';
const SINCE_TS = Date.parse(SINCE) / 1000;

const entry = (entity_id: string, device_id = 'dev1', platform = 'nws_alerts'): EntityRegistryDisplayEntry =>
  ({ entity_id, device_id, platform });

const status = (state: string, extra: Partial<HassEntity> = {}): HassEntity =>
  ({ state, attributes: { device_class: 'connectivity' }, last_changed: SINCE, ...extra });

function makeHass(
  entries: EntityRegistryDisplayEntry[] | null,
  states: Record<string, HassEntity>,
): HomeAssistant {
  return {
    states: { [ALERTS]: { state: '0', attributes: { Alerts: [] } }, ...states },
    locale: { language: 'en' },
    ...(entries && { entities: Object.fromEntries(entries.map(e => [e.entity_id, e])) }),
  } as unknown as HomeAssistant;
}

describe('staleSinceTs', () => {
  it('returns when the connectivity sibling went off', () => {
    const hass = makeHass([entry(ALERTS), entry(STATUS)], { [STATUS]: status('off') });
    expect(staleSinceTs(hass, ALERTS)).toBe(SINCE_TS);
  });

  it('is null while the sibling is on', () => {
    const hass = makeHass([entry(ALERTS), entry(STATUS)], { [STATUS]: status('on') });
    expect(staleSinceTs(hass, ALERTS)).toBeNull();
  });

  it.each([
    ['unavailable', status('unavailable')],
    ['not a connectivity sensor', status('off', { attributes: { device_class: 'problem' } })],
    ['without a change time', { state: 'off', attributes: { device_class: 'connectivity' } }],
  ])('is null when the sibling is %s', (_name, state) => {
    const hass = makeHass([entry(ALERTS), entry(STATUS)], { [STATUS]: state });
    expect(staleSinceTs(hass, ALERTS)).toBeNull();
  });

  it.each([
    ['there is no registry', null],
    ['the entity is not registered', [entry(STATUS)]],
    ['the entity belongs to another integration', [entry(ALERTS, 'dev1', 'cap_alerts'), entry(STATUS)]],
    ['the sibling is on another device', [entry(ALERTS), entry(STATUS, 'dev2')]],
    ['the sibling belongs to another integration', [entry(ALERTS), entry(STATUS, 'dev1', 'ping')]],
    ['the entity has no device', [{ entity_id: ALERTS, platform: 'nws_alerts' }, entry(STATUS)]],
    ['the sibling is disabled or missing (pre-6.9)', [entry(ALERTS)]],
  ])('is null when %s', (_name, entries) => {
    const hass = makeHass(entries, { [STATUS]: status('off') });
    expect(staleSinceTs(hass, ALERTS)).toBeNull();
  });

  it('ignores a sibling in another domain and reads the binary sensor', () => {
    const other = 'sensor.nws_alerts_last_updated';
    const hass = makeHass([entry(ALERTS), entry(other), entry(STATUS)], {
      [other]: status('off'),
      [STATUS]: status('off', { last_changed: '2026-12-03T22:00:00+00:00' }),
    });
    expect(staleSinceTs(hass, ALERTS)).toBe(Date.parse('2026-12-03T22:00:00Z') / 1000);
  });

  it('follows the sibling across state pushes on one registry object', () => {
    const hass = makeHass([entry(ALERTS), entry(STATUS)], { [STATUS]: status('on') });
    expect(staleSinceTs(hass, ALERTS)).toBeNull();
    const next = { ...hass, states: { ...hass.states, [STATUS]: status('off') } };
    expect(staleSinceTs(next, ALERTS)).toBe(SINCE_TS);
  });
});

describe('isStale', () => {
  it('holds off until the debounce has run', () => {
    expect(isStale(SINCE_TS, SINCE_TS + STALE_AFTER_S - 1)).toBe(false);
    expect(isStale(SINCE_TS, SINCE_TS + STALE_AFTER_S)).toBe(true);
  });

  it('is never stale without an outage', () => {
    expect(isStale(null, SINCE_TS + 10 * STALE_AFTER_S)).toBe(false);
  });
});
