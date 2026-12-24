import type { HassEntity, HomeAssistant } from './types';
import { isStrippedNinaSlot } from './adapters/nina';
import { ECCC_CORE_LISTS, coreEcccAlertsKey, fromCoreEcccAlert } from './adapters/eccc';
import { GEOSPHERE_LISTS, GEOSPHERE_WARNINGS_KEY, geosphereWarningKey } from './adapters/geosphere';
import { METEOGAL_WARNINGS_KEY, meteogalWarningKey } from './adapters/meteogal';

// Alert data that an integration serves through an action instead of entity
// attributes (#403, #205).
//
// The card asks for it here, outside render, and hands the answer to the
// adapter as if it were the entity's attributes, so each adapter parses one
// shape whichever way the alert arrived. Four sources today:
//
//   - NINA on Home Assistant 2026.11+. The warning slot carries `id` alone;
//     `nina.get_details` returns the rest under the attribute names the
//     integration had before.
//   - Core `environment_canada`. Its count sensors carry alert titles only;
//     `get_alerts` returns the full records, renamed here into the list the
//     ECCC adapter already reads.
//   - Core `geosphere_austria_warnings` on Home Assistant 2026.12+. Its level
//     sensors carry one warning each and no text; `get_warnings` returns the
//     active and the advance list, and each sensor is handed its own.
//   - MeteoGal (MeteoGalicia, custom). Same shape as GeoSphere, but
//     `meteogal.get_warnings` is an entity action that answers with every
//     warning of the location; each level sensor is handed its own part.
//
// State is shared on purpose. Every card on a dashboard uses one answer per
// alert, and a card rebuilt by a view change starts with the text already in
// hand instead of flashing "unavailable".
//
// Rules the callers rely on:
//   - `actionAttributes` is pure and safe in render. It never fetches.
//   - `requestActionDetails` is the only thing that fetches. Call it from
//     `updated()`, never from render (render purity).
//   - An entity is asked once per alert set, then again every
//     ACTION_REFRESH_MS while that set stands, and when another sensor of its
//     device changes (#503). A failure is retried after ACTION_RETRY_MS,
//     never on the next state push.

/** How long a failed call stands before the slot is asked again. */
export const ACTION_RETRY_MS = 5 * 60 * 1000;

/**
 * How long an answer stands before it is asked for again. The key only moves
 * when the entity shows a change (a new warning id, a new title or publication
 * time), so a wrong answer under an unchanged key would otherwise stay on a
 * kiosk until its page reloads. Seen with core ECCC: for a second or so in
 * every poll `get_alerts` returns records with no text and no parseable times
 * (michaeldavie/env_canada#182). The actions read what the integration
 * already holds, so a re-ask costs no upstream request. The old answer serves
 * until the new one lands, and keeps serving if the call fails.
 */
export const ACTION_REFRESH_MS = 15 * 60 * 1000;

interface Entry { key: string; attributes: Record<string, unknown>; at: number }

interface Store {
  cache: Map<string, Entry>;
  failures: Map<string, { key: string; at: number }>;
  inFlight: Map<string, string>;
  listeners: Set<() => void>;
}

// The card and the editor are separate files, each with its own copy of this
// module (#394). The state hangs off `window` so both read the same answers:
// with a copy each, the editor would see a NINA device's live slots as
// unrecognised and say the device has no alerts.
const STORE_KEY = '__weatherAlertsCardActionDetails';
const scope = window as unknown as Record<string, Store | undefined>;
const store: Store = scope[STORE_KEY] ?? (scope[STORE_KEY] = {
  cache: new Map(),
  failures: new Map(),
  inFlight: new Map(),
  listeners: new Set(),
});
const { cache, failures, inFlight, listeners } = store;

type Overlay = Record<string, Record<string, unknown>>;

interface ActionSource {
  /** Registry platform of the entities this source may call an action for. */
  platform: string;
  /** The alert(s) the entity holds now, or null when it is not this source's. */
  key(entity: HassEntity): string | null;
  /**
   * Fetch for all the listed entities. Resolves to the attributes to lay over
   * each one; an entity left out counts as a failed call. Never rejects.
   */
  fetch(hass: HomeAssistant, entityIds: string[]): Promise<Overlay>;
}

const SOURCES: ActionSource[] = [
  {
    platform: 'nina',
    key: entity => (isStrippedNinaSlot(entity.state, entity.attributes) ? `nina:${String(entity.attributes['id'])}` : null),
    fetch: fetchNinaDetails,
  },
  {
    platform: 'environment_canada',
    key: (entity) => {
      const alerts = coreEcccAlertsKey(entity.attributes);
      return alerts === null ? null : `eccc:${alerts}`;
    },
    fetch: fetchEcccAlerts,
  },
  {
    platform: 'geosphere_austria_warnings',
    key: (entity) => {
      const warning = geosphereWarningKey(entity.attributes);
      return warning === null ? null : `geosphere:${warning}`;
    },
    fetch: fetchGeoSphereWarnings,
  },
  {
    platform: 'meteogal',
    key: (entity) => {
      const warnings = meteogalWarningKey(entity.attributes);
      return warnings === null ? null : `meteogal:${warnings}`;
    },
    fetch: fetchMeteoGalWarnings,
  },
];

function sourceFor(entity: HassEntity): { source: ActionSource; key: string } | null {
  for (const source of SOURCES) {
    const key = source.key(entity);
    if (key !== null) return { source, key };
  }
  return null;
}

/**
 * The alert(s) an action-backed entity holds now, or null when the entity's
 * own attributes are the whole story. The key changes when the alerts do,
 * which is what invalidates a cached answer.
 */
export function actionDetailKey(entity: HassEntity): string | null {
  return sourceFor(entity)?.key ?? null;
}

/**
 * The attributes an adapter should read for this entity: its own, with the
 * fetched details laid over them once they are in hand for the current
 * warning. Unchanged for every entity that is not action-backed.
 */
export function actionAttributes(entityId: string, entity: HassEntity): Record<string, unknown> {
  const key = actionDetailKey(entity);
  if (key === null) return entity.attributes;
  const entry = cache.get(entityId);
  return entry?.key === key ? { ...entity.attributes, ...entry.attributes } : entity.attributes;
}

/** Be told when an answer arrives or a retry falls due. Returns the unsubscribe. */
export function subscribeActionDetails(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function notify(): void {
  for (const listener of listeners) listener();
}

/**
 * Fetch details for every listed entity that needs them and is not already
 * answered, in flight, or inside its retry window. One fetch per source covers
 * all of that source's entities.
 *
 * The sensors of one device answer for each other (#503). A location's level
 * sensors each show one warning, and a warning can move between their lists
 * while only one of them changes: an upcoming warning that starts behind a
 * higher one leaves the upcoming sensor and changes nothing on the current
 * one. So when a sensor's alerts change or empty, the listed sensors on its
 * device are asked again too, whatever the age of their answers.
 */
export function requestActionDetails(hass: HomeAssistant, entityIds: Iterable<string>, now = Date.now()): void {
  const ids = [...entityIds];
  const wanted = new Map<ActionSource, { entityId: string; key: string }[]>();
  const asked = new Set<string>();
  const stirred = new Set<string>();
  const deviceOf = (entityId: string): string | null => hass.entities?.[entityId]?.device_id ?? null;
  const stir = (entityId: string): void => {
    const deviceId = deviceOf(entityId);
    if (deviceId !== null) stirred.add(deviceId);
  };

  const consider = (entityId: string, sibling: boolean): void => {
    const entity = hass.states[entityId];
    const found = entity ? sourceFor(entity) : null;
    if (found === null) {
      // The entity emptied or moved on: its answer is for alerts that are gone.
      if (cache.delete(entityId)) stir(entityId);
      failures.delete(entityId);
      return;
    }
    const { source, key } = found;
    if (inFlight.get(entityId) === key) return;
    const entry = cache.get(entityId);
    if (!sibling && entry?.key === key && now - entry.at < ACTION_REFRESH_MS) return;
    const failure = failures.get(entityId);
    if (failure?.key === key && now - failure.at < ACTION_RETRY_MS) return;
    // A shape can match another integration's entity, and an action rejects
    // the whole call over one foreign entity.
    const platform = hass.entities?.[entityId]?.platform;
    if (platform !== undefined && platform !== source.platform) return;
    // Only a sensor that is asked now stirs its device. One whose new alerts
    // are in flight or failed has stirred it already, and doing it on every
    // update would ask the siblings on every update.
    if (entry && entry.key !== key) stir(entityId);
    asked.add(entityId);
    const group = wanted.get(source);
    if (group) group.push({ entityId, key });
    else wanted.set(source, [{ entityId, key }]);
  };

  for (const entityId of ids) consider(entityId, false);
  for (const entityId of ids) {
    const deviceId = deviceOf(entityId);
    if (deviceId !== null && stirred.has(deviceId) && !asked.has(entityId)) consider(entityId, true);
  }

  for (const [source, group] of wanted) {
    for (const { entityId, key } of group) inFlight.set(entityId, key);
    void source.fetch(hass, group.map(({ entityId }) => entityId)).then((overlay) => {
      const at = Date.now();
      let failed = false;
      for (const { entityId, key } of group) {
        // A newer request for the same entity supersedes this answer.
        if (inFlight.get(entityId) !== key) continue;
        inFlight.delete(entityId);
        const attributes = overlay[entityId];
        if (attributes) {
          cache.set(entityId, { key, attributes, at });
          failures.delete(entityId);
        } else {
          failures.set(entityId, { key, at });
          failed = true;
        }
      }
      // A card with no alerts runs no clock, so the retry needs its own wake-up.
      if (failed) setTimeout(notify, ACTION_RETRY_MS);
      notify();
    });
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// A service call that returns data. Null when it could not be made or failed.
async function callForResponse(
  hass: HomeAssistant,
  domain: string,
  service: string,
  extra: Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
  const conn = hass.connection;
  if (!conn) return null;
  try {
    const result = await conn.sendMessagePromise<{ response?: unknown }>({
      type: 'call_service',
      domain,
      service,
      ...extra,
      return_response: true,
    });
    return isRecord(result?.response) ? result.response : null;
  } catch (err) {
    console.warn(`weather-alerts-card: ${domain}.${service} failed`, err);
    return null;
  }
}

// One `nina.get_details` call for all the slots: the response is keyed by
// entity id and already uses the attribute names the adapter reads.
async function fetchNinaDetails(hass: HomeAssistant, entityIds: string[]): Promise<Overlay> {
  const response = await callForResponse(hass, 'nina', 'get_details', { target: { entity_id: entityIds } });
  const overlay: Overlay = {};
  for (const entityId of entityIds) {
    const details = response?.[entityId];
    if (isRecord(details)) overlay[entityId] = details;
  }
  return overlay;
}

// Some actions are addressed by config entry and return several lists. The
// entity registry says which entry a sensor belongs to and which list it
// stands for (its translation key), so each sensor gets its own list and two
// sensors of one location never double up. Entities the registry cannot place
// are left out, which counts as a failed call.
async function groupByConfigEntry(
  hass: HomeAssistant,
  entityIds: string[],
  lists: Record<string, string>,
): Promise<Map<string, { entityId: string; list: string }[]>> {
  const byEntry = new Map<string, { entityId: string; list: string }[]>();
  const conn = hass.connection;
  if (!conn) return byEntry;
  await Promise.all(entityIds.map(async (entityId) => {
    try {
      const entry = await conn.sendMessagePromise<{ config_entry_id?: string | null; translation_key?: string | null }>({
        type: 'config/entity_registry/get',
        entity_id: entityId,
      });
      const list = entry?.translation_key;
      if (!entry?.config_entry_id || !list || !(list in lists)) return;
      const members = byEntry.get(entry.config_entry_id);
      if (members) members.push({ entityId, list });
      else byEntry.set(entry.config_entry_id, [{ entityId, list }]);
    } catch (err) {
      console.warn('weather-alerts-card: entity registry lookup failed', entityId, err);
    }
  }));
  return byEntry;
}

// Core ECCC: `get_alerts` returns all five lists, one per count sensor. One
// call per config entry.
async function fetchEcccAlerts(hass: HomeAssistant, entityIds: string[]): Promise<Overlay> {
  const overlay: Overlay = {};
  const byEntry = await groupByConfigEntry(hass, entityIds, ECCC_CORE_LISTS);
  await Promise.all([...byEntry].map(async ([configEntryId, members]) => {
    const response = await callForResponse(hass, 'environment_canada', 'get_alerts', {
      service_data: { config_entry_id: configEntryId },
    });
    if (!response) return;
    for (const { entityId, list } of members) {
      const items = response[list];
      if (!Array.isArray(items)) continue;
      overlay[entityId] = { alerts: items.filter(isRecord).map(item => fromCoreEcccAlert(item, list)) };
    }
  }));
  return overlay;
}

// Core GeoSphere Austria: `get_warnings` returns `active_warnings` and
// `advance_warnings`, one per level sensor. One call per config entry. The
// action raises while the integration's last poll stands failed, which leaves
// the sensors out and so dark.
async function fetchGeoSphereWarnings(hass: HomeAssistant, entityIds: string[]): Promise<Overlay> {
  const overlay: Overlay = {};
  const byEntry = await groupByConfigEntry(hass, entityIds, GEOSPHERE_LISTS);
  await Promise.all([...byEntry].map(async ([configEntryId, members]) => {
    const response = await callForResponse(hass, 'geosphere_austria_warnings', 'get_warnings', {
      service_data: { config_entry_id: configEntryId },
    });
    if (!response) return;
    for (const { entityId, list } of members) {
      const items = response[GEOSPHERE_LISTS[list] ?? ''];
      if (!Array.isArray(items)) continue;
      overlay[entityId] = { [GEOSPHERE_WARNINGS_KEY]: items.filter(isRecord) };
    }
  }));
  return overlay;
}

// MeteoGal: `get_warnings` is an entity action, answered per entity id with
// `{ warnings: [...] }`, every warning of the sensor's location, in force and
// ahead, each with an `active` flag. Each sensor is handed its own part, as
// GeoSphere's are, and the registry says which part a sensor stands for (its
// translation key), not the warning it happens to show. One call per entity,
// so a call the action rejects for one sensor leaves the others lit.
const METEOGAL_LISTS: Record<string, string> = { warning_level: 'active', upcoming_warning_level: 'upcoming' };

async function fetchMeteoGalWarnings(hass: HomeAssistant, entityIds: string[]): Promise<Overlay> {
  const overlay: Overlay = {};
  const byEntry = await groupByConfigEntry(hass, entityIds, METEOGAL_LISTS);
  const members = [...byEntry.values()].flat();
  await Promise.all(members.map(async ({ entityId, list }) => {
    const response = await callForResponse(hass, 'meteogal', 'get_warnings', { target: { entity_id: entityId } });
    const answer = response?.[entityId];
    const items = isRecord(answer) ? answer['warnings'] : undefined;
    if (!Array.isArray(items)) return;
    const now = Date.now();
    overlay[entityId] = {
      [METEOGAL_WARNINGS_KEY]: items.filter(isRecord).filter(r => meteogalPhase(r, now) === METEOGAL_LISTS[list]),
    };
  }));
  return overlay;
}

// MeteoGal's own `active` flag (the action leaves out ended warnings), else
// the warning's times. Null for one that has ended or has no usable start.
function meteogalPhase(warning: Record<string, unknown>, now: number): 'active' | 'upcoming' | null {
  if (typeof warning['active'] === 'boolean') return warning['active'] ? 'active' : 'upcoming';
  const time = (v: unknown): number => (typeof v === 'string' ? Date.parse(v) : NaN);
  const start = time(warning['start']);
  const end = time(warning['end']);
  if (Number.isNaN(start) || end <= now) return null;
  return start <= now ? 'active' : 'upcoming';
}

/** @internal test hook: forget every answer, failure and listener. */
export function resetActionDetails(): void {
  cache.clear();
  failures.clear();
  inFlight.clear();
  listeners.clear();
}
