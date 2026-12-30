import { describe, it, expect } from 'vitest';
import { WeatherAlertsCardEditor } from '../src/weather-alerts-card-editor';
import '../src/weather-alerts-card';
import type { WeatherAlertsCardConfig } from '../src/types';
import { saveDismissals, scopeHashForConfig } from '../src/dismissal';

// Reach into private helpers — this suite exists to pin down the
// condition-matching heuristics used to sync HA visibility conditions.
type EditorInternals = {
  _config: WeatherAlertsCardConfig;
  _syncMultiEntityVisibility(
    config: WeatherAlertsCardConfig,
  ): Record<string, unknown>[] | undefined;
  _isManagedCondition(
    c: Record<string, unknown>,
    managedIds: Set<string>,
  ): boolean;
  _currentScopeHash(): string;
  _getDismissedCount(): number;
};

function makeEditor(): EditorInternals {
  return new WeatherAlertsCardEditor() as unknown as EditorInternals;
}

function makeConfig(overrides: Partial<WeatherAlertsCardConfig>): WeatherAlertsCardConfig {
  return {
    type: 'custom:weather-alerts-card',
    entity: 'sensor.nws_alerts',
    ...overrides,
  };
}

describe('_syncMultiEntityVisibility', () => {
  it('returns undefined when hideNoAlerts is off and no other conditions exist', () => {
    const editor = makeEditor();
    expect(editor._syncMultiEntityVisibility(makeConfig({}))).toBeUndefined();
  });

  it('emits a flat state_not condition for a single sensor entity', () => {
    const editor = makeEditor();
    const result = editor._syncMultiEntityVisibility(makeConfig({ hideNoAlerts: true }));
    expect(result).toEqual([
      { condition: 'state', entity: 'sensor.nws_alerts', state_not: '0' },
    ]);
  });

  it('emits state: on for a single binary_sensor entity', () => {
    const editor = makeEditor();
    const result = editor._syncMultiEntityVisibility(makeConfig({
      entity: 'binary_sensor.meteoalarm',
      hideNoAlerts: true,
    }));
    expect(result).toEqual([
      { condition: 'state', entity: 'binary_sensor.meteoalarm', state: 'on' },
    ]);
  });

  it('wraps multi-entity conditions in an OR block', () => {
    const editor = makeEditor();
    const result = editor._syncMultiEntityVisibility(makeConfig({
      entity: 'sensor.nws_alerts',
      entities: ['sensor.nws_alerts_2', 'binary_sensor.meteoalarm'],
      hideNoAlerts: true,
    }));
    expect(result).toHaveLength(1);
    expect(result![0]).toEqual({
      condition: 'or',
      conditions: [
        { condition: 'state', entity: 'sensor.nws_alerts', state_not: '0' },
        { condition: 'state', entity: 'sensor.nws_alerts_2', state_not: '0' },
        { condition: 'state', entity: 'binary_sensor.meteoalarm', state: 'on' },
      ],
    });
  });

  // #527: the condition names entities only, so with a device or a feed in
  // the config it hid the card while the device still had a warning.
  it.each([
    ['a device', { device: 'dev-1' }],
    ['extra devices', { devices: ['dev-2'] }],
    ['a feed', { sources: ['nsw_rural_fire_service_feed'] }],
  ])('writes no managed condition when the config also has %s', (_label, extra) => {
    const editor = makeEditor();
    const result = editor._syncMultiEntityVisibility(makeConfig({
      entities: ['sensor.nws_alerts_2'],
      hideNoAlerts: true,
      ...extra,
    }));
    expect(result).toBeUndefined();
  });

  it('removes an existing managed condition once a device is in the config, keeping the user\'s own', () => {
    const editor = makeEditor();
    const user = { condition: 'user', users: ['u'] };
    const result = editor._syncMultiEntityVisibility(makeConfig({
      entities: ['sensor.nws_alerts_2'],
      hideNoAlerts: true,
      device: 'dev-1',
      visibility: [
        user,
        { condition: 'or', conditions: [
          { condition: 'state', entity: 'sensor.nws_alerts', state_not: '0' },
          { condition: 'state', entity: 'sensor.nws_alerts_2', state_not: '0' },
        ] },
      ],
    }));
    expect(result).toEqual([user]);
  });

  it('treats empty devices and sources lists as entity-only', () => {
    const editor = makeEditor();
    const result = editor._syncMultiEntityVisibility(makeConfig({ hideNoAlerts: true, devices: [], sources: [] }));
    expect(result).toEqual([{ condition: 'state', entity: 'sensor.nws_alerts', state_not: '0' }]);
  });

  it('preserves unrelated user-authored conditions', () => {
    const editor = makeEditor();
    const userCondition = {
      condition: 'state',
      entity: 'input_boolean.dashboard_mode',
      state: 'on',
    };
    const result = editor._syncMultiEntityVisibility(makeConfig({
      hideNoAlerts: true,
      visibility: [userCondition],
    }));
    expect(result).toEqual([
      userCondition,
      { condition: 'state', entity: 'sensor.nws_alerts', state_not: '0' },
    ]);
  });

  it('strips managed conditions when hideNoAlerts is turned off', () => {
    const editor = makeEditor();
    const userCondition = {
      condition: 'state',
      entity: 'input_boolean.dashboard_mode',
      state: 'on',
    };
    const result = editor._syncMultiEntityVisibility(makeConfig({
      hideNoAlerts: false,
      visibility: [
        userCondition,
        { condition: 'state', entity: 'sensor.nws_alerts', state_not: '0' },
      ],
    }));
    expect(result).toEqual([userCondition]);
  });

  it('replaces a flat condition with an OR wrapper when a second entity is added', () => {
    const editor = makeEditor();
    const result = editor._syncMultiEntityVisibility(makeConfig({
      entity: 'sensor.nws_alerts',
      entities: ['sensor.nws_alerts_2'],
      hideNoAlerts: true,
      visibility: [
        { condition: 'state', entity: 'sensor.nws_alerts', state_not: '0' },
      ],
    }));
    expect(result).toEqual([
      {
        condition: 'or',
        conditions: [
          { condition: 'state', entity: 'sensor.nws_alerts', state_not: '0' },
          { condition: 'state', entity: 'sensor.nws_alerts_2', state_not: '0' },
        ],
      },
    ]);
  });

  it('drops the flat condition of the entity the previous config had when the entity is swapped', () => {
    const editor = makeEditor();
    editor._config = makeConfig({
      hideNoAlerts: true,
      visibility: [{ condition: 'state', entity: 'sensor.nws_alerts', state_not: '0' }],
    });
    const result = editor._syncMultiEntityVisibility(makeConfig({
      entity: 'sensor.other_alerts',
      hideNoAlerts: true,
      visibility: [{ condition: 'state', entity: 'sensor.nws_alerts', state_not: '0' }],
    }));
    expect(result).toEqual([
      { condition: 'state', entity: 'sensor.other_alerts', state_not: '0' },
    ]);
  });

  it('removes visibility entirely when the selection is cleared under hideNoAlerts', () => {
    const editor = makeEditor();
    editor._config = makeConfig({
      hideNoAlerts: true,
      visibility: [{ condition: 'state', entity: 'sensor.nws_alerts', state_not: '0' }],
    });
    const result = editor._syncMultiEntityVisibility(makeConfig({
      entity: '',
      hideNoAlerts: true,
      visibility: [{ condition: 'state', entity: 'sensor.nws_alerts', state_not: '0' }],
    }));
    expect(result).toBeUndefined();
  });

  it('keeps a user condition on an unrelated entity across an entity swap', () => {
    const editor = makeEditor();
    editor._config = makeConfig({ hideNoAlerts: true });
    const result = editor._syncMultiEntityVisibility(makeConfig({
      entity: 'sensor.other_alerts',
      hideNoAlerts: true,
      visibility: [
        { condition: 'state', entity: 'sensor.nws_alerts', state_not: '0' },
        { condition: 'state', entity: 'sensor.front_door', state: 'on' },
      ],
    }));
    expect(result).toEqual([
      { condition: 'state', entity: 'sensor.front_door', state: 'on' },
      { condition: 'state', entity: 'sensor.other_alerts', state_not: '0' },
    ]);
  });

  it('cleans up a stale OR wrapper referencing a removed entity', () => {
    const editor = makeEditor();
    const result = editor._syncMultiEntityVisibility(makeConfig({
      entity: 'sensor.nws_alerts',
      hideNoAlerts: true,
      visibility: [
        {
          condition: 'or',
          conditions: [
            { condition: 'state', entity: 'sensor.nws_alerts', state_not: '0' },
            { condition: 'state', entity: 'sensor.removed', state_not: '0' },
          ],
        },
      ],
    }));
    expect(result).toEqual([
      { condition: 'state', entity: 'sensor.nws_alerts', state_not: '0' },
    ]);
  });
});

describe('_isManagedCondition', () => {
  it('recognizes a flat state_not condition for a managed entity', () => {
    const editor = makeEditor();
    expect(editor._isManagedCondition(
      { condition: 'state', entity: 'sensor.x', state_not: '0' },
      new Set(['sensor.x']),
    )).toBe(true);
  });

  it('ignores flat state conditions for non-managed entities', () => {
    const editor = makeEditor();
    expect(editor._isManagedCondition(
      { condition: 'state', entity: 'input_boolean.other', state: 'on' },
      new Set(['sensor.x']),
    )).toBe(false);
  });

  it('recognizes an OR wrapper whose subs all match the managed shape', () => {
    const editor = makeEditor();
    expect(editor._isManagedCondition(
      {
        condition: 'or',
        conditions: [
          { condition: 'state', entity: 'sensor.a', state_not: '0' },
          { condition: 'state', entity: 'binary_sensor.b', state: 'on' },
        ],
      },
      new Set(),
    )).toBe(true);
  });

  it('leaves an OR block with non-matching subs alone', () => {
    const editor = makeEditor();
    expect(editor._isManagedCondition(
      {
        condition: 'or',
        conditions: [
          { condition: 'state', entity: 'sensor.a', state_not: '0' },
          { condition: 'state', entity: 'input_boolean.mode', state: 'off' },
        ],
      },
      new Set(),
    )).toBe(false);
  });

  it('does not treat an empty OR block as managed', () => {
    const editor = makeEditor();
    expect(editor._isManagedCondition(
      { condition: 'or', conditions: [] },
      new Set(),
    )).toBe(false);
  });
});

describe('editor dismissal scope (device-mode CAP)', () => {
  it('derives the same scope hash the card uses for a device-only config', () => {
    const editor = makeEditor();
    const config: WeatherAlertsCardConfig = { type: 'custom:weather-alerts-card', device: 'cap-dev-1' };
    editor._config = config;
    // The card writes under scopeHashForConfig(config); the editor must read
    // the identical key, even though there is no `entity`.
    expect(editor._currentScopeHash()).toBe(scopeHashForConfig(config));
    expect(editor._currentScopeHash()).not.toBe('');
  });

  it('counts dismissals stored under the device scope so restore-all is reachable', () => {
    const config: WeatherAlertsCardConfig = { type: 'custom:weather-alerts-card', device: 'cap-dev-1' };
    // Simulate the card having dismissed two alerts under its device scope.
    // Fresh lastSeenAt so loadDismissals' 30-day staleness prune doesn't drop them.
    const fresh = Math.floor(Date.now() / 1000);
    saveDismissals(scopeHashForConfig(config), new Map([
      ['a', { sig: 's1', dismissedAt: fresh, lastSeenAt: fresh }],
      ['b', { sig: 's2', dismissedAt: fresh, lastSeenAt: fresh }],
    ]));
    const editor = makeEditor();
    editor._config = config;
    // Before the fix this was 0 (empty scope) and the restore-all UI never showed.
    expect(editor._getDismissedCount()).toBe(2);
  });

  // Hand-written YAML: `entities` and no `entity`. The card back-fills
  // `entity` in setConfig, the editor keeps the config as written, and until
  // 4.0 the two derived different scopes.
  it('reads the scope a real card writes under for an entities-only config', () => {
    const yaml: WeatherAlertsCardConfig = { type: 'custom:weather-alerts-card', entities: ['sensor.a', 'sensor.b'] };
    const card = document.createElement('weather-alerts-card') as unknown as {
      setConfig(config: WeatherAlertsCardConfig): void;
      _scopeHash: string;
    };
    card.setConfig({ ...yaml, entities: [...yaml.entities!] });
    const editor = makeEditor();
    editor._config = yaml;
    expect(card._scopeHash).not.toBe('');
    expect(editor._currentScopeHash()).toBe(card._scopeHash);

    // And restore-all finds what the card dismissed.
    const fresh = Math.floor(Date.now() / 1000);
    saveDismissals(card._scopeHash, new Map([['a', { sig: 's1', dismissedAt: fresh, lastSeenAt: fresh }]]));
    expect(editor._getDismissedCount()).toBe(1);
  });
});
