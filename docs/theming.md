# Theming

Two separate things are called "theming" here, and they are configured differently:

- **Alert colors** — which palette maps a severity or an event code to a color. This is
  a card option, `colorTheme`.
- **Surfaces** — backgrounds, borders, corners, shadows, translucency. These are **not**
  card options; they are CSS custom properties you set from theme YAML, card-mod, or a
  dashboard `style:` block.

## Color themes

![The severity, NWS and MeteoAlarm color themes side by side](/img/themes-adaptive.svg)

| `colorTheme` | Palette |
|---|---|
| `'severity'` *(default)* | The card's own severity ladder — extreme, severe, moderate, minor, unknown |
| `'nws'` | The National Weather Service's official per-event colors, keyed by event name |
| `'meteoalarm'` | MeteoAlarm awareness-level colors, keyed by severity tier |
| `'eccc'` | ECCC's published red / orange / yellow / grey palette, matching weather.gc.ca, keyed by severity tier |

`'severity'` is provider-agnostic and always works. The other three are agency palettes,
and each applies to every alert on the card whatever its provider: `'meteoalarm'` and
`'eccc'` paint by tier, so a DWD alert gets ECCC's orange under `'eccc'`, and `'nws'`
paints by event name, so an ECCC or BoM "Flood Warning" gets NWS's green while a DWD or
INMET event the table does not know drops to the severity tier.

## Published colors (`providerColors`)

Some agencies publish a color with each alert: ECCC tags every alert red, orange, yellow
or grey, MeteoAlarm members carry an awareness color (natively or through CAP Alerts),
MeteoGalicia paints each level in its warnings feed, and INMET sends a literal hex. `providerColors: true` paints each such alert in that
color and leaves the rest of the card on the `colorTheme` palette, so a mixed card never
invents a color for an alert whose issuer did not supply one.

`colorTheme: 'eccc'` turns this on unless you set it `false`. That theme always meant
"ECCC's ladder, and each ECCC alert in the color ECCC published for it", and it still does.

Agency palettes were designed for print and for maps, so a few of their colors read
poorly on a dashboard card in one theme mode or the other. `enhanceContrast` corrects
this per event and per mode — see
[the configuration reference](./configuration#enhancecontrast).

## Surface theming (`--wac-*` tokens)

The card exposes a small, stable set of CSS custom properties for its surfaces. Unset,
every token falls back to the default in the table below.

The card is one frame with plain rows inside, like Home Assistant's own entities card:
the outer `<ha-card>` draws the only border, and a divider separates the alerts. Up to
3.13 every alert also drew its own border and shadow inside that frame; the
[classic boxed look](#classic-boxed-look) below brings that back.

The outer `<ha-card>` is the **single painted surface**; each alert defaults to a
transparent fill and reveals it. That means a translucent theme
(`--ha-card-background: rgba(...)`) renders its alpha exactly once, instead of
compounding into a "solid" look on the alert bodies. The standard
`--ha-card-background`, `--ha-card-border-radius` and `--ha-card-box-shadow` also work
as expected.

| Token | Default | Controls |
|-------|---------|----------|
| `--wac-card-background` | `var(--ha-card-background, var(--card-background-color))` | Outer card wrapper fill |
| `--wac-card-overflow` | `hidden` | Whether the frame clips the rows to its rounded corners. `visible` for a look where rows cast shadows or sit on a transparent wrapper |
| `--wac-alert-background` | `transparent` | Per-alert fill (reveals the outer surface) |
| `--wac-alert-border-radius` | `0px` (`8px` on timeline rows, where it rounds the hover highlight) | Per-alert corner radius |
| `--wac-alert-border` | `none` | Per-alert border |
| `--wac-alert-shadow` | `none` | Per-alert shadow |
| `--wac-alert-gap` | `0px` | Vertical gap between alerts. Give it a unit (`0px`, not `0`) |
| `--wac-alert-divider` | `1px solid var(--divider-color)` while the gap is `0px`, else none | Line between two alerts |
| `--wac-alert-severity-outline` | `0px` | Width of a severity-colored ring around severe and extreme alerts |
| `--wac-progress-fill-color` | the alert's progress color | Wash color for `progressFill: background` |
| `--wac-progress-fill-opacity` | `0.10` (light) / `0.14` (dark) | Wash strength |
| `--wac-progress-fill-expired-opacity` | `0.06` | Dimmer wash for expired rows |
| `--wac-surface` | `var(--card-background-color)` | An opaque copy of the card color, for the parts that must cover what is under them: the provider tag on an alert's icon and the reference marker on the mini-map. Set it when the card color is translucent or the card sits on something else |
| `--wac-focus-ring` | `var(--primary-color)` | Keyboard focus outline on a tappable row. Set in a theme, it also reaches the detail pop-up's close button, which sits outside `ha-card` |

Only the tokens in this table are supported. The stylesheet uses other `--wac-*` names
for its own plumbing; those are not settable from outside and change without notice.

![A translucent-surface card and a pill/chip card, both built from the --wac-* tokens](/img/surface-theming-adaptive.svg)

*Left: a translucent theme — the alert bodies stay transparent, so the surface alpha
lands once. Right: a pill/chip look — a transparent wrapper with filled boxes. Both come
from the examples below.*

The progress-fill tokens inherit the severity color and its contrast boost. Their
opacity is deliberately low: the wash sits **behind** alert text, and a stronger tint
costs legibility. Tune it down, or to `0`, rather than up.

## Examples

These use [card-mod](https://github.com/thomasloven/lovelace-card-mod) for a per-card
override. The same properties work in theme YAML if you want them applied globally.

### Translucent theme

Set a translucent card background and let the alert boxes inherit it. This is already
the default behaviour; it is spelled out here as a per-card override.

```yaml
type: custom:weather-alerts-card
entity: sensor.nws_alerts_alerts
provider: nws
card_mod:
  style: |
    ha-card {
      --ha-card-background: rgba(40, 40, 40, 0.6);
      --wac-alert-background: transparent; /* default; alert bodies stay translucent */
    }
```

### Classic boxed look

Every alert its own rounded box with a gap between them and a red ring on severe and
extreme alerts, the card's look up to 3.13. The wrapper turns invisible so the boxes are
the only frames, which is how Mushroom's chips and Bubble Card build the same shape.

```yaml
type: custom:weather-alerts-card
entity: sensor.nws_alerts_alerts
card_mod:
  style: |
    ha-card {
      --wac-card-background: transparent;
      --wac-card-overflow: visible;
      --ha-card-border-width: 0;
      --wac-alert-background: var(--ha-card-background, var(--card-background-color));
      --wac-alert-border: 1px solid var(--divider-color);
      --wac-alert-divider: 1px solid var(--divider-color);
      --wac-alert-border-radius: 12px; /* 8px suits layout: compact */
      --wac-alert-gap: 16px;           /* 4px suits layout: compact */
      --wac-alert-severity-outline: 1px;
    }
```

A card `title` sits above the boxes with no frame of its own in this look.

### Pill / chip look

Filled alert boxes on a transparent wrapper, approximating a
[Bubble Card](https://github.com/Clooos/Bubble-Card) style. Contributed in
[#144](https://github.com/seevee/weather_alerts_card/issues/144).

```yaml
type: custom:weather-alerts-card
entity: sensor.nws_alerts_alerts
sortOrder: severity
layout: compact
provider: nws
card_mod:
  style: |
    ha-card {
      --wac-card-background: transparent;
      --ha-card-box-shadow: none; /* flatten the now-invisible outer wrapper */
      --ha-card-border-width: 0;  /* and drop its border */
      --wac-alert-background: rgb(40, 40, 40);
      --wac-alert-border: none;
      --wac-alert-border-radius: 28px;
      --wac-alert-shadow: none;
      --wac-alert-gap: 8px;
    }
```

Note `--ha-card-box-shadow: none` and `--ha-card-border-width: 0` alongside the tokens:
with a transparent `--wac-card-background`, the outer `<ha-card>` would otherwise still
draw its own shadow and border around the now-invisible wrapper.

::: warning This snippet is dark-mode only
`rgb(40, 40, 40)` is a hardcoded dark fill — it will look wrong under a light theme. Use
`var(--card-background-color)`, or a `prefers-color-scheme` pair, if you switch modes.
:::

## What is not a public API

Deeper layout tweaks — row height, icon chip size — still require reaching into the
card's internal class names. Those are **not** a stable interface and may change between
releases without a major version bump. Prefer the tokens above wherever they suffice,
and open an issue if something you need has no token.
