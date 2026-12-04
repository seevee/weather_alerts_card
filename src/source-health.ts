import { HomeAssistant } from './types';
import { parseTimestamp } from './utils';

// Integrations that keep their alert sensor available through an outage and
// report the outage on a sibling entity instead. nws_alerts 6.9+ restores the
// sensor's last alerts and holds them while api.weather.gov is unreachable;
// its "API Status" binary sensor (connectivity, on while the last poll
// succeeded) is the only sign. Without reading it, the card ends such an
// outage at a plain "No active alerts".
//
// Keyed by registry platform. A connectivity sensor means something else on
// other integrations, so a platform is listed only once its sibling has been
// read against a real outage.
const HEALTH_SIBLINGS: Record<string, { domain: string; deviceClass: string }> = {
  nws_alerts: { domain: 'binary_sensor', deviceClass: 'connectivity' },
};

/**
 * How long a health sibling must have been off before its source counts as
 * stale. api.weather.gov fails a fraction of a percent of requests on an
 * ordinary day and more under storm load (nws_alerts#149: about 40 of 10,150
 * one-minute polls over 13 days), so a single failed poll must not flash the
 * signal and shift the alerts under it. Two minutes is three failed polls in
 * a row at the integration's default one-minute interval.
 */
export const STALE_AFTER_S = 120;

// The candidate siblings of an entity, per registry object. `hass.entities`
// keeps its identity until the registry changes, and the card asks on every
// render.
const siblingCache = new WeakMap<object, Map<string, string[]>>();

function healthSiblings(hass: HomeAssistant, entityId: string, domain: string): string[] {
  const registry = hass.entities;
  const own = registry?.[entityId];
  if (!registry || !own?.device_id) return [];
  let cache = siblingCache.get(registry);
  if (!cache) siblingCache.set(registry, cache = new Map<string, string[]>());
  let ids = cache.get(entityId);
  if (!ids) {
    ids = Object.values(registry)
      .filter(entry => entry?.device_id === own.device_id
        && entry.platform === own.platform
        && entry.entity_id?.startsWith(`${domain}.`))
      .map(entry => entry.entity_id);
    cache.set(entityId, ids);
  }
  return ids;
}

/**
 * When the integration behind `entityId` last lost its upstream, as epoch
 * seconds, or null while it is healthy, has no health sibling (another
 * integration, an install too old to have one, the sibling disabled), or the
 * sibling carries no change time to count from. Pure: the caller holds the
 * clock.
 */
export function staleSinceTs(hass: HomeAssistant, entityId: string): number | null {
  const platform = hass.entities?.[entityId]?.platform;
  const rule = platform ? HEALTH_SIBLINGS[platform] : undefined;
  if (!rule) return null;
  for (const id of healthSiblings(hass, entityId, rule.domain)) {
    const sibling = hass.states[id];
    if (sibling?.state !== 'off' || sibling.attributes?.['device_class'] !== rule.deviceClass) continue;
    return parseTimestamp(sibling.last_changed) || null;
  }
  return null;
}

/** Whether an outage that began at `sinceTs` has outlasted the debounce. */
export function isStale(sinceTs: number | null, nowTs: number): boolean {
  return sinceTs !== null && nowTs - sinceTs >= STALE_AFTER_S;
}
