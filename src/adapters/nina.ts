import { AlertAdapter, AlertProvider, AlertSeverity, WeatherAlert } from '../types';
import { httpUrl, normalizeSeverity, parseTimestamp } from '../utils';

// NINA (BBK, Germany) surfaces one `binary_sensor` per region *per message
// slot* (CONF_MESSAGE_SLOTS). An occupied slot carries the whole warning as
// flat attributes; an empty slot is `off` with `extra_state_attributes == {}`,
// so `canHandle` rejects it and the card sees "no active alerts" rather than a
// degraded source. The per-slot `sensor.*` siblings (headline, sender,
// severity, …) are single-value diagnostics with no alert attributes of their
// own, so device-mode collection skips them for the same reason.
//
// HA 2026.11: home-assistant/core#161882 removed every attribute below except
// `id`. An occupied slot is now `on` with `id` alone (`isStrippedNinaSlot`),
// and the warning itself comes from the `nina.get_details` action
// (core#166125), whose response uses these same attribute names. The card
// fetches it outside render and lays it over the slot's attributes
// (`src/action-details.ts`), so this adapter parses both shapes unchanged.
// Until the answer arrives, and while the call fails, the slot is a dark
// source, never an all-clear (#403).

// NINA is a Germany-only feed and its message bodies are German, so the
// synthesised attribution line is labelled in German to match the text it is
// appended to (same principle as the English `Label: value` lines NSW RFS
// synthesises for its English feed).
const SENDER_LABEL = 'Herausgeber';

// DWD stamps a fixed template onto the headline of every weather message it
// pushes through NINA ("Amtliche WARNUNG vor extremer HITZE"). Stripping the
// boilerplate leaves the hazard itself for the row title, while the untouched
// headline stays on as the secondary line. Anchored, so the free-text headlines
// of the non-DWD sources NINA aggregates (LHP flood, MoWaS, KATWARN, BIWAPP)
// fall through verbatim.
const DWD_HEADLINE_PREFIX = /^(?:amtliche\s+)?(?:(?:extreme\s+)?(?:unwetter)?warnung|vorabinformation)\s+(?:vor\s+)?/i;

// DWD shouts the hazard in the headline ("extremer HITZE"); the card carries
// emphasis in the severity badge, so the extracted title is normalised to
// sentence-ish case. Only applied when the template actually matched — a
// pass-through headline is another sender's prose and is left alone.
function titleCase(s: string): string {
  return s.replace(/\w\S*/g, w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
}

function eventFromHeadline(headline: string): string {
  if (!DWD_HEADLINE_PREFIX.test(headline)) return headline;
  const stripped = headline.replace(DWD_HEADLINE_PREFIX, '').trim();
  return stripped ? titleCase(stripped) : headline;
}

// `sender` has no first-class WeatherAlert home but names the issuing authority,
// which is the thing that separates a DWD heat warning from a district
// evacuation order. Double-newline separation survives reflowAlertText, which
// merges single-newline lines within a paragraph.
function buildDescription(description: string, sender: string): string {
  if (!sender) return description;
  const attribution = `${SENDER_LABEL}: ${sender}`;
  return description ? `${description}\n\n${attribution}` : attribution;
}

// NINA is more than weather: MoWaS, KATWARN, BIWAPP and the police push
// civil-protection messages through it (drinking water, smoke, bomb disposal,
// a dead emergency line), and the card's icon dictionary only knows weather,
// so every one of them drew the generic alert circle (#423). pynina passes no
// event code on, so the hazard is read off the German headline. Substring
// match on the lowercased headline, first hit wins, specific before broad:
// "Brandgase" is smoke before it is fire, a bomb is a bomb before it is an
// evacuation. Keywords are long enough not to fire inside other words
// ("gasaustritt", never "gas": street names end in "-gasse").
const CIVIL_ICONS: readonly (readonly [readonly string[], string])[] = [
  [['trinkwasser', 'abkoch', 'leitungswasser', 'wasserversorgung'], 'mdi:water-alert'],
  [['radioaktiv', 'strahlung', 'kerntechnisch', 'reaktor'], 'mdi:radioactive'],
  [['bombe', 'kampfmittel', 'blindgänger', 'entschärfung', 'sprengung', 'sprengkörper'], 'mdi:bomb'],
  [['gefahrstoff', 'schadstoff', 'chemie', 'gasaustritt', 'gasleck', 'gasgeruch', 'ammoniak', 'giftig'], 'mdi:chemical-weapon'],
  [['rauch', 'brandgas', 'qualm', 'geruchsbelästigung'], 'mdi:smoke'],
  [['brand', 'feuer'], 'mdi:fire'],
  [['evakuier', 'räumung'], 'mdi:exit-run'],
  [['stromausfall', 'stromunterbrechung', 'stromversorgung', 'blackout'], 'mdi:power-plug-off'],
  [['notruf', 'telefon', 'mobilfunk', 'festnetz'], 'mdi:phone-alert'],
  [['probealarm', 'probewarnung', 'testwarnung', 'warntag', 'test der warn', 'sirenentest', 'sirenenprobe'], 'mdi:alarm-light-outline'],
  [['vermisst'], 'mdi:account-search'],
  [['polizei', 'gefahrenlage', 'amok', 'fahndung', 'bedrohungslage'], 'mdi:police-badge-outline'],
  [['seuche', 'geflügelpest', 'vogelgrippe', 'schweinepest', 'infektion', 'virus', 'pandemie'], 'mdi:virus-outline'],
  [['verkehr', 'unfall', 'sperrung', 'gesperrt'], 'mdi:traffic-cone'],
  [['hochwasser', 'überschwemmung', 'überflutung', 'deich', 'sturmflut'], 'mdi:home-flood'],
  [['erdbeben'], 'mdi:pulse'],
];

// What an unmatched message falls back to, by the source in its id
// ("mow.DE-…", "kat.…", "biw.…", "pol.…", "lhp.…"). A megaphone says
// "official announcement", which is all the card knows about it. DWD's
// messages get nothing here: they are weather, and the weather dictionary
// reads their hazard off the title.
const SOURCE_ICONS: Readonly<Record<string, string>> = {
  mow: 'mdi:bullhorn-outline',
  kat: 'mdi:bullhorn-outline',
  biw: 'mdi:bullhorn-outline',
  pol: 'mdi:police-badge-outline',
  lhp: 'mdi:home-flood',
};

/** The icon for a NINA message that is not weather, or undefined to let the
 *  weather dictionary decide. Exported for the tests. */
export function ninaCivilIcon(id: string, headline: string): string | undefined {
  // DWD's messages are weather, whatever words they share with this table
  // ("Hochwasser"): one dictionary per kind of message.
  if (id.toLowerCase().startsWith('dwd')) return undefined;
  const text = headline.toLowerCase();
  for (const [keywords, icon] of CIVIL_ICONS) {
    if (keywords.some(k => text.includes(k))) return icon;
  }
  return SOURCE_ICONS[id.slice(0, 3).toLowerCase()];
}

export class NinaAdapter implements AlertAdapter {
  provider: AlertProvider = 'nina';

  // `id` is NINA's message identifier, and it is the one attribute the
  // deprecation above keeps — shared across regions carrying the same message.
  stableIds = true;

  // NINA relays DWD's weather warnings beside its own senders' messages, and
  // pynina starts them at the message time, not the hazard's onset.
  relay = true;

  canHandle(attributes: Record<string, unknown>): boolean {
    // `recommended_actions` + `affected_areas` collide with no other adapter's
    // signature, and both keys are written unconditionally for an occupied slot
    // (empty *values* are normal — BBK messages often carry no advice).
    return typeof attributes['recommended_actions'] === 'string'
      && typeof attributes['affected_areas'] === 'string'
      && typeof attributes['id'] === 'string';
  }

  parseAlerts(attributes: Record<string, unknown>): WeatherAlert[] {
    if (!this.canHandle(attributes)) return [];

    const id = str(attributes['id']);
    if (!id) return [];

    const headline = str(attributes['headline']);
    const rawSeverity = str(attributes['severity']);
    const severity = normalizeSeverity(rawSeverity) as AlertSeverity;

    const sentTs = parseTimestamp(str(attributes['sent']));
    // `start` and `expires` are written as '' when the message omits them, so
    // an open-ended warning lands on endsTs 0 → the card's honest "ongoing".
    const onsetTs = parseTimestamp(str(attributes['start'])) || sentTs;
    const endsTs = parseTimestamp(str(attributes['expires']));
    const providerIcon = ninaCivilIcon(id, headline);

    return [{
      id,
      event: eventFromHeadline(headline) || 'Warnung',
      severity,
      severityLabel: rawSeverity
        ? rawSeverity.charAt(0).toUpperCase() + rawSeverity.slice(1).toLowerCase()
        : severity.charAt(0).toUpperCase() + severity.slice(1),
      certainty: '',
      urgency: '',
      sentTs,
      onsetTs,
      endsTs,
      description: buildDescription(str(attributes['description']), str(attributes['sender'])),
      // The body as BBK sent it, without the sender line added above: this is
      // what a DWD copy of the same warning is matched on.
      matchText: str(attributes['description']),
      instruction: str(attributes['recommended_actions']),
      url: httpUrl(str(attributes['web'])),
      headline,
      // Comma-joined municipality names, truncated by the integration
      // ("… und 1144 weitere."). Prose, not codes — nothing to feed `zones`.
      areaDesc: str(attributes['affected_areas']),
      zones: [],
      eventCode: '',
      provider: 'nina',
      ...(providerIcon !== undefined && { providerIcon }),
      phase: '',
      // The integration substitutes the literal 'Unknown' when the message
      // carries no severity, so the value is always provider-supplied — never
      // something this adapter derived.
      severityInferred: false,
      certaintyInferred: false,
    }];
  }
}

/**
 * True for an occupied NINA slot on HA 2026.11+: the binary sensor is `on`
 * (a warning is live) but core publishes only `id`, so nothing here can parse
 * it. Not an empty source: the card must flag it, never show "no active
 * alerts". An idle slot is `off` with no attributes and stays quiet.
 */
export function isStrippedNinaSlot(state: string, attributes: Record<string, unknown>): boolean {
  return state === 'on'
    && attributes['device_class'] === 'safety'
    && typeof attributes['id'] === 'string' && attributes['id'] !== ''
    && !('headline' in attributes)
    && !('affected_areas' in attributes);
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}
