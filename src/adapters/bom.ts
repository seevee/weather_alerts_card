import { AlertAdapter, AlertProvider, AlertSeverity, BomWarning, WeatherAlert } from '../types';
import { parseTimestamp } from '../utils';

// BoM's own severity codes, where the sensor carries them (bureau_of_meteorology
// 2.0, `severity_code`). Only the two that name a tier are read. A heatwave
// warning is titled "Heatwave warning" and says severe or extreme nowhere
// else. The rest seen on the feed (STR strong wind, STD, SECURITE, BLWMIN
// below minor flood, CAN) are not a tier, and the title decides as before.
function bomCodeSeverity(codes: string[]): { severity: AlertSeverity; label: string } | null {
  if (codes.includes('EXT')) return { severity: 'extreme', label: 'Extreme' };
  if (codes.includes('SEV')) return { severity: 'severe', label: 'Severe' };
  return null;
}

// Without a code: severity and human-readable label from the title first (most
// specific), then type, then warning_group_type.
// BoM titles embed severity: "Major Flood Warning", "Minor Flood Warning",
// "Moderate Flood Warning", "Severe Thunderstorm Warning", etc.
function bomSeverityAndLabel(title: string, type: string, groupType: string): { severity: AlertSeverity; label: string } {
  const t = title.toLowerCase();

  // Title-based — most reliable since BoM embeds severity in the warning name
  if (t.includes('extreme') || t.includes('tropical cyclone')) {
    return { severity: 'extreme', label: t.includes('extreme') ? 'Extreme' : 'Extreme' };
  }
  if (t.includes('severe')) return { severity: 'severe', label: 'Severe' };
  if (t.includes('major')) return { severity: 'severe', label: 'Major' };
  if (t.includes('moderate')) return { severity: 'moderate', label: 'Moderate' };
  if (t.includes('minor') || t.includes('initial')) return { severity: 'minor', label: 'Minor' };

  // Fall back to type field
  const ty = type.toLowerCase();
  if (ty.includes('tropical_cyclone')) return { severity: 'extreme', label: 'Extreme' };
  if (ty.includes('severe') || ty.includes('fire_weather')) return { severity: 'severe', label: 'Severe' };

  // Fall back to warning_group_type
  const gtLabel = groupType.charAt(0).toUpperCase() + groupType.slice(1);
  if (groupType === 'major') return { severity: 'moderate', label: gtLabel };
  return { severity: 'minor', label: gtLabel };
}

// bureau_of_meteorology 2.0 reads BoM's new API, which marks up some titles:
// "<p>Detailed Severe Thunderstorm Warning</p> <p>for INTENSE RAINFALL…</p>"
// (#494). A title is bound as text, so the tags showed. This is for the
// one-line fields only (a title goes through titleParts() first): tags go, the entities plain wording can carry are
// decoded, paragraphs run together. Description and advice are left as sent,
// the card renders those through sanitizeAlertHtml() and keeps their markup.
const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
};

function plainLine(text: string): string {
  if (!text.includes('<') && !text.includes('&')) return text;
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
  const [title = '', ...rest] = raw.split(/<\/?p\b[^>]*>|<br\s*\/?>/i).map(part => plainLine(part).trim()).filter(Boolean);
  return { title, headline: rest.join(' ') };
}

function bomTitle(warning: BomWarning): string {
  return warning.title || warning.short_title || warning.type.replace(/_/g, ' ');
}

function bomUrl(warning: BomWarning): string {
  // Direct link: https://www.bom.gov.au/warning/{type-hyphenated}/{product_code}
  // Product code is the id with the area_id prefix stripped (e.g. NSW_FL049_IDN36503 → IDN36503)
  if (warning.area_id && warning.id.startsWith(warning.area_id + '_')) {
    const productCode = warning.id.slice(warning.area_id.length + 1);
    const typePath = warning.type.replace(/_/g, '-');
    return `https://www.bom.gov.au/warning/${typePath}/${productCode}`;
  }
  return 'https://www.bom.gov.au/weather-and-climate/warnings-and-alerts';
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
    description: s('description'),
    advice: s('advice'),
    instructions: s('instructions'),
    type: s('type'),
    title,
    short_title: line('short_title'),
    // 2.0 renamed the state code and has no area_id.
    state: s('state') || s('area_state_code'),
    warning_group_type: s('warning_group_type'),
    issue_time: s('issue_time'),
    expiry_time: s('expiry_time'),
    phase: s('phase'),
    ...(codes.length ? { severity_code: codes } : {}),
    ...(headline ? { headline } : {}),
  };
}

const PHASE_LABELS: Record<string, string> = {
  new: 'New',
  alert: 'New',     // bureau_of_meteorology 2.0 lowercases the API's "Alert"
  update: 'Updated',
  renewal: 'Renewed',
  upgrade: 'Upgraded',
  downgrade: 'Downgraded',
  final: 'Final',
};

function bomPhaseLabel(phase: string): string {
  return PHASE_LABELS[phase.toLowerCase()] || '';
}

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
    // bureau_of_meteorology 1.x and ha_bom_australia send warning_group_type.
    // 2.0 (BoM's new API) has none and keeps the API's own time field beside
    // issue_time. Without that second arm a 2.0 sensor went undetected the
    // moment it held a warning, and the card showed no alerts.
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
    const expiryTs = parseTimestamp(w.expiry_time);
    const title = bomTitle(w);

    const coded = bomCodeSeverity(w.severity_code ?? []);
    const { severity, label: severityLabel } = coded ?? bomSeverityAndLabel(title, w.type, w.warning_group_type);

    return {
      id: w.id,
      event: title,
      severity,
      severityLabel,
      certainty: '',   // BoM API does not expose CAP certainty
      urgency: '',     // BoM API does not expose CAP urgency
      sentTs: issueTs,
      onsetTs: issueTs, // BoM issues when threat is imminent; no separate onset
      endsTs: expiryTs,
      // Passed through as sent. No fallback to area_summary or phenomena:
      // a sensor that sends no description does not get one made up.
      description: w.description || '',
      instruction: w.advice || w.instructions || '',
      url: bomUrl(w),
      headline: w.headline || w.short_title || title,
      areaDesc: w.area_name || w.state || '',
      zones: w.area_id ? [w.area_id.toUpperCase()] : [],
      eventCode: '',
      provider: 'bom',
      phase: bomPhaseLabel(w.phase),
      // A coded tier is BoM's own; anything else is read out of the wording.
      severityInferred: !coded,
      certaintyInferred: false,
    };
  }
}
