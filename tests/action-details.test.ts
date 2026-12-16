import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  ACTION_REFRESH_MS,
  ACTION_RETRY_MS,
  actionAttributes,
  actionDetailKey,
  actionDetailsSettled,
  requestActionDetails,
  resetActionDetails,
  subscribeActionDetails,
} from '../src/action-details';
import { NinaAdapter } from '../src/adapters/nina';
import { EcccAdapter } from '../src/adapters/eccc';
import { GeoSphereAdapter } from '../src/adapters/geosphere';
import { MeteoGalAdapter } from '../src/adapters/meteogal';
import type { HassEntity, HomeAssistant, WeatherAlert } from '../src/types';

// NINA on HA 2026.11+: the slot carries `id` alone and the warning comes from
// `nina.get_details` (#403). The response uses the old attribute names.
const SLOT = 'binary_sensor.region_warnung_1';
const ID = 'mow.DE-XX-XX-SE000-20261115-00-000';
const DETAILS = {
  headline: 'Schaden an der Trinkwasserversorgung',
  description: 'Bitte kochen Sie das Leitungswasser ab.',
  sender: 'Leitstelle',
  severity: 'Minor',
  recommended_actions: 'Wasser abkochen.',
  affected_areas: 'Stadt xxxx',
  web: '',
  id: ID,
  sent: '2026-11-15T10:00:00+01:00',
  start: '',
  expires: '',
};

const stripped = (id = ID): HassEntity => ({ state: 'on', attributes: { id, device_class: 'safety' } });
const idle = (): HassEntity => ({ state: 'off', attributes: { device_class: 'safety' } });

type Send = (msg: Record<string, unknown>) => Promise<unknown>;
function makeHass(entity: HassEntity, send?: Send, platform = 'nina'): HomeAssistant {
  return {
    states: { [SLOT]: entity },
    entities: { [SLOT]: { entity_id: SLOT, platform } },
    ...(send ? { connection: { sendMessagePromise: send } } : {}),
  } as unknown as HomeAssistant;
}
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
// Whether the slot's current warning has its details in hand.
const answered = (): boolean => 'headline' in actionAttributes(SLOT, stripped());

describe('action details', () => {
  beforeEach(() => resetActionDetails());

  it('leaves every ordinary entity alone', () => {
    const e: HassEntity = { state: '2', attributes: { Alerts: [] } };
    expect(actionDetailKey(e)).toBeNull();
    expect(actionAttributes('sensor.nws', e)).toBe(e.attributes);
    expect(actionDetailKey(idle())).toBeNull();
  });

  it('asks nina.get_details once and lays the answer over the slot', async () => {
    const send = vi.fn<Send>().mockResolvedValue({ response: { [SLOT]: DETAILS } });
    const hass = makeHass(stripped(), send);
    const woke = vi.fn();
    subscribeActionDetails(woke);

    expect(answered()).toBe(false);
    requestActionDetails(hass, [SLOT]);
    requestActionDetails(hass, [SLOT]); // in flight: no second call
    await settle();

    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({
      type: 'call_service',
      domain: 'nina',
      service: 'get_details',
      target: { entity_id: [SLOT] },
      return_response: true,
    });
    expect(woke).toHaveBeenCalledTimes(1);
    expect(answered()).toBe(true);

    const [alert] = new NinaAdapter().parseAlerts(actionAttributes(SLOT, stripped()));
    expect(alert?.headline).toBe(DETAILS.headline);
    expect(alert?.instruction).toBe(DETAILS.recommended_actions);

    requestActionDetails(hass, [SLOT]); // answered: still one call
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('asks again when the slot holds a different warning', async () => {
    const send = vi.fn<Send>().mockResolvedValue({ response: { [SLOT]: DETAILS } });
    requestActionDetails(makeHass(stripped(), send), [SLOT]);
    await settle();

    const next = stripped('mow.other');
    // The old answer is not shown for the new warning.
    expect(actionAttributes(SLOT, next)).toBe(next.attributes);
    requestActionDetails(makeHass(next, send), [SLOT]);
    await settle();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('asks again once the answer is a refresh window old, and shows the revision', async () => {
    const revised = { ...DETAILS, expires: '2026-11-15T18:00:00+01:00' };
    const send = vi.fn<Send>()
      .mockResolvedValueOnce({ response: { [SLOT]: DETAILS } })
      .mockResolvedValueOnce({ response: { [SLOT]: revised } });
    const hass = makeHass(stripped(), send);

    requestActionDetails(hass, [SLOT]);
    await settle();
    requestActionDetails(hass, [SLOT], Date.now() + ACTION_REFRESH_MS - 1000);
    expect(send).toHaveBeenCalledTimes(1);

    requestActionDetails(hass, [SLOT], Date.now() + ACTION_REFRESH_MS + 1000);
    expect(send).toHaveBeenCalledTimes(2);
    // The old answer serves while the new one is in flight.
    expect(actionAttributes(SLOT, stripped())['expires']).toBe('');
    await settle();
    expect(actionAttributes(SLOT, stripped())['expires']).toBe(revised.expires);
  });

  it('keeps the old answer when a refresh fails, and retries on the failure window', async () => {
    const send = vi.fn<Send>()
      .mockResolvedValueOnce({ response: { [SLOT]: DETAILS } })
      .mockRejectedValue(new Error('nope'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const hass = makeHass(stripped(), send);

    requestActionDetails(hass, [SLOT]);
    await settle();
    const later = Date.now() + ACTION_REFRESH_MS + 1000;
    // The failure is stamped from the real clock: move it to `later` too.
    const clock = vi.spyOn(Date, 'now').mockReturnValue(later);
    requestActionDetails(hass, [SLOT], later);
    await settle();
    clock.mockRestore();
    expect(send).toHaveBeenCalledTimes(2);
    expect(answered()).toBe(true);

    requestActionDetails(hass, [SLOT], later + 1000);
    expect(send).toHaveBeenCalledTimes(2);
    requestActionDetails(hass, [SLOT], later + ACTION_RETRY_MS + 5000);
    expect(send).toHaveBeenCalledTimes(3);
    await settle(); // the last call fails too: let its warning land on the spy
    warn.mockRestore();
  });

  it('holds a failure for the retry window, then asks again', async () => {
    const send = vi.fn<Send>().mockRejectedValue(new Error('nope'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const hass = makeHass(stripped(), send);
    const t0 = 1_000_000;

    requestActionDetails(hass, [SLOT], t0);
    await settle();
    expect(answered()).toBe(false);

    requestActionDetails(hass, [SLOT], Date.now() + ACTION_RETRY_MS - 1000);
    expect(send).toHaveBeenCalledTimes(1);
    requestActionDetails(hass, [SLOT], Date.now() + ACTION_RETRY_MS + 1000);
    expect(send).toHaveBeenCalledTimes(2);
    await settle(); // as above
    warn.mockRestore();
  });

  it('settles as a failure without a connection, and wakes the card', async () => {
    const woke = vi.fn();
    subscribeActionDetails(woke);
    requestActionDetails(makeHass(stripped()), [SLOT]);
    await settle();
    expect(woke).toHaveBeenCalledTimes(1);
    expect(answered()).toBe(false);
  });

  it('counts a response with no entry for the slot as a failure', async () => {
    const send = vi.fn<Send>().mockResolvedValue({ response: {} });
    requestActionDetails(makeHass(stripped(), send), [SLOT]);
    await settle();
    expect(answered()).toBe(false);
    // Inside the retry window: not asked again.
    requestActionDetails(makeHass(stripped(), send), [SLOT]);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('never sends another integration\'s entity to nina.get_details', async () => {
    const send = vi.fn<Send>().mockResolvedValue({ response: {} });
    requestActionDetails(makeHass(stripped(), send, 'template'), [SLOT]);
    await settle();
    expect(send).not.toHaveBeenCalled();
  });

  it('drops the answer once the slot empties', async () => {
    const send = vi.fn<Send>().mockResolvedValue({ response: { [SLOT]: DETAILS } });
    requestActionDetails(makeHass(stripped(), send), [SLOT]);
    await settle();
    requestActionDetails(makeHass(idle(), send), [SLOT]);
    // The same warning id coming back is asked for afresh.
    expect(answered()).toBe(false);
  });
});

// Core `environment_canada`: count sensors with titles only, records behind
// `get_alerts`. Shapes below are from a live core 2026.11.1 install.
describe('action details: core Environment Canada', () => {
  const ADVISORIES = 'sensor.region_advisories';
  const WARNINGS = 'sensor.region_warnings';
  const ENTRY = '01M7GKZC1SMATCW96NJKHE5FM9';
  const ATTRIBUTION = 'Data provided by Environment Canada';
  const RECORD = {
    title: 'Fog Advisory',
    date: '2026-11-15T21:45:35.440Z',
    alert_colour_level: 'yellow',
    expiry_time: '2026-11-16T13:45:35.440Z',
    text: 'Near-zero visibility in fog continues over some areas.',
    area: 'Region near Somewhere',
    status: 'continued',
    confidence: 'High',
    impact: 'Moderate',
    alert_code: 'FGA',
  };
  const counting = (title = 'Fog Advisory'): HassEntity => ({
    state: '1',
    attributes: { location: 'Region', station: 'Region', alert_1: title, alert_time_1: RECORD.date, attribution: ATTRIBUTION },
  });
  const quiet = (): HassEntity => ({ state: '0', attributes: { attribution: ATTRIBUTION } });

  type Message = Record<string, unknown>;
  function makeEccc(states: Record<string, HassEntity>, response: unknown): { hass: HomeAssistant; send: ReturnType<typeof vi.fn<(m: Message) => Promise<unknown>>> } {
    const send = vi.fn<(m: Message) => Promise<unknown>>().mockImplementation((m) => {
      if (m['type'] === 'config/entity_registry/get') {
        const id = String(m['entity_id']);
        return Promise.resolve({ config_entry_id: ENTRY, translation_key: id.split('_').pop() });
      }
      return Promise.resolve({ response });
    });
    const entities = Object.fromEntries(Object.keys(states).map(id => [id, { entity_id: id, platform: 'environment_canada' }]));
    return { hass: { states, entities, connection: { sendMessagePromise: send } } as unknown as HomeAssistant, send };
  }
  const calls = (send: { mock: { calls: Message[][] } }, type: string): Message[] =>
    send.mock.calls.map(c => c[0]).filter(m => m['type'] === type);

  beforeEach(() => resetActionDetails());

  it('keys a count sensor on its titles and leaves a quiet one and the fork alone', () => {
    expect(actionDetailKey(counting())).toBe(`eccc:Fog Advisory@${RECORD.date}`);
    expect(actionDetailKey(counting('Snowfall Warning'))).not.toBe(actionDetailKey(counting()));
    expect(actionDetailKey(quiet())).toBeNull();
    // The HACS fork publishes the records on the entity: nothing to fetch.
    expect(actionDetailKey({ state: '1', attributes: { alerts: [RECORD], attribution: ATTRIBUTION } })).toBeNull();
  });

  it('fetches by config entry and hands each sensor its own list', async () => {
    const states = { [ADVISORIES]: counting(), [WARNINGS]: counting('Snowfall Warning') };
    const { hass, send } = makeEccc(states, {
      warnings: [{ ...RECORD, title: 'Snowfall Warning', alert_colour_level: 'orange' }],
      watches: [],
      advisories: [RECORD],
      statements: [],
      endings: [],
    });
    requestActionDetails(hass, [ADVISORIES, WARNINGS]);
    await settle();
    await settle();

    // Two registry lookups, one action call for the one config entry.
    expect(calls(send, 'config/entity_registry/get')).toHaveLength(2);
    expect(calls(send, 'call_service')).toEqual([{
      type: 'call_service',
      domain: 'environment_canada',
      service: 'get_alerts',
      service_data: { config_entry_id: ENTRY },
      return_response: true,
    }]);

    const adapter = new EcccAdapter();
    const [advisory] = adapter.parseAlerts(actionAttributes(ADVISORIES, states[ADVISORIES]));
    expect(advisory?.event).toBe('Fog Advisory');
    expect(advisory?.description).toContain('Near-zero visibility');
    expect(advisory?.areaDesc).toBe('Region near Somewhere');
    expect(advisory?.endsTs).toBe(Date.parse(RECORD.expiry_time) / 1000);
    const warnings = adapter.parseAlerts(actionAttributes(WARNINGS, states[WARNINGS]));
    expect(warnings.map(a => a.event)).toEqual(['Snowfall Warning']);

    requestActionDetails(hass, [ADVISORIES, WARNINGS]); // answered: nothing more is sent
    expect(send).toHaveBeenCalledTimes(3);
  });

  // env-canada 0.20.7 adds the hazard's own start and end to each record
  // (env_canada#184). Times are the Calgary statement that issue was filed on:
  // the bulletin lapses hours before the snow starts.
  it('runs an alert over the hazard times when the record carries them', async () => {
    const statement = {
      ...RECORD,
      date: '2026-11-16T21:30:28.233Z',
      expiry_time: '2026-11-17T13:30:28.233Z',
      validity_time: '2026-11-17T18:00:00.000Z',
      event_end_time: '2026-11-19T06:00:00.000Z',
    };
    const parse = async (record: Record<string, unknown>): Promise<WeatherAlert | undefined> => {
      resetActionDetails();
      const states = { [ADVISORIES]: counting() };
      const { hass } = makeEccc(states, { advisories: [record] });
      requestActionDetails(hass, [ADVISORIES]);
      await settle();
      await settle();
      return new EcccAdapter().parseAlerts(actionAttributes(ADVISORIES, states[ADVISORIES]))[0];
    };
    const ts = (iso: string): number => Date.parse(iso) / 1000;

    const full = await parse(statement);
    expect(full?.sentTs).toBe(ts(statement.date));
    expect(full?.onsetTs).toBe(ts(statement.validity_time));
    expect(full?.endsTs).toBe(ts(statement.event_end_time));
    expect(full?.endsAtHazardEnd).toBe(true);

    // The service leaves either one out as null: each falls back on its own.
    const noEnd = await parse({ ...statement, event_end_time: null });
    expect(noEnd?.onsetTs).toBe(ts(statement.validity_time));
    // Here the bulletin lapses before the hazard starts, which is no end at all.
    expect(noEnd?.endsTs).toBe(0);
    const laterLapse = await parse({ ...statement, event_end_time: null, expiry_time: '2026-11-18T13:30:00.000Z' });
    expect(laterLapse?.endsTs).toBe(ts('2026-11-18T13:30:00.000Z'));
    // The end is the later of the two: a bulletin that outlives its forecast
    // hazard end (ECCC's blizzard warning that night) stays up until it lapses.
    const outlives = await parse({ ...statement, validity_time: '2026-11-17T01:22:00.000Z', event_end_time: '2026-11-17T11:00:00.000Z' });
    expect(outlives?.endsTs).toBe(ts(statement.expiry_time));
    expect(outlives?.endsAtHazardEnd).toBe(false);
    const noStart = await parse({ ...statement, validity_time: null });
    expect(noStart?.onsetTs).toBe(ts(statement.date));
    expect(noStart?.endsTs).toBe(ts(statement.event_end_time));

    // An ending notice keeps the hazard times of the alert it closes (the same
    // statement the next morning, marked ended with both still ahead). It runs
    // over its own bulletin, not over weather it no longer announces.
    for (const status of ['ended', 'terminé']) {
      const closed = await parse({ ...statement, status });
      expect(closed?.onsetTs).toBe(ts(statement.date));
      expect(closed?.endsTs).toBe(ts(statement.expiry_time));
      expect(closed?.endsAtHazardEnd).toBe(false);
    }
  });

  it('asks again when the titles change', async () => {
    const { hass, send } = makeEccc({ [ADVISORIES]: counting() }, { advisories: [RECORD] });
    requestActionDetails(hass, [ADVISORIES]);
    await settle();
    await settle();
    const next = counting('Freezing Rain Advisory');
    expect(actionAttributes(ADVISORIES, next)).toBe(next.attributes);
    requestActionDetails({ ...hass, states: { [ADVISORIES]: next } }, [ADVISORIES]);
    await settle();
    await settle();
    expect(calls(send, 'call_service')).toHaveLength(2);
  });

  it('counts a failed action as a failure and leaves the sensor unparsed', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { hass, send } = makeEccc({ [ADVISORIES]: counting() }, null);
    send.mockImplementation((m) => (m['type'] === 'config/entity_registry/get'
      ? Promise.resolve({ config_entry_id: ENTRY, translation_key: 'advisories' })
      : Promise.reject(new Error('not connected'))));
    requestActionDetails(hass, [ADVISORIES]);
    await settle();
    await settle();
    expect('alerts' in actionAttributes(ADVISORIES, counting())).toBe(false);
    // Inside the retry window: not asked again.
    requestActionDetails(hass, [ADVISORIES]);
    expect(calls(send, 'call_service')).toHaveLength(1);
    warn.mockRestore();
  });

  it('skips a sensor the registry cannot place', async () => {
    const { hass, send } = makeEccc({ [ADVISORIES]: counting() }, { advisories: [RECORD] });
    send.mockImplementation(() => Promise.resolve({ config_entry_id: null, translation_key: 'advisories' }));
    requestActionDetails(hass, [ADVISORIES]);
    await settle();
    await settle();
    expect(calls(send, 'call_service')).toHaveLength(0);
    expect('alerts' in actionAttributes(ADVISORIES, counting())).toBe(false);
  });
});


// Core `geosphere_austria_warnings` (2026.12): two level sensors that show one
// warning each, the lists behind `get_warnings`.
describe('action details: core GeoSphere Austria', () => {
  const ACTIVE = 'sensor.wien_active_warning_level';
  const ADVANCE = 'sensor.wien_advance_warning_level';
  const ENTRY = '01M9GEOSPHEREENTRY00000000';
  const ATTRIBUTION = 'Data provided by GeoSphere Austria';
  const OPTIONS = ['none', 'yellow', 'orange', 'red'];
  const record = (warningId: number, type: string, level: string): Record<string, unknown> => ({
    warning_id: warningId,
    change_id: 1,
    course_id: 1,
    type,
    level,
    start: '2026-12-12T06:00:00+00:00',
    end: '2026-12-13T06:00:00+00:00',
    text: `Warnung ${warningId} von Sa, 12.12.2026 07:00 bis So, 13.12.2026 07:00`,
    impacts: '',
    recommendations: '',
    meteo_text: 'Kräftiger Schneefall.',
    update_reason: '',
  });
  const showing = (warningId: number, type = 'snow', level = 'orange'): HassEntity => ({
    state: level,
    attributes: {
      type, level, warning_id: warningId,
      start: '2026-12-12T06:00:00+00:00', end: '2026-12-13T06:00:00+00:00',
      device_class: 'enum', options: OPTIONS, attribution: ATTRIBUTION,
    },
  });
  const empty = (): HassEntity => ({ state: 'none', attributes: { device_class: 'enum', options: OPTIONS, attribution: ATTRIBUTION } });

  type Message = Record<string, unknown>;
  function makeGeoSphere(states: Record<string, HassEntity>, respond: () => Promise<unknown>): { hass: HomeAssistant; send: ReturnType<typeof vi.fn<(m: Message) => Promise<unknown>>> } {
    const send = vi.fn<(m: Message) => Promise<unknown>>().mockImplementation((m) => {
      if (m['type'] === 'config/entity_registry/get') {
        const key = String(m['entity_id']).includes('advance') ? 'advance_warning_level' : 'active_warning_level';
        return Promise.resolve({ config_entry_id: ENTRY, translation_key: key });
      }
      return respond();
    });
    const entities = Object.fromEntries(Object.keys(states).map(id => [id, { entity_id: id, platform: 'geosphere_austria_warnings' }]));
    return { hass: { states, entities, connection: { sendMessagePromise: send } } as unknown as HomeAssistant, send };
  }
  const calls = (send: { mock: { calls: Message[][] } }, type: string): Message[] =>
    send.mock.calls.map(c => c[0]).filter(m => m['type'] === type);

  beforeEach(() => resetActionDetails());

  it('keys a level sensor on its warning and leaves an empty bucket alone', () => {
    expect(actionDetailKey(showing(5001))).toMatch(/^geosphere:5001\|snow\|orange\|/);
    expect(actionDetailKey(showing(5002))).not.toBe(actionDetailKey(showing(5001)));
    expect(actionDetailKey(empty())).toBeNull();
  });

  it('fetches by config entry and hands each level sensor its own list', async () => {
    const states = { [ACTIVE]: showing(5001), [ADVANCE]: showing(5003, 'storm', 'yellow') };
    const { hass, send } = makeGeoSphere(states, () => Promise.resolve({
      response: {
        active_warnings: [record(5001, 'snow', 'orange'), record(5002, 'black_ice', 'yellow')],
        advance_warnings: [record(5003, 'storm', 'yellow')],
      },
    }));
    requestActionDetails(hass, [ACTIVE, ADVANCE]);
    await settle();
    await settle();

    expect(calls(send, 'config/entity_registry/get')).toHaveLength(2);
    expect(calls(send, 'call_service')).toEqual([{
      type: 'call_service',
      domain: 'geosphere_austria_warnings',
      service: 'get_warnings',
      service_data: { config_entry_id: ENTRY },
      return_response: true,
    }]);

    const adapter = new GeoSphereAdapter();
    // The sensor shows one warning; the list behind it holds both.
    const active = adapter.parseAlerts(actionAttributes(ACTIVE, states[ACTIVE]));
    expect(active.map(a => a.id.split('_')[1])).toEqual(['5001', '5002']);
    expect(active[0]?.description).toBe('Kräftiger Schneefall.');
    const advance = adapter.parseAlerts(actionAttributes(ADVANCE, states[ADVANCE]));
    expect(advance.map(a => a.id.split('_')[1])).toEqual(['5003']);

    requestActionDetails(hass, [ACTIVE, ADVANCE]); // answered: nothing more is sent
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('asks nothing for an empty bucket', () => {
    const states = { [ACTIVE]: empty() };
    const { hass, send } = makeGeoSphere(states, () => Promise.resolve({ response: {} }));
    requestActionDetails(hass, [ACTIVE]);
    expect(send).not.toHaveBeenCalled();
  });

  // Home Assistant before 2026.12 has the sensors and no action, and the
  // action raises while the integration's last poll stands failed.
  it('leaves the sensor without a list when the action fails', async () => {
    const states = { [ACTIVE]: showing(5001) };
    const { hass } = makeGeoSphere(states, () => Promise.reject(new Error('Action not found')));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    requestActionDetails(hass, [ACTIVE]);
    await settle();
    await settle();
    warn.mockRestore();

    expect(new GeoSphereAdapter().parseAlerts(actionAttributes(ACTIVE, states[ACTIVE]))).toEqual([]);
    // Still keyed, so the card reads the sensor as a dark source.
    expect(actionDetailKey(states[ACTIVE])).not.toBeNull();
  });
});

// MeteoGal (custom, MeteoGalicia): level sensors that show one warning each,
// and `meteogal.get_warnings`, an entity action that answers each sensor with
// every warning of its location.
describe('action details: MeteoGal', () => {
  const NOW = 'sensor.a_coruna_nivel_de_aviso';
  const NEXT = 'sensor.a_coruna_nivel_de_aviso_proximo';
  const SEA = 'sensor.coruna_noroeste_mar_nivel_de_aviso';
  const ATTRIBUTION = 'MeteoGalicia · Xunta de Galicia';
  const OPTIONS = ['none', 'yellow', 'orange', 'red'];
  const record = (warningId: number, type: string, active = false, event = 'Racha máxima de viento'): Record<string, unknown> => ({
    type,
    level: 'yellow',
    start: '2026-12-17T18:00:00+01:00',
    end: '2026-12-17T21:00:00+01:00',
    warning_id: warningId,
    description: 'Rachas superiores a los 80 km/h',
    zone: 'Noroeste de A Coruña',
    event,
    active,
  });
  const showing = (warningId: number): HassEntity => ({
    state: 'yellow',
    attributes: {
      type: 'wind_gust', level: 'yellow', warning_id: warningId,
      start: '2026-12-17T18:00:00+01:00', end: '2026-12-17T21:00:00+01:00',
      device_class: 'enum', options: OPTIONS, attribution: ATTRIBUTION,
    },
  });
  const empty = (): HassEntity => ({ state: 'none', attributes: { device_class: 'enum', options: OPTIONS, attribution: ATTRIBUTION } });

  type Message = Record<string, unknown>;
  function makeMeteoGal(states: Record<string, HassEntity>, respond: (m: Message) => Promise<unknown>): { hass: HomeAssistant; send: ReturnType<typeof vi.fn<(m: Message) => Promise<unknown>>> } {
    const send = vi.fn<(m: Message) => Promise<unknown>>().mockImplementation(respond);
    const entities = Object.fromEntries(Object.keys(states).map(id => [id, { entity_id: id, platform: 'meteogal' }]));
    return { hass: { states, entities, connection: { sendMessagePromise: send } } as unknown as HomeAssistant, send };
  }
  const target = (m: Message): string => String((m['target'] as Record<string, unknown>)['entity_id']);

  beforeEach(() => resetActionDetails());

  it('keys a level sensor also when it shows no warning of its own', () => {
    expect(actionDetailKey(showing(1))).toMatch(/^meteogal:yellow\|1\|wind_gust\|/);
    expect(actionDetailKey(showing(2))).not.toBe(actionDetailKey(showing(1)));
    expect(actionDetailKey(empty())).toBe('meteogal:none|||||');
  });

  it('asks get_warnings per sensor and lays each its whole list', async () => {
    const states = { [NOW]: empty(), [NEXT]: showing(1), [SEA]: empty() };
    const { hass, send } = makeMeteoGal(states, (m) => {
      const id = target(m);
      const warnings = id === SEA ? [] : [record(1, 'wind_gust'), record(2, 'rain_1h', false, 'Lluvia en 1 hora')];
      return Promise.resolve({ response: { [id]: { warnings } } });
    });
    requestActionDetails(hass, [NOW, NEXT, SEA]);
    await settle();
    await settle();

    expect(send.mock.calls.map(c => c[0])).toEqual([NOW, NEXT, SEA].map(id => ({
      type: 'call_service',
      domain: 'meteogal',
      service: 'get_warnings',
      target: { entity_id: id },
      return_response: true,
    })));
    const adapter = new MeteoGalAdapter();
    // The "now" sensor shows no warning; tomorrow's come through it anyway.
    expect(adapter.parseAlerts(actionAttributes(NOW, states[NOW])).map(a => a.id)).toEqual(['meteogal_1', 'meteogal_2']);
    expect(adapter.parseAlerts(actionAttributes(NEXT, states[NEXT])).map(a => a.event)).toEqual(['Racha máxima de viento', 'Lluvia en 1 hora']);
    // A zone with nothing is answered, not left waiting: the card reads it as
    // a quiet source.
    expect(actionAttributes(SEA, states[SEA])).toHaveProperty('meteogal_warnings', []);
    expect(adapter.parseAlerts(actionAttributes(SEA, states[SEA]))).toEqual([]);
    expect(actionDetailsSettled(SEA, states[SEA])).toBe(true);

    requestActionDetails(hass, [NOW, NEXT, SEA]); // answered: nothing more is sent
    expect(send).toHaveBeenCalledTimes(3);
  });

  // The action raises while that location's last poll stands failed: the other
  // locations keep their lists.
  it('leaves only the failed sensor without a list', async () => {
    const states = { [NOW]: showing(1), [SEA]: empty() };
    const { hass } = makeMeteoGal(states, (m) => (target(m) === SEA
      ? Promise.reject(new Error('Update failed'))
      : Promise.resolve({ response: { [NOW]: { warnings: [record(1, 'wind_gust', true)] } } })));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    requestActionDetails(hass, [NOW, SEA]);
    await settle();
    await settle();
    warn.mockRestore();

    const adapter = new MeteoGalAdapter();
    expect(adapter.parseAlerts(actionAttributes(NOW, states[NOW]))).toHaveLength(1);
    expect(actionDetailsSettled(NOW, states[NOW])).toBe(true);
    expect(actionAttributes(SEA, states[SEA])).not.toHaveProperty('meteogal_warnings');
    expect(actionDetailsSettled(SEA, states[SEA])).toBe(false);
  });

  it('is not settled while the answer is pending', () => {
    const states = { [NOW]: empty() };
    const { hass } = makeMeteoGal(states, () => new Promise(() => undefined));
    requestActionDetails(hass, [NOW]);
    expect(actionDetailsSettled(NOW, states[NOW])).toBe(false);
  });

  it('is not settled for an answer under an older key', async () => {
    const states: Record<string, HassEntity> = { [NOW]: empty() };
    const { hass } = makeMeteoGal(states, () => Promise.resolve({ response: { [NOW]: { warnings: [] } } }));
    requestActionDetails(hass, [NOW]);
    await settle();
    expect(actionDetailsSettled(NOW, states[NOW])).toBe(true);
    expect(actionDetailsSettled(NOW, showing(1))).toBe(false);
  });

  it('stops vouching for a quiet location once a re-ask fails, until one succeeds', async () => {
    const states = { [NOW]: empty() };
    let fail = false;
    const { hass } = makeMeteoGal(states, () => (fail
      ? Promise.reject(new Error('Update failed'))
      : Promise.resolve({ response: { [NOW]: { warnings: [] } } })));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const t0 = Date.now();
    requestActionDetails(hass, [NOW], t0);
    await settle();
    expect(actionDetailsSettled(NOW, states[NOW])).toBe(true);
    fail = true;
    requestActionDetails(hass, [NOW], t0 + ACTION_REFRESH_MS + 1000);
    await settle();
    expect(actionDetailsSettled(NOW, states[NOW])).toBe(false);
    fail = false;
    requestActionDetails(hass, [NOW], t0 + ACTION_REFRESH_MS + ACTION_RETRY_MS + 2000);
    await settle();
    warn.mockRestore();
    expect(actionDetailsSettled(NOW, states[NOW])).toBe(true);
  });

  // A quiet "now" sensor keeps its key while tomorrow's warnings arrive, and a
  // card with no alerts runs no clock: the answer wakes the card for the re-ask.
  it('wakes the card when an answer is due again', async () => {
    vi.useFakeTimers();
    try {
      const states = { [NOW]: empty() };
      const { hass, send } = makeMeteoGal(states, () => Promise.resolve({ response: { [NOW]: { warnings: [] } } }));
      const woke = vi.fn();
      subscribeActionDetails(woke);
      requestActionDetails(hass, [NOW]);
      await vi.advanceTimersByTimeAsync(0);
      expect(woke).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(ACTION_REFRESH_MS);
      expect(woke).toHaveBeenCalledTimes(2);
      requestActionDetails(hass, [NOW]);
      expect(send).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not set a re-ask timer for the other sources', async () => {
    vi.useFakeTimers();
    try {
      const send = vi.fn<Send>().mockResolvedValue({ response: { [SLOT]: DETAILS } });
      const woke = vi.fn();
      subscribeActionDetails(woke);
      requestActionDetails(makeHass(stripped(), send), [SLOT]);
      await vi.advanceTimersByTimeAsync(0);
      expect(woke).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(ACTION_REFRESH_MS);
      expect(woke).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
