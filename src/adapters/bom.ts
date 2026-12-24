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
//
// Both integrations moved again inside 2.x:
//
//   bureau_of_meteorology 2.1+    titles arrive as one plain line, so the
//                                 phenomena are split off by phenomena_summary;
//                                 short_title is the kind's generic name;
//                                 with its "warning enrichment" option on, a
//                                 warning carries BoM's text as summary,
//                                 weather_situation, details, safety_advice
//   ha_bom_australia 2.2.1+       type is the kind's name again, the code
//                                 list is back as `severity`, and
//                                 warning_group_type is major/minor from it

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

// BoM's product type codes (Spatial Data User Guide, Table 6), by the kind
// name bureau_of_meteorology maps each one to; ha_bom_australia spells two of
// them differently. The code is the event code, the one thing about a warning
// that does not change with its wording.
const TYPE_CODES: Record<string, string> = {
  bushwalkers_weather_alert: 'WBU',
  bushwalkers_alert: 'WBU',
  coastal_hazard_warning: 'WCH',
  fire_weather_warning: 'WFW',
  flood_warning: 'WFL',
  flood_watch: 'WFT',
  frost_warning: 'WFR',
  hazardous_surf_warning: 'WHS',
  heatwave_warning: 'WHW',
  marine_wind_warning: 'WMS',
  ocean_wind_warning: 'WOW',
  road_weather_alert: 'WRW',
  severe_thunderstorm_warning: 'WST',
  severe_weather_warning: 'WSW',
  sheep_graziers_warning: 'WSG',
  tropical_cyclone_warning: 'WTC',
  tsunami_warning: 'WTW',
};
// Two codes the feed also uses for a kind that has another.
const CODE_ALIASES: Record<string, string> = { STW: 'WST', SWW: 'WSW' };

// The warning's BoM type code: ha_bom_australia 2.2.1 sends it as type_code,
// a sensor can leave it in `type` unmapped, and bureau_of_meteorology replaces
// it with the kind's name, which maps back. '' for a kind with no code here
// (the old API's names, a slug of a title).
function bomTypeCode(typeCode: string, type: string): string {
  for (const raw of [typeCode, type]) {
    const code = raw.toUpperCase();
    if (/^[A-Z]{3}$/.test(code)) return CODE_ALIASES[code] ?? code;
  }
  return TYPE_CODES[type.toLowerCase()] ?? '';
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
//
// bureau_of_meteorology 2.1+ joins the paragraphs into one line before the
// card sees them. The phenomena are then the end of the title, and
// phenomena_summary says where they start.
function titleParts(raw: string, phenomena: string): { title: string; headline: string } {
  const [title = '', ...rest] = raw.split(/<\/?p\b[^>]*>|<br\s*\/?>/i).map(plainLine).filter(Boolean);
  if (rest.length || !phenomena || title.length <= phenomena.length) return { title, headline: rest.join(' ') };
  if (!title.toLowerCase().endsWith(phenomena.toLowerCase())) return { title, headline: '' };
  // The summary comes with or without its leading "for".
  const name = title.slice(0, -phenomena.length).trim().replace(/\s+for$/i, '');
  return name ? { title: name, headline: title.slice(name.length).trim() } : { title, headline: '' };
}

// bureau_of_meteorology's enrichment text is plain text in which every line
// break is BoM's own: a paragraph, or a list item marked with `*`. The card's
// reflow reads single breaks as hard wraps and a leading `*` as an NWS section
// heading, and would run the lot together. So the items get the bullet the
// reflow keeps apart, and every other line becomes a paragraph of its own.
function enrichedText(raw: string): string {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n').map(l => l.trim().replace(/^\*\s+/, '• ')).filter(Boolean);
  return lines.map((line, i) => (i === 0 ? '' : line.startsWith('• ') ? '\n' : '\n\n') + line).join('');
}

// BoM draws a map of the warned area for some warnings, and
// bureau_of_meteorology's enrichment lists them as `images`: `url` on BoM's
// API, and `local_url` when the integration's image cache holds a copy, which
// is preferred since it loads from Home Assistant itself. Only an https URL or
// a same-origin path is passed on; the value ends up in an `src`.
function mapImage(raw: unknown): string {
  const first: unknown = Array.isArray(raw) ? raw[0] : undefined;
  if (typeof first !== 'object' || first === null) return '';
  const image = first as Record<string, unknown>;
  const local = image['local_url'];
  if (typeof local === 'string' && /^\/[^/\\]/.test(local)) return local;
  const url = image['url'];
  return typeof url === 'string' && url.startsWith('https://') ? url : '';
}

// The warning's own page, https://www.bom.gov.au/warning/<kind>/<product>.
// The product code is the whole id on the new API and what follows the
// area_id on the old one ("NSW_FL049_IDN36503"). The old API's type was
// always a page name, so it is trusted there; a new-API warning needs a kind
// we know, since the site 404s on any other path.
function bomUrl(w: BomWarning): string {
  // bureau_of_meteorology 2.1+ sends the page's address for the kinds it has
  // checked. Its word is taken first; the card's own list covers more kinds.
  if (w.warning_url) return w.warning_url;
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
// A field BoM sends as one string in one place and a list in another.
function strings(v: unknown): string[] {
  return (Array.isArray(v) ? v as unknown[] : [v]).filter((x): x is string => typeof x === 'string');
}

function bomWarning(v: unknown): BomWarning | null {
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  const s = (k: string): string => (typeof o[k] === 'string' ? o[k] : '');
  const line = (k: string): string => plainLine(s(k));
  const id = s('id');
  if (!id) return null;
  // A list on the warnings list, a bare string on BoM's detail records.
  // ha_bom_australia 2.2.1 sends the list as `severity`; only a list is read
  // under that name, a bare string there can be anybody's wording.
  const rawCodes: unknown = o['severity_code'] ?? (Array.isArray(o['severity']) ? o['severity'] : undefined);
  const codes = strings(rawCodes).map(c => c.toUpperCase());
  const areaId = s('area_id');
  const image = mapImage(o['images']);
  // The integration's own icon for the kind. Its "mdi:alert" is what it sends
  // for a kind it does not know, and says less than the card's own lookup.
  const icon = s('icon');
  const warningUrl = s('warning_url');
  // The area as a list, for a warning with no sub_title. Not preferred to it:
  // the list is sub_title cut at its commas ("parts of Hunter", "Illawarra",
  // "South Coast and Mid North Coast Forecast Districts."), nothing more.
  const areas = strings(o['area_summary']).map(plainLine).filter(Boolean).join(', ');
  // One string, or a list of them since bureau_of_meteorology 2.1.
  const phenomena = plainLine(strings(o['phenomena_summary']).join(', '));
  const { title, headline } = titleParts(s('title'), phenomena);
  // bureau_of_meteorology's enrichment text, a section per field.
  // validity_period and next_issue are whole sentences of BoM's ("Valid for
  // Thursday…", "The next warning will be issued by…"), so they close the
  // text and need no label.
  const enriched = ['summary', 'weather_situation', 'details', 'validity_period', 'next_issue']
    .map(k => enrichedText(s(k))).filter(Boolean).join('\n\n');
  return {
    id,
    ...(areaId ? { area_id: areaId } : {}),
    area_name: line('area_name'),
    sub_title: line('sub_title') || areas,
    description: s('description') || enriched,
    advice: s('advice'),
    instructions: s('instructions') || enrichedText(s('safety_advice')),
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
    ...(image ? { map_image: image } : {}),
    ...(icon.startsWith('mdi:') && icon !== 'mdi:alert' ? { icon } : {}),
    ...(warningUrl.startsWith('https://www.bom.gov.au/') ? { warning_url: warningUrl } : {}),
    type_code: bomTypeCode(s('type_code'), s('type')),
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
    // bureau_of_meteorology 2.1+ sets short_title to the kind's generic name
    // ("Flood Warning"). Under "Minor Flood Warning for the Paroo River" that
    // is a second line saying less than the first, so it is no headline. One
    // the title starts with stays: the card hides that as redundant already.
    const lowTitle = title.toLowerCase();
    const lowShort = w.short_title.toLowerCase();
    const shortTitle = lowShort && lowTitle.includes(lowShort) && !lowTitle.startsWith(lowShort) ? '' : w.short_title;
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
      headline: w.headline || shortTitle || title,
      // sub_title is the area in BoM's words: the state's name on a
      // state-wide warning, the districts or river reach on a local one.
      areaDesc: w.area_name || w.sub_title || w.state,
      zones: w.area_id ? [w.area_id.toUpperCase()] : [],
      eventCode: w.type_code ?? '',
      provider: 'bom',
      phase: PHASE_LABELS[w.phase.toLowerCase()] ?? '',
      // A coded tier is BoM's own; anything else is read out of the wording.
      severityInferred: !coded,
      certaintyInferred: false,
      ...(w.map_image ? { mapImage: w.map_image } : {}),
      ...(w.icon ? { providerIcon: w.icon } : {}),
    };
  }
}
