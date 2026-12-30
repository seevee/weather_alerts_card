import type { Connection } from 'home-assistant-js-websocket';
import type { PolygonGeometry } from './geometry';

// HA types (subset needed by card + editor)
export interface HomeAssistant {
  states: Record<string, HassEntity>;
  locale: {
    language: string;
    time_format: 'language' | '12' | '24';
    date_format: 'language' | 'DMY' | 'MDY' | 'YMD';
  };
  config?: {
    time_zone?: string;  // IANA tz name, e.g. "America/Denver"
    latitude?: number;   // HA home-zone coordinates — the card's default reference point (the maxDistanceKm
    longitude?: number;  // origin, the distance row, the my-location marker); myLocationEntity overrides it, falling back here.
    unit_system?: { length?: string };  // 'km' | 'mi' on a real core; drives the editor's display unit only (config is always km)
  };
  themes?: {
    darkMode?: boolean;
  };
  // Entity registry, keyed by entity_id. Available in HA 2023.4+.
  entities?: Record<string, EntityRegistryDisplayEntry>;
  // Device registry, keyed by device id. Used to name a dark device source
  // (message mode shows *which* source). Best-effort: absent on very old cores.
  devices?: Record<string, DeviceRegistryDisplayEntry>;
  // Live WS connection — used to subscribe to entity_registry updates.
  connection?: Connection;
  // Instance URL the frontend authenticated against. Absolute, so it's the
  // right base for tile hrefs when the card runs off-origin (Cast).
  auth?: { data?: { hassUrl?: string } };
  // Fire a HA service call. Present on the real hass object; typed here as the
  // subset used by tap_action dispatch (toggle / call-service).
  callService?(
    domain: string,
    service: string,
    data?: Record<string, unknown>,
    target?: Record<string, unknown>,
  ): Promise<unknown>;
  // Translate a Home Assistant localization key into the user's frontend
  // language; returns '' when the key is unknown.
  localize?(key: string, ...args: unknown[]): string;
}

/** What a card returns from getGridOptions() for Home Assistant's sections
 *  view: a 12-column grid per section, 56px rows. */
export interface LovelaceGridOptions {
  columns?: number | 'full';
  rows?: number | 'auto';
  min_columns?: number;
  max_columns?: number;
  min_rows?: number;
  max_rows?: number;
}

// Standard Home-Assistant action config accepted by `tap_action`. `assist` is
// intentionally excluded (it opens the voice-assistant dialog — meaningless on
// an alert row). The index signature carries arbitrary `fire-dom-event` payloads.
export interface ActionConfig {
  action:
    | 'more-info'
    | 'navigate'
    | 'url'
    | 'toggle'
    | 'call-service'
    | 'perform-action'
    | 'fire-dom-event'
    // Card-owned, NOT a standard HA action: opens the tapped alert's
    // expanded-details view in a modal dialog. Never reaches handleTapAction —
    // the card intercepts it in _onCardAction (see plans/per-alert-detail-popup.md).
    | 'details'
    | 'none';
  entity?: string;
  navigation_path?: string;
  navigation_replace?: boolean;
  url_path?: string;
  service?: string;
  perform_action?: string;
  data?: Record<string, unknown>;
  service_data?: Record<string, unknown>;
  target?: Record<string, unknown>;
  [key: string]: unknown;
}

interface DeviceRegistryDisplayEntry {
  id: string;
  name?: string | null;
  name_by_user?: string | null;
}

export interface HassEntity {
  state: string;
  attributes: Record<string, unknown>;
  last_changed?: string;   // ISO time the state last changed; read only for the outage debounce (source-health.ts)
}

export interface EntityRegistryDisplayEntry {
  entity_id: string;
  device_id?: string | null;
  area_id?: string | null;
  hidden?: boolean;
  entity_category?: string | null;
  platform?: string;
}

export type AlertSeverity = 'extreme' | 'severe' | 'moderate' | 'minor' | 'unknown';
export type AlertProvider = 'nws' | 'bom' | 'meteoalarm' | 'pirateweather' | 'dwd' | 'cap' | 'eccc' | 'meteoswiss' | 'nsw_rfs' | 'inmet' | 'nina' | 'msn' | 'geosphere' | 'meteogal';
export type ContrastMode = 'off' | 'subtle' | 'strict';

// Progress-bar decoration (pattern) applied to a temporal phase's fill. Direction
// is intrinsic to the phase (not chosen here) — any decoration adopts its phase's
// flow. `solid` = no texture/animation. See ProgressStyleConfig.
export type ProgressDecoration = 'solid' | 'striped' | 'shimmer' | 'pulse';

// Per-phase progress-bar decoration overrides. Every key optional; omitting a key
// keeps that phase's default (preparation: striped, active: shimmer, ongoing:
// pulse), reproducing today's rendering exactly. `expired` is not configurable
// (always a dimmed solid bar).
export interface ProgressStyleConfig {
  preparation?: ProgressDecoration; // default 'striped'
  active?: ProgressDecoration;      // default 'shimmer'
  ongoing?: ProgressDecoration;     // default 'pulse'
}

// Icon-ring border style per temporal phase. Every key optional; omitting a key
// keeps that phase's default (preparation: dashed, active: solid, ongoing: solid),
// reproducing today's rendering exactly. `expired` is not configurable (always a
// dimmed solid ring).
export type IconBorderStyle = 'dashed' | 'solid';
export interface IconBorderStyleConfig {
  preparation?: IconBorderStyle; // default 'dashed'
  active?: IconBorderStyle;      // default 'solid'
  ongoing?: IconBorderStyle;     // default 'solid'
}

// Timeline axis span (layout: 'timeline'). Fixed values are the forward span
// from now; 'auto' fits the alerts on screen. Shared by the card (window math)
// and the editor (option list) so the two can never drift.
export type TimelineHorizon = 'auto' | '6h' | '12h' | '24h' | '72h';
export const TIMELINE_HORIZONS: readonly TimelineHorizon[] = ['auto', '6h', '12h', '24h', '72h'];
export const TIMELINE_HORIZON_HOURS: Record<Exclude<TimelineHorizon, 'auto'>, number> = {
  '6h': 6, '12h': 12, '24h': 24, '72h': 72,
};

// Configurable temporal phases for progress/icon decoration (expired is fixed,
// always dimmed-solid, so it is never a configurable phase).
export type DecoPhase = 'preparation' | 'active' | 'ongoing';

// Per-phase defaults reproducing today's rendering when config is omitted.
// Shared by the card (class resolution) and the editor (default detection /
// key pruning) so the two can never drift.
export const PROGRESS_DECO_DEFAULTS: Record<DecoPhase, ProgressDecoration> = {
  preparation: 'striped',
  active: 'shimmer',
  ongoing: 'pulse',
};
export const ICON_BORDER_DEFAULTS: Record<DecoPhase, IconBorderStyle> = {
  preparation: 'dashed',
  active: 'solid',
  ongoing: 'solid',
};

export interface WeatherAlertsCardConfig {
  type: string;
  entity?: string;               // alert sensor. At least one of entity / entities / device / devices / sources must be set: setConfig throws otherwise
  entities?: string[];           // additional entities to merge alerts from
  device?: string;               // HA device_id — auto-discovers per-alert sensors under it. Provider-agnostic; CAP Alerts and NINA both produce this shape.
  devices?: string[];            // additional device ids, the same shape `entities` gives `entity` — every cap_alerts entry is one provider × one scope, so two locations or two providers is two devices. `device` stays the single-value form; the editor writes the first pick there and the rest here.
  sources?: string[];            // geo_location feed `source` attribute values (e.g. ["nsw_rural_fire_service_feed"]) — auto-collects EVERY entity carrying that source, so per-incident providers (NSW RFS) never need hand-listed, churning entity ids. Usually auto-filled by selecting the matching provider.
  title?: string;
  zones?: string[];
  eventCodes?: string[];       // NWS event codes to include, e.g. ["SVR","TOR"] — empty/omitted = all
  excludeEventCodes?: string[]; // NWS event codes to exclude, e.g. ["SCY"] — empty/omitted = none excluded
  minSeverity?: AlertSeverity;
  hideTestAlerts?: boolean;  // undefined/true: hide alerts explicitly marked as tests by supported integrations; false: show them
  maxDistanceKm?: number;      // kilometres from the card's reference point — the HA home location (hass.config.latitude/longitude) unless myLocationEntity resolves — whatever the install's unit system. Only excludes alerts carrying a `point` (point-incident providers like NSW RFS); area warnings have no distance and are never filtered. Omitted/non-positive/non-numeric = no filtering.
  sortOrder?: 'default' | 'onset' | 'severity' | 'distance';
  animations?: boolean;  // undefined: respects prefers-reduced-motion; true: always animate; false: never animate
  progressStyle?: ProgressStyleConfig; // per-phase progress-bar decoration; omit for defaults (prep striped, active shimmer, ongoing pulse)
  iconBorderStyle?: IconBorderStyleConfig; // per-phase icon-ring border style; omit for defaults (prep dashed, active solid, ongoing solid)
  tap_action?: ActionConfig; // standard HA action fired when an alert row is tapped; presence replaces the inline expand/toggle affordance in both layouts. Absent = unchanged inline-expand behavior
  layout?: 'default' | 'compact' | 'timeline'; // 'timeline': every alert is a bar on one shared time axis, one lane each, with a gutter (icon chip, event name, phase time label); a row tap opens the detail pop-up unless tap_action says otherwise. progressFill/progressStyle do not apply; dismissal is button-only
  timelineHorizon?: TimelineHorizon; // layout:'timeline' only. The forward span of the axis from now ('6h' … '72h'); undefined/'auto' fits the latest end or future onset, floored at 6 h and capped at 7 d. The lead shown before now is one eighth of the span
  fontSize?: 'small' | 'default' | 'large' | 'x-large';
  progressFill?: 'track' | 'background'; // undefined/'track': thin progress bar (full) / bottom mini-bar (compact); 'background': Bubble-Card-style whole-row low-opacity wash growing to --progress, behind the content (thin track hidden, labels kept)
  colorTheme?: 'severity' | 'nws' | 'meteoalarm' | 'eccc'; // the ladder every alert is painted from: the card's own tiers, NWS's per-event table (tier when no event matches), MeteoAlarm's tiers, ECCC's tiers
  providerColors?: boolean;    // undefined/false: ladder only; true: an alert carrying the color its issuer published (WeatherAlert.colorHint) is painted in that color, the ladder covers the rest. Defaults on under colorTheme: 'eccc', which always meant this
  enhanceContrast?: ContrastMode;  // undefined/'subtle': two-tier WCAG boost on NWS/MeteoAlarm colors — text tier (~2:1) darkens icon/label, progress tier (~1.3:1) darkens the progress-bar fill; 'strict': tighter thresholds (text ~3:1, progress ~2:1) for WCAG-AA-style accessibility; 'off': always render raw colors. Triggered per event + per theme mode against the active card background.
  provider?: AlertProvider;  // undefined: auto-detect from entity attributes
  deduplicate?: boolean;     // undefined/true: dedup on; false: dedup off
  deduplicateHeadlines?: boolean; // undefined/true: filter redundant headlines; false: show all verbatim
  hideExpired?: boolean;     // undefined/true: hide expired alerts; false: show them (dimmed)
  hideNoAlerts?: boolean;    // undefined/false: show "No active alerts" banner; true: hide it
  unavailableBehavior?: 'message' | 'compact' | 'hide'; // how a dark source (unavailable/unknown + zero parseable alerts, for SOME or ALL resolved entities; or stale, see source-health.ts) is signalled. The form depends on whether alerts exist to anchor to: with alerts, undefined/'message' shows an in-flow strip above them (names the source, counts when >1) and 'compact' floats a corner dot over them (label retained as accessible/title text); with no alerts, both collapse into a qualified empty state ("No active alerts" + caveat) — no strip or dot. 'hide': no signal at all. Any signal keeps the card on screen even under hideNoAlerts; the card fully hides only when there are no alerts AND hideNoAlerts is set AND (unavailableBehavior is 'hide' OR nothing is broken).
  showDetails?: boolean;     // undefined/true: show expandable detail panel; false: hide entirely
  expandDetails?: boolean;   // undefined/false: details collapsed behind toggle; true: details always visible, toggle removed
  showMetadata?: boolean;    // undefined/true: show metadata grid in details; false: hide
  showDescription?: boolean; // undefined/true: show description block in details; false: hide
  showInstructions?: boolean; // undefined/true: show instructions block in details; false: hide
  showGeometry?: boolean;    // undefined/false: no geometry mini-map; true: show a mini-map in details — the polygon outline where one exists (cap_alerts), else the bbox frame, else a marker at the incident `point` (NSW RFS and any point-carrying source), else nothing
  showMyLocation?: boolean;  // undefined/false: the mini-map never shows where YOU are; true: a small neutral ring at the reference point (HA home, or myLocationEntity) on both the point and polygon mini-maps. Opt-in because it draws the user's location — live, when a tracker is set — onto a possibly shared display. Needs showGeometry; never widens a real bbox (a reference point outside the alert's own extent simply clips), and is dropped from a synthesized point frame beyond ~150 km
  myLocationEntity?: string; // undefined: the reference point is HA's home location; set to a device_tracker / person / zone entity whose latitude/longitude attributes become the reference point instead — for BOTH the my-location marker and the maxDistanceKm origin. Unresolvable (missing entity, no coords) falls back to HA home, never to "no filtering". A zone is the way to express fixed coordinates
  geometryStyle?: 'shape' | 'map'; // undefined/'shape': bare polygon outline (offline); 'map': OSM raster-tile basemap behind the polygon (opt-in, fetches tiles, online). Only applies when showGeometry is on.
  geometryTileUrl?: string;  // undefined: Home Assistant's own map_tiles proxy (OSM, core 2026.9+; dark themes invert the tiles like HA's map); override slippy-map template ({z}/{x}/{y}[/{s}]) for self-hosted/keyed/privacy sources — rendered as-is, no inversion. Only applies when geometryStyle: 'map'.
  geometryTileAttribution?: string; // undefined: '© OpenStreetMap contributors' for the default, '© OpenStreetMap' for an override; set to credit a custom geometryTileUrl provider. Only applies when geometryStyle: 'map'.
  showProvider?: boolean;    // undefined: show the provider (a tag on the icon) once the alerts on screen come from more than one; true: always; false: never
  showSourceLink?: boolean;  // undefined/true: show "Open Source" link; false: hide link (kiosk mode)
  timezone?: 'server' | 'browser';  // undefined/'server': HA server tz; 'browser': client tz
  reformatText?: boolean;    // undefined/true: strip hard line wraps from alert text; false: preserve raw formatting
  allowDismiss?: boolean;    // undefined/false: no dismiss UI; true: per-alert × button with browser-local dismissal list
  showDismissUndo?: boolean; // undefined/true: fire HA toast on dismiss; false: silent. No effect when allowDismiss is off
  dismissTrigger?: 'button' | 'swipe' | 'both'; // undefined/'button': × button only; 'swipe': left drag/swipe only (touch + mouse via Pointer Events; no button); 'both': button + drag. Requires allowDismiss: true
  dismissButtonStyle?: 'icon' | 'labeled'; // undefined/'icon': × icon only; 'labeled': icon + "Dismiss" text pill (compact always icon-only). No effect when dismissTrigger: 'swipe'
  _preview?: boolean;        // editor-only key: sample data while HA flags the card as a preview (edit dialog, edit mode); inert on a dashboard
  visibility?: Record<string, unknown>[];  // HA-managed visibility conditions (set via dashboard editor)
}

/**
 * Per-alert record in the browser-local dismissal list.
 * sig captures the CAP-lifecycle fields that, when changed, should
 * re-surface a dismissed alert (severity, sentTs, endsTs, phase).
 */
export interface DismissalRecord {
  sig: string;
  dismissedAt: number;  // Unix seconds
  lastSeenAt: number;   // Unix seconds — refreshed while the alert is still present
}

// Normalized alert consumed by the card UI — provider-agnostic
export interface WeatherAlert {
  id: string;
  sourceEntityId?: string; // entity_id this alert was parsed from; stamped during collection, consumed for per-alert tap_action more-info/toggle targeting
  event: string;           // e.g. "Severe Thunderstorm Warning"
  severity: AlertSeverity;
  severityLabel: string;   // Human-readable severity label from provider (e.g. "Moderate", "Major")
  certainty: string;       // e.g. "Likely", "Observed" — empty string if provider lacks this
  urgency: string;         // e.g. "Immediate" — empty string if provider lacks this
  sentTs: number;          // Unix seconds — when alert was issued (0 if unknown)
  onsetTs: number;         // Unix seconds — when alert becomes active (0 if unknown)
  endsTs: number;          // Unix seconds — when alert expires (0 if unknown)
  /**
   * True when `endsTs` is the hazard's own forecast end, on a provider that
   * publishes the message's lapse as a separate time (NWS `Ends`, CAP `ends`,
   * ECCC's event end). The detail grid then labels it "End", not "Expires":
   * the message may expire hours earlier.
   */
  endsAtHazardEnd?: boolean;
  description: string;     // Full text (may be empty for providers without detail data)
  instruction: string;     // Actionable advice (may be empty)
  url: string;             // Link to official source (may be empty)
  headline: string;        // Short title
  areaDesc: string;        // Affected area description
  zones: string[];         // Normalized zone codes for filtering (uppercase)
  eventCode: string;       // Standardized event code, e.g. "SVR", "TOR" (empty if unavailable)
  provider: AlertProvider;
  isTest?: boolean;        // Provider explicitly identifies this bulletin as a test
  phase: string;           // Lifecycle phase, e.g. "New", "Update", "Final" (empty if N/A)
  severityInferred: boolean;  // true if severity was synthesized/inferred, not raw from provider
  certaintyInferred: boolean; // true if certainty was synthesized/inferred, not raw from provider
  iconHint?: string;       // English keyword for icon lookup when event may be localized (e.g. MeteoAlarm)
  providerIcon?: string;   // Raw MDI icon from provider (e.g. 'mdi:weather-tornado'); bypasses dictionary when present
  alsoFrom?: AlertProvider[]; // Other providers whose copy of this alert cross-provider dedup dropped in favor of this row, in the order met. The provider label lists them after `provider` ("DWD + NINA")
  matchText?: string;      // The upstream body text, set only when the adapter added lines of its own to `description` (NINA's sender line). The cross-provider text match compares this, not `description` (see deduplicateAlerts phase 3)
  mergedCount?: number;    // Number of alerts collapsed by dedup (set only when > 1)
  dismissAliases?: string[]; // Other ids a dismissal of this alert may be stored under: a lone alert's `merged:` group id, a merged alert's member ids. Same group key by construction (see deduplicateAlerts)
  colorHint?: string;      // The color the issuing agency published for this alert, as a `#rrggbb` hex the adapter resolved (ECCC's red/orange/yellow/grey tag, MeteoAlarm's awareness token, INMET's literal hex); painted by getProviderColor when providerColors is on. Absent = the ladder paints it
  severityBadgeLabel?: string | undefined; // Optional override for the severity badge text (rendered raw, e.g. ECCC's `impact` field "High"/"Élevée"). Falls back to localized tier when absent.
  bbox?: [number, number, number, number]; // [minlon, minlat, maxlon, maxlat] (lon-first); synchronous from cap_alerts and INMET attributes. Drives the geometry mini-map frame.
  geometryRef?: string;    // Opaque handle for the out-of-band cap_alerts geometry fetch (full polygon). Empty/absent when unavailable.
  polygon?: PolygonGeometry; // The alert's own outline when the provider sends it in the entity's attributes (nws_alerts 6.10+ `Geometry`), already checked by parsePolygonGeometry. Always set together with the `bbox` that frames it; drawn with no fetch, ahead of a `geometryRef` one
  mapImage?: string;       // The issuer's own picture of the affected area, as an image URL: https, or a same-origin path (BoM's warning-area PNG through bureau_of_meteorology's enrichment). The mini-map slot shows it when the alert has no bbox or point to draw
  point?: [number, number]; // [lon, lat] (lon-first, same convention as bbox) — where the incident IS, for point-incident providers; absent for area warnings. Never the centre of an affected area. Consumed by the maxDistanceKm filter, the detail panel's distance row, and the geometry mini-map's incident marker (which synthesizes its own framing box when `bbox` is absent — an adapter must NOT fake a bbox from a point).
}

// Adapter contract: converts raw entity attributes → WeatherAlert[]
export interface AlertAdapter {
  provider: AlertProvider;
  canHandle(attributes: Record<string, unknown>): boolean;
  parseAlerts(attributes: Record<string, unknown>, hass?: HomeAssistant): WeatherAlert[];
  // Per-incident providers (e.g. NSW RFS) explode a feed into many
  // dynamically-named entities, each carrying a `source` state attribute. An
  // adapter lists those source values here so the card can auto-collect every
  // matching entity by source instead of relying on hand-listed entity ids.
  // Absent/empty for providers backed by a single stable sensor.
  feedSources?: string[];
  // This adapter can populate `WeatherAlert.point`, so the editor offers the
  // radius control. Read by the editor only — the filter itself is data-driven
  // (it tests for a point on the alert), never provider-gated.
  carriesPoint?: boolean;
  // `WeatherAlert.id` is the upstream identifier (CAP id, NWS ID, BoM id, RFS
  // external_id), so the same alert observed through two sources carries the
  // same id. Opts the provider into dedup's phase 0 (same provider + id, keep
  // one). Leave unset for adapters that synthesise ids from event + onset:
  // those collide across regions and belong to phase 1's zone merge instead.
  stableIds?: boolean;
  // This provider republishes another issuer's alerts and loses something on
  // the way (NINA: the hazard's onset; PirateWeather: line breaks and distinct
  // alerts). When dedup finds the same alert from the issuer's own provider,
  // the relay's copy is the one dropped, whatever the config order.
  relay?: boolean;
}

// Raw NWS alert shape from the nws_alerts integration (v6.1+)
// The integration uses AreasAffected (not AreaDesc) and does not include
// AffectedZones, Geocode, or Urgency — all are optional for resilience.
export interface NwsAlert {
  ID: string;
  Event: string;
  Severity: string;
  Status?: string;
  Certainty?: string;
  Urgency?: string;
  NWSCode?: string;          // NWS PPS event code, e.g. "TOW", "SVW" (v6.6+)
  VTEC?: string[];           // Raw P-VTEC strings, e.g. "/O.CON.KPSR.EH.W.0006.240719T1700Z-240721T0300Z/" (v6.9+; empty on non-VTEC products)
  Sent: string;
  Onset: string;
  Ends: string;
  Expires: string;
  Description: string;
  Instruction: string;
  URL: string;
  Headline: string;
  AreaDesc?: string;          // REST sensor / future integration versions
  AreasAffected?: string;     // nws_alerts integration (v5+)
  AffectedZones?: string[];   // REST sensor / future integration versions
  Geocode?: {
    UGC?: string[];
    SAME?: string[];
  };
  Geometry?: unknown;        // The alert's GeoJSON geometry as api.weather.gov sends it, null on a zone-based alert (v6.10+). Unchecked: read through parsePolygonGeometry
}

// A BoM warning as the adapter reads it, from bureau_of_meteorology or
// ha_bom_australia. Both moved to BoM's new API in their 2.x releases; the
// table in adapters/bom.ts says which fields each API carries.
export interface BomWarning {
  id: string;               // new API: the product code, "IDN36503". Old: "NSW_FL049_IDN36503"
  type: string;             // "flood_warning"; an unmapped new-API code ("WFL") or a slug of the title on some sensors
  title: string;            // the warning's name, markup removed
  issue_time: string;       // ISO 8601 timestamp
  expiry_time: string;      // ISO 8601 timestamp
  phase: string;            // "new" / "alert", "update", "renewal", "downgrade", "upgrade", "final", "cancelled"
  state: string;            // Australian state code, e.g. "NSW" (new API: area_state_code)
  // New API only.
  sub_title?: string;       // the area in words: "Queensland", "at Willara Crossing and Wanaaring"
  severity_code?: string[]; // BoM's codes at this location, e.g. ["EXT", "SEV"] (bureau_of_meteorology; ha_bom_australia 2.2.1+ as `severity`)
  // Old API only.
  area_id?: string;         // e.g. "NSW_FL049", the zone the `zones` filter matches
  short_title: string;      // abbreviated title
  warning_group_type: string; // "major" or "minor"
  // Text fields. BoM's warnings list has none. bureau_of_meteorology 2.1+
  // fills them from the detail record when its warning enrichment option is
  // on (summary, weather_situation, details, validity_period and next_issue
  // into `description`, safety_advice into `instructions`); a sensor parsed
  // from BoM's product XML (#446) can send them under these names.
  area_name?: string;       // the area_id's display name, e.g. "Metropolitan"
  description?: string;
  advice?: string;          // BoM's safety advice, the instruction slot
  instructions?: string;    // fallback for `advice`
  // bureau_of_meteorology 2.2+ with enrichment on: BoM's warning-area map,
  // the first of the warning's `images` (its cached copy when the integration
  // keeps one).
  map_image?: string;
  icon?: string;            // bureau_of_meteorology 2.1+: its MDI icon for the kind (never its generic "mdi:alert")
  warning_url?: string;     // bureau_of_meteorology 2.1+: the warning's bom.gov.au page, for the kinds it has checked
  type_code?: string;       // BoM's product type code, "WHW": sent by ha_bom_australia 2.2.1+, else worked back from `type`
  // Not a feed field: the second paragraph of a marked-up title, which is
  // BoM's phenomena line ("for DAMAGING WINDS and LARGE HAILSTONES").
  headline?: string;
}

// Raw ECCC alert shape published by the HACS environment_canada custom
// component (michaeldavie/environment_canada_hacs). All fields are optional
// because the integration filters None values before publishing.
export interface EcccAlert {
  title?: string;
  issued?: string;       // ISO 8601 with timezone
  expiry?: string;       // ISO 8601 with timezone
  color?: string;        // 'red' | 'orange' | 'yellow' | 'grey' | 'green'
  text?: string;         // multi-paragraph plain text
  area?: string;         // single string, e.g. "Marathon - Schreiber"
  status?: string;       // 'new' | 'continued' | 'updated' | 'cancelled' | 'ended' | …
  confidence?: string;   // 'Low' | 'Moderate' | 'High'
  impact?: string;       // 'Low' | 'Medium' | 'High'
  alert_code?: string;   // EC short code, e.g. 'RFW'
  type?: string;         // 'warning' | 'watch' | 'advisory' | 'statement' | 'ending'
  url?: string;          // optional — only present when upstream sets it
  validity_time?: string;  // hazard start, ISO 8601 (env-canada 0.20.7+, core route only)
  event_end_time?: string; // hazard end, ISO 8601 (same)
}

// Raw DWD warning shape from the dwd_weather_warnings integration (nested object at warning_N keys)
export interface DwdWarning {
  headline: string;
  description: string;
  instruction: string;
  start_time: string;     // ISO 8601 with timezone
  end_time: string;       // ISO 8601 with timezone
  event: string;          // e.g. "WINDBÖEN"
  event_code: number;     // DWD warning type ID, e.g. 31
  level: number;          // 0-4 severity level
  color: string;          // hex color, e.g. "#FFFF00"
  parameters: Record<string, string>;
}

// Raw MeteoSwiss warning shape, reconstructed per-index from the parallel
// arrays on the hass-swissweather aggregate `weather_warnings` sensor.
export interface MeteoSwissWarning {
  type: string;          // English enum name, e.g. "Wind", "Thunderstorms"
  levelLabel: string;    // e.g. "Severe hazard"
  level: number;         // WarningLevel IntEnum, 0-5
  validFrom: string | null; // ISO 8601
  validTo: string | null;   // ISO 8601
  text: string;
}

// Raw NSW RFS incident shape from the nsw_rural_fire_service_feed integration.
// The integration explodes each GeoJSON feature into one geo_location entity
// whose attributes are the fields below (the entity state is distance in km).
// All optional/defensive — a name drift degrades gracefully rather than throws.
export interface NswRfsIncident {
  external_id?: string;        // stable feed id, e.g. a GUID/URL
  category?: string;           // Australian Warning System ladder, e.g. "Advice", "Emergency Warning"
  status?: string;             // e.g. "Under control", "Being controlled", "Out of control"
  type?: string;               // e.g. "Bush Fire", "Grass Fire", "Hazard Reduction"
  location?: string;           // free-text location string
  council_area?: string;       // e.g. "Blue Mountains"
  size?: string | number;      // burnt area, e.g. "5 ha" or a bare number
  fire?: boolean;              // true when the incident is a fire
  responsible_agency?: string; // e.g. "Rural Fire Service"
  publication_date?: string;   // ISO 8601 timestamp
  // A geo_location platform guarantee: every incident entity carries its
  // coordinates. The entity *state* (distance from home in km) is deliberately
  // unused — it is provider-specific, and the card computes distance itself so
  // the same filter works for any point-carrying source.
  latitude?: number;
  longitude?: number;
}

// Raw INMET alert shape from sigrist/inmet. The integration publishes one
// geo_location entity per active alert, stamped with `source: inmet`.
export interface InmetAlert {
  source?: string;
  alert_id?: string | number;
  description?: string;
  severity?: string;
  risks?: string | string[];
  instructions?: string | string[];
  color?: string;
  updated?: boolean;
  updated_at?: string | Date;
  finished?: boolean;
  future?: boolean;
  start_date?: string | Date;
  end_date?: string | Date;
  sequence?: string | number;
  url?: string;
  area?: string;
  bbox?: [number, number, number, number];
}

export interface AlertProgress {
  isActive: boolean;
  isExpired: boolean;
  phaseText: string;
  progressPct: number;
  remainingHours: number;
  onsetHours: number;
  onsetMinutes: number;
  onsetTs: number;
  endsTs: number;
  sentTs: number;
  nowTs: number;
  hasEndTime: boolean;
}
