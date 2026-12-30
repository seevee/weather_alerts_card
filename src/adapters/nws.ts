import { AlertAdapter, AlertProvider, AlertSeverity, NwsAlert, WeatherAlert } from '../types';
import { parsePolygonGeometry } from '../geometry';
import { normalizeSeverity, parseTimestamp } from '../utils';

function extractZoneCode(url: string): string {
  const parts = url.split('/');
  return (parts[parts.length - 1] ?? '').toUpperCase();
}

function collectZones(alert: NwsAlert): string[] {
  const zones: string[] = [];
  // Guard element types: a single non-string entry (malformed payload from a
  // future/buggy integration version) must not throw and blank the whole card.
  if (Array.isArray(alert.AffectedZones)) {
    for (const z of alert.AffectedZones) {
      if (typeof z !== 'string' || !z) continue;
      zones.push(extractZoneCode(z));
    }
  }
  if (Array.isArray(alert.Geocode?.UGC)) {
    for (const code of alert.Geocode.UGC) {
      if (typeof code !== 'string' || !code) continue;
      const upper = code.toUpperCase();
      if (!zones.includes(upper)) zones.push(upper);
    }
  }
  return zones;
}

// P-VTEC: /k.aaa.cccc.pp.s.####.yymmddThhnnZ-yymmddThhnnZ/. Only the action
// (aaa) is read, for the phase badge; severity stays the feed's own.
const VTEC_ACTION = /^\/[A-Z]\.([A-Z]{3})\./;

const VTEC_PHASE_LABELS: Record<string, string> = {
  NEW: 'New',
  CON: 'Continued',
  EXT: 'Extended',   // in time
  EXB: 'Extended',   // in time and area
  EXA: 'Expanded',   // in area
  COR: 'Corrected',
  EXP: 'Expiring',   // still listed only until the hazard's end
};

// Actions that end the event for the message's area. nws_alerts reads
// /alerts/active, which never serves these, so this only guards a sensor built
// on the all-messages endpoint: there a cancelled warning arrives with its
// original end time and would be painted as live.
const VTEC_ENDED = new Set(['CAN', 'UPG']);

// The phase label for an alert, '' when it has none, or null when every action
// on it has ended the event and the row should not be shown. One string per
// alert in practice; where a message carries two (an upgrade names the event
// it replaces), the live one is the phase.
function vtecPhase(alert: NwsAlert): string | null {
  if (!Array.isArray(alert.VTEC)) return '';
  const actions: string[] = [];
  for (const v of alert.VTEC as unknown[]) {
    const action = typeof v === 'string' ? VTEC_ACTION.exec(v)?.[1] : undefined;
    if (action) actions.push(action);
  }
  if (actions.length === 0) return '';
  const live = actions.find(x => !VTEC_ENDED.has(x));
  return live ? VTEC_PHASE_LABELS[live] ?? '' : null;
}

export class NwsAdapter implements AlertAdapter {
  provider: AlertProvider = 'nws';

  // `ID` is the api.weather.gov alert identifier, identical wherever the same
  // alert is observed (two zone entities, a zone plus a GPS entity).
  stableIds = true;

  canHandle(attributes: Record<string, unknown>): boolean {
    const alerts = attributes['Alerts'];
    if (!Array.isArray(alerts)) return false;
    if (alerts.length === 0) return true; // empty NWS array is still NWS
    const first: unknown = alerts[0];
    return typeof first === 'object' && first !== null && 'Event' in first && 'Severity' in first;
  }

  parseAlerts(attributes: Record<string, unknown>): WeatherAlert[] {
    const raw = attributes['Alerts'];
    if (!Array.isArray(raw)) return [];
    // Skip non-object entries so a single malformed element can't crash
    // normalization of the rest of the array.
    const alerts: WeatherAlert[] = [];
    for (const a of raw as unknown[]) {
      if (typeof a !== 'object' || a === null) continue;
      const phase = vtecPhase(a as NwsAlert);
      if (phase !== null) alerts.push(this._normalize(a as NwsAlert, phase));
    }
    return alerts;
  }

  private _normalize(a: NwsAlert, phase: string): WeatherAlert {
    const severity = normalizeSeverity(a.Severity) as AlertSeverity;
    const hazardEndTs = parseTimestamp(a.Ends);
    // Storm-based and flood products carry their own polygon; a zone-based
    // alert sends null and gets no map.
    const shape = parsePolygonGeometry(a.Geometry);
    return {
      id: a.ID,
      event: a.Event || 'Unknown',
      severity,
      severityLabel: a.Severity && normalizeSeverity(a.Severity) !== 'unknown'
        ? a.Severity
        : severity.charAt(0).toUpperCase() + severity.slice(1),
      certainty: a.Certainty || '',
      urgency: a.Urgency || '',
      sentTs: parseTimestamp(a.Sent),
      onsetTs: parseTimestamp(a.Onset),
      endsTs: hazardEndTs || parseTimestamp(a.Expires),
      endsAtHazardEnd: hazardEndTs > 0,
      description: a.Description || '',
      instruction: a.Instruction || '',
      url: a.URL || '',
      headline: a.Headline || '',
      areaDesc: a.AreaDesc || a.AreasAffected || '',
      zones: collectZones(a),
      eventCode: a.NWSCode || '',
      provider: 'nws',
      isTest: a.Status === 'Test',
      phase,
      severityInferred: !a.Severity || normalizeSeverity(a.Severity) === 'unknown',
      certaintyInferred: false,
      ...(shape && { polygon: shape.polygon, bbox: shape.bbox }),
    };
  }
}
