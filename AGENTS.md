# AGENTS.md

This file provides guidance to AI agents working with code in this repository.

## Project Overview

A standalone custom Home Assistant Lovelace card for displaying weather alerts from multiple providers. Currently supports NWS (National Weather Service, US), BoM (Bureau of Meteorology, Australia), MeteoAlarm (EUMETNET, Europe), DWD (Deutscher Wetterdienst, Germany), NINA (German civil protection — via the built-in [`nina`](https://www.home-assistant.io/integrations/nina/) integration), MeteoSwiss (Switzerland — via the HACS [`izacus/hass-swissweather`](https://github.com/izacus/hass-swissweather) custom integration), ECCC (Environment and Climate Change Canada — via the [CAP Alerts](https://github.com/seevee/cap_alerts) integration's ECCC provider, the recommended source; the bundled HA core `environment_canada` integration through its `get_alerts` action; and the HACS [`environment_canada`](https://github.com/michaeldavie/environment_canada_hacs) fork's attributes, deprecated in 4.0 and read until 5.0: `isEcccForkSensor()` spots one and the editor shows a notice), NSW RFS (NSW Rural Fire Service bushfire incidents — via the built-in [`nsw_rural_fire_service_feed`](https://www.home-assistant.io/integrations/nsw_rural_fire_service_feed/) geo_location integration), INMET (Brazil — via the HACS [`sigrist/inmet`](https://github.com/sigrist/inmet) geo_location integration), GeoSphere Austria (via the built-in [`geosphere_austria_warnings`](https://www.home-assistant.io/integrations/geosphere_austria_warnings/) integration's `get_warnings` action, HA 2026.12+), MeteoGalicia (Galicia, Spain — via the [`iago-veiga/ha-meteogal`](https://github.com/iago-veiga/ha-meteogal) custom integration's `meteogal.get_warnings` entity action), PirateWeather, MSN Weather (via the HACS [`42bios/ha-msn-weather`](https://github.com/42bios/ha-msn-weather) integration), and the [CAP Alerts](https://github.com/seevee/cap_alerts) integration (one entity per active alert, multi-region). Built with LitElement/Lit 3, bundled with Rolldown, and packaged for HACS distribution.

## Build Commands

```bash
npm run build     # Rolldown → dist/weather-alerts-card.js (~235KB, what a dashboard loads) + dist/weather-alerts-card-editor.js (~225KB, loaded on first edit); both minified, downleveled to ES2019
npm run watch     # Rolldown in watch mode
npm run lint      # TypeScript type-check of src/ and tests/ (tsconfig.eslint.json) + ESLint (type-aware, eslint.config.mjs). tests/ opts out of noUncheckedIndexedAccess there: fixture indexing is not what the flag protects
npm run test      # Vitest, two projects: pure files on jsdom, every suite that mounts the card or editor in headless Chromium (needs `npx playwright install chromium` once) + coverage floors over both (vitest.config.ts)
npm run test:watch # Vitest in watch mode
```

Always run `npm run lint` and `npm run test` before committing.

Coverage floors live in `vitest.config.ts` and gate `npm run test` locally and
in CI. They are ratchets: raise them as gaps close, never lower one to make a
PR pass.

## Source Architecture

| File | Purpose |
|------|---------|
| `src/weather-alerts-card.ts` | Main LitElement card class. Implements HA card contract: `setConfig()`, `hass` property, `getCardSize()`, `getGridOptions()`, `getStubConfig()`, `window.customCards` registration. Wraps output in `<ha-card>`. Consumes normalized `WeatherAlert` objects. |
| `src/weather-alerts-card-editor.ts` | Visual configuration editor. Built as its own file; the card's async `getConfigElement()` imports it on first edit and returns a plain message element if the file is missing (#394). |
| `src/editor-fields.ts` | The editor's field registry: the single place a *simple* config key (switch or dropdown, scalar value, delete-on-default) is declared — default, label key, panel, options. `withKey()` is the pure write core the editor's `_writeKey` fires from; `PANELS` maps every key (registry and bespoke) to its panel. |
| `src/types.ts` | TypeScript interfaces: `WeatherAlert` (normalized, provider-agnostic), `WeatherAlertsCardConfig`, `AlertAdapter`, `NwsAlert` (raw NWS shape), `BomWarning` (raw BoM shape), `NswRfsIncident` (raw NSW RFS geo_location shape), `InmetAlert` (raw INMET geo_location shape), `AlertProgress`. |
| `src/adapters/index.ts` | Adapter registry with auto-detection. Exports `getAdapter(provider, attributes)`, `knownFeedSources()`, `pointCapableProviders()`. |
| `src/adapters/nws.ts` | NWS adapter: parses `attributes.Alerts` → `WeatherAlert[]`. `phase` from the VTEC action on nws_alerts 6.9+. `polygon` + `bbox` from the alert's inline `Geometry` (nws_alerts 6.10+); null on a zone-based alert. |
| `src/adapters/bom.ts` | BoM adapter: parses `attributes.warnings` → `WeatherAlert[]` from bureau_of_meteorology or ha_bom_australia, both on BoM's new API since their 2.x releases (the file's header table lists what each API carries). Filters cancelled warnings. Severity from `severity_code` (ha_bom_australia 2.2.1+: `severity`) when it names a tier, else from the title and type. Description from bureau_of_meteorology's enrichment text when its option is on. |
| `src/adapters/meteoalarm.ts` | MeteoAlarm adapter: parses flat `binary_sensor` attributes → single-element `WeatherAlert[]`. Maps `awareness_level` to severity. |
| `src/adapters/dwd.ts` | DWD adapter: parses `dwd_weather_warnings` sensor attributes → `WeatherAlert[]`. Detects via `warning_count` + `region_name`. |
| `src/adapters/meteoswiss.ts` | MeteoSwiss adapter: parses the hass-swissweather aggregate `weather_warnings` sensor's parallel arrays → `WeatherAlert[]`. Detects via the `warning_types`/`warning_levels_numeric`/`warning_valid_from` array-triple. |
| `src/adapters/pirateweather.ts` | PirateWeather adapter: parses Pirate Weather integration attributes → `WeatherAlert[]`. Detects via attribution string. |
| `src/adapters/msn.ts` | MSN Weather adapter: parses the `42bios/ha-msn-weather` alert list (`alerts` on the count sensor, `all_alerts` on the "alert active" binary sensor) → `WeatherAlert[]`. Detects via attribution plus one of those arrays, since every entity of the integration carries the attribution. Relay. Severity from the `significance` code (R/O/Y/B, with W/A/S), since `severity` and `level` are display text in the integration's language and only the fallback. `source` (the issuing agency) is appended to the description as a `Source:` line with `matchText` holding the raw body; `status` is not carried into `phase`. |
| `src/adapters/geosphere.ts` | GeoSphere Austria adapter (built-in `geosphere_austria_warnings`, HA 2026.12+). The two level sensors carry one warning each and no text; `geosphereWarningKey()` spots a sensor showing a warning, and `action-details.ts` fetches `get_warnings` and lays the sensor's own list (active or advance) over it as `geosphere_warnings` (`warnings` is BoM's). Detects via attribution plus the enum `options` or a `warning_id`, so the count sensors are not claimed. Severity from `level` (yellow/orange/red), event name from the title line of `text` up to its validity window (core asks for English; an automatic thunderstorm warning has a sentence there, so it is named from `type` and the sentence is the headline), id = `warning_id` + start because the automatic warnings share one `warning_id`, `eventCode` = the `type` slug, description = `impacts` + `meteo_text`, instruction = `recommendations`; the feed's `*` list markers become `•` so `reflowAlertText()` keeps the items apart, with `matchText` holding the feed's own text. `stableIds`. No `sentTs`, no geometry. |
| `src/adapters/meteogal.ts` | MeteoGalicia adapter (custom `meteogal`). Same model as GeoSphere: enum level sensors (`none`/`yellow`/`orange`/`red`), current and upcoming, with one warning each, and the full list from the `meteogal.get_warnings` entity action. That action answers with every warning of the location, each with an `active` flag; `action-details.ts` hands each sensor its own part by its registry translation key (`warning_level` the active ones, `upcoming_warning_level` the upcoming; by start/end when there is no flag, ended ones to neither) as `meteogal_warnings`, one registry lookup and one call per sensor. `meteogalWarningKey()` is null for a sensor in `none`. Detects via attribution (`MeteoGalicia`) plus enum `options` with `yellow` and `red`, so the air quality enum and the count sensors are not claimed. Severity from `level`, `colorHint` MeteoGalicia's own hex for the level (the three its warnings RSS uses), event = the record's `event` (MeteoGalicia's localized type name) else an English name from `type`, area = `zone`, id = `warning_id`. `stableIds`. `eventCode` is empty on purpose: `type` is the integration's own slug, not an issuer code. No `sentTs`, no geometry. |
| `src/adapters/nina.ts` | NINA adapter (built-in `nina`, German civil protection): one `binary_sensor` slot per warning, flat attributes → single-element `WeatherAlert[]`. Detects via `recommended_actions` + `affected_areas` + `id`. On HA 2026.11+ the slot carries `id` alone and the same fields arrive through `action-details.ts`. |
| `src/action-details.ts` | Alert data served through an action instead of attributes (#403). A table of sources, each with a key and a fetch: `nina.get_details` for NINA slots on HA 2026.11+, `environment_canada.get_alerts` for core ECCC count sensors and `geosphere_austria_warnings.get_warnings` for core GeoSphere level sensors (both: one registry lookup per sensor for its config entry and list, one call per entry), and `meteogal.get_warnings` for MeteoGal level sensors (an entity action: one call per sensor, answered under its entity id, each sensor handed its own part of the location's list). `actionAttributes(id, entity)` is the pure accessor every adapter read goes through (entity attributes with fetched details laid over them); `requestActionDetails()` is the only fetch, called from the card's `updated()`. Module-level cache shared by all cards, one call per warning, asked again every 15 min while it stands (`ACTION_REFRESH_MS`, the old answer serves meanwhile) and when another listed sensor of its device changes or empties (#503: a warning moving between a location's two lists changes only one sensor), 5 min retry after a failure. An entity waiting on its details, or whose call failed, counts as a dark source. |
| `src/source-health.ts` | The outage signal for integrations that keep their alert sensor available through an outage. A table keyed by registry platform (`nws_alerts` only: 6.9+ holds its last alerts and turns its "API Status" connectivity binary sensor off). `staleSinceTs(hass, entityId)` finds that sibling on the entity's device and returns when it went off; `isStale()` applies the 2 min debounce (`STALE_AFTER_S`), since a single failed poll is routine. Pure, the card holds the clock. |
| `src/adapters/cap.ts` | CAP Alerts adapter: each `sensor.cap_alert_*` entity carries one alert as flat CAP 1.2 attributes. Detects via `incident_platform_version`. Thin passthrough — normalisation happens in the integration. |
| `src/adapters/eccc.ts` | ECCC adapter for `environment_canada`, both the HACS fork (records in `attributes.alerts`) and HA core (records behind `get_alerts`: `coreEcccAlertsKey()` spots a core count sensor holding alerts, `fromCoreEcccAlert()` renames a record into the fork's shape, and `action-details.ts` does the fetch). The recommended ECCC route is still CAP Alerts' ECCC provider, see README "Canada: ECCC via CAP Alerts": parses `attributes.alerts` → `WeatherAlert[]`. Detects via Environment Canada attribution (English or French). Severity is synthesised as the max of `color`/`type`/`impact`. Resolves the `color` tag against the weather.gc.ca palette into a `colorHint` hex (tier fallback when absent). |
| `src/adapters/nsw_rfs.ts` | NSW RFS adapter: each `nsw_rural_fire_service_feed` `geo_location.*` entity carries one incident as flat attributes → single-element `WeatherAlert[]`. Detects via `category` + `status` + `responsible_agency`. Severity maps from `category` (Australian Warning System ladder); `endsTs:0` (no expiry, honest "ongoing"); RFS-only fields synthesised into the description; `carriesPoint = true` + `point` from the entity's `latitude`/`longitude` (never a `bbox` — the render path frames a `point` itself). |
| `src/adapters/inmet.ts` | INMET adapter: each `sigrist/inmet` `geo_location.*` entity (`source: inmet`) carries one alert → single-element `WeatherAlert[]`. Detects via `source` + `alert_id` + `description` + `severity`. Severity from the textual ladder (`Perigo Potencial` / `Perigo` / `Grande Perigo`), colour hex as fallback; timezone-aware timestamps; `updated_at` as issued time; `area` as affected-area text; `bbox` as the alert extent; `risks` / `instructions` lists joined into description / instruction; `providerIcon` from the entity's `icon`; `colorHint` from `color`. The configured-city coordinates are deliberately ignored. `eventCode` empty (`sequence` is an update counter). |
| `src/localize.ts` | i18n lookup. Exports `t(key, lang, params?)` — strips the region subtag, falls back to English per key. |
| `src/translations/` | One file per locale (`en`, `fr`, `es`, `it`, `de`, `nl`, `pl`, `zh-Hans`, `pt-BR`, `sr`, `sr-Latn`), registered in `index.ts`. Split out of `localize.ts` so parity checks can iterate the registry and so a locale change is a self-contained diff. (The split was originally also meant to make `CODEOWNERS` paths expressible; that never worked, since GitHub ignores owners without write access, and the file has since been removed.) |
| `src/utils.ts` | Pure functions: icon mapping, timestamp parsing, `computeAlertProgress()`, severity normalization, zone filtering, alert sorting, `reflowAlertText()`, and the distance helpers `haversineKm()` / `extractPoint()` / `kmToDisplay()` / `displayToKm()` / `toLengthUnit()` / `formatDistance()`. Operates on `WeatherAlert`. |
| `src/sanitize.ts` | `sanitizeAlertHtml()`, the DOMPurify pass alert body text goes through before `unsafeHTML`. Its own file because the `addHook` call is a module side effect: whatever imports it ships DOMPurify whole (~30KB). Card only; `tests/editor-split.test.ts` fails if the editor file picks it up. |
| `src/styles.ts` | All CSS as a Lit `css` tagged template. Severity color mappings, keyframe animations, progress bar, custom details toggle styles. |
| `rolldown.config.mjs` | Rolldown config, two builds (#394): the card → `dist/weather-alerts-card.js` and the editor → `dist/weather-alerts-card-editor.js`. Each is self-contained, no shared chunk: HA loads the card under a cache-tagged URL, so a chunk importing back from the card file would evaluate it twice and fail on the duplicate element registration. Plugins: `scripts/strip-css-comments.mjs` (both builds, drops comments from `css` templates, which the minifier leaves alone), `scripts/drop-editor-keys.mjs` (card build only, drops every `editor.*` translation entry; the editor file keeps all keys; `tests/editor-split.test.ts` fails if a card-side module uses an `editor.*` key) and an inline plugin that turns the card's `import('./weather-alerts-card-editor')` into a runtime import of the second file with a `?v=<version>` cache-buster. Built-in TS transform, `transform.target: es2019` (downlevels each bundle incl. Lit for old Android WebViews, #194), `transform.define` for `__CARD_VERSION__`, `output.minify`. Type errors do not fail the build; `npm run lint` owns type-checking. |

## Key Patterns

- The card uses an **adapter pattern** to support multiple alert providers. Each adapter converts raw entity attributes into a normalized `WeatherAlert[]` array.
- Provider can be set explicitly via `config.provider` (`'nws'` | `'bom'` | `'meteoalarm'` | `'pirateweather'` | `'dwd'` | `'nina'` | `'meteoswiss'` | `'cap'` | `'eccc'` | `'nsw_rfs'` | `'inmet'` | `'msn'` | `'geosphere'` | `'meteogal'`) or auto-detected from entity attributes. An entity carrying CAP Alerts' `incident_platform_version` marker always routes to `cap`, whatever `provider` says: no other adapter reads that shape, and forcing one showed a false all-clear.
- **NWS adapter**: reads `attributes.Alerts` array (NWS Alerts integration v6.1+). Zones extracted from `AffectedZones` URLs and `Geocode.UGC`; the integration sends `Geocode` from 6.10, and nothing before it, so `zones` hides every alert on an older one. An alert lists county codes or forecast-zone codes, never both. On nws_alerts 6.9+ each alert carries its raw `VTEC` strings: the action fills `phase` (New, Continued, Extended, Expanded, Corrected, Expiring) and nothing else is read from it, severity stays raw CAP. A row whose only actions are `CAN` or `UPG` is dropped; `/alerts/active` never serves one, so that only guards a sensor built on the all-messages endpoint. On nws_alerts 6.10+ each alert also carries `Geometry`, the GeoJSON polygon api.weather.gov sends for storm-based and flood products (about one alert in eight; null on the rest). `parsePolygonGeometry()` (`geometry.ts`) checks it and returns the outer rings plus the box that frames them, which the adapter sets as `WeatherAlert.polygon` and `bbox`; `_renderGeometry` draws `polygon` ahead of a fetched `geometryRef` one, with no request. Malformed input, and a shape across the antimeridian, means no map and never a dropped alert. A zone merge (`deduplicateAlerts` phase 1) unions its members' polygons through `unionPolygons()`, since two merged Flood Warnings are two places.
- **BoM adapter**: reads `attributes.warnings` array (bureau_of_meteorology or ha_bom_australia integration). Filters cancelled warnings. Severity is BoM's own when `severity_code` names a tier (`EXT`, `SEV`; bureau_of_meteorology, and ha_bom_australia 2.2.1+ as a `severity` list; not marked inferred), else read out of the title, then the type, then the old API's major/minor group. Uses `issue_time` as onset (BoM issues when threat is imminent). One-line fields have markup removed, and a title sent as two paragraphs is split into event and headline (#494); bureau_of_meteorology 2.1+ sends it as one line, split where `phenomena_summary` starts, and its generic `short_title` is not used as a headline when the title already contains it; `description` and `advice` keep theirs for the card's sanitizer. Area is `area_name`, else `sub_title`, else the joined `area_summary`, else the state code. The url is the integration's `warning_url` when it sends one, else the warning's own bom.gov.au page when the kind is one of `KINDS`. `eventCode` is BoM's product type code (`WHW`): ha_bom_australia's `type_code`, a code left in `type`, or worked back from the kind name (`TYPE_CODES`). `providerIcon` is bureau_of_meteorology's `icon`, except its generic `mdi:alert`. `zones` come from the old API's `area_id` only, so they are empty on both current integrations. Passes `description`, `advice` (else `instructions`) and `area_name` through when a sensor sends them. bureau_of_meteorology 2.1+ with its warning enrichment option on sends `summary`, `weather_situation`, `details`, `validity_period`, `next_issue` (joined into the description), `safety_advice` (the instruction) and `images` (the first becomes `WeatherAlert.mapImage`, its `local_url` when the integration caches it; `_renderGeometry` shows that picture in the mini-map frame when the alert has no bbox or point. A `local_url` is a `/media/…` path that answers 401 to a plain `<img>`, so `_maybeSignMapImages()` asks `auth/sign_path` from `updated()` and the picture renders once signed); nothing is synthesized in their absence.
- **MeteoAlarm adapter**: reads flat attributes from a `binary_sensor` entity (MeteoAlarm integration). Maps `awareness_level` (semicolon-delimited "level; color; label") to severity. Falls back to CAP `severity` attribute. Returns a single alert per entity (upstream library limitation). CAP fields (`certainty`, `urgency`, `description`, `instruction`) are passed through directly.
- **CAP Alerts adapter**: each `sensor.cap_alert_*` entity exposes a single alert as flat CAP 1.2 attributes; the integration handles upstream fan-out (NWS / ECCC / MeteoAlarm). Detects via `incident_platform_version`. Severity is consumed pre-normalised from `severity_normalized`. Recommended setup: configure `device: <device_id>` (multi-select Alert devices picker in the editor; extra picks land in `devices:`) — the card walks `hass.entities` and pulls every `sensor.cap_alert_*` child of that device automatically, so dynamically added/removed alert entities surface without re-editing the card. Manual `entities: [...]` listing is also supported but requires updates whenever the alert set changes.
- **NSW RFS adapter**: reads a single `nsw_rural_fire_service_feed` `geo_location.*` entity (one incident per entity, like CAP's fan-in). Detects via `category` + `status` + `responsible_agency` all being strings. Maps `category` (Emergency Warning / Watch and Act / Advice / Planned Burn — the Australian Warning System ladder) to severity; `endsTs:0` (no expiry → honest "ongoing", no progress bar); `providerIcon: 'mdi:fire'`; RFS-only fields (status/type/location/council/size/agency) synthesised into the description. Editor entity discovery admits `geo_location.` prefixes (gated by `canHandleAny`). Because the per-incident entity set churns, the intended setup is `sources: [nsw_rural_fire_service_feed]` (the `source` state attribute) — the card auto-collects every matching entity each render. `AlertAdapter.feedSources` declares which sources an adapter collects; `knownFeedSources()` (adapters/index.ts) drives the editor's live-detected feed picker. Each incident also carries coordinates, so the adapter sets `carriesPoint = true` and populates `WeatherAlert.point` (lon-first, via the shared `extractPoint()` validator) — but never a `bbox`: that field means the alert's own affected extent, and `_renderGeometry` synthesizes a framing box around a `point` itself (`framePointsBbox` in `geometry.ts`), drawing a marker — polygon → bbox → point marker → nothing.
- **INMET adapter**: reads a single `sigrist/inmet` `geo_location.*` entity per alert (`source: inmet`), auto-collected via `sources: [inmet]` like NSW RFS. Severity from INMET's own three-step text ladder, colour hex as the fallback. It uses `updated_at` as the issued time, `area` as the affected-area label, and the alert's `bbox` for the mini-map. The configured-city coordinates are not an alert location and are ignored. `eventCode` stays empty; `sequence` is the update counter.
- **Action-backed providers** (#403). Some integrations serve alert text through an action with response data, not attributes (NINA since HA 2026.11, core ECCC, core GeoSphere Austria since HA 2026.12, and MeteoGal). The card may call such an action from `updated()`, never from render, the same rule the geometry fetch follows. Wherever an adapter reads an entity, pass `actionAttributes(id, entity)`, not `entity.attributes`. A new action-backed source adds an entry to `SOURCES` in `src/action-details.ts` (platform, key, fetch) and reuses its adapter. The entity must carry something that changes when its alerts do (NINA: the warning `id`; ECCC: the `alert_N` titles; GeoSphere and MeteoGal: the one warning its level sensor shows, which is weaker, since a change behind that warning only arrives with the 15 min re-ask), or the card cannot know to ask again.
- The card UI only consumes normalized `WeatherAlert` objects — never raw provider data.
- **Cross-provider dedup picks whom to trust, then fills** (`deduplicateAlerts` in `utils.ts`). Two passes find the same alert under two providers: event + `endsTs` (never when `endsTs` is 0), then headline + body text with markup, case and whitespace removed (never when the body is empty; times are not compared, #234). In a matched group one provider's rows survive: non-relay over relay (`AlertAdapter.relay`, set on NINA, PirateWeather and MSN Weather), then collection order. A lone survivor then takes what it lacks from the dropped copies (`fillFromDropped`): zones, event code, certainty, urgency, instruction, url, and geometry as a set. Never title, text, severity, area, onset or end, and never `sentTs`, which is in the dismissal signature. Every kept row lists the dropped copies' providers in `WeatherAlert.alsoFrom`, which the `showProvider` label appends ("DWD + NINA"; the timeline gutter counts them, "DWD +1"). The `zones` and event-code filters run after dedup, so they see the filled row. An adapter that adds its own lines to `description` sets `WeatherAlert.matchText` to the upstream body so the text pass still matches (NINA's sender line).
- **Motion is compositor-only.** Every `@keyframes` in `styles.ts` animates `transform` or `opacity` and nothing else; `box-shadow`, `background-position` and colour animations repaint the whole alert every frame and held a kiosk tablet at ~78% CPU (#364). Moving patterns (stripes, shimmer) live on a surface that overhangs the bar by one width each side and slides; in compact the `::before` bar is that surface and `::after` covers the elapsed portion on top. The stripe march uses `steps()` sized to the tile in device pixels (`--wac-stripe-steps`, scaled per dppx), because a composited texture at a fractional offset is resampled and blurs. Severe/extreme pulse is a `.pulse-ring` child fading in and out. `tests/card-styles.test.ts` and `tests/progress-decoration.test.ts` guard this.
- **Motion under an HA dialog is expensive, whatever it animates.** HA's dialogs dim the page with `dialog::backdrop { backdrop-filter: brightness(...) }` over the whole viewport. While one is open, any running animation on the page (in the edit dialog's preview or on a card behind it) makes the browser redo that filter every frame: 16 fps with the edit dialog open and three pulse rings running, 53 with the filter removed, 59 with animations stopped (headless Chromium; Firefox shows it too). Compositor-only keyframes do not help. The timeline holds its per-lane breathe in edit mode for this reason (`editor-still`, `_animClass`); other layouts keep their motion there so the editor can preview it, by decision. The card's own detail pop-up uses a plain translucent backdrop and must keep doing so.
- **Timeline layout** (`layout: 'timeline'`): one shared axis, one lane per alert, no packing. The window, bar and tick math is pure (`computeTimelineWindow` / `timelineBarGeometry` / `computeTimelineTicks` in `utils.ts`, clock passed in). Rows reuse `.alert-card` for the token block only (chrome stripped under `.timeline`, as the detail dialog does); the bar is a fixed per-phase surface (static prep stripes, divider-grey expired, `ongoing-pulse` breathe) and progress is carried by the now marker — one `::after` segment per lane at `--wac-tl-now`, joined across the row gap, plus the axis head and its time label. Bar and arrowheads sit in one `.timeline-span` that carries the breathe and a mask dimming everything left of now (the span hangs one arrowhead past each lane edge so the mask reaches them; `.timeline-span-lane` restores lane coordinates). Severe/extreme override `--wac-tl-bar`; windows ≥ 48 h draw `.timeline-day-line` at each local midnight. A row tap fires `tap_action` or, absent one, the implied `details` pop-up. Dismissal renders the button for every `dismissTrigger`. The card clock (below) moves the marker one lane pixel at a time.
- **Card clock** (#393). Time-driven change (countdowns, progress bars, the timeline marker, phase flips, `hideExpired` removal) does not ride on hass pushes: one `setTimeout` per card, re-aimed after every update by the pure `nextClockDelayMs` (`utils.ts`) at the nearest phase flip, per-alert minute rollover (hour past a day), wall minute while a "now" label shows, local midnight, or one-pixel bar / lane step. Floored 1 s, capped 60 s, snapped to whole wall-clock seconds so cards on one dashboard share a frame; off with no alerts and while `document.hidden`, re-rendering at once on wake. The one thing that arms it with no alerts is a running outage debounce (`wakeAtTs`, from `_staleWakeTs`): nws_alerts writes state once when an outage starts and nothing when the 2 minutes are up. `willUpdate` reads the clock and parses the feeds once per update (`_now`, `_alerts`); render and `_maybeFetchGeometry` (which runs on every update, so miss retries ride the clock) read those. A render gate (`shouldUpdate` on watched state) was built and measured with it: on the production Yellow it cut renders 86 to 1 a minute with no change in main-thread time, so it was not shipped.
- **A card that hides itself tells HA** (#527). Under `hideNoAlerts` with nothing to show, render sets `display: none` on the host; `_syncHostHidden()` (from `updated()`) then sets the `hidden` attribute and fires `card-visibility-changed`, the signal core's entity-filter card sends, so `hui-card` removes the card's slot and leaves no gap. Never in the editor: `hui-card` checks `hidden` before `preview`. The `connectedWhileHidden` getter is true only while the card hides itself, which keeps it attached and its subscriptions alive; a card hidden by a visibility condition alone is detached as before. The editor still writes a managed `visibility` condition for `hideNoAlerts`, but only for an entity-only config (it hides the card before it attaches). With a `device`, `devices` or `sources` it writes none and removes its own: the condition can only name entities, and one built from them alone hid a card whose device still had a warning.
- Severity levels map to CSS classes: `severity-extreme`, `severity-severe`, `severity-moderate`, `severity-minor`, `severity-unknown`, each with `--color` and `--color-rgb` custom properties.
- Progress bars use inverted fill logic: the filled portion represents remaining time, positioned from the elapsed percentage.
- Details toggle uses `@state() _expandedAlerts: Map<string, boolean>` keyed by alert `id` — avoids the DOM re-render collapse problem that native `<details>` elements have with HA's state update cycle.
- Zone filtering matches against the normalized `zones` array on each `WeatherAlert` (uppercase codes).
- HA theme variables (`--primary-text-color`, `--card-background-color`, etc.) pass through Shadow DOM via CSS custom properties.

## Config Schema

```typescript
interface WeatherAlertsCardConfig {
  entity?: string;             // alert sensor, e.g. "sensor.nws_alerts_alerts". At least one of entity / entities / device / devices / sources is required (setConfig throws otherwise)
  entities?: string[];         // additional entities to merge alerts from
  device?: string;             // HA device_id — auto-discovers per-alert sensors under it. Provider-agnostic; CAP Alerts and NINA both produce this shape.
  devices?: string[];          // additional device ids, same shape `entities` gives `entity`; the same alert seen through two devices is collapsed by upstream id (adapters opting in via `stableIds`), and each dark device is named on its own
  sources?: string[];          // feed `source` attribute values to auto-collect — harvests every entity whose `source` matches, re-scanned each render (per-incident feeds, e.g. ["nsw_rural_fire_service_feed"]). Decoupled from `provider`; each collected entity auto-detects its adapter.
  title?: string;              // optional card header
  zones?: string[];            // optional zone filter — e.g. ["COC059", "COZ039"]
  eventCodes?: string[];       // event codes to include (provider-specific) — empty/omitted = all
  excludeEventCodes?: string[]; // event codes to exclude (provider-specific) — empty/omitted = none excluded
  minSeverity?: AlertSeverity; // 'all' | 'minor' | 'moderate' | 'severe' | 'extreme'
  hideTestAlerts?: boolean;    // undefined/true: hide alerts the adapter flags `isTest` (NWS `Status`, CAP `status` === 'Test'), before dedup; false: show them
  maxDistanceKm?: number;      // km from the reference point (hass.config home, or myLocationEntity); filters only alerts carrying `point` (point-incident providers) — area warnings never
  myLocationEntity?: string;   // device_tracker / person / zone whose lat/lon replace hass.config as the reference point (filter origin, distance row, my-location marker); unresolvable → falls back to home
  sortOrder?: 'default' | 'onset' | 'severity' | 'distance';
  animations?: boolean;        // undefined: respects prefers-reduced-motion; true/false: force
  progressStyle?: ProgressStyleConfig;   // per-phase bar decoration ({ preparation, active, ongoing }: 'solid' | 'striped' | 'shimmer' | 'pulse'); omitted keys keep the defaults (striped, shimmer, pulse)
  iconBorderStyle?: IconBorderStyleConfig; // per-phase icon-ring border, same three keys; omitted keys keep the defaults (dashed, solid, solid)
  tap_action?: ActionConfig;   // standard HA action fired when an alert row is tapped; when set it replaces the inline expand toggle. Absent: inline expand (timeline: the detail pop-up)
  layout?: 'default' | 'compact' | 'timeline';  // 'timeline': every alert as a bar on one shared axis, one lane each; a row tap opens the detail pop-up unless tap_action is set. progressFill/progressStyle do not apply, dismissal is button-only
  timelineHorizon?: 'auto' | '6h' | '12h' | '24h' | '72h'; // layout: timeline only — axis span ahead of now ('auto' fits the alerts, floored 6 h, capped 7 d); a one-eighth lead is shown before now
  progressFill?: 'track' | 'background'; // undefined/'track': thin progress bar (bottom mini-bar in compact); 'background': whole-row low-opacity wash growing with progress, thin track hidden
  fontSize?: 'small' | 'default' | 'large' | 'x-large';
  colorTheme?: 'severity' | 'nws' | 'meteoalarm' | 'eccc';  // the ladder every alert is painted from; 'nws' keys off event name (severity tier when unmatched), 'meteoalarm'/'eccc' key off tier
  providerColors?: boolean;    // undefined/false: ladder only; true: an alert carrying its issuer's published color (WeatherAlert.colorHint, a hex the adapter resolved) is painted in it. Defaults on under colorTheme: 'eccc'
  enhanceContrast?: 'off' | 'subtle' | 'strict';  // undefined/'subtle': per-event/per-theme WCAG boost, two tiers — text (icon/label, fails ~2:1) and progress-bar fill (stricter ~1.3:1); 'strict' tightens both tiers (text ~3:1, progress ~2:1) toward WCAG AA; 'off': raw theme hex. Applies to nws + meteoalarm themes.
  provider?: AlertProvider;    // 'nws' | 'bom' | 'meteoalarm' | 'pirateweather' | 'dwd' | 'nina' | 'meteoswiss' | 'eccc' | 'nsw_rfs' | 'inmet' | 'msn' | 'geosphere' | 'meteogal' | 'cap' — undefined: auto-detect
  deduplicate?: boolean;       // undefined/true: dedup on; false: off
  deduplicateHeadlines?: boolean; // undefined/true: filter redundant headlines; false: show all
  reformatText?: boolean;      // undefined/true: strip hard line wraps from alert text; false: preserve raw
  hideExpired?: boolean;       // undefined/true: hide expired alerts; false: show them (dimmed)
  hideNoAlerts?: boolean;      // undefined/false: show "No active alerts" banner; true: hide it
  unavailableBehavior?: 'message' | 'compact' | 'hide'; // how a dark source (unavailable/unknown with no parseable alerts) is signalled. With alerts on screen: undefined/'message' names it in a strip above them, 'compact' floats a corner dot. With none, both become a qualified "No active alerts". 'hide': no signal. Any signal keeps the card visible under hideNoAlerts. A stale source (source-health.ts: an nws_alerts 6.9+ sensor whose API Status sibling has been off 2 min) is signalled too, alerts or not, and named "not updating"
  showDetails?: boolean;       // undefined/true: show expandable detail panel; false: hide entirely
  expandDetails?: boolean;     // undefined/false: details collapsed behind toggle; true: details always visible, toggle removed
  showProvider?: boolean;      // undefined: the provider tag on the icon appears once the alerts on screen come from more than one provider (a merged row counts as two); true: always; false: never
  showMetadata?: boolean;      // undefined/true: show metadata grid in details; false: hide
  showDescription?: boolean;   // undefined/true: show description block in details; false: hide
  showInstructions?: boolean;  // undefined/true: show instructions block in details; false: hide
  showGeometry?: boolean;      // undefined/false: no mini-map; true: polygon (cap_alerts fetched by `geometry_ref`, nws_alerts 6.10+ inline; every ring merged into one outline) → bbox frame (cap_alerts, INMET) → marker at `point` (NSW RFS, cap_alerts point feeds) → the issuer's map picture (`mapImage`, BoM) → nothing
  geometryStyle?: 'shape' | 'map'; // undefined/'shape': offline outline/marker; 'map': raster tiles behind it (HA map_tiles proxy by default)
  geometryTileUrl?: string;    // geometryStyle: 'map' only — slippy-map template ({z}/{x}/{y}, optional {s}) replacing HA's map_tiles proxy; rendered as-is, no dark-theme inversion
  geometryTileAttribution?: string; // geometryStyle: 'map' only — credit shown over the map; defaults to '© OpenStreetMap contributors' ('© OpenStreetMap' with a custom URL)
  showMyLocation?: boolean;    // undefined/false: off; true: neutral ring at the reference point on the mini-map (opt-in: it draws the user's location)
  showSourceLink?: boolean;    // undefined/true: show "Open Source" link; false: hide (kiosk mode)
  timezone?: 'server' | 'browser'; // undefined/'server': HA server tz; 'browser': client tz
  allowDismiss?: boolean;      // undefined/false: no dismiss UI; true: per-alert dismiss gesture/button backed by browser-local dismissal list (keyed on entity-set hash). Re-surfaces automatically when severity/sentTs/endsTs/phase change
  showDismissUndo?: boolean;   // undefined/true: fire HA's hass-notification toast with Undo on dismiss; false: silent. Has no effect when allowDismiss is off
  dismissTrigger?: 'button' | 'swipe' | 'both';  // undefined/'button': × button only; 'swipe': left drag/swipe only — Pointer Events unify touch swipe and mouse click-drag, so this stays operable for desktop users (no button is rendered); 'both': drag + button. Requires allowDismiss: true
  dismissButtonStyle?: 'icon' | 'labeled';  // undefined/'icon': × icon only; 'labeled': neutral "Dismiss" pill positioned as window-decoration at the card's top-right (compact layout always shows icon-only). No effect when dismissTrigger: 'swipe'
}
```

## Development Environment

### Starting the dev container

```bash
npm run build
docker compose -f .docker/docker-compose.yml up
```

Home Assistant runs at http://localhost:8123. The two built files are volume-mounted read-only at `/config/www/weather-alerts-card.js` and `/config/www/weather-alerts-card-editor.js`. Rebuild on the host and hard-refresh the browser to see changes.

### A dev instance on another machine

The container does not have to run where the code is. For a Home Assistant reached over ssh, `npm run deploy:dev` builds and copies the two files into its `/config/www/` (`scripts/deploy-dev.sh`, rsync). Hard-refresh the browser afterwards, no restart is needed.

It reads `HA_DEV_SSH` (ssh target) and `HA_DEV_CONFIG` (the config directory on that host), plus `HA_DEV_RSYNC_PATH` when that directory is root-owned. The scripts that drive a live instance (`capture-editor.js`, `measure-render-rate.mjs`) take its address from `HA_URL` and default to `http://localhost:8123`. Keep all of these in `.envrc`, which is gitignored: they name one person's machines.

### First-time dev container setup

After the HA onboarding flow:

1. **Enable advanced mode**: click your user avatar (bottom-left) → toggle Advanced Mode on.
2. **Add card resource**: Settings → Dashboards → three-dot menu → Resources → Add Resource:
   - URL: `/local/weather-alerts-card.js`
   - Type: JavaScript Module
3. **Add card to a dashboard**: Overview → pencil icon → Add Card → search "Weather Alerts Card" or use Manual card with:
   ```yaml
   type: custom:weather-alerts-card
   entity: sensor.nws_alerts_alerts
   ```

### Installing the NWS Alerts integration in the dev container

The card needs the `sensor.nws_alerts_alerts` entity which comes from the [NWS Alerts custom integration](https://github.com/finity69x2/nws_alerts). To install it:

1. **Install HACS** (one-time):
   ```bash
   docker exec -it weather-alerts-card-ha bash
   wget -O - https://get.hacs.xyz | bash -
   ```
   Restart HA (Settings → System → Restart), then add HACS as an integration: Settings → Devices & Services → Add Integration → search "HACS" → follow the GitHub device code authorization flow. The HACS sidebar entry appears after this step.

2. **Install NWS Alerts**: HACS → Integrations → Explore & Download Repositories → search "NWS Alerts" → Download → restart HA again.

3. **Configure**: Settings → Devices & Services → Add Integration → search "NWS Alerts" → enter zone/county codes.

   **Important**: zone codes must be comma-delimited with **no spaces** (e.g. `COC059,COZ039,COZ239`). Adding spaces after commas (e.g. `COC059, COZ039`) causes the integration to silently return no alerts. Find your zone codes at https://alerts.weather.gov/.

## Documentation Site

A [VitePress](https://vitepress.dev) site under `docs/`, deployed to GitHub Pages at
`https://seevee.github.io/weather_alerts_card/`.

```bash
npm run docs:media    # regenerate figures → docs/public/img/ (scripts/build-docs-media.sh)
npm run docs:dev      # dev server with hot reload
npm run docs:build    # production build → docs/.vitepress/dist/
npm run docs:preview  # serve the production build
```

| File | Purpose |
|------|---------|
| `docs/.vitepress/config.mts` | Site config. **Must be `.mts`** — this package is CJS (no `"type": "module"`), so a `.ts` config is loaded as CommonJS and fails on VitePress's ESM-only export, same reason `rolldown.config.mjs` is `.mjs`. |
| `docs/*.md`, `docs/recipes/*.md` | Content: overview, getting-started, configuration, theming, providers, recipe pages, development. |
| `scripts/build-docs-media.sh` | Builds `dist/`, runs `screenshot.js` + `encode-adaptive-svgs.sh`, copies `img/` output into `docs/public/img/`. |
| `.github/workflows/docs.yml` | Pages build + deploy on push to `main` and `workflow_dispatch`. Installs Playwright Chromium; `build.yml`/`release.yml` stay Playwright-free. |

Conventions that are load-bearing:

- **`base` is `/weather_alerts_card/`.** Project Pages serve under the repo name; a wrong
  base 404s every asset. In Markdown, reference figures as `/img/<name>` — VitePress
  prepends the base itself, so writing the base explicitly doubles it.
- **Docs figures are not committed.** They are regenerated on every Pages build, and
  `docs/public/img/` plus `docs/.vitepress/{dist,cache}/` are gitignored. The only
  tracked figures are the six the README embeds, plus the editor figure
  (`img/editor-adaptive.svg` + `img/editor-light.webp`), which
  `scripts/capture-editor.js` photographs from a live HA (`npm run screenshot:editor`)
  and so cannot be rebuilt in CI: refresh it by hand when the editor layout changes.
- **`docs:media` must run before `docs:build`** on a fresh clone — VitePress hard-fails on
  an unresolvable image rather than warning.
- **`docs:media` dirties the six tracked figures.** Scene content is deterministic (frozen
  clock, fixed fixtures) but encoded bytes are not portable across Chromium/ImageMagick
  versions. `git restore img/` after a local run; refreshing the storefront is a
  release-time job. Harmless in CI, which commits nothing.
- **The motion capture is gated behind `DOCS_MOTION=1`,** off by default — still being
  tuned, and it needs both `ffmpeg` and `ffprobe` (`capture-tap-action.js` probes only for
  `ffmpeg`, so a runner with one and not the other throws rather than degrading).
- **Forum figures must cook under 500 px tall.** Discourse clamps every inline image to
  500 px high and scales the width to match, and its composer preview hides it. Every
  `PAIRS` line in `encode-adaptive-svgs.sh` carries a fifth field: the width the thread
  writes in its `![alt|WxH]` tag (690 full-width, 560 card-width) or `-` for a figure the
  threads never inline (docs-only, or a link-through target). The script fails when a
  declared figure would exceed the clamp, which gates both the Pages build and
  `release.sh`. Fix the harness, never the guard: landscape canvas, tighter padding, or a
  `-map` crop (the geometry sets, #321/#323).
- **VitePress 2 is an exact-pinned alpha.** 1.x pins Vite 5, and Dependabot could not
  clear the Vite 5 security alerts because `vitepress@1` and `@vitejs/plugin-vue@5` peer on
  it (#319). The 2.0 alphas ship roughly monthly; `dependabot.yml` ignores them so a bump
  is a deliberate PR checked against `npm run docs:build`, and the pin goes back to a
  caret once 2.0.0 is stable. Node 22+ is required; the workflows run Node 24.

Three surfaces consume these figures, which is why the pipeline looks the way it does:

1. **README** (the HACS storefront) — `hacs.json` sets `render_readme: true` and HACS
   validation requires the README to contain images, so it must stay self-sufficient. The
   docs site duplicates its content deliberately; do not thin the README to remove the
   duplication.
2. **The HA Community thread** — renders only Markdown `![alt|WxH](url)`. No `<picture>`,
   no `prefers-color-scheme`, no HTML.
3. **The docs site.**

Because of (2), the **adaptive SVGs must not be "optimized" into `<picture>` elements** —
a single self-adapting URL is the only way to get a theme-aware figure onto the forum.
And never link a reader *directly* at one: `raw.githubusercontent.com` serves SVG under
`default-src 'none'`, which blocks `img-src`, and these SVGs are nothing but two base64
`<image>` elements, so a direct link renders blank. Display the SVG, link to the light
WebP.

## Agent Rules

These rules apply to any autonomous agent working in this repository.

### Before editing
- Read every file before referencing or modifying it
- Read `AGENTS.md` for project context and conventions
- Do not invent architecture that doesn't exist in the repository

### Modifying code
- Only modify files identified as in-scope for the task
- Never introduce unrelated refactors or fix pre-existing issues outside changed files
- Do not change public interfaces without user confirmation
- Follow dependency order: types → utilities → core logic → UI → configuration → docs

### Verification
- Run `npm run build && npm run lint && npm test` before presenting results
- Build must pass; fix any new lint errors or test failures introduced

### Git discipline
- Never auto-commit, push, or open PRs — defer to the user
- Commit format: `type(scope): description` (types: feat, fix, docs, refactor, test, chore)
- Branch format: `feat/<slug>`, `fix/<slug>`, `chore/<slug>`

### Output
- Present results directly to the user
- Do not save artifacts to disk unless the user requests it

## Workflow

- `main` is protected: all changes go through PRs with required status checks (build, lint, test, HACS validation).
- Only squash merges are allowed — one commit per PR on `main`.
- Feature branches: `feat/<name>`, `fix/<name>`, `chore/<name>`, etc.
- Releases are two scripts: `scripts/release.sh` opens the release PR, `scripts/publish.sh` tags and publishes after merge (steps under HACS Distribution).
  - `release.sh` picks the version from conventional commits; `--alpha`/`--beta`/`--rc` cut a prerelease, and a prerelease with no commits after it promotes to its GA version.
  - `release.sh --dry-run` previews from `origin/main`; a real run requires a clean, synced `main` and passes lint, tests and the screenshot refresh first.

## HACS Distribution

- `hacs.json` — HACS manifest (name, filename).
- `.github/workflows/release.yml` — on GitHub Release publish: builds and attaches `dist/weather-alerts-card.js` and `dist/weather-alerts-card-editor.js` to the release.
- To release, run `scripts/release.sh` (steps 1-3) and, after the PR merges, `scripts/publish.sh X.Y.Z` (steps 4-5). What they do:
  1. Create `release/vX.Y.Z` branch from `main`.
  2. Bump the version in `package.json` and regenerate `CHANGELOG.md` with
     `npx git-cliff --config cliff.toml --tag vX.Y.Z --output CHANGELOG.md`.
     The file is generated from conventional commit subjects, never hand-edited;
     a `Closes #N` footer links the issue, and `feat!:` marks a breaking change.
  3. Commit, push, and open a PR to `main`. The PR body is the release notes:
     `release.sh` seeds it with the generated list, the narrative goes above
     that list before merge, and `publish.sh` ships the body verbatim. The
     generated list ends with a **New Contributors** section when a PR in the
     range is someone's first: git-cliff asks GitHub (`[remote.github]` in
     `cliff.toml`), so nothing is typed by hand; `publish.sh --new-contributor`
     is only for a credit the lookup cannot see.
  4. After merge: tag `main` as `vX.Y.Z`, push tag, create GitHub Release with `gh release create`.
  5. The release workflow attaches the built JS artifact.
- Users add this repo as a HACS custom repository (Frontend category).
