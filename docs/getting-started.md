# Getting Started

## Quick start

1. Install a weather alerts integration for your region — see [Providers](./providers).
   Country not listed? [CAP Alerts](https://github.com/seevee/cap_alerts) reads about 100
   more national weather services through its WMO provider.
2. Install this card via HACS: search **Weather Alerts Card**.
3. Add it to your dashboard and select your alert entity.

That is usually the whole job. The card auto-detects which provider an entity belongs
to from its attributes, so a minimal config is just an entity:

```yaml
type: custom:weather-alerts-card
entity: sensor.nws_alerts_alerts
```

::: tip Order matters
Install the integration **first**. Without an alert entity to point at, the card has
nothing to render and the entity picker will look empty.
:::

## Installation

Requires Home Assistant **2026.7** or newer. On an older core, HACS offers the last
release that still supports it.

### HACS (recommended)

[![Open your Home Assistant instance and open a repository inside the Home Assistant Community Store.](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=seevee&repository=weather_alerts_card)

Click **Download**, then **Reload** when prompted. HACS manages the dashboard resource
for you — there is nothing further to register.

### Manual

1. Download `weather-alerts-card.js` and `weather-alerts-card-editor.js` from the
   [latest release](https://github.com/seevee/weather_alerts_card/releases/latest).
2. Copy both to `config/www/`. The second file is the visual editor; without it the card
   still works and is edited as YAML. Releases before 3.10 ship one file with the editor
   inside it, so there is no second file to copy.
3. Add it as a resource: **Settings → Dashboards → Resources** →
   URL `/local/weather-alerts-card.js`, Type **JavaScript Module**.

## Adding the card

Use the visual editor — every option is exposed there, and the entity picker only
offers entities the card can actually read. **Add Card → search "Weather Alerts
Card"**.

![The visual editor: the Source panel open, with Filtering, Appearance, Detail Panel, Behavior, Dismissal and Advanced collapsed below it, each naming the settings that differ from the defaults](/img/editor-adaptive.svg)

Settings are grouped into panels. Source is open; the rest start collapsed, and a
collapsed panel's header names the settings you have changed. Open one and the
changed rows are marked, each with a link back to its default, so a customised
card still reads at a glance.

To hand-write it instead, add a **Manual** card with the YAML above. From there, see
the [configuration reference](./configuration) for the full option list.

## A more complete example

A typical setup filters to the alerts you care about and sorts the worst to the top:

```yaml
type: custom:weather-alerts-card
entity: sensor.nws_alerts_alerts
title: Weather Alerts
layout: compact
sortOrder: severity
minSeverity: moderate
colorTheme: nws
```

## Verifying it works

Severe weather is, happily, rare — so an empty card is the normal state and tells you
little. Two things to check:

- The card renders a **"No active alerts"** banner rather than an error. That means the
  entity was found and parsed.
- Turn on `hideExpired: false` temporarily. Recently expired alerts render dimmed, which
  is usually enough to confirm the pipeline end to end without waiting for a storm.

If a source breaks, the card does **not** quietly fall back to "no alerts" — it shows a
degraded badge naming the broken sensor. See `unavailableBehavior` in the
[configuration reference](./configuration).

## Migrating to v3

v3.0.0 removed backwards-compatibility shims that were deprecated in v2. Upgrading from
v1.x or v2.x needs these changes.

**1. Card type rename** (v1.x only)

```yaml
# Before
type: custom:nws-alerts-card

# After
type: custom:weather-alerts-card
```

**2. `headline` key removed** (v1.x only)

`headline` was replaced by `deduplicateHeadlines` in v2:

```yaml
# Before
headline: true

# After
deduplicateHeadlines: true
```

**3. Manual installs: resource filename changed**

| Before | After |
|--------|-------|
| `/local/nws-alerts-card.js` | `/local/weather-alerts-card.js` |

HACS users need do nothing — HACS manages the resource path.
