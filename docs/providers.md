# Providers

The card auto-detects a provider from the entity's attributes, so `provider:` is almost
never needed. Any integration producing a compatible data shape will work — the table
below lists the ones that are actually tested.

| Provider | Region | Tested integrations |
|----------|--------|---------------------|
| NWS | US | [finity69x2/nws_alerts](https://github.com/finity69x2/nws_alerts) |
| BoM | Australia | [bremor/bureau_of_meteorology](https://github.com/bremor/bureau_of_meteorology), [safepay/ha_bom_australia](https://github.com/safepay/ha_bom_australia) |
| MeteoAlarm | Europe | Built-in [meteoalarm](https://www.home-assistant.io/integrations/meteoalarm/) |
| DWD | Germany | Built-in [dwd_weather_warnings](https://www.home-assistant.io/integrations/dwd_weather_warnings/) |
| NINA | Germany (civil protection) | Built-in [nina](https://www.home-assistant.io/integrations/nina/), or [seevee/cap_alerts](https://github.com/seevee/cap_alerts) with its BBK provider for polygons and CAP detail — see [below](#nina-german-civil-protection) |
| MeteoSwiss | Switzerland | [izacus/hass-swissweather](https://github.com/izacus/hass-swissweather) |
| ECCC | Canada | [seevee/cap_alerts](https://github.com/seevee/cap_alerts), set up with its ECCC provider, or the built-in [environment_canada](https://www.home-assistant.io/integrations/environment_canada/) — see [below](#canada-eccc-via-cap-alerts) |
| NSW RFS | Australia (NSW) | Built-in [nsw_rural_fire_service_feed](https://www.home-assistant.io/integrations/nsw_rural_fire_service_feed/) |
| INMET | Brazil | [sigrist/inmet](https://github.com/sigrist/inmet) |
| PirateWeather | Global | [Pirate-Weather/pirate-weather-ha](https://github.com/Pirate-Weather/pirate-weather-ha) |
| MSN Weather | Global | [42bios/ha-msn-weather](https://github.com/42bios/ha-msn-weather) |
| GeoSphere | Austria | Built-in [geosphere_austria_warnings](https://www.home-assistant.io/integrations/geosphere_austria_warnings/), Home Assistant 2026.12 and later — see [below](#geosphere-austria) |
| MeteoGalicia | Galicia (Spain) | [iago-veiga/ha-meteogal](https://github.com/iago-veiga/ha-meteogal) — see [below](#meteogalicia-galicia-spain) |
| CAP Alerts | Multi-region | [seevee/cap_alerts](https://github.com/seevee/cap_alerts) |

## How auto-detection works

Each provider has an **adapter** that converts raw entity attributes into one normalized
alert shape, which is all the card UI ever consumes. Detection is by attribute
signature — NWS by its `Alerts` array, BoM by `warnings`, DWD by `warning_count` plus
`region_name`, MeteoAlarm by its awareness-level attribute, NINA by `recommended_actions`
plus `affected_areas`, PirateWeather by its attribution string, and so on.

Set `provider:` explicitly only if you have a reason to override this.

## Per-provider notes

### NWS (US)

```yaml
type: custom:weather-alerts-card
entity: sensor.nws_alerts_alerts
```

Severity and certainty both come straight from the feed. Zone codes must be
comma-delimited with **no spaces** when configuring the integration itself
(`COC059,COZ039`); spaces make it silently return nothing.

From NWS Alerts 6.10 each alert carries its UGC codes, so `zones` works: a card on a
sensor that covers several counties can show just one of them. NWS codes an alert by
county (`COC059`, flood products mostly) or by forecast zone (`COZ039`, most others),
never both, so list both forms for one place:

```yaml
type: custom:weather-alerts-card
entity: sensor.nws_alerts_alerts
zones: [COC059, COZ039]
```

Before 6.10 the integration sends no zone codes and `zones` hides every alert. Update
the integration first, or filter with `eventCodes`.

From NWS Alerts 6.9 each alert also shows a phase badge (New, Continued, Extended,
Expanded, Corrected, Expiring), read from the alert's VTEC action. Products without
VTEC, such as air quality alerts, show none.

From NWS Alerts 6.10 the sensor carries the polygon NWS draws for a warning. With
`showGeometry: true` the details show it as the
[mini-map](/configuration#affected-area-mini-map) outline, with nothing fetched. Flood and
storm-based warnings have one. Most alerts are issued for whole zones and have none, so
they show no map. When the card merges several warnings into one row, the map draws each
warning's polygon.

From NWS Alerts 6.9 a zone or GPS sensor stays available through an NWS API outage. It
keeps its last alerts and drops each one as it ends. The card watches the integration's
API Status sensor for this: once it has been off for two minutes, the
[broken-source badge](/configuration#broken-sources) names the integration's device as not updating,
above any alerts it still holds. A shorter gap shows nothing, since a single missed poll
is routine. This needs the API Status sensor enabled, which it is by default. A
tracker-mode sensor goes unavailable on a failed poll and is flagged the usual way.

NWS descriptions arrive hard-wrapped at 69 characters, a teletype legacy. `reformatText`
(on by default) strips those breaks while preserving real paragraphs.

### BoM (Australia)

```yaml
type: custom:weather-alerts-card
entity: sensor.sydney_warnings
provider: bom
```

Both integrations moved to BoM's new API in their 2.x releases, after the old one stopped
answering in December 2026. The card reads either.

Cancelled warnings are filtered out. Severity is **inferred** from the warning's title and
type, so badges render with a tilde (`~Moderate`). The exception is BoM's own severity
code: when it names a tier (`EXT`, `SEV`) the badge is BoM's own and has no tilde. A
heatwave warning says how severe it is nowhere else. bureau_of_meteorology passes the
codes on as `severity_code`, ha_bom_australia as `severity` from 2.2.1; on an older
ha_bom_australia every heatwave warning shows as minor.

Phase badges (New, Updated, Final) come from the feed's lifecycle field. `issue_time` is
used as the onset, since BoM issues warnings when the threat is already imminent. The
area is BoM's `sub_title`: the state's name on a state-wide warning, the districts or
river reach on a local one. The source link opens the warning's own page on bom.gov.au
for the kinds that have one, and the warnings page for the rest.

Some titles carry the warning's name and its phenomena together, as two marked-up
paragraphs or, from bureau_of_meteorology 2.1, as one line. The card shows the name as
the title and the phenomena as the headline: "Detailed Severe Thunderstorm Warning", then
"for INTENSE RAINFALL, DAMAGING WINDS and LARGE HAILSTONES".

The event code is BoM's product type code, so `eventCodes` and `excludeEventCodes` take
`WFL` (flood warning), `WFT` (flood watch), `WST` (severe thunderstorm), `WSW` (severe
weather), `WHW` (heatwave), `WFW` (fire weather), `WMS` (marine wind), `WOW` (ocean
wind), `WHS` (hazardous surf), `WCH` (coastal hazard), `WFR` (frost), `WSG` (sheep
graziers), `WTC` (tropical cyclone), `WTW` (tsunami), `WBU` (bushwalkers) and `WRW`
(road weather). `excludeEventCodes: [WSG]` drops the sheep graziers warnings.

On bureau_of_meteorology 2.1 and later the card also takes the integration's icon for
the warning kind and, where it sends one, its link to the warning's page.

::: warning Do not set `zones` on BoM
The new API carries no zone codes (the old one had `area_id`), and `zones` hides every
alert without a matching code. Each sensor is already scoped to its own location.
:::

The warnings list carries no warning text, only titles, times and the lifecycle phase,
so by default the detail panel has no description or instructions. bureau_of_meteorology
2.1 and later can fetch the text: turn on **warning enrichment** in the integration's
options, and the card shows BoM's summary, weather situation and details as the
description, closing with when the next warning is due, and its safety advice as the
instructions. With `showGeometry: true` the details also show BoM's map of the warned
area, for the warnings that have one. ha_bom_australia has no such
option.

Any other sensor that carries text on each warning gets it shown too: `description` as
sent, `advice` as the instructions (`instructions` when `advice` is absent), and
`area_name` as the area. Nothing is filled in when those fields are missing.

### MeteoAlarm (Europe)

```yaml
type: custom:weather-alerts-card
entity: binary_sensor.meteoalarm
colorTheme: meteoalarm
```

The MeteoAlarm integration exposes a `binary_sensor` with flat attributes and returns
**one alert per entity** — an upstream library limitation, not a card one. For full
multi-alert European coverage, ingest the same feeds through
[CAP Alerts](#cap-alerts-multi-region) instead.

Alert text arrives in whatever language the platform's `language:` option selects, which
defaults to English. See [Alert text in your own
language](./recipes/alert-language) for that setting and for the title caveat, which
depends on your national service rather than on MeteoAlarm.

### DWD (Germany)

```yaml
type: custom:weather-alerts-card
entity: sensor.dwd_weather_warnings_hamburg_current
```

DWD splits current and advance warnings across two sensors. Merge them:

```yaml
type: custom:weather-alerts-card
entity: sensor.dwd_weather_warnings_current
entities:
  - sensor.dwd_weather_warnings_advance
```

The adapter only reads the flat `warning_count` / `warning_N` shape, so any source you can
reshape into it works with `provider: dwd`. The [GeoSphere Austria
recipe](./recipes/geosphere-austria) does exactly that for Austrian municipality warnings
on a Home Assistant older than 2026.12. From 2026.12 the card reads the built-in
integration directly, see [GeoSphere (Austria)](#geosphere-austria).

### NINA (German civil protection)

NINA's civil-protection messages get their own icons: drinking water, smoke, fire, a
bomb disposal, an evacuation, a power cut, a dead emergency line, and so on. NINA passes
no hazard code through, so the card reads the hazard off the German headline. A message
it cannot place gets a megaphone, or a police badge when it comes from the police.
Weather warnings relayed from DWD keep their weather icons.

NINA is the BBK's national warning app. It carries far more than weather: DWD storm and
heat warnings, LHP flood warnings, and MoWaS / KATWARN / BIWAPP civil-protection messages
(evacuations, hazmat, utility outages) all arrive on the same feed.

Two routes work. The built-in `nina` integration is the one most people already have.
[CAP Alerts](https://github.com/seevee/cap_alerts) with its **BBK** provider reads the
same feed and adds the warning polygon for the mini-map plus raw CAP certainty and
urgency; set it up like any other [CAP Alerts](#cap-alerts-multi-region) device.

#### Built-in `nina` integration

The integration creates one `binary_sensor` per region **per message slot**, and the slots
are pre-created empty. Point the card at the NINA **device** rather than hand-listing
slots — it picks up each slot as a warning lands in it and drops it again when the slot
clears:

```yaml
type: custom:weather-alerts-card
device: 8f2c1e04a9b7d3651fa0c8e29d47b5a3
```

Pick it from the editor's **Alert devices** selector, which lists NINA devices beside CAP
Alerts ones. Two regions are two devices; list the second under `devices:`.

Listing the slot entities directly works too, and is what you want if you only care about
the first slot or two:

```yaml
type: custom:weather-alerts-card
entity: binary_sensor.mittelfranken_warnung_1
entities:
  - binary_sensor.mittelfranken_warnung_2
  - binary_sensor.mittelfranken_warnung_3
```

An empty slot reports `off` with no attributes, which the card reads as "no active alerts"
— an all-quiet NINA region is never flagged as an unavailable source. The per-slot
diagnostic sensors the integration also creates (`sensor.*_headline_1`,
`sensor.*_severity_1`, …) hold one value each and are ignored.

Severity is the CAP vocabulary verbatim, so badges render without the inferred-value
tilde, and real `start` / `expires` timestamps drive the progress bar. Row titles are
lifted out of the DWD headline template — "Amtliche WARNUNG vor extremer HITZE" titles
the row "Extremer Hitze" and keeps the full headline underneath. Headlines from the
non-DWD senders are free prose and pass through unchanged. The integration publishes no
geometry, so `showGeometry` has nothing to draw on this route.

NINA relays DWD's weather warnings word for word, so a card that reads both DWD and NINA
would show those twice. The card matches the pair on headline and description text and
keeps the DWD row, whichever is listed first: NINA starts a relayed warning at the time
the message was sent, where DWD gives the time the weather begins. NINA's own messages
(civil protection, floods) are untouched. See
[Duplicates across providers](/configuration#duplicates-across-providers).

::: info Home Assistant 2026.11 and later
Core removed the warning text from the NINA binary sensor
([core#161882](https://github.com/home-assistant/core/pull/161882)); a slot now carries
only the warning's `id`. From card **3.10** the card asks the integration for the rest
through its `nina.get_details` action: once per warning, for all your slots in one call,
shared by every card on the dashboard, then again every 15 minutes while the warning
stands. Nothing to configure. If that call fails, the slot
shows as an unavailable source and the card tries again after five minutes, so a live
warning never reads as "no active alerts".

Card 3.9.2 shows such a slot as an unavailable source and cannot display the warning.
Earlier versions show "no active alerts", so update.
:::

### MeteoSwiss (Switzerland)

```yaml
type: custom:weather-alerts-card
entity: sensor.weather_warnings_at_8000
```

Point the card at `sensor.weather_warnings_at_<postcode>`. Severity comes from an
integer level; there is no certainty field.

### NSW RFS (Australian bushfire)

The `nsw_rural_fire_service_feed` integration creates one `geo_location.*` entity per
active incident, and that set churns constantly as fires start and clear. Rather than
hand-listing volatile entity ids, point the card at the feed:

```yaml
type: custom:weather-alerts-card
sources:
  - nsw_rural_fire_service_feed
```

`nsw_rural_fire_service_feed` is the `source` state attribute each incident entity
carries, so the value maps one-to-one to what you see on the entity. In the visual
editor this is the **Auto-collect from installed feeds** checkbox. You can still
hand-list specific incidents under `entities:`, or group them with `device:`, for a
fixed subset.

Severity comes straight from the incident `category` — the Australian Warning System
ladder (Emergency Warning / Watch and Act / Advice). Two consequences worth knowing:

- Incidents have **no real expiry**, so the card shows an honest "ongoing" state with no
  progress bar rather than inventing a countdown.
- `showGeometry` draws a **marker**, not an outline — the entity carries only a point, the
  integration discards the fire-ground polygon. Pair it with `geometryStyle: map` for
  terrain and `showMyLocation: true` for a you-are-here ring in the same frame.

That point does drive one thing: `maxDistanceKm` trims a statewide feed to incidents
within a given number of kilometres of your Home Assistant home location (or of a
`myLocationEntity`). It is opt-in, always expressed in km in YAML, and has no effect on
area-warning providers.

```yaml
type: custom:weather-alerts-card
sources:
  - nsw_rural_fire_service_feed
maxDistanceKm: 50
```

::: warning The card filter only narrows — check the integration's radius first
`nsw_rural_fire_service_feed` has its own `radius` option, **default 20 km**, measured from
the same Home Assistant home location. Incidents beyond it never reach the card at all, so
`maxDistanceKm` can only trim that set further, never widen it. On the default, a card set to
`maxDistanceKm: 50` changes nothing — raise the integration's `radius` to see incidents
further out. The card-side filter is for narrowing per card without touching the integration.
If the platform's `latitude`/`longitude` differ from HA home, set `myLocationEntity` to a zone
at the platform's coordinates so the card measures from the same origin.
:::

### INMET (Brazil)

The [sigrist/inmet](https://github.com/sigrist/inmet) integration creates one
`geo_location.*` entity per active INMET alert and stamps each entity with
`source: inmet`. Point the card at that feed so alert entities can appear and
clear without updating YAML:

```yaml
type: custom:weather-alerts-card
sources:
  - inmet
```

Severity comes from INMET's textual `severity` field. The adapter maps `Perigo
Potencial` to moderate, `Perigo` to severe, and `Grande Perigo` to extreme.
`risks` render as the description, `instructions` render as the action text, and
the alert URL opens the matching INMET aviso page. Set `providerColors: true` to paint
each alert in the color INMET published for it (`aviso_cor`).

Recent versions of the integration publish `updated_at`, an `area` description,
and a compact `bbox` around the alert's real extent. The card uses the issued
time and area text, and `showGeometry` draws the bounding-box frame. INMET
alerts are area warnings, so they have no incident marker, distance row, or
`maxDistanceKm` filtering.

### PirateWeather

```yaml
type: custom:weather-alerts-card
entity: sensor.pirateweather_alerts
```

### GeoSphere (Austria)

```yaml
type: custom:weather-alerts-card
entity: sensor.wien_active_warning_level
entities:
  - sensor.wien_advance_warning_level
```

From card **4.0**, on Home Assistant **2026.12** or later, the built-in
[geosphere_austria_warnings](https://www.home-assistant.io/integrations/geosphere_austria_warnings/)
integration works with no extra setup. It names its entities after the municipality, so
yours will differ from the example. Warnings are per municipality, one level finer than
the district-level MeteoAlarm feed.

The integration publishes two level sensors per location. Each shows a single warning,
the one it ranks first, and no text. The full lists come from its `get_warnings` action,
which the card calls for you: the active sensor gets every warning in force and the
advance sensor every warning still ahead, with GeoSphere's own text, impacts and
recommendations. List both sensors to see both. The two count sensors hold nothing the
card reads.

The card asks when the warning a sensor shows changes, and every 15 minutes while it
stands. When one of a location's two sensors changes, the card asks the other again too,
so a warning that moves from advance to active behind a higher one stays on the card. A
second warning that arrives behind an unchanged first one, with neither sensor changing,
appears within 15 minutes, not at once. If the call fails, the sensor shows as an unavailable
source and the card tries again after five minutes. That is also what you see on a Home
Assistant older than 2026.12, which has the sensors and no action. The
[GeoSphere Austria recipe](./recipes/geosphere-austria) covers those installs.

The integration asks GeoSphere for English text, whatever language Home Assistant is set
to. The event name is the title line of the warning; an automatic thunderstorm warning
has no title, only a sentence ("Expect Thunderstorms."), so it is named from its type
with the sentence as the headline. `eventCodes` matches the warning type (`storm`,
`rain`, `snow`, `black_ice`, `thunderstorm`, `heat`, `cold`). For German text, use the
[recipe](./recipes/geosphere-austria) or [CAP Alerts](https://github.com/seevee/cap_alerts)
with its GeoSphere provider.

### MeteoGalicia (Galicia, Spain)

```yaml
type: custom:weather-alerts-card
entity: sensor.a_coruna_warning_level
entities:
  - sensor.a_coruna_upcoming_warning_level
  # a marine zone, if you added one
  - sensor.coruna_noroeste_mar_warning_level
  - sensor.coruna_noroeste_mar_upcoming_warning_level
providerColors: true
```

The [MeteoGal](https://github.com/iago-veiga/ha-meteogal) custom integration, 2027.1.0
or later, reads MeteoGalicia, the Galician regional weather service. Each location (a
concello) is a device, and so is each marine zone you add for wind-at-sea and wave
warnings, which MeteoGalicia issues per sea zone and never assigns to a concello. Entity
ids follow your Home Assistant language, so yours will differ from the example.

Each device has two level sensors, current and upcoming, and they work as GeoSphere's
do. Each shows a single warning and no list; the card calls the integration's
`get_warnings` action for the rest, and hands the current sensor every warning in force
and the upcoming sensor every warning still ahead. List both to see both. A sensor in
`none` has nothing to show and is not asked. The count and air quality sensors hold
nothing the card reads.

The card asks when the warning a sensor shows changes, and every 15 minutes while it
stands. When one of a location's two sensors changes, the card asks the other again too,
so a warning that moves from upcoming to in force behind a higher one stays on the card.
A second warning that arrives behind an unchanged first one, with neither sensor
changing, appears within 15 minutes, not at once. If the first call fails, the
sensor shows as an unavailable source; if a later one fails, the card keeps the warnings
it had. Either way it tries again after five minutes.

The event name is MeteoGalicia's own name for the warning type, in the language the
integration fetches (Galician or Spanish); a warning whose type the bulletin no longer
names gets an English name from the type. The area line is the zone the warning was issued for,
which is often wider than the concello ("Noroeste de A Coruña"), or the marine zone.
MeteoGalicia's levels are yellow, orange and red; under the default `severity` theme,
yellow (moderate) paints orange. `providerColors: true` paints MeteoGalicia's own
colours, the ones of its warnings feed, and `colorTheme: meteoalarm` the MeteoAlarm
ones. The warning type is the integration's own slug, not a
code MeteoGalicia publishes, so the card sets no event code: `eventCodes` hides every
MeteoGalicia warning and `excludeEventCodes` leaves them alone.

### MSN Weather

```yaml
type: custom:weather-alerts-card
entity: sensor.upper_east_side_alerts
```

The [MSN Weather integration](https://github.com/42bios/ha-msn-weather) names its entities
after the location, so yours will differ from the example. It lists its alerts on two
entities, the alerts count sensor and the "alert active" binary sensor. Either works.
Severity comes from MSN's `significance` code (red, orange, yellow, blue), so it holds in
any language the integration is set to. MSN republishes the national services' alerts, so on a card that also reads the
issuing service the issuer's copy is the one kept. The issuing agency is shown as a
`Source:` line under the alert text.

### CAP Alerts (multi-region)

The [CAP Alerts integration](https://github.com/seevee/cap_alerts) creates **one sensor
per active alert** under a Home Assistant device. Point the card at the device and it
picks up every active alert automatically, re-discovering them as alerts are issued and
cleared:

```yaml
type: custom:weather-alerts-card
device: 1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d
```

Pick the device from the editor's **Alert devices** selector rather than hand-typing the
id. `device` can coexist with `entities:` for mixed setups.

Every CAP Alerts entry is one provider for one scope, so a second location or a second
provider is a second device. Add it under `devices:` and the card merges them. An alert
both devices carry (a home zone and a GPS tracker that overlap) is shown once, and a
device that goes dark is named on its own while the other keeps serving:

```yaml
type: custom:weather-alerts-card
device: 1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d      # NWS, home zone
devices:
  - 9f8e7d6c5b4a39281706f5e4d3c2b1a0    # NWS, GPS tracker for the car
  - 0a1b2c3d4e5f60718293a4b5c6d7e8f9    # GDACS, worldwide
```

The device selector is multi-select and writes this shape: first pick to `device`, the
rest to `devices`.

It ingests any CAP 1.2 feed — NWS, ECCC, MeteoAlarm, and the WMO Severe Weather
Information Centre firehose for countries with no dedicated integration. Because it
carries raw CAP fields and the original alert polygons, it is the only source that
unlocks the `showGeometry` mini-map, and the only one with a per-alert entity for
`tap_action: more-info` to target.

Some of its feeds mark **where an incident is** as well as, or instead of, the area it
covers: the Australian state feeds (NSW RFS, Queensland, WA, Tasmania) put a location
marker on every fire and a fire-ground polygon on about half of them. The integration
publishes the marker in `points`, and the card reads a single marker as the alert's
`point`, so `maxDistanceKm` and the distance row work on those entities exactly as they
do for the `nsw_rural_fire_service_feed` route. A marker-only alert draws the same
synthesized town-scale frame a point incident gets; one with a polygon keeps the
polygon as its frame.

## Canada: ECCC via CAP Alerts

For Environment and Climate Change Canada alerts,
[CAP Alerts](https://github.com/seevee/cap_alerts), set up with its ECCC provider, is the
source to use. It ingests the NAAD CAP firehose, creating one sensor per active alert under a
device. That carries **raw** CAP severity and certainty, preserves the original
multi-region polygons, and unlocks the affected-area mini-map.

```yaml
type: custom:weather-alerts-card
device: 1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d
colorTheme: eccc      # ECCC's official red/orange/yellow/grey palette
showGeometry: true    # affected-area mini-map
```

The card detects these entities as CAP Alerts (`cap`), so leave `provider:` unset.
`provider: eccc` is for the HACS `environment_canada` fork; the card ignores it on a CAP
Alerts entity.

### Built-in `environment_canada`

From card **3.10** the built-in integration works with no extra setup. It publishes five
count sensors per location (warnings, watches, advisories, statements, endings) and serves
the alerts themselves through its `get_alerts` action, which the card calls for you. List
the sensors you want:

```yaml
type: custom:weather-alerts-card
entity: sensor.ottawa_warnings
entities:
  - sensor.ottawa_watches
  - sensor.ottawa_advisories
  - sensor.ottawa_statements
colorTheme: eccc      # ECCC's official red/orange/yellow/grey palette
```

Each sensor shows its own list, so listing all of them never shows an alert twice.
`sensor.*_endings` holds alerts that have ended; leave it out unless you want those. The
card asks each time a sensor's alerts change and every 15 minutes while they stand, and
every card on the dashboard shares the answer. If the call fails, the sensor shows as an
unavailable source and the card tries again after five minutes.

List the sensors, not the device. The integration's device also holds its weather
sensors, and the card would read a resting one as a fault.

CAP Alerts is still the route to prefer where you can install it:

| | CAP Alerts (ECCC provider) | Built-in `environment_canada` |
|---|---|---|
| Feed | NAAD, the national CAP firehose | GeoMet WFS, which lags and truncates it |
| Map | The alert's own polygons | None |
| Severity and certainty | Raw CAP values | Derived from colour, type and impact |
| Start and end time | The CAP onset and end, where the message has them | The hazard's start and end from Home Assistant 2026.12. Once the hazard is underway, each update from ECCC moves the start to the time of that update. On earlier versions, the time the alert was published and the time the bulletin lapses, so there is no "starts in" phase |
| Instructions | The CAP instruction text, where the message has one | None |
| Entities | One per alert, for automations and `tap_action: more-info` | Five counters |

### The HACS `environment_canada` fork

::: warning Deprecated in 4.0
The card reads the fork's sensors until 5.0 and no longer. The built-in
`environment_canada` integration now gives the card the same alerts, and CAP Alerts
gives it more. The visual editor shows a notice on a card that still reads a fork
sensor.
:::

The fork publishes the alerts as attributes, and the card still reads them
(`provider: eccc`). It is a stop-gap its own maintainer would rather not keep running
(see [discussion #3130](https://github.com/orgs/home-assistant/discussions/3130)), and it
overrides the core integration's domain. Out of respect for that, ECCC users are not
routed to it.

::: warning If you also run `environment_canada` for weather
Its alert list (GeoMet WFS, filtered by a point-in-polygon test against your
coordinates) will not line up with CAP Alerts' (NAAD CAP polygons, ingested directly).
The WFS feed lags and truncates NAAD coverage, so an alert can appear in one and not the
other. That is upstream behaviour, not the card.
:::

## Data fidelity

Severity and certainty badges are always localized to your configured language. When a
value was inferred by the card's adapter logic (rather than provided directly by the
alert source), it is rendered with italic text and a tilde prefix (`~Moderate`) so you
can tell at a glance which badges reflect actual provider data.

The matrix below is the per-provider capability table from
[weather_alerts_card#205](https://github.com/seevee/weather_alerts_card/issues/205): how
each source reaches the card, what shape it carries, where its severity really comes
from, and which filters can act on it. Alerts that arrive through CAP Alerts all look
the same to the card (`provider: cap`), so read the row for the provider your CAP Alerts
device was set up with. "Never marked" in the severity column means the value is derived
upstream and the card cannot tell, because CAP Alerts does not yet carry a
derived-severity flag.

Route says how the alert reaches the card. A **card adapter** reads an integration's
entities directly, almost always from their attributes. Where the row says **from an
action**, the integration serves the alert through an action and the card fetches it:
once per alert, outside render, shared by every card on the dashboard. Until that answer
arrives, and while a call fails, the entity shows as an unavailable source. **cap_alerts**
rows arrive through the CAP Alerts integration, one entity per alert.

Geometry is a tier: **polygon** (CAP Alerts: fetched out of band by `geometry_ref`, with
`bbox` drawn meanwhile; NWS Alerts 6.10+: carried on the sensor and drawn at once), **point** (a single marker, the origin of `maxDistanceKm`,
`sortOrder: distance` and the distance row) or **none**. Filters: **Z** `zones`, **E**
`eventCodes` / `excludeEventCodes`, **S** `minSeverity`, **D** `maxDistanceKm` and
`sortOrder: distance`, **X** `hideExpired`. `zones` and `eventCodes` hide every alert
that carries no matching value, so a row that says a filter "hides everything" means do
not set it for that source.

| Provider | Route | Geometry | What the shape is | `point` | Severity | Certainty | Filters that act |
|---|---|---|---|---|---|---|---|
| NWS | card adapter (`nws_alerts`) | polygon or none (NWS Alerts 6.10+) | The warning's own polygon where NWS draws one (flood and storm-based warnings), carried on the sensor; zone-based alerts carry no shape | no | Raw `Severity`; tilde when missing or unknown | Raw `Certainty` | Z (UGC, NWS Alerts 6.10+; hides everything before that), E (`NWSCode`), S, X |
| BoM | card adapter (`bureau_of_meteorology`, `ha_bom_australia`) | none | — | no | BoM's own severity code when it names a tier (`EXT`, `SEV`; bureau_of_meteorology, ha_bom_australia 2.2.1+), no tilde. Otherwise inferred from the title, then the type; always tilde | Absent | E (BoM's type code, e.g. `WHW`), S, X. Z hides everything: BoM's new API has no zone codes |
| MeteoAlarm | card adapter | none | — | no | Raw `awareness_level`, else `severity`; tilde only when both are absent | Raw `certainty` | S, X |
| DWD | card adapter (`dwd_weather_warnings`) | none | — | no | Raw integer `level`; the colour-hex fallback is not marked | Absent | E (numeric DWD id), S, X |
| NINA, built-in | card adapter (`nina`), from an action on HA 2026.11+: `nina.get_details`, card 3.10 and later | none | NINA publishes no geometry | no | Raw CAP `severity`, never marked (the integration substitutes `Unknown`) | Absent | S. X where the warning carries an expiry |
| MeteoSwiss | card adapter (`meteoswiss`) | none | — | no | Raw integer level | Absent | E (the warning type name, e.g. `Wind`, not a code), S, X |
| ECCC, built-in | card adapter (`environment_canada`), from an action: `get_alerts`, card 3.10 and later | none | — | no | Derived, the highest of `color`, `type`, `impact`; tilde only when all three are absent | Mapped from `confidence`; no badge when it is missing | E (`alert_code`), S, X |
| ECCC, HACS fork | card adapter (`environment_canada` fork) | none | — | no | Derived, the highest of `color`, `type`, `impact`; tilde only when all three are absent | Mapped from `confidence`; no badge when it is missing | E (`alert_code`), S, X |
| NSW RFS | card adapter (`geo_location`, `nsw_rural_fire_service_feed`) | point | The incident's location marker; the integration discards the fire-ground polygon | yes | Raw `category` (Australian Warning System); tilde on an empty or unrecognised value | Absent | D, S. X never acts (no expiry). The integration's own radius, 20 km by default, applies first |
| INMET | card adapter (`geo_location`, `inmet`) | bbox | The alert's published affected-area bounds | no | Raw `severity` text; the colour fallback is tilde | Absent | S, X |
| PirateWeather | card adapter | none | — | no | Raw `severity`; tilde when empty or unknown | Absent | S, X |
| MSN Weather | card adapter (`msn_weather`) | none | — | no | Raw `significance` code (R, O, Y, B), else the `severity` or `level` text; tilde when neither is recognised | Absent | S, X |
| GeoSphere, built-in | card adapter (`geosphere_austria_warnings`), from an action on HA 2026.12+: `get_warnings`, card 4.0 and later | none | — | no | Raw `level` (yellow moderate, orange severe, red extreme) | Absent | E (the warning type: `storm`, `rain`, `snow`, `black_ice`, `thunderstorm`, `heat`, `cold`), S, X |
| MeteoGalicia | card adapter (`meteogal`), from an action: `get_warnings`, card 4.0 and later | none | — | no | Raw `level` (yellow moderate, orange severe, red extreme) | Absent | S, X. E hides everything: the warning type is the integration's own slug, not an issuer code, so the adapter sets none |
| CAP Alerts: NWS | cap_alerts (zone, GPS, tracker) | polygon or none | The warning's own polygon on storm-based warnings; zone-based alerts carry no shape, only `geocodes.UGC` | no | VTEC significance (warning severe, watch moderate, advisory minor; tornado and extreme-wind warnings extreme), else CAP; never marked | Raw CAP | Z (UGC, SAME), E (`parameters.NationalWeatherService`, `parameters.SAME`; the 1.x `event_code_*` keys still read), S, X |
| CAP Alerts: ECCC | cap_alerts (province, GPS, tracker) | polygon | Severe thunderstorm and tornado warnings: the forecaster-drawn threat area; everything else the union of the zone polygons | rare (zero-radius circles) | Raw CAP; never marked | Raw CAP | Z (CLC, SGC), S, X. E hides everything: the CAP-CP event code lives in `parameters` |
| CAP Alerts: MeteoAlarm | cap_alerts (country, region, GPS, tracker) | none in practice | Feeds publish EMMA region codes, not polygons (0 across ~5,900 areas sampled) | no | Awareness colour (yellow moderate, orange severe, red extreme), else CAP; never marked. The colour also drives the `meteoalarm` palette | Raw CAP | Z (EMMA_ID, NUTS), S, X. E hides everything |
| CAP Alerts: WMO | cap_alerts (source, GPS, tracker, geocode prefix) | source-dependent | The CAP `<polygon>` union where the authority publishes one; many publish none | zero-radius circles, source-dependent | Raw CAP; never marked | Raw CAP | Z (whatever the source publishes), S. X where the authority publishes an expiry (Macao and Curaçao never do). E hides everything |
| CAP Alerts: GDACS | cap_alerts (global, GPS, tracker) | polygon | Impact rings by alert level, forecast cones and wind radii excluded; an intensity circle for earthquakes | yes, the event centroid | Synthesised from the GDACS alert level (Green minor, Orange severe, Red extreme); the CAP body's own severity is not used; never marked | Raw CAP | D, S. Z hides everything (no geocodes), E hides everything, X never acts (no expiry) |
| CAP Alerts: BBK / NINA | cap_alerts (district, GPS, tracker) | polygon | The warning polygon from BBK's per-warning GeoJSON | no | Raw CAP; never marked | Raw CAP | S. X for DWD relays and all-clears; MoWaS warnings carry no expiry. Z and E hide everything |
| CAP Alerts: Australia | cap_alerts (state) | polygon or point | The fire-ground polygon where the agency draws one, about half the time, else the incident marker | yes, the incident's street-address marker | Australian Warning System tier (Emergency Warning extreme, Watch and Act severe, Advice moderate, the informational tiers minor); never marked | Raw CAP, near-uniform | D, S. X never acts (expiry is blank by design). Z hides all but the one state code; E hides everything |
