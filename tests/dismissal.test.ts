import { describe, it, expect } from 'vitest';
import {
  STORAGE_KEY_PREFIX,
  STALE_TTL_SEC,
  computeAlertSignature,
  computeScopeHash,
  configuredScopeTokens,
  scopeHashForConfig,
  storageKey,
  loadDismissals,
  saveDismissals,
  dismissAlert,
  undoDismiss,
  restoreAll,
  applyDismissals,
  subscribeToDismissalChanges,
} from '../src/dismissal';
import { deduplicateAlerts } from '../src/utils';
import type { WeatherAlert, DismissalRecord } from '../src/types';

function makeAlert(overrides: Partial<WeatherAlert> = {}): WeatherAlert {
  return {
    id: 'alert-A',
    event: 'Test Alert',
    severity: 'moderate',
    severityLabel: 'Moderate',
    certainty: 'Likely',
    urgency: 'Expected',
    sentTs: 1_700_000_000,
    onsetTs: 1_700_000_100,
    endsTs: 1_700_003_600,
    description: 'desc',
    instruction: 'instr',
    url: '',
    headline: 'Head',
    areaDesc: 'Area',
    zones: ['Z1'],
    eventCode: 'TST',
    provider: 'nws',
    phase: '',
    severityInferred: false,
    certaintyInferred: false,
    ...overrides,
  };
}

function makeRecord(sig: string, now: number): DismissalRecord {
  return { sig, dismissedAt: now, lastSeenAt: now };
}

describe('computeAlertSignature', () => {
  it('is stable for the same alert', () => {
    const a = makeAlert();
    expect(computeAlertSignature(a)).toBe(computeAlertSignature(a));
  });

  it('varies when severity changes', () => {
    expect(computeAlertSignature(makeAlert({ severity: 'severe' })))
      .not.toBe(computeAlertSignature(makeAlert({ severity: 'moderate' })));
  });

  it('varies when sentTs changes', () => {
    expect(computeAlertSignature(makeAlert({ sentTs: 1 })))
      .not.toBe(computeAlertSignature(makeAlert({ sentTs: 2 })));
  });

  it('varies when endsTs changes', () => {
    expect(computeAlertSignature(makeAlert({ endsTs: 100 })))
      .not.toBe(computeAlertSignature(makeAlert({ endsTs: 200 })));
  });

  it('varies when phase changes', () => {
    expect(computeAlertSignature(makeAlert({ phase: 'Update' })))
      .not.toBe(computeAlertSignature(makeAlert({ phase: 'Final' })));
  });

  it('is stable across headline/description churn', () => {
    expect(computeAlertSignature(makeAlert({ headline: 'Foo', description: 'foo body' })))
      .toBe(computeAlertSignature(makeAlert({ headline: 'Bar', description: 'different body' })));
  });
});

describe('computeScopeHash', () => {
  it('is stable for the same input', () => {
    expect(computeScopeHash('a', ['b'])).toBe(computeScopeHash('a', ['b']));
  });

  it('differs for different primary entities', () => {
    expect(computeScopeHash('a', ['b'])).not.toBe(computeScopeHash('c', ['b']));
  });

  it('differs for different extras', () => {
    expect(computeScopeHash('a', ['b'])).not.toBe(computeScopeHash('a', ['c']));
  });

  it('is order-independent across entire entity set', () => {
    expect(computeScopeHash('a', ['b', 'c'])).toBe(computeScopeHash('c', ['a', 'b']));
  });

  it('returns 8 lowercase hex characters', () => {
    const h = computeScopeHash('sensor.one', ['sensor.two']);
    expect(h).toMatch(/^[0-9a-f]{8}$/);
  });
});

describe('storageKey', () => {
  it('prefixes with the v1 namespace', () => {
    expect(storageKey('abc')).toBe(`${STORAGE_KEY_PREFIX}abc`);
  });
});

describe('configuredScopeTokens', () => {
  it('includes the device token (prefixed) for device-mode cards', () => {
    expect(configuredScopeTokens({ device: 'abc' })).toEqual(['device:abc']);
  });

  it('combines entity, entities, and device', () => {
    expect(configuredScopeTokens({
      entity: 'sensor.a',
      entities: ['sensor.b'],
      device: 'dev1',
    })).toEqual(['sensor.a', 'sensor.b', 'device:dev1']);
  });

  // The editor wrote entity: '' on a cleared picker until 4.0 and now deletes
  // the key. Both have to land on one scope, or dismissals stored under a
  // card saved the old way would be orphaned the next time it is edited.
  it('gives an empty entity and a missing one the same scope', () => {
    expect(configuredScopeTokens({ entity: '', device: 'abc' })).toEqual(configuredScopeTokens({ device: 'abc' }));
    expect(scopeHashForConfig({ entity: '', device: 'abc' })).toBe(scopeHashForConfig({ device: 'abc' }));
    expect(scopeHashForConfig({ entity: '', sources: ['inmet'] })).toBe(scopeHashForConfig({ sources: ['inmet'] }));
  });

  // YAML with `entities` and no `entity`. The card back-fills `entity` from
  // entities[0] (setConfig) and has always hashed that id twice; the editor
  // holds the config as written. Until 4.0 the two hashed differently, so the
  // editor's restore-all read the wrong key for such a card. The helper now
  // applies the card's rule itself.
  it('gives an entities-only config the scope the card has always used for it', () => {
    const asWritten = { entities: ['sensor.a', 'sensor.b'] };
    const asTheCardHoldsIt = { entity: 'sensor.a', entities: ['sensor.a', 'sensor.b'] };
    expect(configuredScopeTokens(asWritten)).toEqual(['sensor.a', 'sensor.a', 'sensor.b']);
    expect(scopeHashForConfig(asWritten)).toBe(scopeHashForConfig(asTheCardHoldsIt));
    // The card's key must not move: dismissals are stored under it. This is
    // the hash every release since multi-entity support has produced.
    expect(scopeHashForConfig(asTheCardHoldsIt)).toBe(computeScopeHash('sensor.a', ['sensor.a', 'sensor.b']));
    // Not de-duplicated: that would be a different key.
    expect(scopeHashForConfig(asWritten)).not.toBe(computeScopeHash('sensor.a', ['sensor.b']));
  });

  it('back-fills only from the first entity, as setConfig does', () => {
    // An empty first entry gives no primary, on the card and here alike.
    expect(configuredScopeTokens({ entities: ['', 'sensor.b'] })).toEqual(['sensor.b']);
    // An explicit entity is never replaced.
    expect(configuredScopeTokens({ entity: 'sensor.x', entities: ['sensor.a'] })).toEqual(['sensor.x', 'sensor.a']);
  });

  it('emits one token per device, sorted, so YAML order does not fork the scope', () => {
    expect(configuredScopeTokens({ device: 'zz', devices: ['aa'] })).toEqual(['device:aa', 'device:zz']);
    expect(configuredScopeTokens({ device: 'aa', devices: ['zz'] })).toEqual(['device:aa', 'device:zz']);
    expect(configuredScopeTokens({ devices: ['zz', 'aa'] })).toEqual(['device:aa', 'device:zz']);
  });

  it('keeps a one-device scope identical whether or not `devices` is present', () => {
    const single = scopeHashForConfig({ device: 'abc' });
    expect(scopeHashForConfig({ device: 'abc', devices: [] })).toBe(single);
    expect(scopeHashForConfig({ device: 'abc', devices: ['abc'] })).toBe(single);
    expect(scopeHashForConfig({ devices: ['abc'] })).toBe(single);
  });

  it('returns [] for empty/undefined config', () => {
    expect(configuredScopeTokens(undefined)).toEqual([]);
    expect(configuredScopeTokens({})).toEqual([]);
  });
});

describe('scopeHashForConfig', () => {
  it('produces a non-empty scope for a device-only (CAP) card', () => {
    // Regression: device-mode CAP cards have no `entity`. A tokeniser that
    // ignored `device` returned '' here, which made the editor's restore-all
    // UI invisible and the dismissal subscription watch the wrong scope.
    const hash = scopeHashForConfig({ device: 'abc' });
    expect(hash).not.toBe('');
    expect(hash).toBe(computeScopeHash('device:abc', []));
  });

  it('matches the storage key the card writes for the same device config', () => {
    const config = { device: 'cap-device-1' };
    const fresh = Math.floor(Date.now() / 1000);
    const dismissals = new Map([['alert-A', makeRecord('sig', fresh)]]);
    // Simulate the card persisting under its own scope...
    saveDismissals(scopeHashForConfig(config), dismissals);
    // ...and the editor reading back under the scope it derives.
    expect(loadDismissals(scopeHashForConfig(config)).size).toBe(1);
  });

  it('returns "" when no sources are configured', () => {
    expect(scopeHashForConfig({})).toBe('');
    expect(scopeHashForConfig(undefined)).toBe('');
  });
});

describe('loadDismissals', () => {
  it('returns empty map when key is missing', () => {
    expect(loadDismissals('missing').size).toBe(0);
  });

  it('returns empty map on malformed JSON', () => {
    localStorage.setItem(storageKey('scope'), 'not-json');
    expect(loadDismissals('scope').size).toBe(0);
  });

  it('prunes records older than TTL', () => {
    const now = 1_800_000_000;
    const stale = { sig: 's', dismissedAt: 0, lastSeenAt: now - STALE_TTL_SEC - 10 };
    const fresh = { sig: 's', dismissedAt: now, lastSeenAt: now - 10 };
    localStorage.setItem(storageKey('scope'), JSON.stringify({ stale, fresh }));
    const map = loadDismissals('scope', now);
    expect(map.has('stale')).toBe(false);
    expect(map.has('fresh')).toBe(true);
  });

  it('preserves fresh records round-trip', () => {
    const rec = makeRecord('sig-1', 1_700_000_000);
    localStorage.setItem(storageKey('scope'), JSON.stringify({ 'alert-A': rec }));
    const map = loadDismissals('scope', 1_700_000_100);
    expect(map.get('alert-A')).toEqual(rec);
  });

  it('skips malformed entries', () => {
    localStorage.setItem(storageKey('scope'), JSON.stringify({
      good: makeRecord('s', 1_700_000_000),
      bad1: null,
      bad2: 'string',
      bad3: { sig: 'x' },
    }));
    const map = loadDismissals('scope', 1_700_000_100);
    expect([...map.keys()]).toEqual(['good']);
  });
});

describe('saveDismissals', () => {
  it('removes the key when map is empty', () => {
    localStorage.setItem(storageKey('scope'), '{"x":1}');
    saveDismissals('scope', new Map());
    expect(localStorage.getItem(storageKey('scope'))).toBeNull();
  });

  it('round-trips a non-empty map', () => {
    const m = new Map<string, DismissalRecord>();
    const rec = makeRecord('sig-1', 1_700_000_000);
    m.set('alert-A', rec);
    saveDismissals('scope', m);
    const loaded = loadDismissals('scope', 1_700_000_010);
    expect(loaded.get('alert-A')).toEqual(rec);
  });
});

describe('dismissAlert', () => {
  it('returns a new map with a record for the alert', () => {
    const before = new Map<string, DismissalRecord>();
    const now = 1_700_000_500;
    const after = dismissAlert(before, makeAlert(), now);
    expect(after).not.toBe(before);
    expect(before.size).toBe(0);
    const rec = after.get('alert-A')!;
    expect(rec.dismissedAt).toBe(now);
    expect(rec.lastSeenAt).toBe(now);
    expect(rec.sig).toBe(computeAlertSignature(makeAlert()));
  });

  it('replaces an existing record for the same alert id', () => {
    const now1 = 1_700_000_000;
    const now2 = 1_700_000_500;
    let map = dismissAlert(new Map(), makeAlert(), now1);
    map = dismissAlert(map, makeAlert({ severity: 'severe' }), now2);
    expect(map.get('alert-A')!.dismissedAt).toBe(now2);
    expect(map.get('alert-A')!.sig).toContain('severe');
  });
});

describe('undoDismiss', () => {
  it('returns a new map without the record', () => {
    const seed = dismissAlert(new Map(), makeAlert(), 1_700_000_000);
    const after = undoDismiss(seed, 'alert-A');
    expect(after).not.toBe(seed);
    expect(after.has('alert-A')).toBe(false);
    expect(seed.has('alert-A')).toBe(true);
  });

  it('returns the same map when id not present', () => {
    const seed = new Map<string, DismissalRecord>();
    expect(undoDismiss(seed, 'nope')).toBe(seed);
  });
});

describe('restoreAll', () => {
  it('removes the scoped storage key', () => {
    localStorage.setItem(storageKey('scope'), '{"x":1}');
    localStorage.setItem(storageKey('other'), '{"y":1}');
    restoreAll('scope');
    expect(localStorage.getItem(storageKey('scope'))).toBeNull();
    expect(localStorage.getItem(storageKey('other'))).toBe('{"y":1}');
  });
});

describe('subscribeToDismissalChanges', () => {
  it('fires on saveDismissals for the matching scope', () => {
    let hits = 0;
    const unsub = subscribeToDismissalChanges('scope', () => { hits++; });
    saveDismissals('scope', new Map([['a', makeRecord('s', 1)]]));
    expect(hits).toBe(1);
    unsub();
  });

  it('fires on restoreAll for the matching scope', () => {
    let hits = 0;
    const unsub = subscribeToDismissalChanges('scope', () => { hits++; });
    restoreAll('scope');
    expect(hits).toBe(1);
    unsub();
  });

  it('ignores events for different scopes', () => {
    let hits = 0;
    const unsub = subscribeToDismissalChanges('scope', () => { hits++; });
    saveDismissals('other', new Map([['a', makeRecord('s', 1)]]));
    restoreAll('other');
    expect(hits).toBe(0);
    unsub();
  });

  it('stops firing after unsubscribe', () => {
    let hits = 0;
    const unsub = subscribeToDismissalChanges('scope', () => { hits++; });
    unsub();
    restoreAll('scope');
    expect(hits).toBe(0);
  });

  it('fires on a cross-tab storage event for the matching key', () => {
    let hits = 0;
    const unsub = subscribeToDismissalChanges('scope', () => { hits++; });
    window.dispatchEvent(new StorageEvent('storage', { key: storageKey('scope'), newValue: '{}' }));
    expect(hits).toBe(1);
    unsub();
  });

  it('fires on a cross-tab storage clear (null key)', () => {
    let hits = 0;
    const unsub = subscribeToDismissalChanges('scope', () => { hits++; });
    window.dispatchEvent(new StorageEvent('storage', { key: null }));
    expect(hits).toBe(1);
    unsub();
  });

  it('ignores storage events for unrelated keys', () => {
    let hits = 0;
    const unsub = subscribeToDismissalChanges('scope', () => { hits++; });
    window.dispatchEvent(new StorageEvent('storage', { key: storageKey('other'), newValue: '{}' }));
    window.dispatchEvent(new StorageEvent('storage', { key: 'some-unrelated-key' }));
    expect(hits).toBe(0);
    unsub();
  });

  it('removes the storage listener on unsubscribe', () => {
    let hits = 0;
    const unsub = subscribeToDismissalChanges('scope', () => { hits++; });
    unsub();
    window.dispatchEvent(new StorageEvent('storage', { key: storageKey('scope'), newValue: '{}' }));
    expect(hits).toBe(0);
  });
});

describe('applyDismissals', () => {
  it('passes through when the map is empty', () => {
    const alerts = [makeAlert()];
    const map = new Map<string, DismissalRecord>();
    const { visible, updatedMap } = applyDismissals(alerts, map);
    expect(visible).toBe(alerts);
    expect(updatedMap).toBe(map);
  });

  it('filters alerts with matching signatures', () => {
    const alert = makeAlert();
    const now = 1_700_000_000;
    const map = new Map<string, DismissalRecord>([
      ['alert-A', makeRecord(computeAlertSignature(alert), now)],
    ]);
    const { visible } = applyDismissals([alert], map, now);
    expect(visible).toHaveLength(0);
  });

  it('refreshes lastSeenAt on matches when stale', () => {
    const alert = makeAlert();
    const then = 1_700_000_000;
    const now = then + 7200; // more than the 1h bump threshold
    const map = new Map<string, DismissalRecord>([
      ['alert-A', makeRecord(computeAlertSignature(alert), then)],
    ]);
    const { updatedMap } = applyDismissals([alert], map, now);
    expect(updatedMap).not.toBe(map);
    expect(updatedMap.get('alert-A')!.lastSeenAt).toBe(now);
    expect(updatedMap.get('alert-A')!.dismissedAt).toBe(then);
  });

  it('does not bump lastSeenAt within the throttle window', () => {
    const alert = makeAlert();
    const then = 1_700_000_000;
    const now = then + 60; // well under 1h
    const map = new Map<string, DismissalRecord>([
      ['alert-A', makeRecord(computeAlertSignature(alert), then)],
    ]);
    const { updatedMap } = applyDismissals([alert], map, now);
    expect(updatedMap).toBe(map);
  });

  it('silently un-dismisses when signature has changed', () => {
    const alert = makeAlert();
    const now = 1_700_000_000;
    const map = new Map<string, DismissalRecord>([
      ['alert-A', makeRecord('stale-sig', now)],
    ]);
    const { visible, updatedMap } = applyDismissals([alert], map, now);
    expect(visible).toEqual([alert]);
    expect(updatedMap).not.toBe(map);
    expect(updatedMap.has('alert-A')).toBe(false);
  });

  it('leaves non-dismissed alerts untouched', () => {
    const a = makeAlert({ id: 'alert-A' });
    const b = makeAlert({ id: 'alert-B' });
    const now = 1_700_000_000;
    const map = new Map<string, DismissalRecord>([
      ['alert-A', makeRecord(computeAlertSignature(a), now)],
    ]);
    const { visible } = applyDismissals([a, b], map, now);
    expect(visible).toEqual([b]);
  });

  it('does not mutate the input map', () => {
    const alert = makeAlert();
    const map = new Map<string, DismissalRecord>([
      ['alert-A', makeRecord('stale-sig', 0)],
    ]);
    const snapshot = new Map(map);
    applyDismissals([alert], map, 1_700_000_000);
    expect([...map]).toEqual([...snapshot]);
  });
});

// Review finding 6: a merged alert's dismissal must survive what zone-split
// alerts actually do upstream, run through the same dedup the card uses.
describe('dismissal of a merged alert', () => {
  const now = 1_700_000_500;
  // Two zone-split segments of one product, updated at different times.
  const segA = makeAlert({ id: 'seg-a', zones: ['Z1'], sentTs: 1_700_000_000, phase: 'New' });
  const segB = makeAlert({ id: 'seg-b', zones: ['Z2'], sentTs: 1_700_000_300, phase: 'Update' });

  function dismissed(alerts: WeatherAlert[]): Map<string, DismissalRecord> {
    const [shown] = deduplicateAlerts(alerts);
    return new Map([[shown.id, makeRecord(computeAlertSignature(shown), now)]]);
  }

  it('stays dismissed when upstream reorders the segments', () => {
    const map = dismissed([segA, segB]);
    const { visible, updatedMap } = applyDismissals(deduplicateAlerts([segB, segA]), map, now);
    expect(visible).toHaveLength(0);
    expect(updatedMap).toBe(map);
  });

  it('stays dismissed when the group shrinks to one segment', () => {
    const map = dismissed([segA, segB]);
    const { visible, updatedMap } = applyDismissals(deduplicateAlerts([segA]), map, now);
    expect(visible).toHaveLength(0);
    // Carried to the lone alert's own id, so the next render matches directly.
    expect([...updatedMap.keys()]).toEqual(['seg-a']);
    expect(updatedMap.get('seg-a')!.sig).toBe(computeAlertSignature(segA));
  });

  it('stays dismissed when a lone alert gains a second segment', () => {
    const map = dismissed([segA]);
    const [merged] = deduplicateAlerts([segA, segB]);
    const { visible, updatedMap } = applyDismissals([merged], map, now);
    expect(visible).toHaveLength(0);
    expect([...updatedMap.keys()]).toEqual([merged.id]);
  });

  it('still resurfaces on a real change after being carried over', () => {
    const { updatedMap } = applyDismissals(deduplicateAlerts([segA]), dismissed([segA, segB]), now);
    const reissued = { ...segA, sentTs: segA.sentTs + 600 };
    expect(applyDismissals(deduplicateAlerts([reissued]), updatedMap, now).visible).toHaveLength(1);
  });

  it('a different alert never inherits it', () => {
    // Another event in the same zones: a different group key, so no alias.
    const map = dismissed([segA, segB]);
    const other = makeAlert({ id: 'other', event: 'Other Alert', zones: ['Z1'] });
    expect(applyDismissals(deduplicateAlerts([other]), map, now).visible).toHaveLength(1);
  });
});
