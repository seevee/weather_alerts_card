import { LitElement, html, svg, nothing, TemplateResult, PropertyValues } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { unsafeHTML } from 'lit/directives/unsafe-html.js';
import type { Connection } from 'home-assistant-js-websocket';
import { HomeAssistant, WeatherAlertsCardConfig, WeatherAlert, AlertProgress, AlertProvider, ActionConfig, LovelaceGridOptions, ContrastMode, DismissalRecord, HassEntity, DecoPhase, PROGRESS_DECO_DEFAULTS, ICON_BORDER_DEFAULTS } from './types';
import {
  configuredDevices,
  resolveDeviceAlertEntities,
  deviceRegistryEntries,
  deviceHasAnyEntity,
  RegistrySubscription,
} from './registry';
import { staleSinceTs, isStale, STALE_AFTER_S } from './source-health';
// Re-export for existing test imports.
export { resolveDeviceAlertEntities, subscribeEntityRegistry } from './registry';

// A configured source that is currently dark. `name` is the entity
// friendly_name for an explicitly-listed entity, or the device registry name
// for a device — null only when no name can be resolved, in which case the
// caption falls back to a generic singular instead of naming it.
//
// `stale` marks a source that is still answering but whose integration has
// lost its upstream (source-health.ts): it may hold alerts, so it is reported
// whether or not it does, and named as not updating instead of unavailable.
interface BrokenSource {
  name: string | null;
  stale?: boolean;
}
import {
  loadDismissals,
  saveDismissals,
  dismissAlert,
  undoDismiss,
  applyDismissals,
  configuredScopeTokens,
  scopeHashForConfig,
  subscribeToDismissalChanges,
} from './dismissal';
import {
  cachedDateTimeFormat,
  httpUrl,
  getWeatherIcon,
  getCertaintyIcon,
  computeAlertProgress,
  formatProgressTimestamp,
  progressTimestampParts,
  formatLocalTimestamp,
  formatRelativeTime,
  formatDuration,
  sortAlerts,
  alertMatchesZones,
  deduplicateAlerts,
  haversineKm,
  resolveReferencePoint,
  formatDistance,
  toLengthUnit,
  getNwsEventColor,
  getMeteoAlarmColor,
  getEcccColor,
  getProviderColor,
  providerColorsEnabled,
  type EventColor,
  resolveContrastMode,
  getDisplayHeadline,
  reflowAlertText,
  summarizeAreaDesc,
  computeTimelineWindow,
  timelineBarGeometry,
  computeTimelineTicks,
  labelTimelineTicks,
  formatTimelineTick,
  formatTimelineNow,
  nextClockDelayMs,
  CLOCK_UNMEASURED_PX,
  type TimelineWindow,
} from './utils';
import { sanitizeAlertHtml } from './sanitize';
import { getAdapter, ENTITY_NAME_PATTERNS, canHandleAny } from './adapters';
import { actionAttributes, actionDetailKey, requestActionDetails, subscribeActionDetails } from './action-details';
import {
  fetchGeometry,
  fetchMapTilesToken,
  mapTilesUrl,
  buildGeometrySvg,
  buildGeometryMap,
  framePointsBbox,
  geometryMaskId,
  markerPath,
  REFERENCE_FRAME_MAX_KM,
  Bbox,
  LonLat,
  DEFAULT_TILE_ATTRIBUTION,
  MAP_TILES_TOKEN_REFRESH_MS,
  MAP_IMAGE_SIGN_S,
  MAP_IMAGE_RESIGN_MS,
  MAP_IMAGE_RETRY_MS,
  GeoJsonGeometry,
} from './geometry';
import { handleTapAction, hasTapAction } from './actions';
import { t } from './localize';
import { cardStyles } from './styles';

// Geometry miss retry policy (#258). A miss is a 404 from cap_alerts' in-memory
// polygon store: evicted under load, or empty after an HA restart until the
// next poll (300 s default). 60 s sits well under that poll and nowhere near a
// storm; ten attempts cover the restart window and then give up on a dead ref.
export const GEOMETRY_MISS_COOLDOWN_MS = 60_000;
export const GEOMETRY_MISS_MAX_ATTEMPTS = 10;

// Stands in for the editor when its file is missing, which is a manual
// install that copied only the card. The dashboard is unaffected, and Home
// Assistant's code editor still works from this dialog. A plain element: HA
// only needs `setConfig` and somewhere to assign `hass`.
function missingEditorElement(): HTMLElement {
  const el = document.createElement('div') as HTMLDivElement & { setConfig(config: unknown): void };
  el.setConfig = () => undefined;
  el.style.padding = '16px';
  el.textContent = t('card.editor_missing', document.documentElement.lang || 'en', {
    file: 'weather-alerts-card-editor.js',
  });
  return el;
}

declare const __CARD_VERSION__: string;
const CARD_VERSION = __CARD_VERSION__;
console.info(
  `%c  WEATHER-ALERTS-CARD  %c  Version ${CARD_VERSION}  `,
  'color: white; background: #555; font-weight: bold;',
  'color: white; background: #007acc; font-weight: bold;',
);

const PROVIDER_LABELS: Record<string, string> = {
  nws: 'NWS',
  bom: 'BoM',
  meteoalarm: 'MeteoAlarm',
  dwd: 'DWD',
  meteoswiss: 'MeteoSwiss',
  eccc: 'Environment Canada',
  pirateweather: 'Pirate Weather',
  cap: 'CAP',
  nsw_rfs: 'NSW RFS',
  inmet: 'INMET',
  nina: 'NINA',
  msn: 'MSN Weather',
  geosphere: 'GeoSphere',
  meteogal: 'MeteoGalicia',
};

const PROVIDER_SHORT: Record<string, string> = {
  nws: 'NWS',
  bom: 'BoM',
  meteoalarm: 'MA',
  dwd: 'DWD',
  meteoswiss: 'MS',
  eccc: 'EC',
  pirateweather: 'PW',
  cap: 'CAP',
  nsw_rfs: 'RFS',
  inmet: 'INMET',
  nina: 'NINA',
  msn: 'MSN',
  geosphere: 'GSA',
  meteogal: 'MG',
};

// Domains whose entities issue a command rather than report data, so they are
// skipped when judging whether a device has gone dark (_brokenSources). A
// button sits at state `unknown` until the first time it is pressed — its
// healthy resting state, not a fault — and cap_alerts keeps its refresh button
// off the coordinator precisely so a failing update cannot take it away. Left
// in, an unpressed button marks every zero-alert device unavailable.
const COMMAND_DOMAINS = new Set(['button', 'scene', 'script', 'input_button']);

// getStubConfig's answer when no alert entity is found; see _isPickerStub.
const STUB_FALLBACK_ENTITY = 'sensor.nws_alerts_alerts';

// Entity name patterns are now in adapters/index.ts (ENTITY_NAME_PATTERNS).
// Registry helpers (resolveDeviceAlertEntities, deviceHasAnyEntity,
// subscribeEntityRegistry) live in ./registry and are re-exported above.

function getPreviewAlerts(): WeatherAlert[] {
  const now = Date.now() / 1000;
  const HOUR = 3600;
  // Order, severity, and onset are chosen so that each sortOrder
  // option produces a visibly different arrangement:
  //   default:  Wind Watch → Heat Advisory → Frost Advisory  (array order)
  //   severity: Heat Advisory → Wind Watch → Frost Advisory   (moderate first)
  //   onset:    Frost Advisory → Heat Advisory → Wind Watch    (earliest onset first)
  //   distance: same as severity — no preview alert carries a point, so all
  //             three tie at "covers the reference point" and fall through
  return [
    {
      id: 'preview-1',
      event: 'Gentle Wind Watch',
      severity: 'minor',
      severityLabel: 'Minor',
      certainty: 'Possible',
      urgency: 'Future',
      sentTs: now - 1 * HOUR,
      onsetTs: now + 1 * HOUR,
      endsTs: now + 6 * HOUR,
      description: 'A gentle breeze may arrive later. This is sample data showing an upcoming alert.',
      instruction: '',
      url: '',
      headline: 'Gentle Wind Watch for Sampletown County',
      areaDesc: 'Sampletown County',
      zones: ['SAMPLE02'],
      eventCode: 'WIA',
      provider: 'nws',
      phase: '',
      severityInferred: true,
      certaintyInferred: false,
    },
    {
      id: 'preview-2',
      event: 'Sunshine Heat Advisory',
      severity: 'moderate',
      severityLabel: 'Moderate',
      certainty: 'Likely',
      urgency: 'Expected',
      sentTs: now - 2 * HOUR,
      onsetTs: now - 1 * HOUR,
      endsTs: now + 2 * HOUR,
      description: 'This is a sample alert demonstrating the card layout. No action required.',
      instruction: 'Enjoy the weather! This is placeholder data for the card preview.',
      url: '',
      headline: 'Sunshine Heat Advisory for Pleasantville',
      areaDesc: 'Pleasantville, USA',
      zones: ['SAMPLE01'],
      eventCode: 'HTA',
      provider: 'nws',
      phase: 'Update',
      severityInferred: false,
      certaintyInferred: false,
    },
    {
      id: 'preview-3',
      event: 'Frost Advisory',
      severity: 'minor',
      severityLabel: 'Minor',
      certainty: 'Likely',
      urgency: 'Expected',
      sentTs: now - 8 * HOUR,
      onsetTs: now - 6 * HOUR,
      endsTs: now - 2 * HOUR,
      description: 'A light frost occurred overnight. This is sample data showing an expired alert.',
      instruction: '',
      url: '',
      headline: 'Frost Advisory expired for Pleasantville',
      areaDesc: 'Pleasantville, USA',
      zones: ['SAMPLE01'],
      eventCode: 'FRA',
      provider: 'nws',
      phase: '',
      severityInferred: false,
      certaintyInferred: true,
    },
  ];
}

// Windows at least this wide draw a faint line down every lane at each local
// midnight, so "ends tomorrow night" reads from any row, not only the axis.
const TIMELINE_DAY_LINES_S = 48 * 3600;

// Axis label placement. TIMELINE_LABEL_PX is the room one tick label needs
// ("12 PM", "16 Mon" at 0.7rem plus its gap); the lane's measured width over it
// is how many ticks fit. Past TIMELINE_EDGE_PCT a label hangs left of its
// mark, so it and the label before it face each other across the gap and need
// two labels' room between them. Until the lane has been measured the card
// assumes TIMELINE_UNMEASURED_PCT per label, a phone-width guess.
const TIMELINE_LABEL_PX = 52;
const TIMELINE_EDGE_PCT = 88;
const TIMELINE_UNMEASURED_PCT = 25;

@customElement('weather-alerts-card')
export class WeatherAlertsCard extends LitElement {
  static styles = cardStyles;

  /** Editor-preview expanded state, keyed by entity ID. Survives element destruction/recreation. */
  private static _editorExpandedState: Map<string, Map<string, boolean>> = new Map();

  @property({ attribute: false }) public hass!: HomeAssistant;
  // Set by HA's `hui-card` wrapper on every card it creates (frontend 2024.7+,
  // #21344): true in the edit-card dialog and in dashboard edit mode, false on
  // a dashboard in normal view. `editMode` is the same value under its older
  // name. Left undefined by the card picker, by HA before 2024.7, and by any
  // wrapper that builds the card without `hui-card`. Only an explicit true
  // counts as the editor: sample data must never reach a live dashboard.
  @property({ attribute: false }) public preview?: boolean;
  @property({ attribute: false }) public editMode?: boolean;
  // Read by `hui-card` each time it hides or shows the card (in the frontend
  // at the 2026.7 floor, as is the event _syncHostHidden fires): true keeps
  // the element attached while hidden. Only while the card hides itself:
  // detached, it would lose the registry, action-detail and dismissal
  // subscriptions that tell it to come back. A card hidden by a visibility
  // condition alone is detached as before.
  public get connectedWhileHidden(): boolean {
    return this.hasAttribute('hidden');
  }
  @state() private _config!: WeatherAlertsCardConfig;
  @state() private _expandedAlerts: Map<string, boolean> = new Map();
  @state() private _forcePreview = false;
  /** Alert id whose detail pop-up is open (`tap_action: { action: details }`); null when closed. */
  @state() private _detailPopupAlertId: string | null = null;
  @state() private _dismissals: Map<string, DismissalRecord> = new Map();
  private _dismissalsScope = '';
  private _unsubscribeDismissals: (() => void) | undefined;

  // Pointer-drag-to-dismiss gesture state (plain fields — requestUpdate() called manually).
  // Unifies touch swipe and mouse drag via Pointer Events; setPointerCapture takes
  // over after lock so drags that leave the card still resolve to this element.
  private _swipeState: { id: string; offset: number; locked: boolean; cardWidth: number } | null = null;
  private _swipeStartX = 0;
  private _swipeStartY = 0;
  private _swipeCurrentDx = 0;
  private _swipeRAF: number | null = null;
  private _swipePointerId: number | null = null;
  private _swipeExitTimeout: number | null = null;
  private _swipeJustDragged = false;
  @state() private _swipeExiting: string | null = null;

  // Live entity-registry copy. `null` until the WS subscription delivers;
  // resolution helpers fall back to `hass.entities` while it is null.
  private _registry = new RegistrySubscription(() => this.requestUpdate());

  // cap_alerts geometry mini-map (opt-in via showGeometry). Cache maps a
  // geometry_ref → fetched geometry. A polygon that arrived is immutable for
  // its ref, so hits are never refetched. Misses (404: evicted, or the store
  // is empty after an HA restart) are temporary — the integration repopulates
  // on its next poll — so they live in a separate map with a cooldown and an
  // attempt cap (#258): retried once the cooldown passes, abandoned after
  // GEOMETRY_MISS_MAX_ATTEMPTS so a dead ref isn't polled for the whole
  // session. In-flight set dedupes concurrent fetches. All three are cleared
  // on connection swap (the backing store is per-connection ephemeral).
  @state() private _geometryCache = new Map<string, GeoJsonGeometry>();
  private _geometryMisses = new Map<string, { at: number; attempts: number }>();
  private _geometryInFlight = new Set<string>();
  private _geometryConn: Connection | undefined;

  // Basemap access token for geometryStyle: 'map' (HA's map_tiles proxy, #259).
  // Fetched once per connection when the map style is on, refreshed on the
  // frontend's cadence (20 min interval + the connection's `ready` event) and
  // held in state so a rotation re-renders the tile hrefs. A rejected fetch
  // (core < 2026.9) stays rejected for that connection — no retry per hass
  // update — and the card draws the plain outline instead.
  @state() private _mapTilesToken: string | null = null;
  private _mapTilesConn: Connection | undefined;
  private _mapTilesInFlight = false;
  private _mapTilesTimer: ReturnType<typeof setInterval> | null = null;
  private _onMapTilesReady = () => this._refreshMapTilesToken();

  // Signed addresses for issuer map pictures Home Assistant serves itself
  // (WeatherAlert.mapImage as a path: bureau_of_meteorology's image cache
  // lives under /media, which answers 401 to a plain <img>). Keyed by path;
  // `auth/sign_path` is asked from updated(), never from render. Held in state
  // so the picture appears when the answer lands.
  @state() private _signedImages: Map<string, { url: string; at: number }> = new Map();
  private _signInFlight = new Set<string>();
  private _signFailures = new Map<string, number>();

  // The card clock (#393). Time-driven change (countdowns, progress bars, the
  // timeline marker, phase flips, hideExpired removal) used to ride on hass
  // pushes, so a quiet house froze them: "expires in 12m" stayed put and an
  // ended alert stayed on screen until something unrelated changed. The
  // timeline alone had a 60 s interval. One timeout per card, aimed at the
  // next moment anything on screen changes (nextClockDelayMs) and re-aimed
  // after every update. Armed from updated(), never from render; cleared
  // while the page is hidden.
  private _clockTimer: ReturnType<typeof setTimeout> | null = null;
  private _onClockTick = () => {
    this._clockTimer = null;
    this.requestUpdate();
  };
  private _onVisibilityChange = () => {
    // A kiosk waking from a locked screen must show real time on its first
    // frame, so render now rather than waiting out a stale timeout.
    if (document.hidden) this._teardownClock();
    else this.requestUpdate();
  };
  // Host width in px, for the clock's one-pixel progress step. Not reactive:
  // it feeds the scheduler only, so a resize never renders by itself.
  private _hostPx = 0;
  private _hostObserver: ResizeObserver | null = null;

  // Captured once per update in willUpdate, read by render and the side work
  // in updated(): one clock read and one feed parse per update.
  private _now = Date.now() / 1000;
  private _alerts: WeatherAlert[] = [];
  private _showProvider = false;
  // Measured width of the axis lane, in whole 8px steps so a sub-pixel resize
  // never re-renders. 0 until the ResizeObserver has reported. Observed from
  // updated(), never from render.
  @state() private _timelineLanePx = 0;
  private _timelineLaneObserver: ResizeObserver | null = null;
  private _timelineLaneEl: Element | null = null;

  private _motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  private _onMotionChange = () => this.requestUpdate();

  private _unsubscribeActionDetails: (() => void) | undefined;

  connectedCallback() {
    super.connectedCallback();
    this._motionQuery.addEventListener('change', this._onMotionChange);
    // Re-prune stale records (30d TTL) on every mount.
    if (this._config) {
      this._dismissalsScope = '';
      this._reloadDismissalsIfScopeChanged();
    }
    this._maybeSubscribeRegistry();
    this._maybeAcquireMapTilesToken();
    document.addEventListener('visibilitychange', this._onVisibilityChange);
    this._unsubscribeActionDetails = subscribeActionDetails(() => this.requestUpdate());
    this._observeHost();
    // A reconnect re-renders: time has passed while detached, and the update
    // re-arms the clock. The first mount already has one pending.
    if (this.hasUpdated) this.requestUpdate();
    // A reconnect with no property change never reaches updated(), so the
    // lane observer torn down on disconnect is rebuilt here (a no-op on the
    // first mount, when nothing has rendered yet).
    this._maybeObserveTimelineLane();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this._motionQuery.removeEventListener('change', this._onMotionChange);
    this._unsubscribeDismissals?.();
    this._unsubscribeDismissals = undefined;
    this._registry.teardown();
    this._teardownMapTilesToken();
    document.removeEventListener('visibilitychange', this._onVisibilityChange);
    this._unsubscribeActionDetails?.();
    this._unsubscribeActionDetails = undefined;
    this._teardownClock();
    this._hostObserver?.disconnect();
    this._hostObserver = null;
    this._teardownTimelineLaneObserver();
    // Drop any in-flight geometry fetches; the cache may persist for a quick
    // remount (connection-swap detection re-validates it on next fetch).
    this._geometryInFlight.clear();
    if (this._swipeRAF !== null) {
      cancelAnimationFrame(this._swipeRAF);
      this._swipeRAF = null;
    }
    if (this._swipeExitTimeout !== null) {
      clearTimeout(this._swipeExitTimeout);
      this._swipeExitTimeout = null;
    }
    this._swipeState = null;
    this._swipeExiting = null;
    if (this._hasStateKeySources()) {
      WeatherAlertsCard._editorExpandedState.set(this._entityStateKey(), this._expandedAlerts);
    }
  }

  protected willUpdate(changed: PropertyValues): void {
    super.willUpdate(changed);
    this._now = Date.now() / 1000;
    this._alerts = this._getAlerts(true, this._now);
    this._showProvider = this._resolveShowProvider(this._alerts);
  }

  // Whether alerts carry their provider (the tag on the icon, the Source row
  // in the details). An explicit showProvider wins either way. Left unset, the
  // provider is shown once the alerts on screen come from more than one: that
  // is when it tells the reader something. A row two providers were merged
  // into ("DWD+1") counts as two.
  private _resolveShowProvider(alerts: readonly WeatherAlert[]): boolean {
    const set = this._config?.showProvider;
    if (set !== undefined) return set;
    const seen = new Set<string>();
    for (const alert of alerts) {
      seen.add(alert.provider);
      for (const other of alert.alsoFrom ?? []) seen.add(other);
      if (seen.size > 1) return true;
    }
    return false;
  }

  protected updated(changed: PropertyValues): void {
    super.updated(changed);
    // `hass` is set as a property after the element mounts, so the WS
    // connection typically becomes available here rather than in
    // connectedCallback. Subscribe lazily and re-subscribe if the
    // connection object swaps (e.g., after a reconnect).
    if ((changed.has('hass') || changed.has('_config')) && this.isConnected) {
      this._maybeSubscribeRegistry();
      this._maybeAcquireMapTilesToken();
    }
    // Every update, not only hass pushes: a miss retry (60 s cooldown) must
    // not stall on a quiet feed, and the clock's 60 s cap guarantees an
    // update to carry it.
    if (this.isConnected) {
      this._maybeFetchGeometry();
      this._maybeFetchActionDetails();
      this._maybeSignMapImages();
    }
    this._armClock();
    this._maybeObserveTimelineLane();
    this._syncHostHidden();
    // The detail pop-up is reconciled after render, never during it, so
    // render() stays side-effect free:
    //   - alert churned out of the feed (or the card dropped to preview /
    //     hid itself): nothing rendered for the id, so clear the stale id.
    //   - freshly rendered: promote it to a modal. showModal() is what buys
    //     the focus trap, Esc and ::backdrop; a plain `open` attribute would
    //     render the box non-modally with none of that.
    const dialog = this._detailPopupEl;
    if (this._detailPopupAlertId && !dialog) {
      this._closeDetailPopup();
    } else if (dialog && !dialog.open) {
      // jsdom implements <dialog> but has historically shipped without
      // showModal; degrade to a non-modal open rather than throwing in tests.
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    }
  }

  // Tell HA when the card hides itself (#527). `display: none` on the host
  // leaves the card's slot in the layout (a row gap in a sections view); the
  // `hidden` attribute plus `card-visibility-changed` is what `hui-card`
  // listens for, the signal core's entity-filter card sends, and it removes
  // the slot. render() decides (it sets the host's display), this reports it,
  // from updated() so render fires nothing. Never in the editor: `hui-card`
  // checks `hidden` before `preview`, so a card hidden there could not be
  // clicked to edit. A wrapper without `hui-card` ignores the event and the
  // card is hidden by its display alone, as before.
  private _syncHostHidden(): void {
    if (!this.isConnected) return;
    const hide = this.style.display === 'none' && !this._inEditor;
    if (hide === this.hasAttribute('hidden')) return;
    this.toggleAttribute('hidden', hide);
    this.dispatchEvent(new CustomEvent('card-visibility-changed', {
      detail: { value: !hide }, bubbles: true, composed: true,
    }));
  }

  private _maybeSubscribeRegistry(): void {
    this._registry.sync(this.hass?.connection, configuredDevices(this._config).length > 0);
  }

  // Out-of-band geometry fetch orchestration. Opt-in (showGeometry) so the
  // default config — and every non-cap provider — incurs zero network. Mirrors
  // the registry subscription's connection-swap + in-flight discipline. Runs
  // from updated(); never from render/_getAlerts/getCardSize (render purity).
  private _maybeFetchGeometry(): void {
    if (this._config?.showGeometry !== true) return;
    const conn = this.hass?.connection;
    if (!conn) return;

    // Connection swap (e.g. reconnect): the geometry store is per-connection
    // and ephemeral, so drop everything and refetch against the new socket.
    if (conn !== this._geometryConn) {
      this._geometryCache = new Map();
      this._geometryMisses.clear();
      this._geometryInFlight.clear();
      this._geometryConn = conn;
    }

    // Collect the refs of currently-filtered alerts.
    const refs = new Set<string>();
    for (const alert of this._alerts) {
      if (alert.geometryRef) refs.add(alert.geometryRef);
    }

    // Prune cache/in-flight entries whose alert is no longer present.
    for (const ref of [...this._geometryCache.keys()]) {
      if (!refs.has(ref)) this._geometryCache.delete(ref);
    }
    for (const ref of [...this._geometryInFlight]) {
      if (!refs.has(ref)) this._geometryInFlight.delete(ref);
    }
    for (const ref of [...this._geometryMisses.keys()]) {
      if (!refs.has(ref)) this._geometryMisses.delete(ref);
    }

    // Fetch each new ref once; a hit is final, a miss is retried after the
    // cooldown until the attempt cap. Many hass updates inside the cooldown
    // must produce no request at all.
    const now = Date.now();
    for (const ref of refs) {
      if (this._geometryCache.has(ref) || this._geometryInFlight.has(ref)) continue;
      const miss = this._geometryMisses.get(ref);
      if (miss && (miss.attempts >= GEOMETRY_MISS_MAX_ATTEMPTS
        || now - miss.at < GEOMETRY_MISS_COOLDOWN_MS)) continue;
      this._geometryInFlight.add(ref);
      fetchGeometry(conn, ref).then((result) => {
        // Drop the result if the connection swapped mid-flight.
        if (conn !== this._geometryConn) return;
        this._geometryInFlight.delete(ref);
        if (result === null) {
          const prior = this._geometryMisses.get(ref);
          this._geometryMisses.set(ref, { at: Date.now(), attempts: (prior?.attempts ?? 0) + 1 });
          return;
        }
        this._geometryMisses.delete(ref);
        this._geometryCache.set(ref, result);
        this.requestUpdate();
      }).catch(() => {
        // fetchGeometry never rejects, but stay defensive.
        if (conn === this._geometryConn) this._geometryInFlight.delete(ref);
      });
    }
  }

  // Alert text that sits behind an action (NINA on HA 2026.11+, #403). Asks
  // for every configured entity that needs it: the listed ones, plus every
  // entity under a configured device, unfiltered, because a slot without its
  // details is not yet something an adapter recognises. The module dedups
  // across cards and holds the retry window, so calling this on every update
  // costs a map lookup per entity. Runs from updated(), never from render.
  private _maybeFetchActionDetails(): void {
    if (!this.hass || !this._config) return;
    const ids = new Set<string>();
    for (const id of [this._config.entity, ...(this._config.entities || [])]) {
      if (id) ids.add(id);
    }
    for (const deviceId of configuredDevices(this._config)) {
      for (const entry of deviceRegistryEntries(this.hass, deviceId, this._registry.entries)) {
        ids.add(entry.entity_id);
      }
    }
    requestActionDetails(this.hass, ids);
  }

  // Map pictures served by Home Assistant need a signed address (see
  // _signedImages). Opt-in like every other geometry fetch: nothing is asked
  // without showGeometry, or for a picture on the issuer's own server. A
  // signature lasts a day and is renewed at half that, so a card left open
  // never holds a dead one; a refusal is not asked again for five minutes.
  private _maybeSignMapImages(): void {
    if (this._config?.showGeometry !== true) return;
    const conn = this.hass?.connection;
    if (!conn) return;
    const now = Date.now();
    const paths = new Set<string>();
    for (const alert of this._alerts) {
      if (alert.mapImage?.startsWith('/')) paths.add(alert.mapImage);
    }
    if ([...this._signedImages.keys()].some(path => !paths.has(path))) {
      this._signedImages = new Map([...this._signedImages].filter(([path]) => paths.has(path)));
    }
    for (const path of paths) {
      const signed = this._signedImages.get(path);
      if (signed && now - signed.at < MAP_IMAGE_RESIGN_MS) continue;
      if (this._signInFlight.has(path)) continue;
      if (now - (this._signFailures.get(path) ?? -Infinity) < MAP_IMAGE_RETRY_MS) continue;
      this._signInFlight.add(path);
      conn.sendMessagePromise<{ path?: unknown }>({ type: 'auth/sign_path', path, expires: MAP_IMAGE_SIGN_S })
        .then((result) => {
          if (typeof result?.path !== 'string') throw new Error('no signed path');
          this._signFailures.delete(path);
          this._signedImages = new Map(this._signedImages).set(path, { url: result.path, at: Date.now() });
        })
        .catch(() => { this._signFailures.set(path, Date.now()); })
        .finally(() => { this._signInFlight.delete(path); });
    }
  }

  // Basemap token lifecycle (#259). Gated on the map style with no user tile
  // override, so every other config incurs zero WS traffic. Mirrors the
  // registry subscription's connection-swap discipline. Runs from
  // connectedCallback/updated(); never from render/_getAlerts/getCardSize.
  private _wantsMapTiles(): boolean {
    return this._config?.showGeometry === true
      && this._config?.geometryStyle === 'map'
      && !this._config?.geometryTileUrl;
  }

  private _maybeAcquireMapTilesToken(): void {
    if (!this._wantsMapTiles()) {
      this._teardownMapTilesToken();
      return;
    }
    const conn = this.hass?.connection;
    if (!conn || conn === this._mapTilesConn) return;
    // New (or first) connection — drop the old token, timer and listener.
    this._teardownMapTilesToken();
    this._mapTilesConn = conn;
    // Re-arm on reconnect (`ready`) and on the refresh interval, like the
    // frontend does. Mock connections in tests may lack the event API.
    if (typeof conn.addEventListener === 'function') {
      conn.addEventListener('ready', this._onMapTilesReady);
    }
    this._mapTilesTimer = setInterval(this._onMapTilesReady, MAP_TILES_TOKEN_REFRESH_MS);
    this._refreshMapTilesToken();
  }

  private _refreshMapTilesToken(): void {
    const conn = this._mapTilesConn;
    if (!conn || this._mapTilesInFlight) return;
    this._mapTilesInFlight = true;
    fetchMapTilesToken(conn).then((token) => {
      // Drop the result if the connection swapped (or the style was turned
      // off) mid-flight.
      if (conn !== this._mapTilesConn) return;
      this._mapTilesInFlight = false;
      // A failed refresh keeps the previous token: with two tokens live
      // server-side it stays valid for a while, and the outline is a worse
      // fallback than a briefly stale basemap.
      if (token !== null && token !== this._mapTilesToken) this._mapTilesToken = token;
    }).catch(() => {
      // fetchMapTilesToken never rejects, but stay defensive.
      if (conn === this._mapTilesConn) this._mapTilesInFlight = false;
    });
  }

  private _teardownMapTilesToken(): void {
    const conn = this._mapTilesConn;
    if (conn && typeof conn.removeEventListener === 'function') {
      conn.removeEventListener('ready', this._onMapTilesReady);
    }
    if (this._mapTilesTimer !== null) {
      clearInterval(this._mapTilesTimer);
      this._mapTilesTimer = null;
    }
    this._mapTilesConn = undefined;
    this._mapTilesInFlight = false;
    if (this._mapTilesToken !== null) this._mapTilesToken = null;
  }

  // The end of the nearest outage debounce still running on a configured
  // entity. Nothing pushes state when it lapses (the integration writes once,
  // at the first failed poll), so the clock has to bring the card back.
  private _staleWakeTs(nowTs: number): number | undefined {
    if (!this.hass) return undefined;
    let wake: number | undefined;
    for (const id of [this._config?.entity, ...(this._config?.entities || [])]) {
      const since = id ? staleSinceTs(this.hass, id) : null;
      if (since === null) continue;
      const due = since + STALE_AFTER_S;
      if (due > nowTs && (wake === undefined || due < wake)) wake = due;
    }
    return wake;
  }

  // Re-aimed after every update from the alerts that update rendered. No
  // alerts and no outage debounce running, nothing time-driven on screen: no
  // timer at all.
  private _armClock(): void {
    this._teardownClock();
    if (!this.isConnected || document.hidden) return;
    const nowTs = Date.now() / 1000;
    const wakeAtTs = this._staleWakeTs(nowTs);
    if (this._alerts.length === 0 && wakeAtTs === undefined) return;
    let timeline: { spanS: number; lanePx: number } | undefined;
    if (this._isTimeline) {
      const win = computeTimelineWindow(this._alerts, this._config?.timelineHorizon, nowTs);
      timeline = { spanS: win.endTs - win.startTs, lanePx: this._timelineLanePx };
    }
    const delay = nextClockDelayMs(this._alerts, nowTs, {
      timeZone: this._locale.timeZone,
      barPx: timeline ? 0 : this._hostPx || CLOCK_UNMEASURED_PX,
      timeline,
      wakeAtTs,
    });
    this._clockTimer = setTimeout(this._onClockTick, delay);
  }

  private _teardownClock(): void {
    if (this._clockTimer === null) return;
    clearTimeout(this._clockTimer);
    this._clockTimer = null;
  }

  private _observeHost(): void {
    if (this._hostObserver || typeof ResizeObserver === 'undefined') return;
    this._hostObserver = new ResizeObserver(entries => {
      this._hostPx = Math.round(entries[entries.length - 1]?.contentRect.width ?? 0);
    });
    this._hostObserver.observe(this);
  }

  // Watch the axis lane's width so the tick count can follow it. A lane only
  // exists once the timeline has rendered, so this runs from updated(); the
  // observer is rebuilt whenever the lane element is replaced.
  private _maybeObserveTimelineLane(): void {
    const lane = this._isTimeline
      ? this.shadowRoot?.querySelector('.timeline-axis .timeline-lane') ?? null
      : null;
    if (lane === this._timelineLaneEl) return;
    this._teardownTimelineLaneObserver();
    if (!lane || typeof ResizeObserver === 'undefined') return;
    this._timelineLaneEl = lane;
    this._timelineLaneObserver = new ResizeObserver(entries => {
      const width = entries[entries.length - 1]?.contentRect.width ?? 0;
      const px = Math.round(width / 8) * 8;
      if (px !== this._timelineLanePx) this._timelineLanePx = px;
    });
    this._timelineLaneObserver.observe(lane);
  }

  private _teardownTimelineLaneObserver(): void {
    this._timelineLaneObserver?.disconnect();
    this._timelineLaneObserver = null;
    this._timelineLaneEl = null;
  }

  public setConfig(config: WeatherAlertsCardConfig): void {
    const hasEntity = !!config.entity || !!config.entities?.length;
    if (!hasEntity && !config.device && !config.devices?.length && !config.sources?.length) {
      throw new Error('You need to define an entity, device, or feed');
    }
    const { _preview, ...rest } = config;
    // If entity is missing but entities is set, default entity to entities[0]
    if (!rest.entity && rest.entities && rest.entities.length > 0) {
      rest.entity = rest.entities[0] ?? '';
    }
    this._config = rest;
    this._forcePreview = !!_preview;
    const stateKey = this._entityStateKey();
    const saved = WeatherAlertsCard._editorExpandedState.get(stateKey);
    if (saved) {
      this._expandedAlerts = saved;
    }
    this._reloadDismissalsIfScopeChanged();
  }

  // Whether the config names a stable source to key the editor's expanded-state
  // carry-over on: an entity or any device. Source-only cards have no stable
  // key (their entity set churns), matching the pre-`devices` behaviour.
  private _hasStateKeySources(): boolean {
    return !!this._config?.entity || configuredDevices(this._config).length > 0;
  }

  private get _scopeHash(): string {
    // Hash the *configured* sources (entity + device ids), not the resolved
    // entity list — device-mode alerts come and go, and the dismissal scope
    // must stay stable across that churn. Shared with the editor so both
    // agree on the storage key (see scopeHashForConfig).
    return scopeHashForConfig(this._config);
  }

  private _configuredScopeTokens(): string[] {
    return configuredScopeTokens(this._config);
  }

  private _reloadDismissalsIfScopeChanged(): void {
    const scope = this._scopeHash;
    if (scope === this._dismissalsScope) return;
    this._dismissalsScope = scope;
    this._dismissals = scope ? loadDismissals(scope) : new Map<string, DismissalRecord>();
    this._resubscribeDismissals();
  }

  private _resubscribeDismissals(): void {
    this._unsubscribeDismissals?.();
    this._unsubscribeDismissals = undefined;
    if (!this.isConnected || !this._dismissalsScope) return;
    this._unsubscribeDismissals = subscribeToDismissalChanges(
      this._dismissalsScope,
      () => {
        // Any card instance (or the editor) may have written — pick up the
        // canonical state from storage rather than trusting in-memory.
        this._dismissals = loadDismissals(this._dismissalsScope);
      },
    );
  }

  public getCardSize(): number {
    // Pass reconcile=false: this is a layout-measurement call from HA's
    // masonry engine and must not trigger localStorage writes or reactive
    // state mutations as a side effect.
    const alerts = this._getAlerts(false);
    // Timeline rows are 36px on a 50px HA size unit, plus one unit for the axis.
    if (this._isTimeline) return 1 + Math.ceil((alerts.length * 36) / 50);
    const perAlert = this._isCompact ? 1 : 3;
    // Availability signalling never adds a row: the strip is a thin band over
    // alerts, the dot is an overlay, and the zero-alert caveat rides inside the
    // empty state — all of which the max(1, …) empty-state floor already covers.
    return Math.max(1, alerts.length * perAlert);
  }

  // Sections view sizing. Width and height are Home Assistant's own defaults
  // (a full section, as tall as the content): a numbered row count would fix
  // the height of a card that grows and shrinks with its alerts. The one thing
  // set here is how narrow the layout editor may make the card. Six columns is
  // 156px in the narrowest section, where the full and compact rows still fit
  // (the narrow rules in styles.ts); the timeline spends 140px on its gutter
  // and needs nine to have a lane. Measured with scripts/probe-grid-width.mjs.
  public getGridOptions(): LovelaceGridOptions {
    return { columns: 12, rows: 'auto', min_columns: this._isTimeline ? 9 : 6 };
  }

  // The editor is a second file, loaded the first time a card is edited
  // (#394). Home Assistant awaits this. The build turns the import into a
  // runtime import of `weather-alerts-card-editor.js` beside the card.
  public static async getConfigElement(): Promise<HTMLElement> {
    try {
      await import('./weather-alerts-card-editor');
    } catch (err) {
      console.error('weather-alerts-card: the editor file did not load', err);
      return missingEditorElement();
    }
    return document.createElement('weather-alerts-card-editor');
  }

  public static getStubConfig(hass?: HomeAssistant): Record<string, unknown> {
    if (hass) {
      // Find all matching alert entities, prefer one with active alerts
      const matches = Object.keys(hass.states).filter(id =>
        ENTITY_NAME_PATTERNS.some(pattern => pattern.test(id)),
      );
      const withAlerts = matches.find(id => {
        const s = hass.states[id];
        if (!s) return false;
        // sensor: state is alert count; binary_sensor: 'on' means active
        return (s.state !== '0' && s.state !== 'off' && s.state !== 'unknown' && s.state !== 'unavailable');
      });
      if (withAlerts) return { entity: withAlerts };
      // No entity has active alerts → fall through to the fallback stub, which
      // the card picker renders as sample data (see _isPickerStub).
    }
    return { entity: STUB_FALLBACK_ENTITY };
  }

  // True only where HA has said so (see the `preview` property).
  private get _inEditor(): boolean {
    return this.preview === true || this.editMode === true;
  }

  // The card picker renders getStubConfig's fallback with no `preview` flag at
  // all. That exact config, with its entity absent, is the one case outside
  // the editor that still shows sample data, so the picker keeps a useful
  // tile without a marker key that would follow the card onto a dashboard.
  private _isPickerStub(): boolean {
    const c = this._config;
    return this.preview === undefined && this.editMode === undefined
      && c.entity === STUB_FALLBACK_ENTITY && !c.entities?.length
      && configuredDevices(c).length === 0 && !c.sources?.length
      && !this.hass?.states[STUB_FALLBACK_ENTITY];
  }

  // A configured device whose children cannot be known yet: neither the WS
  // registry copy nor `hass.entities` has arrived. An all-clear here would be
  // a guess, so render() shows an empty shell until one does.
  private _registryPending(): boolean {
    return configuredDevices(this._config).length > 0
      && this._registry.entries === null && !this.hass?.entities;
  }

  private _getAllEntities(): string[] {
    if (!this._config) return [];
    const primary = this._config.entity;
    const extras = this._config.entities || [];
    const seen = new Set<string>();
    const result: string[] = [];
    for (const id of [primary, ...extras]) {
      if (id && !seen.has(id)) {
        seen.add(id);
        result.push(id);
      }
    }
    if (this.hass) {
      // Device order is config order (`device` first, then `devices`), which is
      // what makes "first seen wins" in dedup's phase 0 a stable choice.
      for (const deviceId of configuredDevices(this._config)) {
        for (const id of resolveDeviceAlertEntities(this.hass, deviceId, this._registry.entries)) {
          if (!seen.has(id)) {
            seen.add(id);
            result.push(id);
          }
        }
      }
    }
    if (this._config.sources && this._config.sources.length > 0 && this.hass) {
      for (const id of this._resolveSourceEntities(this._config.sources)) {
        if (!seen.has(id)) {
          seen.add(id);
          result.push(id);
        }
      }
    }
    return result;
  }

  // Collect every entity whose `source` state attribute matches a configured
  // feed source (e.g. all nsw_rural_fire_service_feed geo_location incidents),
  // so per-incident providers need no hand-listed, churning entity ids. Sorted
  // for stable ordering across the live feed's add/remove churn. Guarded by
  // canHandleAny so a stray source match can't inject unparseable entities.
  private _resolveSourceEntities(sources: string[]): string[] {
    if (!this.hass) return [];
    const sourceSet = new Set(sources);
    const ids: string[] = [];
    for (const [id, state] of Object.entries(this.hass.states)) {
      const src = state.attributes?.source;
      if (typeof src === 'string' && sourceSet.has(src) && canHandleAny(state.attributes)) {
        ids.push(id);
      }
    }
    return ids.sort();
  }

  private _entityStateKey(): string {
    return [...this._configuredScopeTokens()].sort().join(',');
  }

  private _deviceHasAnyEntity(deviceId: string): boolean {
    if (!this.hass) return false;
    return deviceHasAnyEntity(this.hass, deviceId, this._registry.entries);
  }

  // Set when applyDismissals produces a changed map during render; persisted
  // out-of-band by _scheduleDismissalReconcile so render() stays free of
  // localStorage writes and reactive-state mutation.
  private _pendingDismissals: Map<string, DismissalRecord> | null = null;
  private _dismissalReconcileScheduled = false;

  private _getAlerts(reconcile = true, nowTs = Date.now() / 1000): WeatherAlert[] {
    if (!this.hass || !this._config) return [];
    const allAlerts: WeatherAlert[] = [];
    const providerPriority: AlertProvider[] = [];
    const seenProviders = new Set<AlertProvider>();
    // Providers whose ids are upstream identifiers — dedup collapses the same
    // alert seen through two of their sources (see deduplicateAlerts phase 0).
    const stableIdProviders = new Set<AlertProvider>();
    // Providers that republish another issuer's alerts: their copy loses a
    // cross-provider match to the issuer's own (deduplicateAlerts phases 2-3).
    const relayProviders = new Set<AlertProvider>();
    for (const entityId of this._getAllEntities()) {
      const entity = this.hass.states[entityId];
      if (!entity) continue;
      const attributes = actionAttributes(entityId, entity);
      const adapter = getAdapter(this._config.provider, attributes);
      if (!seenProviders.has(adapter.provider)) {
        seenProviders.add(adapter.provider);
        providerPriority.push(adapter.provider);
        if (adapter.stableIds) stableIdProviders.add(adapter.provider);
        if (adapter.relay) relayProviders.add(adapter.provider);
      }
      const parsed = adapter.parseAlerts(attributes, this.hass);
      for (const a of parsed) a.sourceEntityId = entityId;
      allAlerts.push(...parsed);
    }
    let filtered = this._filterAndSort(allAlerts, { providerPriority, stableIdProviders, relayProviders, nowTs });
    if (this._config.allowDismiss && !this._forcePreview && this._dismissals.size > 0) {
      const { visible, updatedMap } = applyDismissals(filtered, this._dismissals);
      // applyDismissals can change the map (un-dismiss on signature shift,
      // renew lastSeenAt). Defer the write/state-mutation out of the render &
      // measurement path so we never mutate reactive state during render() or
      // touch localStorage from getCardSize().
      if (reconcile && updatedMap !== this._dismissals) {
        this._scheduleDismissalReconcile(updatedMap);
      }
      filtered = visible;
    }
    return filtered;
  }

  private _scheduleDismissalReconcile(updatedMap: Map<string, DismissalRecord>): void {
    // Each render recomputes updatedMap against the unchanged this._dismissals,
    // so the latest snapshot is always the one to persist. Coalesce repeated
    // renders into a single microtask write.
    this._pendingDismissals = updatedMap;
    if (this._dismissalReconcileScheduled) return;
    this._dismissalReconcileScheduled = true;
    queueMicrotask(() => {
      this._dismissalReconcileScheduled = false;
      const next = this._pendingDismissals;
      this._pendingDismissals = null;
      if (!next || !this._dismissalsScope) return;
      this._dismissals = next;
      saveDismissals(this._dismissalsScope, next);
    });
  }

  private _onDismiss(alert: WeatherAlert): void {
    if (!this._dismissalsScope) return;
    const next = dismissAlert(this._dismissals, alert);
    this._dismissals = next;
    saveDismissals(this._dismissalsScope, next);
    if (this._config?.showDismissUndo !== false) {
      this._fireUndoToast(alert);
    }
  }

  private _onUndo(id: string): void {
    if (!this._dismissalsScope) return;
    const next = undoDismiss(this._dismissals, id);
    if (next === this._dismissals) return;
    this._dismissals = next;
    saveDismissals(this._dismissalsScope, next);
  }

  private _fireUndoToast(alert: WeatherAlert): void {
    const lang = this._lang;
    this.dispatchEvent(new CustomEvent('hass-notification', {
      detail: {
        message: t('card.dismissed_toast', lang, { event: alert.event }),
        duration: 4000,
        action: {
          text: t('card.dismissed_toast_undo', lang),
          action: () => this._onUndo(alert.id),
        },
      },
      bubbles: true,
      composed: true,
    }));
  }

  private _canDismiss(): boolean {
    return !!this._config?.allowDismiss && !this._forcePreview;
  }

  private _swipeEnabled(): boolean {
    return this._canDismiss()
      && (this._config?.dismissTrigger === 'swipe' || this._config?.dismissTrigger === 'both');
  }

  private _onSwipePointerDown(alert: WeatherAlert, e: PointerEvent): void {
    if (!this._swipeEnabled()) return;
    if (this._swipeState) return;
    // Primary button only — ignores right/middle click and pen barrel buttons.
    if (e.button !== 0) return;
    this._swipePointerId = e.pointerId;
    this._swipeStartX = e.clientX;
    this._swipeStartY = e.clientY;
    this._swipeCurrentDx = 0;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    this._swipeState = { id: alert.id, offset: 0, locked: false, cardWidth: rect.width };
  }

  private _onSwipePointerMove(alert: WeatherAlert, e: PointerEvent): void {
    if (!this._swipeState || this._swipeState.id !== alert.id) return;
    if (e.pointerId !== this._swipePointerId) return;

    const dx = e.clientX - this._swipeStartX;
    const dy = e.clientY - this._swipeStartY;

    if (!this._swipeState.locked) {
      if (Math.abs(dy) - Math.abs(dx) > 12) {
        this._swipeState = null;
        return;
      }
      if (dx >= 0) {
        this._swipeState = null;
        return;
      }
      // Capture so the gesture survives the pointer leaving the card; the
      // rAF below schedules the lock-class + offset DOM update together on
      // the next frame — no separate requestUpdate() needed here. Chromium
      // throws NotFoundError when the id is no longer an active pointer
      // (released between events, or a synthesized event), and the lock
      // must not hinge on that.
      try {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      } catch {
        // No active pointer to capture; the gesture still locks.
      }
      this._swipeState = { ...this._swipeState, locked: true };
    }

    this._swipeCurrentDx = Math.min(0, dx);

    if (this._swipeRAF !== null) return;
    this._swipeRAF = requestAnimationFrame(() => {
      this._swipeRAF = null;
      if (!this._swipeState || this._swipeState.id !== alert.id) return;
      this._swipeState = { ...this._swipeState, offset: this._swipeCurrentDx };
      this.requestUpdate();
    });
  }

  // The end of a gesture, released or cancelled: let go of the pointer and the
  // pending frame, and hand back the state the gesture ended in. Null when the
  // event is not this alert's tracked pointer.
  private _endSwipe(alert: WeatherAlert, e: PointerEvent): { offset: number; locked: boolean; cardWidth: number } | null {
    const state = this._swipeState;
    if (!state || state.id !== alert.id) return null;
    if (e.pointerId !== this._swipePointerId) return null;
    const target = e.currentTarget as HTMLElement;
    if (target.hasPointerCapture(e.pointerId)) target.releasePointerCapture(e.pointerId);
    if (this._swipeRAF !== null) {
      cancelAnimationFrame(this._swipeRAF);
      this._swipeRAF = null;
    }
    this._swipeState = null;
    this._swipePointerId = null;
    return state;
  }

  private _onSwipePointerUp(alert: WeatherAlert, e: PointerEvent): void {
    const ended = this._endSwipe(alert, e);
    if (!ended) return;
    const { offset, cardWidth, locked } = ended;
    if (locked) {
      // Suppress the synthesized click that follows a mouse drag, so the
      // header's @click=_toggleDetails doesn't fire after a swipe. Auto-clears
      // next tick in case the browser doesn't fire a click at all.
      this._swipeJustDragged = true;
      setTimeout(() => { this._swipeJustDragged = false; }, 0);
    }
    if (locked && offset <= -(cardWidth * 0.4)) {
      this._swipeExiting = alert.id;
      const delay = this._motionQuery.matches ? 0 : 200;
      this._swipeExitTimeout = window.setTimeout(() => {
        this._swipeExitTimeout = null;
        this._swipeExiting = null;
        this._onDismiss(alert);
      }, delay);
    } else {
      this.requestUpdate();
    }
  }

  private _onSwipePointerCancel(alert: WeatherAlert, e: PointerEvent): void {
    if (this._endSwipe(alert, e)) this.requestUpdate();
  }

  private _swipeCardStyle(alert: WeatherAlert, baseStyle: string): string {
    if (this._swipeExiting === alert.id) return baseStyle;
    if (this._swipeState?.id === alert.id) {
      const { offset, cardWidth } = this._swipeState;
      const opacity = Math.max(0, 1 + offset / cardWidth).toFixed(2);
      return `${baseStyle} transform: translateX(${offset}px); opacity: ${opacity};`;
    }
    return baseStyle;
  }

  private _swipeCardClass(alert: WeatherAlert): string {
    const classes: string[] = [];
    if (this._swipeEnabled()) classes.push('swipe-enabled');
    if (this._swipeExiting === alert.id) classes.push('swipe-exit');
    else if (this._swipeState?.id === alert.id && this._swipeState.locked) classes.push('swiping');
    return classes.join(' ');
  }

  private _isLabeledDismissActive(): boolean {
    return this._canDismiss()
      && this._config?.dismissTrigger !== 'swipe'
      && this._config?.dismissButtonStyle === 'labeled'
      && !this._isCompact
      && !this._isTimeline;
  }

  private _renderDismissButton(alert: WeatherAlert): TemplateResult | typeof nothing {
    if (!this._canDismiss()) return nothing;
    // The timeline attaches no swipe handlers (a drag on a time axis reads as
    // a pan), so every trigger value renders the button there rather than
    // leaving 'swipe' with no dismiss path at all.
    if (this._config?.dismissTrigger === 'swipe' && !this._isTimeline) return nothing;
    if (this._isLabeledDismissActive()) {
      return html`
        <button
          type="button"
          class="dismiss-button labeled"
          aria-label=${t('card.dismiss', this._lang)}
          title=${t('card.dismiss', this._lang)}
          @click=${(e: Event) => { e.stopPropagation(); this._onDismiss(alert); }}
        >
          <ha-icon icon="mdi:close"></ha-icon>
          <span>${t('card.dismiss', this._lang)}</span>
        </button>
      `;
    }
    return html`
      <button
        type="button"
        class="dismiss-button"
        aria-label=${t('card.dismiss', this._lang)}
        title=${t('card.dismiss', this._lang)}
        @click=${(e: Event) => { e.stopPropagation(); this._onDismiss(alert); }}
      >
        <ha-icon icon="mdi:close"></ha-icon>
      </button>
    `;
  }

  private _filterAndSort(
    alerts: WeatherAlert[],
    opts?: { skipZones?: boolean; providerPriority?: AlertProvider[]; stableIdProviders?: Set<AlertProvider>; relayProviders?: Set<AlertProvider>; nowTs?: number },
  ): WeatherAlert[] {
    if (!this._config) return alerts;
    let result = alerts;

    // Drop tests before dedup so they cannot absorb a real alert.
    if (this._config.hideTestAlerts !== false) {
      result = result.filter(a => !a.isTest);
    }

    // Radius filter runs before dedup: distance is a per-incident
    // property, and dedup's representative keeps only group[0]'s point, so a
    // merged group would otherwise be judged by one arbitrary member's
    // location. Alerts with no point always pass — an area warning either
    // covers the reference point or it doesn't, so a radius has no meaning for
    // it (#105) and dropping one would be a safety regression. A missing/invalid
    // radius or an unresolvable reference point fails open (no filtering at
    // all). The origin is the same resolved reference point the my-location
    // marker draws, so the card never filters from somewhere it isn't showing.
    const maxKm = this._config.maxDistanceKm;
    const home = resolveReferencePoint(this.hass, this._config.myLocationEntity);
    if (typeof maxKm === 'number' && Number.isFinite(maxKm) && maxKm > 0 && home) {
      result = result.filter(a => !a.point || haversineKm(a.point[0], a.point[1], home[0], home[1]) <= maxKm);
    }

    if (this._config.deduplicate !== false) {
      result = deduplicateAlerts(result, opts?.providerPriority, opts?.stableIdProviders, opts?.relayProviders);
    }

    if (!opts?.skipZones && this._config.zones && this._config.zones.length > 0) {
      const zoneSet = new Set(this._config.zones.map(z => z.toUpperCase()));
      result = result.filter(a => alertMatchesZones(a, zoneSet));
    }

    if (this._config.eventCodes && this._config.eventCodes.length > 0) {
      const codeSet = new Set(this._config.eventCodes.map(c => c.toUpperCase()));
      result = result.filter(a => a.eventCode && codeSet.has(a.eventCode.toUpperCase()));
    }

    if (this._config.excludeEventCodes && this._config.excludeEventCodes.length > 0) {
      const excludeSet = new Set(this._config.excludeEventCodes.map(c => c.toUpperCase()));
      result = result.filter(a => !a.eventCode || !excludeSet.has(a.eventCode.toUpperCase()));
    }

    if (this._config.minSeverity) {
      const severityRank = {
        extreme: 0, severe: 1, moderate: 2, minor: 3, unknown: 4,
      };
      const threshold = severityRank[this._config.minSeverity] ?? 4;
      // 'unknown' means the provider couldn't classify the alert, not that
      // it's low-priority. Never silently drop it via the severity floor —
      // suppressing an unclassified weather alert is a safety hazard. Users
      // who truly want it gone can use eventCode/zone filters instead.
      result = result.filter(a => a.severity === 'unknown' || (severityRank[a.severity] ?? 4) <= threshold);
    }

    if (this._config.hideExpired !== false) {
      const nowTs = opts?.nowTs ?? Date.now() / 1000;
      result = result.filter(a => a.endsTs === 0 || a.endsTs > nowTs);
    }

    return sortAlerts(result, this._config.sortOrder || 'default', home);
  }

  private get _locale() {
    if (!this.hass) {
      return { language: navigator.language || 'en', time_format: 'language' as const, date_format: 'language' as const, timeZone: undefined };
    }
    const timeZone = this._config?.timezone === 'browser'
      ? cachedDateTimeFormat(undefined, {}).resolvedOptions().timeZone
      : this.hass.config?.time_zone;
    return { ...this.hass.locale, timeZone };
  }

  private get _lang(): string {
    return this.hass?.locale?.language || 'en';
  }

  private get _animationsEnabled(): boolean {
    if (this._config?.animations === true) return true;
    if (this._config?.animations === false) return false;
    return !this._motionQuery.matches; // undefined → respect OS prefers-reduced-motion
  }
  // Motion classes for the card root. `editor-still` holds the timeline's
  // breathe wherever HA says the card is being edited: the edit dialog's
  // preview and every card on a dashboard in edit mode share that flag.
  //
  // The cause is HA's dialog, not the animation. Its scrim is a full-viewport
  // `dialog::backdrop { backdrop-filter: brightness(...) }`, and while it is up
  // any running animation on the page, in the preview or on a card behind the
  // dialog, makes the browser redo that filter over the whole screen every
  // frame. Measured with the edit dialog open and three pulse rings running:
  // 16 fps; filter removed, 53; animations stopped, 59. Chromium and Firefox.
  //
  // Timeline only, on purpose: it animates one span per ongoing lane, which is
  // where it was noticed. Other layouts' motion (stripes, shimmer, pulse ring)
  // pays the same cost under the dialog and is left running so the editor can
  // preview it. Any other HA dialog over a dashboard (more-info) has the same
  // scrim, and the card is not told about those.
  private get _animClass(): string {
    const off = this._animationsEnabled ? '' : 'no-animations';
    return this._isTimeline && this._inEditor ? `${off} editor-still` : off;
  }
  private get _isCompact(): boolean { return this._config?.layout === 'compact'; }
  private get _isTimeline(): boolean { return this._config?.layout === 'timeline'; }
  private get _layoutClass(): string {
    return this._isTimeline ? 'timeline' : this._isCompact ? 'compact' : '';
  }
  private get _colorTheme(): 'severity' | 'nws' | 'meteoalarm' | 'eccc' { return this._config?.colorTheme || 'severity'; }
  private get _providerColors(): boolean { return !!this._config && providerColorsEnabled(this._config); }
  private get _fontScale(): number | undefined {
    switch (this._config?.fontSize) {
      case 'small': return 0.85;
      case 'large': return 1.2;
      case 'x-large': return 1.4;
      default: return undefined;
    }
  }
  private get _scaleStyle(): string {
    const scale = this._fontScale;
    return scale !== undefined ? `--wac-scale: ${scale}` : '';
  }

  private _scaledPx(base: number): number {
    const scale = this._fontScale;
    return scale !== undefined ? Math.round(base * scale) : base;
  }

  private get _contrastMode(): ContrastMode {
    return resolveContrastMode(this._config?.enhanceContrast);
  }

  // Two axes. `providerColors` is a per-alert override: an alert carrying the
  // color its issuer published is painted in it. Everything else is painted
  // from the `colorTheme` ladder. The severity ladder is CSS (HA theme tokens
  // via the severity-* classes), so it resolves to no inline style; the other
  // ladders and the override resolve to a hex plus its contrast tags.
  private _resolveEventColor(alert: WeatherAlert, mode: ContrastMode): EventColor | undefined {
    if (this._providerColors) {
      const published = getProviderColor(alert, mode);
      if (published) return published;
    }
    switch (this._colorTheme) {
      case 'nws': return getNwsEventColor(alert.event, mode);
      case 'meteoalarm': return getMeteoAlarmColor(alert.severity, mode);
      case 'eccc': return getEcccColor(alert.severity, mode);
      default: return undefined;
    }
  }

  private _alertColorStyle(alert: WeatherAlert): string {
    const resolved = this._resolveEventColor(alert, this._contrastMode);
    if (!resolved) return '';
    const { color, rgb, textColorLight, textColorDark } = resolved;
    return `--color: ${color}; --color-rgb: ${rgb}; --color-on-light: ${textColorLight}; --color-on-dark: ${textColorDark};`;
  }

  // Per-alert boost classes — only emitted when a hex is in play (an agency
  // ladder or a published color). Two tiers driven by _contrastMode:
  // boost-{light,dark} darkens icon/label text, progress-boost-{light,dark}
  // darkens the progress-bar fill at a stricter tier. Mode 'off' emits
  // nothing. The severity ladder never gets classes: its colors are HA theme
  // tokens that the theme author has already tuned for their palette.
  private _alertBoostClasses(alert: WeatherAlert): string {
    const mode = this._contrastMode;
    if (mode === 'off') return '';
    const tags = this._resolveEventColor(alert, mode);
    if (!tags) return '';
    const classes: string[] = [];
    if (tags.boostLight) classes.push('boost-light');
    if (tags.boostDark) classes.push('boost-dark');
    if (tags.progressBoostLight) classes.push('progress-boost-light');
    if (tags.progressBoostDark) classes.push('progress-boost-dark');
    return classes.join(' ');
  }

  // Resolves the alert's current temporal phase, or null when expired (expired
  // is fixed dimmed-solid and takes no configurable decoration).
  private _decoPhase(progress: AlertProgress): DecoPhase | null {
    if (progress.isExpired) return null;
    if (progress.isActive) return progress.hasEndTime ? 'active' : 'ongoing';
    return 'preparation';
  }

  // Space-joined decoration classes for the alert-card root: the progress-bar
  // pattern (deco-*) and icon-ring border (icon-border-*), each resolved from
  // config for the alert's phase with a byte-identical default. Empty for
  // expired alerts, which carry neither.
  private _alertDecoClasses(progress: AlertProgress, timelineBar = false): string {
    const phase = this._decoPhase(progress);
    if (!phase) return '';
    const deco = this._config?.progressStyle?.[phase] ?? PROGRESS_DECO_DEFAULTS[phase];
    const icon = this._config?.iconBorderStyle?.[phase] ?? ICON_BORDER_DEFAULTS[phase];
    // The timeline bar carries a fixed pattern per phase (progressStyle does
    // not apply); only the icon-chip ring is configurable there. Keyed on the
    // render site, not the layout: the detail pop-up opened from a timeline
    // is the full view and keeps its decoration.
    if (timelineBar) return `icon-border-${icon}`;
    return `deco-${deco} icon-border-${icon}`;
  }

  // Severe/extreme alerts breathe. The ring is a real child rather than a
  // box-shadow keyframe on the card: animating box-shadow repaints the whole
  // card every frame, which pinned a kiosk tablet at 70%+ CPU (#364). The ring
  // animates opacity only, so it runs on the compositor.
  private _renderPulseRing(alert: WeatherAlert): TemplateResult | typeof nothing {
    return alert.severity === 'severe' || alert.severity === 'extreme'
      ? html`<div class="pulse-ring" aria-hidden="true"></div>`
      : nothing;
  }

  // Resolves to 'light' or 'dark' so CSS boost rules only activate on the
  // matching side. Prefers HA's authoritative darkMode; falls back to
  // prefers-color-scheme when HA hasn't reported one yet (e.g., initial
  // render before hass is attached).
  private get _themeMode(): 'light' | 'dark' {
    const hassDark = this.hass?.themes?.darkMode;
    if (typeof hassDark === 'boolean') return hassDark ? 'dark' : 'light';
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  private _normalizeText(text: string | undefined): string {
    return (text || '').replace(/\n{2,}/g, '\n\n').trim();
  }

  private _toggleDetails(alertId: string): void {
    // A click synthesized at the end of a successful pointer drag would
    // otherwise toggle the alert that was just swiped — swallow it.
    if (this._swipeJustDragged) {
      this._swipeJustDragged = false;
      return;
    }
    const next = new Map(this._expandedAlerts);
    next.set(alertId, !next.get(alertId));
    this._expandedAlerts = next;
    if (this._hasStateKeySources()) {
      WeatherAlertsCard._editorExpandedState.set(this._entityStateKey(), next);
    }
  }

  // Fire the configured tap_action for the tapped alert row. Resolves the
  // more-info/toggle default entity per-alert: the tapped alert's own source
  // sensor, falling back to the primary config entity.
  private _onCardAction(alert: WeatherAlert): void {
    // Swallow the click synthesized at the end of a swipe-dismiss drag, exactly
    // as _toggleDetails does — the action must not fire on a swipe.
    if (this._swipeJustDragged) {
      this._swipeJustDragged = false;
      return;
    }
    const cfg = this._rowAction();
    if (!cfg || cfg.action === 'none') return;
    // 'details' is card-owned: opening the pop-up needs card state and the
    // in-hand alert object, so it is intercepted here rather than added to the
    // deliberately dependency-free dispatcher (plans/per-alert-detail-popup.md, D3).
    if (cfg.action === 'details') {
      this._openDetailPopup(alert);
      return;
    }
    handleTapAction(this, this.hass, cfg, alert.sourceEntityId ?? this._config?.entity);
  }

  // The action a row tap fires. The timeline has no inline expand, so its rows
  // open the detail pop-up unless tap_action says otherwise ('none' included).
  // The full and compact layouts keep tap_action's presence as the switch.
  private static readonly TIMELINE_DEFAULT_ACTION: ActionConfig = { action: 'details' };
  private _rowAction(): ActionConfig | undefined {
    return this._config?.tap_action
      ?? (this._isTimeline ? WeatherAlertsCard.TIMELINE_DEFAULT_ACTION : undefined);
  }

  // The pop-up alternative to the inline expand: shows only the tapped alert's
  // expanded-details view. Scoped by the in-hand alert object rather than by a
  // re-query, so it is per-alert for aggregate providers (one sensor holding
  // many alerts) exactly as it is for per-alert-entity ones.
  // Reached only via _onCardAction, which has already swallowed a post-swipe click.
  private _openDetailPopup(alert: WeatherAlert): void {
    this._detailPopupAlertId = alert.id;
  }

  private _closeDetailPopup(): void {
    this._detailPopupAlertId = null;
  }

  private _onCardActionKeydown(alert: WeatherAlert, e: KeyboardEvent): void {
    if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return;
    // A key on a control inside the row (the dismiss button, a link) is that
    // control's to activate; preventDefault here would swallow its click.
    const target = e.target as Element | null;
    if (target && target !== e.currentTarget && target.closest('button, a')) return;
    e.preventDefault();
    this._onCardAction(alert);
  }

  private _sourceLinkLabel(alert: WeatherAlert): string {
    const label = PROVIDER_LABELS[alert.provider] || 'Alert';
    return t('card.open_source', this._lang, { provider: label });
  }

  // A resolved entity is "broken" when it is unavailable/unknown AND carries no
  // parseable alert. CAP per-alert sensors can report state "unknown" while
  // their attributes hold a fully valid alert (e.g. an NWS Beach Hazards
  // Statement) — those must still render, not be dropped as a broken source.
  //
  //
  // An action-backed entity is the third case (a NINA slot on HA 2026.11+,
  // #403): `on`, so a warning is live, but its text comes from an action. Until
  // that answer is in hand, and for as long as the call keeps failing, the
  // entity is a dark source. Reading it as an empty one showed "no active
  // alerts" over a live warning.
  private _isBroken(id: string, e: HassEntity): boolean {
    const attributes = actionAttributes(id, e);
    return (e.state === 'unavailable' || e.state === 'unknown' || actionDetailKey(e) !== null)
      && getAdapter(this._config?.provider, attributes).parseAlerts(attributes).length === 0;
  }

  private _friendlyName(id: string): string {
    return (this.hass?.states[id]?.attributes?.friendly_name as string | undefined) || id;
  }

  // Display name of a device from the device registry, so 'message' mode can
  // name a dark device ("show which source"). Null when the registry or the
  // device's name is unavailable — the caller then falls back to a generic
  // singular rather than a wrong entity-derived name.
  private _deviceName(deviceId: string): string | null {
    const d = this.hass?.devices?.[deviceId];
    return (d?.name_by_user || d?.name) || null;
  }

  // The configured sources that are currently dark — drives the degraded signal.
  // A "source" is either an explicitly-listed entity or a whole device:
  //   - entity/entities: each id that is itself broken (see _isBroken), named by
  //     its friendly_name.
  //   - device/devices: ONE source EACH, dark when it is registered, yields no
  //     parseable alert across ANY of its entities, and has at least one entity
  //     in an error state. Counted per device, so two devices where one has gone
  //     dark names that one and leaves the other alone. Detection reads the
  //     UNFILTERED device entities, not the canHandle-filtered alert list
  //     (_getAllEntities): an unavailable source
  //     loses its alert attributes, so the alert list can no longer see it —
  //     the exact reason a dark cap_alerts device previously showed a false
  //     all-clear. Named from the device registry (see _deviceName) so 'message'
  //     mode can show *which* source; falls back to a generic singular only when
  //     the registry has no name for it.
  //
  // Command entities are excluded from the device scan (see COMMAND_DOMAINS):
  // they carry no data, and their idle state is `unknown`. On a diagnostic
  // entity (`entity_category`), `unknown` is likewise not a fault: cap_alerts
  // 0.8 stamps its last-updated sensor on the first change to the alert set
  // and leaves it `unknown` until then, so a quiet zero-alert device read as
  // dark on every install for days. `unavailable` is the integration's failure
  // signal and still counts on any entity, so a failed poll on a zero-alert
  // device is caught through its count sensor as before.
  // An action-backed entity without its details (see _isBroken) counts as
  // errored the same way.
  private _brokenSources(): BrokenSource[] {
    if (!this.hass) return [];
    const sources: BrokenSource[] = [];

    const seen = new Set<string>();
    for (const id of [this._config?.entity, ...(this._config?.entities || [])]) {
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const e = this.hass.states[id];
      // An id HA does not know (a typo, a removed integration, one not loaded
      // yet) is a dark source, not an empty one.
      if (!e || this._isBroken(id, e)) sources.push({ name: this._friendlyName(id) });
      else if (isStale(staleSinceTs(this.hass, id), this._now)) {
        // The outage is the integration entry's, not one sensor's, so name the
        // device. HA builds a sensor's friendly_name from device + entity name,
        // which read "NWS Alerts (Zone: X) NWS Alerts Alerts not updating".
        const deviceId = this.hass.entities?.[id]?.device_id;
        const name = (deviceId && this._deviceName(deviceId)) || this._friendlyName(id);
        sources.push({ name, stale: true });
      }
    }

    const registry = this.hass.devices;
    for (const deviceId of configuredDevices(this._config)) {
      // Likewise a device the loaded registry no longer has.
      if (registry && !registry[deviceId]) {
        sources.push({ name: null });
        continue;
      }
      let hasParseable = false;
      let hasErrored = false;
      for (const entry of deviceRegistryEntries(this.hass, deviceId, this._registry.entries)) {
        const id = entry.entity_id;
        if (COMMAND_DOMAINS.has(id.split('.', 1)[0] ?? '')) continue;
        // NINA's per-field sensors go `unavailable` whenever their slot is
        // empty, so on them it means "no warning", not a fault. The slots
        // themselves go `unavailable` when the integration fails.
        if (entry.platform === 'nina' && id.startsWith('sensor.')) continue;
        const e = this.hass.states[id];
        if (!e) continue;
        const attributes = actionAttributes(id, e);
        const parses = getAdapter(this._config?.provider, attributes).parseAlerts(attributes).length > 0;
        if (parses) hasParseable = true;
        else if (e.state === 'unavailable') hasErrored = true;
        else if (actionDetailKey(e) !== null) hasErrored = true;
        else if (e.state === 'unknown' && entry.entity_category !== 'diagnostic') hasErrored = true;
      }
      if (!hasParseable && hasErrored) sources.push({ name: this._deviceName(deviceId) });
    }

    return sources;
  }

  // Human-readable availability caption: names the source when exactly one is
  // dark AND it has a resolvable name; otherwise counts them. Shared by the
  // strip, the dot, and the empty-state caveat so all three phrasings stay
  // identical.
  private _degradedLabel(sources: BrokenSource[]): string {
    const [only] = sources;
    if (only !== undefined && sources.length === 1) {
      // One dark source: name it when we can, else a generic singular — some
      // devices have no registry name, and "1 sources unavailable" from the
      // count string reads wrong.
      if (only.name && only.stale) return t('card.sources_stale_named', this._lang, { name: only.name });
      return only.name
        ? t('card.sources_unavailable_named', this._lang, { name: only.name })
        : t('card.sources_unavailable_one', this._lang);
    }
    return t('card.sources_unavailable_count', this._lang, { count: sources.length });
  }

  // 'message' form of the availability channel: an in-flow strip above real
  // alert content. Only rendered when alerts exist to anchor it (see render());
  // with no alerts the caveat moves into the empty state instead.
  private _renderDegradedStrip(sources: BrokenSource[]): TemplateResult {
    const label = this._degradedLabel(sources);
    return html`
      <div class="degraded-badge">
        <ha-icon icon="mdi:alert-outline"></ha-icon>
        <span>${label}</span>
      </div>
    `;
  }

  // 'compact' form: a corner warning badge floating over the alert(s) at zero
  // layout cost. An overlay is an annotation on a host, so — like the strip — it
  // renders only when alerts exist. Carries the same mdi:alert-outline as the
  // strip and caveat (inverted: white glyph on the amber disc) so all three
  // forms read as one family; the label rides along as title/aria.
  private _renderDegradedDot(sources: BrokenSource[]): TemplateResult {
    const label = this._degradedLabel(sources);
    return html`
      <span class="degraded-dot" role="img" title=${label} aria-label=${label}>
        <ha-icon icon="mdi:alert-outline"></ha-icon>
      </span>
    `;
  }

  protected render(): TemplateResult {
    if (!this._config) return html``;

    if (!this.hass) {
      return this._renderPreview();
    }

    const allEntityIds = this._getAllEntities();
    const resolvedEntities = allEntityIds.map(id => this.hass.states[id]).filter(Boolean);

    // Sample data is an editor tool. `_preview` (the editor's switch) is only
    // honoured where HA says this is the editor; saved into a dashboard it is
    // inert. With nothing resolved, the editor and the picker's fallback stub
    // show samples, and a dashboard shows real state: the registry still
    // loading renders an empty shell, everything else falls through to the
    // empty state, where a missing source is a broken one (_brokenSources).
    if (this._forcePreview && this._inEditor) return this._renderPreview();
    // Device mode: if any configured device is registered (even when no
    // per-alert children currently exist), zero-resolved is "no active alerts".
    const deviceLinked = configuredDevices(this._config).some(id => this._deviceHasAnyEntity(id));
    if (resolvedEntities.length === 0 && !deviceLinked) {
      if (this._inEditor || this._isPickerStub()) return this._renderPreview();
      if (this._registryPending()) {
        this.style.display = '';
        return html`<ha-card .header=${this._config.title || ''}></ha-card>`;
      }
    }

    // Availability is its own display channel, independent of the alert list.
    // unavailableBehavior governs how a dark source is surfaced, and the form
    // depends on whether there is alert content to anchor to:
    //   with alerts    → 'message': in-flow strip above them; 'compact': corner
    //                    dot floating over them at zero layout cost.
    //   without alerts → both collapse into a qualified empty state ("No active
    //                    alerts · N unavailable"). An overlay has no host and a
    //                    bare all-clear would be a false assertion, so the
    //                    caveat lives in the empty state itself.
    //   'hide'         → no availability signal in any case.
    // Signalling keeps the card visible even under hideNoAlerts, so a dark
    // source is never silently masked by the empty-state hide.
    const brokenSources = this._brokenSources();
    const behavior = this._config.unavailableBehavior || 'message';
    const signalAvailability = brokenSources.length > 0 && behavior !== 'hide';

    const alerts = this._alerts;
    const hasAlerts = alerts.length > 0;

    // Fully hide the card only when there is genuinely nothing to show and the
    // user opted into it: no alerts, hideNoAlerts set, and no availability
    // signal to surface. Any signal keeps the card on screen.
    if (!hasAlerts && this._config.hideNoAlerts && !signalAvailability) {
      this.style.display = 'none';
      return html``;
    }
    this.style.display = '';

    const animClass = this._animClass;
    const layoutClass = this._layoutClass;
    const fillClass = this._config.progressFill === 'background' ? 'fill-mode-background' : '';

    // The strip and dot are anchored forms — they only render over real alerts.
    const strip = signalAvailability && hasAlerts && behavior === 'message';
    const dot = signalAvailability && hasAlerts && behavior === 'compact';
    // The first row touches the frame's top edge only with nothing above it.
    const flushClass = !this._config.title && !strip ? 'flush-top' : '';

    return html`
      <ha-card .header=${this._config.title || ''} class="${animClass} ${layoutClass} ${fillClass} ${flushClass}" data-theme-mode=${this._themeMode} style=${this._scaleStyle}>
        ${dot ? this._renderDegradedDot(brokenSources) : nothing}
        ${strip ? this._renderDegradedStrip(brokenSources) : nothing}
        ${hasAlerts
        ? this._renderAlertList(alerts)
        : this._renderNoAlerts(signalAvailability ? brokenSources : [])}
      </ha-card>
      ${this._renderDetailPopup(alerts)}
    `;
  }

  // Card-owned per-alert detail pop-up (tap_action: { action: details }) — the
  // modal alternative to the inline expand. The body re-renders the same
  // expanded content the inline expand shows, so showDetails / showMetadata /
  // showGeometry / expandDetails all still govern it.
  //
  // Scoping is by the in-hand alert object, never a re-query, which is what
  // makes it per-alert for aggregate providers (one sensor holding many alerts)
  // exactly as it is for per-alert-entity ones.
  //
  // Deliberately a NATIVE <dialog>, not <ha-dialog>. ha-dialog's API changed
  // incompatibly in HA 2026.02 (mwc `heading` + slot="heading" → WebAwesome
  // `header-title` / headerTitle / headerNavigationIcon slots), and the card
  // supports HA versions on both sides of that line — one template cannot serve
  // both, and an unassigned slot renders nothing at all rather than failing
  // loudly. showModal() gives focus trap, Esc, ::backdrop and aria-modal from
  // the platform, so nothing here is hand-rolled a11y and nothing tracks HA's
  // component churn. (plans/per-alert-detail-popup.md R2, fallback D4(b).)
  private _renderDetailPopup(alerts: WeatherAlert[]): TemplateResult | typeof nothing {
    if (!this._detailPopupAlertId) return nothing;
    // Re-resolved every render: a live feed can drop the open alert, in which
    // case nothing renders and updated() clears the stale id.
    const alert = alerts.find(a => a.id === this._detailPopupAlertId);
    if (!alert) return nothing;

    const progress = computeAlertProgress(alert, this._now);
    const isOngoing = progress.isActive && !progress.hasEndTime;
    // The inner row re-uses .alert-card only for its token block (--color,
    // --wac-fg, --wac-progress-fg); styles.ts strips the row chrome. Mirrors
    // _renderFullAlert's class/style computation minus the row-only concerns
    // (swipe, tappable) and progressFill:background — the whole-row wash is a
    // row treatment, so the dialog always shows the ordinary progress track.
    const rowClasses = [
      'alert-card',
      `severity-${alert.severity}`,
      progress.phaseText.toLowerCase(),
      isOngoing ? 'ongoing' : '',
      this._alertDecoClasses(progress),
      this._alertBoostClasses(alert),
    ].filter(Boolean).join(' ');
    const rowStyle = `${this._alertColorStyle(alert)} --progress: ${isOngoing ? 0 : progress.progressPct}%;`;

    return html`
      <dialog
        class="detail-dialog"
        aria-label=${alert.event}
        @close=${() => this._closeDetailPopup()}
        @click=${this._onDetailPopupClick}
      >
        <div
          class="detail-dialog-body ${this._animationsEnabled ? '' : 'no-animations'}"
          data-theme-mode=${this._themeMode}
          style=${this._scaleStyle}
        >
          <div class=${rowClasses} style=${rowStyle}>
            ${this._renderAlertBody(alert, progress, { expanded: true, inPopup: true })}
          </div>
        </div>
      </dialog>
    `;
  }

  // A click whose target is the <dialog> itself landed on the ::backdrop —
  // the content sits in child elements, so it can only be the scrim.
  private _onDetailPopupClick(e: Event): void {
    if (e.target === e.currentTarget) this._dismissDetailPopup(e.currentTarget as HTMLDialogElement);
  }

  // close() fires the dialog's `close` event, so Esc, the scrim and the close
  // button all converge on the same single state-clearing path. jsdom ships
  // <dialog> without close()/showModal(), so degrade to clearing state
  // directly there rather than throwing.
  private _dismissDetailPopup(dialog?: HTMLDialogElement | null): void {
    const el = dialog ?? this._detailPopupEl;
    if (el && typeof el.close === 'function') el.close();
    else this._closeDetailPopup();
  }

  private _renderDetailPopupClose(): TemplateResult {
    const label = t('card.close', this._lang);
    return html`
      <button
        type="button"
        class="detail-dialog-close"
        aria-label=${label}
        title=${label}
        @click=${() => this._dismissDetailPopup()}
      >
        <ha-icon icon="mdi:close"></ha-icon>
      </button>
    `;
  }

  private get _detailPopupEl(): HTMLDialogElement | null {
    return this.shadowRoot?.querySelector<HTMLDialogElement>('dialog.detail-dialog') ?? null;
  }

  private _renderPreview(): TemplateResult {
    const alerts = this._filterAndSort(getPreviewAlerts(), { skipZones: true, nowTs: this._now });
    const animClass = this._animClass;
    const layoutClass = this._layoutClass;
    const fillClass = this._config?.progressFill === 'background' ? 'fill-mode-background' : '';

    return html`
      <ha-card .header=${this._config.title || ''} class="${animClass} ${layoutClass} ${fillClass}" data-theme-mode=${this._themeMode} style=${this._scaleStyle}>
        <div class="preview-label">${t('card.preview', this._lang)}</div>
        ${this._renderAlertList(alerts)}
      </ha-card>
    `;
  }

  // The empty state. When sources is non-empty a source is dark, so the
  // all-clear is qualified by an availability caveat rather than asserted alone
  // — the zero-alert form of the availability channel (no strip, no dot).
  private _renderNoAlerts(sources: BrokenSource[] = []): TemplateResult {
    return html`
      <div class="no-alerts">
        <ha-icon icon="mdi:weather-sunny"></ha-icon><br>
        ${t('card.no_alerts', this._lang)}
        ${sources.length > 0
        ? html`<div class="no-alerts-caveat">
            <ha-icon icon="mdi:alert-outline"></ha-icon>${this._degradedLabel(sources)}
          </div>`
        : nothing}
      </div>
    `;
  }

  // The alert list in the configured layout: the timeline is one block (axis
  // + rows) rather than a row per alert, so both render() and the preview
  // route through here.
  private _renderAlertList(alerts: WeatherAlert[]): TemplateResult | TemplateResult[] {
    return this._isTimeline
      ? this._renderTimeline(alerts)
      : alerts.map(alert => this._renderAlert(alert));
  }

  // layout: 'timeline' — every alert as a bar on one shared axis, one lane
  // each, a gutter (icon chip + event name) on the left. The now marker, not a
  // per-bar fill, carries progress: each lane draws its own segment at
  // --wac-tl-now (set once here) and the segments join across the row gap, so
  // no cross-row geometry is computed. Window and tick math is pure (utils.ts)
  // and takes the clock once per render.
  private _renderTimeline(alerts: WeatherAlert[]): TemplateResult {
    const nowTs = this._now;
    const win = computeTimelineWindow(alerts, this._config?.timelineHorizon, nowTs);
    const locale = this._locale;
    // One label's share of the lane, as a percentage: measured when the lane
    // has reported, a phone-width guess before that.
    const lanePx = this._timelineLanePx;
    const labelPct = lanePx > 0 ? (TIMELINE_LABEL_PX / lanePx) * 100 : TIMELINE_UNMEASURED_PCT;
    // A tick sitting under the now head is dropped outright: the head is the
    // mark there, and a second mark beside it reads as a stray.
    const ticks = computeTimelineTicks(win, locale.timeZone, Math.floor(100 / labelPct))
      .filter(tick => Math.abs(tick.pct - win.nowPct) >= labelPct / 2);
    const marks = labelTimelineTicks(ticks, win.nowPct, labelPct, TIMELINE_EDGE_PCT);
    const nowText = formatTimelineNow(nowTs, locale);
    const dayLines = win.endTs - win.startTs >= TIMELINE_DAY_LINES_S
      ? ticks.filter(tick => tick.dayBoundary).map(tick => tick.pct)
      : [];
    const dismissable = this._canDismiss();
    const headed = !!this._config?.title;
    return html`
      <div class="timeline-body ${dismissable ? 'dismissable' : ''} ${headed ? 'headed' : ''}" style="--wac-tl-now: ${win.nowPct.toFixed(3)}%; --wac-tl-now-f: ${(win.nowPct / 100).toFixed(5)}">
        <div class="timeline-axis">
          <div class="timeline-gutter" aria-hidden="true"></div>
          <div class="timeline-lane">
            ${marks.map(({ tick, edge, quiet }) => html`
              <span class="timeline-tick ${tick.dayBoundary ? 'day' : ''} ${edge ? 'edge' : ''} ${quiet ? 'quiet' : ''} ${tick.minor ? 'minor' : ''}" style="left: ${tick.pct.toFixed(3)}%" aria-hidden="true">${quiet ? nothing : formatTimelineTick(tick, locale)}</span>
            `)}
            <span class="timeline-now-head" role="img" aria-label="${t('progress.now', this._lang)} ${nowText}"></span>
            <span class="timeline-now-label" aria-hidden="true">${nowText}</span>
          </div>
          ${dismissable ? html`<span class="timeline-dismiss-spacer" aria-hidden="true"></span>` : nothing}
        </div>
        ${alerts.map(alert => this._renderTimelineRow(alert, win, dayLines))}
      </div>
    `;
  }

  private _renderTimelineRow(alert: WeatherAlert, win: TimelineWindow, dayLines: number[]): TemplateResult {
    const lang = this._lang;
    const progress = computeAlertProgress(alert, this._now);
    const bar = timelineBarGeometry(progress, win);
    const isOngoing = progress.isActive && !progress.hasEndTime;
    const action = this._rowAction();
    const actionable = !!action && action.action !== 'none';
    // The row re-uses .alert-card for its token block only (--color, --wac-fg,
    // boost and phase classes); styles.ts strips the row chrome under .timeline,
    // as the detail dialog does.
    const rowClasses = [
      'alert-card',
      'timeline-row',
      `severity-${alert.severity}`,
      progress.phaseText.toLowerCase(),
      isOngoing ? 'ongoing' : '',
      this._alertDecoClasses(progress, true),
      this._alertBoostClasses(alert),
      actionable ? 'tappable' : '',
    ].filter(Boolean).join(' ');
    const barClasses = [
      'timeline-bar',
      bar.clipStart ? 'clip-start' : '',
      bar.clipEnd ? 'clip-end' : '',
      bar.openEnd ? 'open-end' : '',
      bar.offAxis ? `off-axis off-${bar.offAxis}` : '',
    ].filter(Boolean).join(' ');
    const barStyle = `left: ${bar.startPct.toFixed(3)}%; width: ${(bar.endPct - bar.startPct).toFixed(3)}%;`
      + (bar.fadeFromPct !== null ? ` --wac-tl-fade-from: ${bar.fadeFromPct.toFixed(3)}%;` : '');
    const range = `${formatProgressTimestamp(progress.onsetTs, this._locale, lang, this._now)} – ${progress.hasEndTime ? formatProgressTimestamp(progress.endsTs, this._locale, lang, this._now) : t('progress.ongoing', lang)}`;
    // The one-phrase time state sits under the name, so a touch user reads
    // "for 3h" without a hover or a tap. The same phrase names the row for
    // assistive tech; an inert row (tap_action: none) carries no role, and an
    // aria-label on a plain div is prohibited, so there the visible text is
    // the name.
    const timeLabel = this._phaseTimeLabel(progress);
    return html`
      <div
        class=${rowClasses}
        style=${this._alertColorStyle(alert)}
        role=${actionable ? 'button' : nothing}
        tabindex=${actionable ? '0' : nothing}
        aria-label=${actionable ? `${alert.event}: ${timeLabel}` : nothing}
        @click=${actionable ? () => this._onCardAction(alert) : nothing}
        @keydown=${actionable ? (e: KeyboardEvent) => this._onCardActionKeydown(alert, e) : nothing}
      >
        <div class="timeline-gutter" title=${alert.event}>
          <div class="icon-box">
            ${this._renderPulseRing(alert)}
            <ha-icon icon=${alert.providerIcon ?? getWeatherIcon(alert.iconHint || alert.event)}></ha-icon>
            ${this._renderProviderTag(alert)}
          </div>
          <div class="timeline-gutter-text">
            <span class="alert-title">${alert.event}</span>
            <span class="timeline-time">${timeLabel}</span>
          </div>
        </div>
        <div class="timeline-lane" aria-hidden="true">
          ${dayLines.map(pct => html`<span class="timeline-day-line" style="left: ${pct.toFixed(3)}%"></span>`)}
          <div class="timeline-span">
            <div class="timeline-span-lane">
              <div class=${barClasses} style=${barStyle} title=${range}></div>
              ${bar.clipStart ? html`<span class="timeline-clip start" title=${t('timeline.clipped_start', lang)}></span>` : nothing}
              ${bar.clipEnd ? html`<span class="timeline-clip end" title=${t('timeline.clipped_end', lang)}></span>` : nothing}
            </div>
          </div>
        </div>
        ${this._renderDismissButton(alert)}
      </div>
    `;
  }

  // The one-phrase temporal state the compact row and the timeline row share:
  // "for 3h" / "in 45m" / "ongoing" / "expired 2h ago".
  private _phaseTimeLabel(progress: AlertProgress): string {
    const lang = this._lang;
    if (progress.isExpired) return t('progress.compact_expired', lang, { time: formatDuration(progress.endsTs, progress.nowTs) });
    if (progress.isActive && !progress.hasEndTime) return t('progress.compact_ongoing', lang);
    if (progress.isActive) return t('progress.compact_active', lang, { time: formatDuration(progress.endsTs, progress.nowTs) });
    return t('progress.compact_prep', lang, { time: formatDuration(progress.onsetTs, progress.nowTs) });
  }

  private _renderAlert(alert: WeatherAlert): TemplateResult {
    const className = `severity-${alert.severity}`;
    const progress = computeAlertProgress(alert, this._now);
    const phaseClass = progress.phaseText.toLowerCase();
    const expanded = this._expandedAlerts.get(alert.id) || false;

    if (this._isCompact) {
      return this._renderCompactAlert(alert, className, phaseClass, progress, expanded);
    }

    return this._renderFullAlert(alert, className, phaseClass, progress, expanded);
  }

  private _renderCompactAlert(
    alert: WeatherAlert, className: string, phaseClass: string,
    progress: AlertProgress, expanded: boolean,
  ): TemplateResult {
    const isOngoing = progress.isActive && !progress.hasEndTime;
    const compactTimeLabel = this._phaseTimeLabel(progress);
    const ongoingClass = isOngoing ? 'ongoing' : '';
    const boostClasses = this._alertBoostClasses(alert);
    const decoClasses = this._alertDecoClasses(progress);
    const progressStyle = isOngoing ? '' : `--progress: ${progress.progressPct}%;`;
    const swipeClass = this._swipeCardClass(alert);
    const tapAction = hasTapAction(this._config);
    const actionable = tapAction && this._config.tap_action!.action !== 'none';
    const cardStyle = this._swipeCardStyle(alert, `${this._alertColorStyle(alert)} ${progressStyle}`);
    return html`
      <div
        class="alert-card ${className} ${phaseClass} ${ongoingClass} ${decoClasses} ${boostClasses} ${swipeClass} ${actionable ? 'tappable' : ''}"
        style=${cardStyle}
        role=${actionable ? 'button' : nothing}
        tabindex=${actionable ? '0' : nothing}
        @pointerdown=${(e: PointerEvent) => this._onSwipePointerDown(alert, e)}
        @pointermove=${(e: PointerEvent) => this._onSwipePointerMove(alert, e)}
        @pointerup=${(e: PointerEvent) => this._onSwipePointerUp(alert, e)}
        @pointercancel=${(e: PointerEvent) => this._onSwipePointerCancel(alert, e)}
        @click=${actionable ? () => this._onCardAction(alert) : nothing}
        @keydown=${actionable ? (e: KeyboardEvent) => this._onCardActionKeydown(alert, e) : nothing}
      >
        ${this._renderPulseRing(alert)}
        <div
          class="alert-header-row compact-row"
          @click=${tapAction ? nothing : () => this._toggleDetails(alert.id)}
        >
          <div class="icon-box">
            <ha-icon icon=${alert.providerIcon ?? getWeatherIcon(alert.iconHint || alert.event)}></ha-icon>
            ${this._renderProviderTag(alert)}
          </div>
          <span class="alert-title">${alert.event}</span>
          <span class="compact-time">${compactTimeLabel}</span>
          ${tapAction ? nothing : html`
          <ha-icon
            icon="mdi:chevron-down"
            class="compact-chevron ${expanded ? 'expanded' : ''}"
          ></ha-icon>
          `}
          ${this._renderDismissButton(alert)}
        </div>
        ${expanded ? this._renderExpandedContent(alert, progress) : nothing}
      </div>
    `;
  }

  private _renderExpandedContent(alert: WeatherAlert, progress: AlertProgress): TemplateResult {
    return html`
      <div class="alert-expanded">
        ${this._renderHeadline(alert)}
        ${alert.areaDesc ? html`
          <div class="area-desc" title=${alert.areaDesc}>
            <ha-icon icon="mdi:map-marker"></ha-icon>
            <span class="area-desc-text">${alert.areaDesc}</span>
          </div>
        ` : nothing}
        <div class="badges-row" style="padding: 0 12px 8px;">
          ${this._renderBadgesRow(alert, progress)}
        </div>

        ${this._renderProgressSection(alert, progress)}

        ${this._config?.showDetails !== false ? (this._config?.expandDetails ? html`
        ${this._renderDetailsContent(alert, progress)}
        ` : html`
        <div class="alert-details-section">
          <div
            class="details-summary"
            @click=${() => this._toggleDetails(alert.id + '_details')}
          >
            <span>${t('card.read_details', this._lang)}</span>
            <ha-icon
              icon="mdi:chevron-down"
              class="chevron ${this._expandedAlerts.get(alert.id + '_details') ? 'expanded' : ''}"
            ></ha-icon>
          </div>
          ${this._expandedAlerts.get(alert.id + '_details')
          ? this._renderDetailsContent(alert, progress)
          : nothing}
        </div>
        `) : nothing}
      </div>
    `;
  }

  private _renderFullAlert(
    alert: WeatherAlert, className: string, phaseClass: string,
    progress: AlertProgress, expanded: boolean,
  ): TemplateResult {
    const boostClasses = this._alertBoostClasses(alert);
    const decoClasses = this._alertDecoClasses(progress);
    const swipeClass = this._swipeCardClass(alert);
    const tapAction = hasTapAction(this._config);
    const actionable = tapAction && this._config.tap_action!.action !== 'none';
    // --progress positions the whole-row wash (progressFill:background); ongoing
    // (active, no end time) fills full-width, so pin it to 0% (left:0). Inert in
    // track mode. Mirrors the compact renderer.
    const isOngoing = progress.isActive && !progress.hasEndTime;
    const progressStyle = isOngoing ? '--progress: 0%;' : `--progress: ${progress.progressPct}%;`;
    const cardStyle = this._swipeCardStyle(alert, `${this._alertColorStyle(alert)} ${progressStyle}`);
    return html`
      <div
        class="alert-card ${className} ${phaseClass} ${decoClasses} ${boostClasses} ${swipeClass} ${actionable ? 'tappable' : ''}"
        style=${cardStyle}
        role=${actionable ? 'button' : nothing}
        tabindex=${actionable ? '0' : nothing}
        @pointerdown=${(e: PointerEvent) => this._onSwipePointerDown(alert, e)}
        @pointermove=${(e: PointerEvent) => this._onSwipePointerMove(alert, e)}
        @pointerup=${(e: PointerEvent) => this._onSwipePointerUp(alert, e)}
        @pointercancel=${(e: PointerEvent) => this._onSwipePointerCancel(alert, e)}
        @click=${actionable ? () => this._onCardAction(alert) : nothing}
        @keydown=${actionable ? (e: KeyboardEvent) => this._onCardActionKeydown(alert, e) : nothing}
      >
        ${this._renderPulseRing(alert)}
        ${this._renderAlertBody(alert, progress, { expanded, inPopup: false })}
      </div>
    `;
  }

  // The full alert body — header row (icon, provider hint, title, headline,
  // area, badges), progress section, details. Shared verbatim by the
  // default-layout row and the detail pop-up so the two cannot drift; the row
  // wrapper (swipe/tap/severity classes) stays with each caller.
  private _renderAlertBody(
    alert: WeatherAlert, progress: AlertProgress,
    opts: { expanded: boolean; inPopup: boolean },
  ): TemplateResult {
    const tapAction = hasTapAction(this._config);
    const showDetails = this._config?.showDetails !== false;
    return html`
      <div class="alert-header-row">
        <div class="icon-box">
          <ha-icon icon=${alert.providerIcon ?? getWeatherIcon(alert.iconHint || alert.event)}></ha-icon>
          ${this._renderProviderTag(alert)}
        </div>
        <div class="info-box">
          <div class="title-row">
            <span class="alert-title">${alert.event}</span>
          </div>
          ${this._renderHeadline(alert)}
          ${alert.areaDesc ? html`
            <div class="area-desc" title=${alert.areaDesc}>
              <ha-icon icon="mdi:map-marker"></ha-icon>
              <span class="area-desc-text">${alert.areaDesc}</span>
            </div>
          ` : nothing}
          <div class="badges-row">
            ${this._renderBadgesRow(alert, progress)}
          </div>
        </div>
        ${opts.inPopup ? this._renderDetailPopupClose() : this._renderDismissButton(alert)}
      </div>

      ${this._renderProgressSection(alert, progress)}

      ${opts.inPopup
        // The pop-up *is* the details view, so it never gates its own content
        // behind a second toggle: showDetails still suppresses the panel, but
        // expandDetails governs the row only. Opening a detail pop-up and
        // having to click "Read Details" inside it was the rough edge here.
        ? (showDetails ? this._renderDetailsContent(alert, progress) : nothing)
        : (tapAction
          ? (showDetails && this._config?.expandDetails
            ? this._renderDetailsContent(alert, progress)
            : nothing)
          : (showDetails ? (this._config?.expandDetails ? html`
      ${this._renderDetailsContent(alert, progress)}
      ` : html`
      <div class="alert-details-section">
        <div
          class="details-summary"
          @click=${() => this._toggleDetails(alert.id)}
        >
          <span>${t('card.read_details', this._lang)}</span>
          <ha-icon
            icon="mdi:chevron-down"
            class="chevron ${opts.expanded ? 'expanded' : ''}"
          ></ha-icon>
        </div>
        ${opts.expanded ? this._renderDetailsContent(alert, progress) : nothing}
      </div>
      `) : nothing))}
    `;
  }

  /** The source, as a tag on the icon (#423). Beside the title it cost the
   *  title its width: "DWD + NINA" left a compact row "Tornado of..." and a
   *  timeline row two letters. On the icon it costs nothing, in any layout. */
  private _renderProviderTag(alert: WeatherAlert): TemplateResult | typeof nothing {
    if (!this._showProvider) return nothing;
    // The kept provider first, then every provider whose copy of this alert
    // dedup dropped.
    const codes = [alert.provider, ...(alert.alsoFrom ?? [])]
      .map(p => PROVIDER_SHORT[p] || p.toUpperCase());
    const full = codes.join(' + ');
    // A tag has room for one name, so the others are counted: "DWD+1". The
    // full list is the tooltip, and the expanded details spell it out
    // (_renderSourceRow).
    const text = codes.length > 1 ? `${codes[0]}+${codes.length - 1}` : codes[0];
    return html`<span class="provider-tag" title=${full} aria-label=${full}>${text}</span>`;
  }

  private _renderHeadline(alert: WeatherAlert): TemplateResult | typeof nothing {
    const smart = this._config?.deduplicateHeadlines !== false;
    const text = getDisplayHeadline(alert, smart);
    if (!text) return nothing;
    return html`
      <div class="alert-headline" title=${alert.headline}>
        ${text}
      </div>
    `;
  }

  private _renderBadgesRow(alert: WeatherAlert, _progress: AlertProgress): TemplateResult {
    const severityText = alert.severityBadgeLabel
      ?? t('badge.severity_' + alert.severity, this._lang);
    const certText = alert.certainty
      ? t('badge.certainty_' + alert.certainty.toLowerCase(), this._lang)
      : '';
    return html`
      <span class="badge severity-badge${alert.severityInferred ? ' badge-inferred' : ''}">${severityText}</span>
      ${alert.certainty ? html`
        <span class="badge certainty-badge${alert.certaintyInferred ? ' badge-inferred' : ''}">
          <ha-icon
            icon=${getCertaintyIcon(alert.certainty)}
            style="--mdc-icon-size: ${this._scaledPx(14)}px; width: ${this._scaledPx(14)}px; height: ${this._scaledPx(14)}px;"
          ></ha-icon>
          ${certText}
        </span>
      ` : nothing}
      ${alert.phase ? html`
        <span class="badge phase-badge">${alert.phase}</span>
      ` : nothing}
      ${alert.eventCode && alert.eventCode.trim().toLowerCase() !== alert.event.trim().toLowerCase() ? html`
        <span class="badge event-code-badge">${alert.eventCode}</span>
      ` : nothing}
      ${alert.mergedCount && alert.mergedCount > 1
        ? html`<span class="badge zones-badge">${t(
          'card.zones_count', this._lang, { count: alert.mergedCount },
        )}</span>`
        : nothing}
    `;
  }

  private _renderTextBlock(label: string, text: string): TemplateResult | typeof nothing {
    if (!text) return nothing;
    return html`
      <div class="text-block">
        <div class="text-label">${label}</div>
        <div class="text-body">${unsafeHTML(sanitizeAlertHtml(text))}</div>
      </div>
    `;
  }

  // Distance from the card's reference point to a point-incident alert, for
  // the detail grid. Reads `WeatherAlert.point` only (no provider branch,
  // #205), so any source that publishes a point gets the row. Area warnings
  // have no point and get no row at all — never an "unknown" placeholder.
  // Shown whether or not `maxDistanceKm` is configured; the same reference
  // resolution as the filter (HA home, or myLocationEntity), so an unset
  // location means no row rather than a bad number.
  private _distanceFromHomeKm(alert: WeatherAlert): number | undefined {
    if (!alert.point) return undefined;
    const home = resolveReferencePoint(this.hass, this._config?.myLocationEntity);
    if (!home) return undefined;
    return haversineKm(alert.point[0], alert.point[1], home[0], home[1]);
  }

  private _renderDetailsContent(alert: WeatherAlert, progress: AlertProgress): TemplateResult {
    const reformat = this._config?.reformatText !== false;
    // Adapters build their own links, so the guard sits at the one place a
    // URL becomes an href rather than in each adapter.
    const sourceHref = httpUrl(alert.url);
    let desc = this._normalizeText(alert.description);
    let instr = this._normalizeText(alert.instruction);
    if (reformat) {
      desc = reflowAlertText(desc);
      instr = reflowAlertText(instr);
    }

    const lang = this._lang;
    const distanceKm = this._distanceFromHomeKm(alert);

    return html`
      <div class="details-content" @click=${(e: Event) => e.stopPropagation()}>
        ${this._config?.showMetadata !== false ? html`
        <div class="meta-grid">
          ${progress.sentTs > 100 ? html`
          <div class="meta-item">
            <span class="meta-label">${t('detail.issued', lang)}</span>
            <span class="meta-value">${formatLocalTimestamp(progress.sentTs, this._locale, lang)}</span>
          </div>
          ` : nothing}
          <div class="meta-item">
            <span class="meta-label">${t('detail.onset', lang)}</span>
            <span class="meta-value">${formatLocalTimestamp(progress.onsetTs, this._locale, lang)}</span>
            <span class="meta-relative">${formatRelativeTime(progress.onsetTs, progress.nowTs, lang)}</span>
          </div>
          <div class="meta-item">
            <span class="meta-label">${progress.isExpired ? t('progress.expired_label', lang) : t(alert.endsAtHazardEnd ? 'progress.end' : 'detail.expires', lang)}</span>
            ${progress.hasEndTime
          ? html`<span class="meta-value">${formatLocalTimestamp(progress.endsTs, this._locale, lang)}</span>
            <span class="meta-relative">${formatRelativeTime(progress.endsTs, progress.nowTs, lang)}</span>`
          : html`<span class="meta-value">${progress.isActive ? t('progress.ongoing', lang) : t('progress.tbd', lang)}</span>`}
          </div>
          ${distanceKm !== undefined ? html`
            <div class="meta-item">
              <span class="meta-label">${t('detail.distance', lang)}</span>
              <span class="meta-value">${formatDistance(distanceKm, toLengthUnit(this.hass?.config?.unit_system?.length), lang)}</span>
            </div>
          ` : nothing}
          ${alert.areaDesc ? this._renderAreaRow(alert, lang) : nothing}
          ${this._renderSourceRow(alert, lang)}
        </div>
        ` : nothing}

        ${this._config?.showGeometry === true ? this._renderGeometry(alert) : nothing}

        ${this._config?.showDescription !== false ? this._renderTextBlock(t('detail.description', lang), desc) : nothing}
        ${this._config?.showInstructions !== false ? this._renderTextBlock(t('detail.instructions', lang), instr) : nothing}

        ${sourceHref && this._config?.showSourceLink !== false ? html`
          <div class="footer-link">
            <a href=${sourceHref} target="_blank" rel="noopener noreferrer">
              ${this._sourceLinkLabel(alert)}
              <ha-icon icon="mdi:open-in-new" style="width:${this._scaledPx(14)}px;"></ha-icon>
            </a>
          </div>
        ` : nothing}
      </div>
    `;
  }

  // The tag on the icon is a short code and counts a merged alert's other
  // providers ("DWD+1"); its tooltip names them, but a wall tablet has no
  // hover. The details spell every source out by its full name.
  private _renderSourceRow(alert: WeatherAlert, lang: string): TemplateResult | typeof nothing {
    if (!this._showProvider) return nothing;
    const names = [alert.provider, ...(alert.alsoFrom ?? [])]
      .map(p => PROVIDER_LABELS[p] || p.toUpperCase());
    return html`
      <div class="meta-item source-row" style="grid-column: 1 / -1;">
        <span class="meta-label">${t('detail.source', lang)}</span>
        <span class="meta-value">${names.join(' + ')}</span>
      </div>
    `;
  }

  // Full-width AREA row. A list of more than AREA_LIST_MAX names collapses to
  // its first name plus an "and N more areas" toggle (#322): ECCC Prairie
  // watches name 100+ municipalities, and printed in full they pushed the
  // mini-map and the description thousands of pixels down. Expansion state
  // rides in _expandedAlerts under an `_area` suffix, like `_details`, so it
  // survives editor re-renders and works inside the detail pop-up.
  private _renderAreaRow(alert: WeatherAlert, lang: string): TemplateResult {
    const summary = summarizeAreaDesc(alert.areaDesc);
    const key = alert.id + '_area';
    const expanded = summary.more > 0 && (this._expandedAlerts.get(key) || false);
    return html`
      <div class="meta-item" style="grid-column: 1 / -1;">
        <span class="meta-label">${t('detail.area', lang)}</span>
        <span class="meta-value">${expanded ? alert.areaDesc : summary.first}</span>
        ${summary.more > 0 ? html`
          <button
            type="button"
            class="area-toggle"
            aria-expanded=${expanded ? 'true' : 'false'}
            @click=${() => this._toggleDetails(key)}
          >${expanded
            ? t('detail.area_fewer', lang)
            : t('detail.area_more', lang, { count: summary.more })}</button>
        ` : nothing}
      </div>
    `;
  }

  // Resolves the mini-map's inputs for one alert: the frame (`bbox`), the
  // incident marker (`point`) and the opt-in my-location marker. Degrade order
  // is layering, not either/or — polygon → bbox frame → point marker →
  // nothing — so a future source publishing both an outline and a precise
  // point gets both. A real bbox is the alert's own extent and is never
  // widened to fit the reference point (it just clips); only a frame the card
  // INVENTED around a point may grow, and only while the reference point is
  // close enough (REFERENCE_FRAME_MAX_KM) to keep the incident in local
  // context — past that it is dropped from framing and not drawn at all.
  // Pure: reads config + hass only.
  private _geometryPoints(alert: WeatherAlert): { bbox?: Bbox | undefined; point?: LonLat | undefined; referencePoint?: LonLat | undefined } {
    const point = alert.point;
    let referencePoint = this._config?.showMyLocation === true
      ? resolveReferencePoint(this.hass, this._config?.myLocationEntity)
      : undefined;
    let bbox: Bbox | undefined = alert.bbox;
    if (!bbox && point) {
      const near = referencePoint
        && haversineKm(point[0], point[1], referencePoint[0], referencePoint[1]) <= REFERENCE_FRAME_MAX_KM;
      if (referencePoint && !near) referencePoint = undefined;
      bbox = framePointsBbox(referencePoint ? [point, referencePoint] : [point]);
    }
    return { bbox, point, referencePoint };
  }

  // Inline SVG mini-map: the affected area (cap_alerts polygon over its bbox
  // frame, merged into one outline) or, for point-incident sources, a marker
  // at the incident inside a synthesized frame. bbox draws an immediate frame
  // with zero network; the polygon overlays once the out-of-band fetch lands.
  // Reads cache only — purity preserved. The severity color flows in via the
  // inherited --color custom property.
  private _renderGeometry(alert: WeatherAlert): TemplateResult | typeof nothing {
    if (this._config?.showGeometry !== true) return nothing;
    const { bbox, point, referencePoint } = this._geometryPoints(alert);
    if (!bbox) {
      // A path is served by Home Assistant and shown once its address is signed.
      const src = alert.mapImage?.startsWith('/') ? this._signedImages.get(alert.mapImage)?.url : alert.mapImage;
      return src ? this._renderGeometryImage(alert, src) : nothing;
    }
    // An outline the alert carries itself needs no fetch and is drawn at once.
    const geometry = alert.polygon
      ?? (alert.geometryRef ? this._geometryCache.get(alert.geometryRef) : undefined);
    if (this._config?.geometryStyle === 'map') {
      // Default basemap needs the proxy token. Until it arrives — or for good
      // on a core without map_tiles — the plain outline is the honest render:
      // a tokenless <image> would just 403 into a blank map frame.
      const override = this._config?.geometryTileUrl;
      if (override || this._mapTilesToken !== null) {
        return this._renderGeometryMap(alert, bbox, geometry, point, referencePoint);
      }
    }
    const { viewBox, shapePath, marker, referenceMarker } = buildGeometrySvg(bbox, geometry, point, referencePoint);
    return html`
      <svg
        class="alert-geometry${alert.bbox ? '' : ' point'}"
        viewBox=${viewBox}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label=${this._geometryLabel(alert, referenceMarker !== undefined)}
      >
        <rect class="geometry-frame" x="0" y="0" width="100%" height="100%"></rect>
        ${this._renderGeometryShape(alert, viewBox, shapePath, false)}
        ${this._renderGeometryMarkers(marker, referenceMarker, false)}
      </svg>
    `;
  }

  // An alert with no geometry of its own, but a map its issuer drew (BoM's
  // warning-area PNG). It takes the mini-map's place and its frame. The
  // picture carries place names too small to read at this size, so it links
  // to itself. The browser loads it from the issuer unless the integration
  // serves a cached copy; like the tile basemap, that only happens under
  // showGeometry. An image that fails to load takes its frame with it, and a
  // later address that does load brings the frame back.
  private _renderGeometryImage(alert: WeatherAlert, src: string): TemplateResult {
    return html`
      <a class="alert-geometry-map image" href=${src} target="_blank" rel="noopener noreferrer">
        <img
          src=${src}
          alt=${this._geometryLabel(alert, false)}
          loading="lazy"
          referrerpolicy="no-referrer"
          @error=${(e: Event) => { ((e.currentTarget as HTMLElement).parentElement as HTMLElement).hidden = true; }}
          @load=${(e: Event) => { ((e.currentTarget as HTMLElement).parentElement as HTMLElement).hidden = false; }}
        />
      </a>
    `;
  }

  // The affected area as ONE shape (#348, the why is in geometry.ts): the
  // nonzero fill paints the union once, and the outline is the same path
  // stroked under a mask of itself, so interior region borders vanish and the
  // merged edge keeps its outer half (stroke widths in the stylesheet are
  // doubled to compensate). A cap_alerts bbox is the polygon's own extent, so
  // the shape touches the viewBox edges and that outer half lies just outside
  // them: the mask region reaches past the viewBox and the shape-style SVG
  // lets it overflow. The mask is referenced by attribute, which resolves
  // within the shadow root; an engine that cannot resolve it draws the stroke
  // unmasked (the old per-region look at double weight) rather than dropping
  // the shape.
  private _renderGeometryShape(alert: WeatherAlert, viewBox: string, shapePath: string, casing: boolean): TemplateResult | typeof nothing {
    if (!shapePath) return nothing;
    const maskId = geometryMaskId(alert.provider, alert.id);
    const maskRef = `url(#${maskId})`;
    // Mask region: the viewBox plus a full viewBox on every side, in user
    // units, so the outer stroke half is never trimmed by the region itself.
    const [, , w, h] = viewBox.split(' ').map(Number);
    const region = { x: -w, y: -h, width: 3 * w, height: 3 * h };
    return svg`
      <defs>
        <mask id=${maskId} maskUnits="userSpaceOnUse" x=${region.x} y=${region.y} width=${region.width} height=${region.height}>
          <rect x=${region.x} y=${region.y} width=${region.width} height=${region.height} fill="#fff"></rect>
          <path d=${shapePath} fill="#000" fill-rule="nonzero"></path>
        </mask>
      </defs>
      <path class="geometry-fill" d=${shapePath} fill-rule="nonzero"></path>
      ${casing ? svg`<path class="geometry-shape-casing" d=${shapePath} mask=${maskRef}></path>` : nothing}
      <path class="geometry-shape" d=${shapePath} mask=${maskRef}></path>
    `;
  }

  // Reference marker under the incident marker: the incident is the subject.
  // The my-location ring is two stacked round-cap dots — neutral outer,
  // background-colored core — so it needs no radius math in the builder.
  private _renderGeometryMarkers(
    marker: { x: number; y: number } | undefined,
    referenceMarker: { x: number; y: number } | undefined,
    casing: boolean,
  ): TemplateResult {
    return html`
      ${referenceMarker ? svg`
        <path class="geometry-reference-ring" d=${markerPath(referenceMarker)}></path>
        <path class="geometry-reference-core" d=${markerPath(referenceMarker)}></path>
      ` : nothing}
      ${marker && casing ? svg`<path class="geometry-marker-casing" d=${markerPath(marker)}></path>` : nothing}
      ${marker ? svg`<path class="geometry-marker" d=${markerPath(marker)}></path>` : nothing}
    `;
  }

  private _geometryLabel(alert: WeatherAlert, withLocation: boolean): string {
    const area = alert.areaDesc || t('detail.area', this._lang);
    return withLocation ? t('detail.geometry_with_location', this._lang, { area }) : area;
  }

  // 'map' style: OSM raster tiles (browser-loaded <image>) behind the polygon.
  // Tiles/polygon share the Web-Mercator tile space so they align; the merged
  // outline gets a white casing for legibility over busy tiles. Tile failure /
  // offline leaves the frame + polygon visible. The attribution lives in an HTML overlay
  // (CSS-positioned) rather than the SVG so it doesn't scale with the viewBox.
  // Caller guarantees either a user tile override or a live proxy token.
  private _renderGeometryMap(
    alert: WeatherAlert,
    bbox: Bbox,
    geometry?: GeoJsonGeometry,
    point?: LonLat,
    referencePoint?: LonLat,
  ): TemplateResult {
    // Default basemap is HA's proxy, which serves one (light) raster; the
    // `dark` class inverts the tile layer in CSS like HA's map. A user override
    // opts out of that inversion and of the OSM-credit assumption, so default
    // its attribution to the generic OSM credit and leave its tiles untouched.
    const override = this._config?.geometryTileUrl;
    const tileUrl = override
      || mapTilesUrl(this.hass?.auth?.data?.hassUrl, this._mapTilesToken ?? '');
    const attribution = this._config?.geometryTileAttribution
      ?? (override ? '© OpenStreetMap' : DEFAULT_TILE_ATTRIBUTION);
    const invert = !override && this._themeMode === 'dark';
    const { viewBox, aspect, tiles, shapePath, marker, referenceMarker } = buildGeometryMap(
      bbox,
      geometry,
      { tileUrl, attribution, point, referencePoint },
    );
    const label = this._geometryLabel(alert, referenceMarker !== undefined);
    return html`
      <div class="alert-geometry-map" style="aspect-ratio: ${aspect};">
        <svg
          class="alert-geometry map${alert.bbox ? '' : ' point'}${invert ? ' dark' : ''}"
          viewBox=${viewBox}
          preserveAspectRatio="xMidYMid meet"
          role="img"
          aria-label=${label}
        >
          <g class="geometry-tiles">
            ${tiles.map(tile => svg`<image
              href=${tile.href}
              x=${tile.x}
              y=${tile.y}
              width=${tile.size}
              height=${tile.size}
            ></image>`)}
          </g>
          <rect class="geometry-frame" x="0" y="0" width="100%" height="100%"></rect>
          ${this._renderGeometryShape(alert, viewBox, shapePath, true)}
          ${this._renderGeometryMarkers(marker, referenceMarker, true)}
        </svg>
        <span class="geometry-attrib">${attribution}</span>
      </div>
    `;
  }

  // A clock time under the bar, in the pieces it may wrap between. Left as
  // one string it broke at any space, "12:00 / PM / MDT" in a narrow card.
  // Now the date drops to its own line first, then the zone, and neither the
  // time nor the date ever splits (.ts-* in styles.ts).
  private _renderProgressTime(ts: number, nowTs: number): TemplateResult {
    const { time, tz, date } = progressTimestampParts(ts, this._locale, this._lang, nowTs);
    return html`<span><span class="ts-clock"><span class="ts-part">${time}</span>${tz
      ? html` <span class="ts-part">${tz}</span>` : nothing}</span>${date
      ? html` <span class="ts-part ts-date">${date}</span>` : nothing}</span>`;
  }

  private _renderProgressSection(_alert: WeatherAlert, progress: AlertProgress): TemplateResult {
    const { isActive, progressPct, hasEndTime, onsetTs, endsTs, nowTs } = progress;
    const lang = this._lang;

    // Ongoing positioning only (full width); the pulse animation comes from the
    // deco-pulse class on the alert-card root (default for the ongoing phase),
    // and the .no-animations rules freeze it when animations are off. No opacity
    // dim — ongoing renders at full strength like active (see ongoing-pulse).
    const fillStyle = progress.isExpired
      ? 'left: 0; right: 0;'
      : isActive && !hasEndTime
        ? 'width: 100%; left: 0;'
        : `left: ${progressPct}%; right: 0;`;

    return html`
      <div class="progress-section">
        <div class="progress-labels">
          <div class="label-left">
            <span class="label-sub">${isActive ? t('progress.start', lang) : t('progress.now', lang)}</span>
            ${this._renderProgressTime(isActive ? onsetTs : nowTs, nowTs)}
          </div>
          <div class="label-center">
            ${!hasEndTime
        ? html`<span class="label-sub">${t('progress.ongoing', lang)}</span>`
        : progress.isExpired
          ? html`<span class="label-sub">${t('progress.expired_label', lang)}</span><span>${formatDuration(endsTs, nowTs)}</span>`
          : isActive
            ? html`<span class="label-sub">${t('progress.expires_in_label', lang)}</span><span>${formatDuration(endsTs, nowTs)}</span>`
            : html`<span class="label-sub">${t('progress.starts_in_label', lang)}</span><span>${formatDuration(onsetTs, nowTs)}</span>`}
          </div>
          <div class="label-right">
            <span class="label-sub">${t('progress.end', lang)}</span>
            ${hasEndTime ? this._renderProgressTime(endsTs, nowTs) : html`<span>${t('progress.tbd', lang)}</span>`}
          </div>
        </div>
        <div class="progress-track">
          <div class="progress-fill" style=${fillStyle}></div>
        </div>
      </div>
    `;
  }
}

// Register with HA card picker
const w = window as unknown as { customCards?: unknown[] };
w.customCards = w.customCards || [];
w.customCards.push({
  type: 'weather-alerts-card',
  name: 'Weather Alerts Card',
  preview: true,
  description: 'Weather and hazard alerts from NWS, ECCC, MeteoAlarm, DWD, MeteoSwiss, GeoSphere, NINA, NSW RFS, INMET, BoM, PirateWeather, MSN Weather and CAP Alerts, rendered one way: severity color, time progress, the agency\'s text, and a map where the feed has one.',
});

declare global {
  interface HTMLElementTagNameMap {
    'weather-alerts-card': WeatherAlertsCard;
  }
}
