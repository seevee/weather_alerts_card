import { AlertAdapter, AlertProvider, AlertSeverity, BomWarning, WeatherAlert } from '../types';
import { parseTimestamp } from '../utils';

// Two integrations feed this adapter, bremor/bureau_of_meteorology and
// safepay/ha_bom_australia, and both moved to BoM's new API in their 2.x
// releases (the old one stopped answering in December 2026). The new warnings
// list differs from the old in what it carries:
//
//   old API                       new API
//   id "NSW_FL049_IDN36503"       id "IDN36503", the product code alone
//   area_id, short_title          gone
//   warning_group_type            gone (ha_bom_australia fills it with a slug
//                                 of the title, which says nothing)
//   state                         area_state_code (ha_bom_australia: state)
//   -                             sub_title, the area in words
//   -                             severity_code (bureau_of_meteorology only)
//   type "flood_warning"          a short code, "WFL": bureau_of_meteorology
//                                 maps the ones it knows back to the old
//                                 name, ha_bom_australia slugs the title
//
// Old-shape fields are still read. A sensor built on something else (BoM's
// product XML, #446) can send them, and they cost nothing when absent.

const LANDING_URL = 'https://www.bom.gov.au/weather-and-climate/warnings-and-alerts';

// The warning kinds bom.gov.au has a page for, /warning/<kind>/<product>,
// keyed by the old API's type name, with the new API's codes for each.
const KINDS: Record<string, readonly string[]> = {
  severe_thunderstorm_warning: ['WST', 'STW'],
  severe_weather_warning: ['WSW', 'SWW'],
  flood_warning: ['WFL'],
  heatwave_warning: ['WHW'],
  marine_wind_warning: ['WMS'],
  ocean_wind_warning: ['WOW'],
  fire_weather_warning: ['WFW'],
  sheep_graziers_warning: ['WSG'],
};

// The kind behind a `type` in any of its three spellings: the old name, the
// new code, or ha_bom_australia's slug of the whole title
// ("final_flood_warning_for_the_paroo_river_nsw"). '' when it is none of ours.
function bomKind(type: string): string {
  const slug = type.toLowerCase();
  if (slug in KINDS) return slug;
  const code = type.toUpperCase();
  for (const [kind, codes] of Object.entries(KINDS)) {
    if (codes.includes(code) || slug.includes(kind)) return kind;
  }
  return '';
}

interface Tier { severity: AlertSeverity; label: string }

// BoM's own severity codes, where the sensor carries them (bureau_of_meteorology
// 2.0, `severity_code`). Only the two that name a tier are read. A heatwave
// warning is titled "Heatwave warning" and says severe or extreme nowhere
// else. The rest seen on the feed (STR strong wind, STD, SECURITE, BLWMIN
// below minor flood, CAN) are not a tier, and the wording decides.
function bomCodeSeverity(codes: readonly string[]): Tier | null {
  if (codes.includes('EXT')) return { severity: 'extreme', label: 'Extreme' };
  if (codes.includes('SEV')) return { severity: 'severe', label: 'Severe' };
  return null;
}

// Without a code, the tier is read out of the wording: the title first (BoM
// names it there, "Major Flood Warning", "Severe Thunderstorm Warning"), then
// the type, then the old API's major/minor group.
function bomWordingSeverity(title: string, type: string, groupType: string): Tier {
  const t = title.toLowerCase();
  if (t.includes('extreme') || t.includes('tropical cyclone')) return { severity: 'extreme', label: 'Extreme' };
  if (t.includes('severe')) return { severity: 'severe', label: 'Severe' };
  if (t.includes('major')) return { severity: 'severe', label: 'Major' };
  if (t.includes('moderate')) return { severity: 'moderate', label: 'Moderate' };
  if (t.includes('minor') || t.includes('initial')) return { severity: 'minor', label: 'Minor' };

  const ty = type.toLowerCase();
  if (ty.includes('tropical_cyclone')) return { severity: 'extreme', label: 'Extreme' };
  if (ty.includes('severe') || ty.includes('fire_weather')) return { severity: 'severe', label: 'Severe' };

  if (groupType === 'major') return { severity: 'moderate', label: 'Major' };
  return { severity: 'minor', label: 'Minor' };
}

// The new API marks up some fields: a detailed thunderstorm warning's title is
// "<p>Detailed Severe Thunderstorm Warning</p> <p>for INTENSE RAINFALL…</p>"
// (#494), and both integrations pass it through. The card binds a title as
// text, so the tags showed. This is for the one-line fields only: tags go,
// the entities plain wording can carry are decoded, paragraphs run together.
// Description and advice are left as sent, the card renders those through
// sanitizeAlertHtml() and keeps their markup.
const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
};

function plainLine(text: string): string {
  if (!text.includes('<') && !text.includes('&')) return text.trim();
  return text
    .replace(/<!--[\s\S]*?-->|<\/?[a-z][^>]*>/gi, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, name: string) => {
      const n = name.toLowerCase();
      if (n.startsWith('#')) {
        const code = n[1] === 'x' ? parseInt(n.slice(2), 16) : parseInt(n.slice(1), 10);
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
      }
      return ENTITIES[n] ?? match;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

// A marked-up title is two things in one field: the warning's name, then a
// paragraph of its own for the phenomena ("for INTENSE RAINFALL, DAMAGING
// WINDS and LARGE HAILSTONES", the API's phenomena_summary). The name is the
// event and the rest is the headline, as the card lays out every other feed.
function titleParts(raw: string): { title: string; headline: string } {
  const [title = '', ...rest] = raw.split(/<\/?p\b[^>]*>|<br\s*\/?>/i).map(plainLine).filter(Boolean);
  return { title, headline: rest.join(' ') };
}

// The warning's own page, https://www.bom.gov.au/warning/<kind>/<product>.
// The product code is the whole id on the new API and what follows the
// area_id on the old one ("NSW_FL049_IDN36503"). The old API's type was
// always a page name, so it is trusted there; a new-API warning needs a kind
// we know, since the site 404s on any other path.
function bomUrl(w: BomWarning): string {
  const prefix = w.area_id ? `${w.area_id}_` : '';
  const legacy = !!prefix && w.id.startsWith(prefix);
  const product = legacy ? w.id.slice(prefix.length) : w.id;
  const kind = bomKind(w.type) || (legacy ? w.type : '');
  if (!kind || !(legacy || /^ID[A-Z]\d+$/.test(product))) return LANDING_URL;
  return `https://www.bom.gov.au/warning/${kind.replace(/_/g, '-')}/${product}`;
}

// The warning as the adapter reads it: every field a string, '' when the feed
// omits it or sends another type. Parsing runs inside the card's render, so
// one warning without `type` used to throw there and blank the whole card.
// A warning with no id is dropped, since nothing downstream can key it.
function bomWarning(v: unknown): BomWarning | null {
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  const s = (k: string): string => (typeof o[k] === 'string' ? o[k] : '');
  const line = (k: string): string => plainLine(s(k));
  const id = s('id');
  if (!id) return null;
  // A list on the warnings list, a bare string on BoM's detail records.
  const rawCodes: unknown = o['severity_code'];
  const codes = (Array.isArray(rawCodes) ? rawCodes as unknown[] : [rawCodes])
    .filter((c): c is string => typeof c === 'string')
    .map(c => c.toUpperCase());
  const areaId = s('area_id');
  const { title, headline } = titleParts(s('title'));
  return {
    id,
    ...(areaId ? { area_id: areaId } : {}),
    area_name: line('area_name'),
    sub_title: line('sub_title'),
    description: s('description'),
    advice: s('advice'),
    instructions: s('instructions'),
    type: s('type'),
    title,
    short_title: line('short_title'),
    state: s('state') || s('area_state_code'),
    warning_group_type: s('warning_group_type'),
    issue_time: s('issue_time'),
    expiry_time: s('expiry_time'),
    phase: s('phase'),
    ...(codes.length ? { severity_code: codes } : {}),
    ...(headline ? { headline } : {}),
  };
}

// The old API's phases, plus "alert": the new API's word for a first issue,
// which bureau_of_meteorology passes on (ha_bom_australia sends "new").
const PHASE_LABELS: Record<string, string> = {
  new: 'New',
  alert: 'New',
  update: 'Updated',
  renewal: 'Renewed',
  upgrade: 'Upgraded',
  downgrade: 'Downgraded',
  final: 'Final',
};

export class BomAdapter implements AlertAdapter {
  provider: AlertProvider = 'bom';

  // `id` is BoM's own warning identifier, shared by every location entity the
  // warning covers.
  stableIds = true;

  canHandle(attributes: Record<string, unknown>): boolean {
    const warnings = attributes['warnings'];
    if (!Array.isArray(warnings)) return false;
    if (warnings.length === 0) {
      // Empty array — check for BoM attribution as secondary signal
      return typeof attributes['attribution'] === 'string'
        && (attributes['attribution']).toLowerCase().includes('bureau of meteorology');
    }
    // ha_bom_australia and the old API send warning_group_type.
    // bureau_of_meteorology 2.0 has none and keeps the API's own time field
    // beside issue_time. Without that second arm a 2.0 sensor went undetected
    // the moment it held a warning, and the card showed no alerts.
    const first: unknown = warnings[0];
    return typeof first === 'object' && first !== null
      && 'issue_time' in first
      && ('warning_group_type' in first || 'issue_datetime_utc' in first);
  }

  parseAlerts(attributes: Record<string, unknown>): WeatherAlert[] {
    const raw = attributes['warnings'];
    if (!Array.isArray(raw)) return [];
    return (raw as unknown[])
      .map(bomWarning)
      .filter((w): w is BomWarning => w !== null)
      .filter(w => w.phase !== 'cancelled')
      .map(w => this._normalize(w));
  }

  private _normalize(w: BomWarning): WeatherAlert {
    const issueTs = parseTimestamp(w.issue_time);
    const title = w.title || w.short_title || w.type.replace(/_/g, ' ');
    const coded = bomCodeSeverity(w.severity_code ?? []);
    const { severity, label: severityLabel } = coded ?? bomWordingSeverity(title, w.type, w.warning_group_type);

    return {
      id: w.id,
      event: title,
      severity,
      severityLabel,
      certainty: '',   // BoM API does not expose CAP certainty
      urgency: '',     // BoM API does not expose CAP urgency
      sentTs: issueTs,
      onsetTs: issueTs, // BoM issues when threat is imminent; no separate onset
      endsTs: parseTimestamp(w.expiry_time),
      // Passed through as sent. No fallback to area_summary or phenomena:
      // a sensor that sends no description does not get one made up.
      description: w.description || '',
      instruction: w.advice || w.instructions || '',
      url: bomUrl(w),
      headline: w.headline || w.short_title || title,
      // sub_title is the area in BoM's words: the state's name on a
      // state-wide warning, the districts or river reach on a local one.
      areaDesc: w.area_name || w.sub_title || w.state,
      zones: w.area_id ? [w.area_id.toUpperCase()] : [],
      eventCode: '',
      provider: 'bom',
      phase: PHASE_LABELS[w.phase.toLowerCase()] ?? '',
      // A coded tier is BoM's own; anything else is read out of the wording.
      severityInferred: !coded,
      certaintyInferred: false,
    };
  }
}
