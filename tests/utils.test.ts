import { describe, it, expect } from 'vitest';
import {
  progressTimestampParts,
  formatProgressTimestamp,
  formatLocalTimestamp,
  formatTimelineNow,
  getWeatherIcon,
  getCertaintyIcon,
  getNwsEventColor,
  getMeteoAlarmColor,
  getEcccColor,
  ecccTierHex,
  getProviderColor,
  meteoalarmAwarenessColorHex,
  providerColorsEnabled,
  normalizeColorConfig,
  resolveContrastMode,
  computeAlertProgress,
  normalizeSeverity,
  sortAlerts,
  alertMatchesZones,
  deduplicateAlerts,
  formatRelativeTime,
  parseTimestamp,
  alertEndTs,
  getDisplayHeadline,
  reflowAlertText,
  summarizeAreaDesc,
  AREA_LIST_MAX,
  haversineKm,
  extractPoint,
  resolveReferencePoint,
  kmToDisplay,
  displayToKm,
  toLengthUnit,
  formatDistance,
  computeTimelineWindow,
  timelineBarGeometry,
  computeTimelineTicks,
  labelTimelineTicks,
  formatTimelineTick,
  TIMELINE_LEAD_FRACTION,
  TIMELINE_AUTO_PAD,
} from '../src/utils';
import type { WeatherAlert, WeatherAlertsCardConfig, AlertProvider, HomeAssistant } from '../src/types';
import { DwdAdapter } from '../src/adapters/dwd';
import { NinaAdapter } from '../src/adapters/nina';

function makeAlert(overrides: Partial<WeatherAlert> = {}): WeatherAlert {
  return {
    id: 'test-1',
    event: 'Test Alert',
    severity: 'moderate',
    severityLabel: 'Moderate',
    eventCode: '',
    certainty: 'Likely',
    urgency: 'Immediate',
    sentTs: parseTimestamp('2026-03-06T10:00:00-07:00'),
    onsetTs: parseTimestamp('2026-03-06T12:00:00-07:00'),
    endsTs: parseTimestamp('2026-03-06T18:00:00-07:00'),
    description: 'Test description',
    instruction: 'Test instruction',
    url: 'https://alerts.weather.gov/test',
    headline: 'Test Headline',
    areaDesc: 'Test Area',
    zones: ['COZ039'],
    provider: 'nws',
    phase: '',
    severityInferred: false,
    certaintyInferred: false,
    ...overrides,
  };
}

describe('getWeatherIcon', () => {
  it('returns tornado icon for tornado events', () => {
    expect(getWeatherIcon('Tornado Warning')).toBe('mdi:weather-tornado');
  });

  it('returns flood icon for flood events', () => {
    expect(getWeatherIcon('Flash Flood Watch')).toBe('mdi:home-flood');
  });

  it('returns fire icon for fire events', () => {
    expect(getWeatherIcon('Red Flag Warning')).toBe('mdi:fire');
  });

  it('returns default icon for unknown events', () => {
    expect(getWeatherIcon('Unknown Event')).toBe('mdi:alert-circle-outline');
  });

  it('returns wave icon for marine/surf events', () => {
    expect(getWeatherIcon('Hazardous Surf Warning')).toBe('mdi:waves');
  });

  it('returns tsunami icon', () => {
    expect(getWeatherIcon('Tsunami Warning')).toBe('mdi:tsunami');
  });

  it('returns hurricane icon for typhoon', () => {
    expect(getWeatherIcon('Typhoon Warning')).toBe('mdi:weather-hurricane');
  });

  it('returns hail icon', () => {
    expect(getWeatherIcon('Hail Storm Warning')).toBe('mdi:weather-hail');
  });

  it('returns rain icon for rain events', () => {
    expect(getWeatherIcon('Heavy Rain Warning')).toBe('mdi:weather-pouring');
  });

  it('returns sleet icon', () => {
    expect(getWeatherIcon('Sleet Advisory')).toBe('mdi:weather-snowy-rainy');
  });

  it('returns thermometer icon for wind chill (not wind)', () => {
    expect(getWeatherIcon('Wind Chill Warning')).toBe('mdi:thermometer-low');
  });

  it('returns thermometer icon for extreme cold', () => {
    expect(getWeatherIcon('Extreme Cold Warning')).toBe('mdi:thermometer-low');
  });

  it('returns dust icon', () => {
    expect(getWeatherIcon('Dust Storm Warning')).toBe('mdi:weather-dust');
  });

  it('returns smoke icon', () => {
    expect(getWeatherIcon('Dense Smoke Advisory')).toBe('mdi:smoke');
  });

  it('returns volcano icon', () => {
    expect(getWeatherIcon('Ashfall Advisory')).toBe('mdi:volcano');
  });

  it('returns air filter icon for air quality', () => {
    expect(getWeatherIcon('Air Quality Alert')).toBe('mdi:air-filter');
  });

  it('returns sailboat icon for small craft advisory', () => {
    expect(getWeatherIcon('Small Craft Advisory')).toBe('mdi:sail-boat');
  });

  it('returns wave icon for rip current', () => {
    expect(getWeatherIcon('Rip Current Statement')).toBe('mdi:wave');
  });

  it('returns waves icon for hazardous seas', () => {
    expect(getWeatherIcon('Hazardous Seas Warning')).toBe('mdi:waves');
  });

  it('returns flood icon for storm surge', () => {
    expect(getWeatherIcon('Storm Surge Warning')).toBe('mdi:home-flood');
  });

  it('returns wind icon for gale', () => {
    expect(getWeatherIcon('Gale Warning')).toBe('mdi:weather-windy');
  });

  it('returns drought icon', () => {
    expect(getWeatherIcon('Drought Warning')).toBe('mdi:water-off');
  });

  it('returns hurricane icon for cyclone', () => {
    expect(getWeatherIcon('Severe Cyclone Warning')).toBe('mdi:weather-hurricane');
  });

  // DWD German event names
  it('returns lightning icon for GEWITTER (thunderstorm)', () => {
    expect(getWeatherIcon('GEWITTER')).toBe('mdi:weather-lightning');
  });

  it('returns snowflake icon for GLÄTTE (ice/slippery)', () => {
    expect(getWeatherIcon('GLÄTTE')).toBe('mdi:snowflake');
  });

  it('returns snowflake icon for GLATTEIS (black ice)', () => {
    expect(getWeatherIcon('GLATTEIS')).toBe('mdi:snowflake');
  });

  it('returns wind icon for WINDBÖEN (wind gusts)', () => {
    expect(getWeatherIcon('WINDBÖEN')).toBe('mdi:weather-windy');
  });

  it('returns wind icon for STURM (storm)', () => {
    expect(getWeatherIcon('STURM')).toBe('mdi:weather-windy');
  });

  it('returns wind icon for ORKAN (hurricane-force wind)', () => {
    expect(getWeatherIcon('ORKAN')).toBe('mdi:weather-windy');
  });

  it('returns fog icon for NEBEL (fog)', () => {
    expect(getWeatherIcon('NEBEL')).toBe('mdi:weather-fog');
  });

  it('returns heat icon for HITZE (heat)', () => {
    expect(getWeatherIcon('HITZE')).toBe('mdi:weather-sunny-alert');
  });

  it('returns snow icon for SCHNEE (snow)', () => {
    expect(getWeatherIcon('SCHNEE')).toBe('mdi:weather-snowy-heavy');
  });

  it('returns rain icon for STARKREGEN (heavy rain)', () => {
    expect(getWeatherIcon('STARKREGEN')).toBe('mdi:weather-pouring');
  });

  it('returns rain icon for DAUERREGEN (persistent rain)', () => {
    expect(getWeatherIcon('DAUERREGEN')).toBe('mdi:weather-pouring');
  });

  it('returns hail icon for HAGEL (hail)', () => {
    expect(getWeatherIcon('HAGEL')).toBe('mdi:weather-hail');
  });

  it('returns flood icon for HOCHWASSER (flood)', () => {
    expect(getWeatherIcon('HOCHWASSER')).toBe('mdi:home-flood');
  });

  it('returns fire icon for WALDBRAND (wildfire)', () => {
    expect(getWeatherIcon('WALDBRAND')).toBe('mdi:fire');
  });

  // MeteoAlarm awareness_type labels (English, used via iconHint)
  it('returns heat icon for "Extreme high temperature"', () => {
    expect(getWeatherIcon('Extreme high temperature')).toBe('mdi:weather-sunny-alert');
  });

  // Regression: MeteoAlarm awareness_type labels arrive hyphenated
  // (e.g. "5; high-temperature" → iconHint "high-temperature"). These must
  // match the same keywords as their spaced/English-prose equivalents.
  it('returns heat icon for hyphenated "high-temperature"', () => {
    expect(getWeatherIcon('high-temperature')).toBe('mdi:weather-sunny-alert');
  });

  it('returns cold icon for hyphenated "low-temperature"', () => {
    expect(getWeatherIcon('low-temperature')).toBe('mdi:thermometer-low');
  });

  it('returns fire icon for hyphenated "forest-fire"', () => {
    expect(getWeatherIcon('forest-fire')).toBe('mdi:fire');
  });

  it('returns snow icon for slashed "snow/ice"', () => {
    expect(getWeatherIcon('snow/ice')).toBe('mdi:weather-snowy-heavy');
  });

  it('returns cold icon for "Extreme low temperature"', () => {
    expect(getWeatherIcon('Extreme low temperature')).toBe('mdi:thermometer-low');
  });

  it('returns fire icon for "Forest Fire"', () => {
    expect(getWeatherIcon('Forest Fire')).toBe('mdi:fire');
  });

  it('returns landslide icon for "Avalanches"', () => {
    expect(getWeatherIcon('Avalanches')).toBe('mdi:landslide');
  });

  it('returns waves icon for "Coastal Event"', () => {
    expect(getWeatherIcon('Coastal Event')).toBe('mdi:waves');
  });

  it('returns flood icon for "Rain-Flood"', () => {
    expect(getWeatherIcon('Rain-Flood')).toBe('mdi:home-flood');
  });
});

describe('getCertaintyIcon', () => {
  it('returns check icon for Likely', () => {
    expect(getCertaintyIcon('Likely')).toBe('mdi:check-decagram');
  });

  it('returns eye icon for Observed', () => {
    expect(getCertaintyIcon('Observed')).toBe('mdi:eye-check');
  });

  it('returns help icon for Possible', () => {
    expect(getCertaintyIcon('Possible')).toBe('mdi:help-circle-outline');
  });

  it('returns default icon for unknown certainty', () => {
    expect(getCertaintyIcon('Something Else')).toBe('mdi:bullseye-arrow');
  });
});

describe('getNwsEventColor', () => {
  it('returns red for tornado warning', () => {
    const result = getNwsEventColor('Tornado Warning')!;
    expect(result.color).toBe('#FF0000');
  });

  it('returns specific color for severe thunderstorm warning', () => {
    const result = getNwsEventColor('Severe Thunderstorm Warning')!;
    expect(result.color).toBe('#FFA500');
  });

  it('returns undefined for an event that is not NWS-shaped, so the card paints it by tier', () => {
    expect(getNwsEventColor('Unknown Event')).toBeUndefined();
    expect(getNwsEventColor('Chuvas Intensas')).toBeUndefined();
  });

  it('picks badge text to match card background (knockout) when contrast allows', () => {
    // Tornado Warning (#FF0000) vs white card: 4.0:1 >= 1.9 → white text
    // vs dark card: 4.42:1 >= 1.9 → dark text
    expect(getNwsEventColor('Tornado Warning')!.textColorLight).toBe('#ffffff');
    expect(getNwsEventColor('Tornado Warning')!.textColorDark).toBe('#1c1c1e');
    // Freeze Warning (#483D8B darkslateblue, L≈0.062) vs dark card: 1.30:1 < 1.9
    // → flip to light text so dark-on-dark doesn't disappear
    expect(getNwsEventColor('Freeze Warning')!.textColorDark).toBe('#f5f5f5');
  });

  it('flips badge text when card-bg would collapse into the badge bg', () => {
    // Wind Advisory (#D2B48C tan, L≈0.482) vs white: 1.97:1 — above 1.9,
    // so we keep the knockout (white text on tan)
    expect(getNwsEventColor('Wind Advisory')!.textColorLight).toBe('#ffffff');
    // But a very-close-to-white pale shade would fall below 1.9 and flip
    // to dark — no such entry exists in the help-map fixture, so this is
    // covered by the unit above rather than a specific event.
  });

  it('matches event names case-insensitively against the help-map table', () => {
    // Help-map includes these full event names — lookup must resolve them
    // directly rather than falling through to the pattern-match fallback.
    expect(getNwsEventColor('WINTER STORM WARNING')!.color).toBe('#FF69B4');
    expect(getNwsEventColor('coastal flood watch')!.color).toBe('#66CDAA');
    expect(getNwsEventColor('Gale Warning')!.color).toBe('#DDA0DD');
  });

  it('sets boostLight (text tier, 2.0:1) for middling-contrast hues on white', () => {
    // Severe Thunderstorm Warning (#FFA500 orange, ~1.97:1) — fails text tier
    expect(getNwsEventColor('Severe Thunderstorm Warning')!.boostLight).toBe(true);
    // Tornado Warning (#FF0000 red, ~4.0:1) — passes both tiers
    expect(getNwsEventColor('Tornado Warning')!.boostLight).toBe(false);
  });

  it('sets boostDark (text tier, 2.0:1) for dark hues on dark card', () => {
    // Freeze Warning (#483D8B darkslateblue) — fails text tier on dark
    expect(getNwsEventColor('Freeze Warning')!.boostDark).toBe(true);
    expect(getNwsEventColor('Tornado Warning')!.boostDark).toBe(false);
  });

  it('only flags progressBoostLight for near-invisible tints (1.3:1 tier)', () => {
    // Tornado Watch (#FFFF00 yellow, ~1.07:1) — progress bar truly invisible
    expect(getNwsEventColor('Tornado Watch')!.progressBoostLight).toBe(true);
    // Heat Advisory (#FF7F50 coral, ~2.47:1) — boostLight false too, never fires
    expect(getNwsEventColor('Heat Advisory')!.progressBoostLight).toBe(false);
    // Winter Storm Warning (#FF69B4 hotpink, ~2.63:1) — progress fine at this contrast
    expect(getNwsEventColor('Winter Storm Warning')!.progressBoostLight).toBe(false);
    // Severe Thunderstorm Warning — text tier fires, progress tier does not
    expect(getNwsEventColor('Severe Thunderstorm Warning')!.boostLight).toBe(true);
    expect(getNwsEventColor('Severe Thunderstorm Warning')!.progressBoostLight).toBe(false);
  });

  it('progressBoostDark is rare — saturated hues pass easily on dark card', () => {
    expect(getNwsEventColor('Tornado Warning')!.progressBoostDark).toBe(false);
    expect(getNwsEventColor('Freeze Warning')!.progressBoostDark).toBe(false);
  });

  it('computes all four boost tags for pattern-match fallbacks too', () => {
    const result = getNwsEventColor('Blast Wave Flood Advisory')!;
    expect(result.color).toBe('#228B22');
    expect(typeof result.boostLight).toBe('boolean');
    expect(typeof result.boostDark).toBe('boolean');
    expect(typeof result.progressBoostLight).toBe('boolean');
    expect(typeof result.progressBoostDark).toBe('boolean');
  });

  it('mode="off" zeroes every boost tag regardless of contrast', () => {
    // Severe Thunderstorm Warning normally boosts on light; Freeze Warning
    // normally boosts on dark. 'off' must suppress both.
    const stw = getNwsEventColor('Severe Thunderstorm Warning', 'off');
    expect(stw!.boostLight).toBe(false);
    expect(stw!.boostDark).toBe(false);
    expect(stw!.progressBoostLight).toBe(false);
    expect(stw!.progressBoostDark).toBe(false);
    const fw = getNwsEventColor('Freeze Warning', 'off');
    expect(fw!.boostDark).toBe(false);
    expect(fw!.progressBoostDark).toBe(false);
  });

  it('mode="strict" catches middling hues that subtle lets through', () => {
    // Heat Advisory (#FF7F50, crLight ~2.50) — passes subtle (>=2.0), fails strict (<3.0)
    expect(getNwsEventColor('Heat Advisory', 'subtle')!.boostLight).toBe(false);
    expect(getNwsEventColor('Heat Advisory', 'strict')!.boostLight).toBe(true);
    // Winter Storm Warning (#FF69B4, crLight ~2.65) — same pattern
    expect(getNwsEventColor('Winter Storm Warning', 'subtle')!.boostLight).toBe(false);
    expect(getNwsEventColor('Winter Storm Warning', 'strict')!.boostLight).toBe(true);
    // Severe Thunderstorm Warning (crLight ~1.97) — strict progress tier (2.0) now
    // fires where subtle's 1.3 tier let it pass
    expect(getNwsEventColor('Severe Thunderstorm Warning', 'subtle')!.progressBoostLight).toBe(false);
    expect(getNwsEventColor('Severe Thunderstorm Warning', 'strict')!.progressBoostLight).toBe(true);
  });

  it('mode="strict" does not falsely flag well-contrasted hues', () => {
    // Tornado Warning (#FF0000, crLight ~4.0, crDark ~4.26) — passes even strict's 3.0 text tier
    const tw = getNwsEventColor('Tornado Warning', 'strict');
    expect(tw!.boostLight).toBe(false);
    expect(tw!.boostDark).toBe(false);
  });
});

describe('getMeteoAlarmColor', () => {
  it('returns the official awareness-level colors', () => {
    expect(getMeteoAlarmColor('extreme').color).toBe('#D8001E');
    expect(getMeteoAlarmColor('severe').color).toBe('#FF9900');
    expect(getMeteoAlarmColor('moderate').color).toBe('#FFC800');
    expect(getMeteoAlarmColor('minor').color).toBe('#88C840');
  });

  it('falls back to gray for unrecognized severity', () => {
    expect(getMeteoAlarmColor('unknown').color).toBe('#808080');
  });

  it('flags only palest MeteoAlarm hue for text-tier boost on light (2.0:1)', () => {
    // moderate (#FFC800 yellow, ~1.55:1) fails; the rest squeak past 2.0:1.
    expect(getMeteoAlarmColor('moderate').boostLight).toBe(true);
    expect(getMeteoAlarmColor('severe').boostLight).toBe(false);
    expect(getMeteoAlarmColor('minor').boostLight).toBe(false);
    expect(getMeteoAlarmColor('extreme').boostLight).toBe(false);
  });

  it('does not flag MeteoAlarm hues for dark-mode boost', () => {
    // All four pass 3:1 against the dark card bg.
    for (const sev of ['extreme', 'severe', 'moderate', 'minor']) {
      expect(getMeteoAlarmColor(sev).boostDark).toBe(false);
    }
  });

  it('progress-tier boost (1.3:1) is never triggered by MeteoAlarm hues', () => {
    // Even the palest (moderate #FFC800, ~1.55:1) clears the 1.3:1 progress
    // threshold, so the progress bar never gets re-tinted on MeteoAlarm.
    for (const sev of ['extreme', 'severe', 'moderate', 'minor']) {
      expect(getMeteoAlarmColor(sev).progressBoostLight).toBe(false);
      expect(getMeteoAlarmColor(sev).progressBoostDark).toBe(false);
    }
  });

  it('mode="off" suppresses the MeteoAlarm text-tier boost on moderate', () => {
    // moderate normally fires boostLight under 'subtle' — 'off' must suppress it.
    expect(getMeteoAlarmColor('moderate', 'off').boostLight).toBe(false);
  });

  it('mode="strict" flags severe and minor on light where subtle does not', () => {
    // severe (#FF9900, ~2.31) and minor (#88C840, ~2.14) pass subtle (2.0)
    // but fail strict (3.0). moderate fails both; extreme passes both.
    expect(getMeteoAlarmColor('severe', 'subtle').boostLight).toBe(false);
    expect(getMeteoAlarmColor('severe', 'strict').boostLight).toBe(true);
    expect(getMeteoAlarmColor('minor', 'subtle').boostLight).toBe(false);
    expect(getMeteoAlarmColor('minor', 'strict').boostLight).toBe(true);
    expect(getMeteoAlarmColor('extreme', 'strict').boostLight).toBe(false);
  });
});

describe('getEcccColor (ladder)', () => {
  it('paints each tier from the weather.gc.ca palette', () => {
    expect(getEcccColor('extreme').color).toBe('#D10000');
    expect(getEcccColor('severe').color).toBe('#FF9500');
    expect(getEcccColor('moderate').color).toBe('#FFFF00');
    expect(getEcccColor('minor').color).toBe('#656565');
    expect(getEcccColor('unknown').color).toBe('#656565');
    expect(ecccTierHex('nonsense')).toBe('#656565');
  });

  it('populates EventColor shape (rgb, text, boost flags)', () => {
    const result = getEcccColor('extreme');
    expect(result.rgb).toBe('209, 0, 0');
    expect(result.textColorLight).toBeTruthy();
    expect(result.textColorDark).toBeTruthy();
    expect(typeof result.boostLight).toBe('boolean');
    expect(typeof result.progressBoostDark).toBe('boolean');
  });

  it('flags yellow for text-tier boost on light (pure yellow vs white is ~1.07:1)', () => {
    expect(getEcccColor('moderate').boostLight).toBe(true);
  });
});

describe('providerColorsEnabled / normalizeColorConfig', () => {
  const cfg = (extra: Record<string, unknown>) => ({ type: 'custom:weather-alerts-card', entity: 'sensor.x', ...extra }) as WeatherAlertsCardConfig;

  it('is off by default and on when asked', () => {
    expect(providerColorsEnabled(cfg({}))).toBe(false);
    expect(providerColorsEnabled(cfg({ colorTheme: 'nws' }))).toBe(false);
    expect(providerColorsEnabled(cfg({ providerColors: true }))).toBe(true);
  });

  it("defaults on under colorTheme 'eccc', which always meant this, unless told otherwise", () => {
    expect(providerColorsEnabled(cfg({ colorTheme: 'eccc' }))).toBe(true);
    expect(providerColorsEnabled(cfg({ colorTheme: 'eccc', providerColors: false }))).toBe(false);
  });

  it('normalises only the implicit eccc case, and returns the same object otherwise', () => {
    const plain = cfg({ colorTheme: 'meteoalarm' });
    expect(normalizeColorConfig(plain)).toBe(plain);
    const explicit = cfg({ colorTheme: 'eccc', providerColors: false });
    expect(normalizeColorConfig(explicit)).toBe(explicit);
    const implicit = cfg({ colorTheme: 'eccc' });
    expect(normalizeColorConfig(implicit)).toEqual({ ...implicit, providerColors: true });
    expect(implicit.providerColors).toBeUndefined();
  });
});

describe('getProviderColor', () => {
  it('uses the adapter-resolved hex verbatim', () => {
    expect(getProviderColor(makeAlert({ colorHint: '#d10000' }))?.color).toBe('#d10000');
    expect(getProviderColor(makeAlert({ colorHint: '#f96602' }))?.color).toBe('#f96602');
  });

  it('is case- and whitespace-insensitive on the hex', () => {
    expect(getProviderColor(makeAlert({ colorHint: '#FFFE00' }))?.color).toBe('#fffe00');
    expect(getProviderColor(makeAlert({ colorHint: ' #D10000 ' }))?.color).toBe('#d10000');
  });

  it('returns undefined when the alert carries no hint, so the ladder paints it', () => {
    expect(getProviderColor(makeAlert({ severity: 'extreme' }))).toBeUndefined();
    expect(getProviderColor(makeAlert({ colorHint: '' }))).toBeUndefined();
  });

  it('returns undefined for anything that is not a six-digit hex', () => {
    expect(getProviderColor(makeAlert({ colorHint: 'red' }))).toBeUndefined();
    expect(getProviderColor(makeAlert({ colorHint: '#fff' }))).toBeUndefined();
    expect(getProviderColor(makeAlert({ colorHint: 'fuchsia' }))).toBeUndefined();
    expect(getProviderColor(makeAlert({ colorHint: '#gggggg' }))).toBeUndefined();
  });

  it('populates EventColor shape (rgb, text, boost flags)', () => {
    const result = getProviderColor(makeAlert({ colorHint: '#D10000' }));
    expect(result?.color).toBe('#d10000');
    expect(result?.rgb).toBe('209, 0, 0');
    expect(result?.textColorLight).toBeTruthy();
    expect(result?.textColorDark).toBeTruthy();
    expect(typeof result?.boostLight).toBe('boolean');
    expect(typeof result?.boostDark).toBe('boolean');
    expect(typeof result?.progressBoostLight).toBe('boolean');
    expect(typeof result?.progressBoostDark).toBe('boolean');
  });

  it('flags yellow for text-tier boost on light (pure yellow vs white is ~1.07:1)', () => {
    expect(getProviderColor(makeAlert({ colorHint: '#FFFF00' }))?.boostLight).toBe(true);
    expect(getProviderColor(makeAlert({ colorHint: '#FFFE00' }))?.boostLight).toBe(true);
  });
});

describe('meteoalarmAwarenessColorHex', () => {
  it('maps the awareness colour token to the MeteoAlarm palette', () => {
    expect(meteoalarmAwarenessColorHex('4; red; Extreme')).toBe('#D8001E');
    expect(meteoalarmAwarenessColorHex('3; orange; Severe')).toBe('#FF9900');
    expect(meteoalarmAwarenessColorHex('2; yellow; Moderate')).toBe('#FFC800');
    expect(meteoalarmAwarenessColorHex('1; green; Minor')).toBe('#88C840');
  });

  it('ignores the level prefix and the label, and tolerates case/spacing', () => {
    expect(meteoalarmAwarenessColorHex('9;  Orange ;whatever')).toBe('#FF9900');
    expect(meteoalarmAwarenessColorHex('yellow; RED')).toBe('#D8001E');
  });

  it('returns undefined for missing, malformed or unknown tokens', () => {
    expect(meteoalarmAwarenessColorHex(undefined)).toBeUndefined();
    expect(meteoalarmAwarenessColorHex(2)).toBeUndefined();
    expect(meteoalarmAwarenessColorHex('2')).toBeUndefined();
    expect(meteoalarmAwarenessColorHex('2; purple; Moderate')).toBeUndefined();
  });
});

describe('resolveContrastMode', () => {
  it('defaults undefined to "subtle"', () => {
    expect(resolveContrastMode(undefined)).toBe('subtle');
  });
  it('passes explicit modes through unchanged', () => {
    expect(resolveContrastMode('off')).toBe('off');
    expect(resolveContrastMode('subtle')).toBe('subtle');
    expect(resolveContrastMode('strict')).toBe('strict');
  });
});

describe('normalizeSeverity', () => {
  it('normalizes known severities', () => {
    expect(normalizeSeverity('Extreme')).toBe('extreme');
    expect(normalizeSeverity('Severe')).toBe('severe');
    expect(normalizeSeverity('Moderate')).toBe('moderate');
    expect(normalizeSeverity('Minor')).toBe('minor');
  });

  it('returns unknown for unrecognized values', () => {
    expect(normalizeSeverity('foo')).toBe('unknown');
    expect(normalizeSeverity(undefined)).toBe('unknown');
    expect(normalizeSeverity('')).toBe('unknown');
  });
});

describe('computeAlertProgress', () => {
  it('returns active when now is past onset', () => {
    const alert = makeAlert({
      onsetTs: Date.now() / 1000 - 3600,
      endsTs: Date.now() / 1000 + 3600,
    });
    const progress = computeAlertProgress(alert);
    expect(progress.isActive).toBe(true);
    expect(progress.phaseText).toBe('Active');
    expect(progress.progressPct).toBeGreaterThan(0);
    expect(progress.progressPct).toBeLessThanOrEqual(100);
  });

  it('returns preparation when now is before onset', () => {
    const alert = makeAlert({
      onsetTs: Date.now() / 1000 + 7200,
      endsTs: Date.now() / 1000 + 14400,
    });
    const progress = computeAlertProgress(alert);
    expect(progress.isActive).toBe(false);
    expect(progress.phaseText).toBe('Preparation');
  });

  it('handles present endsTs', () => {
    const alert = makeAlert({
      endsTs: Date.now() / 1000 + 3600,
    });
    const progress = computeAlertProgress(alert);
    expect(progress.hasEndTime).toBe(true);
  });

  it('handles no end time', () => {
    const alert = makeAlert({ endsTs: 0 });
    const progress = computeAlertProgress(alert);
    expect(progress.hasEndTime).toBe(false);
  });
});

describe('sortAlerts', () => {
  it('sorts by onset time', () => {
    const early = makeAlert({ id: 'early', onsetTs: parseTimestamp('2026-03-06T10:00:00Z') });
    const late = makeAlert({ id: 'late', onsetTs: parseTimestamp('2026-03-06T14:00:00Z') });
    const sorted = sortAlerts([late, early], 'onset');
    expect(sorted[0].id).toBe('early');
    expect(sorted[1].id).toBe('late');
  });

  it('sorts by onset time, then by severity', () => {
    const early_minor = makeAlert({ id: 'early_minor', onsetTs: parseTimestamp('2026-03-06T10:00:00Z'), severity: 'minor' });
    const early_severe = makeAlert({ id: 'early_severe', onsetTs: parseTimestamp('2026-03-06T10:00:00Z'), severity: 'severe' });
    const late = makeAlert({ id: 'late', onsetTs: parseTimestamp('2026-03-06T14:00:00Z') });
    const sorted = sortAlerts([late, early_minor, early_severe], 'onset');
    expect(sorted[0].id).toBe('early_severe');
    expect(sorted[1].id).toBe('early_minor');
    expect(sorted[2].id).toBe('late');
  });

  it('sorts by onset time, then by severity, also when onset times are missing', () => {
    const early_minor = makeAlert({ id: 'early_minor', onsetTs: parseTimestamp('2026-03-06T10:00:00Z'), severity: 'minor' });
    const early_severe = makeAlert({ id: 'early_severe', onsetTs: parseTimestamp('2026-03-06T10:00:00Z'), severity: 'severe' });
    const no_onset_extreme = makeAlert({ id: 'no_onset_extreme', onsetTs: 0, severity: 'extreme' });
    const no_onset_severe = makeAlert({ id: 'no_onset_severe', onsetTs: 0, severity: 'severe' });
    const late = makeAlert({ id: 'late', onsetTs: parseTimestamp('2026-03-06T14:00:00Z') });
    const sorted = sortAlerts([no_onset_severe, no_onset_extreme, late, early_minor, early_severe], 'onset');
    expect(sorted[0].id).toBe('early_severe');
    expect(sorted[1].id).toBe('early_minor');
    expect(sorted[2].id).toBe('late');
    expect(sorted[3].id).toBe('no_onset_extreme');
    expect(sorted[4].id).toBe('no_onset_severe');
  });

  it('sorts by severity', () => {
    const minor = makeAlert({ id: 'minor', severity: 'minor' });
    const extreme = makeAlert({ id: 'extreme', severity: 'extreme' });
    const sorted = sortAlerts([minor, extreme], 'severity');
    expect(sorted[0].id).toBe('extreme');
    expect(sorted[1].id).toBe('minor');
  });

  it('returns original order for default', () => {
    const a = makeAlert({ id: 'a' });
    const b = makeAlert({ id: 'b' });
    const sorted = sortAlerts([a, b], 'default');
    expect(sorted[0].id).toBe('a');
  });

  describe('distance (#305)', () => {
    const SYDNEY: [number, number] = [151.2093, -33.8688];
    const near = () => makeAlert({ id: 'near', point: [150.7776, -33.8688] });   // ~40 km
    const far = () => makeAlert({ id: 'far', point: [144.9631, -37.8136] });     // Melbourne
    const area = (overrides: Partial<WeatherAlert> = {}) => makeAlert({ id: 'area', ...overrides });

    it('lists incidents nearest the reference point first', () => {
      expect(sortAlerts([far(), near()], 'distance', SYDNEY).map(a => a.id)).toEqual(['near', 'far']);
    });

    it('puts alerts with no point ahead of every incident', () => {
      const sorted = sortAlerts([far(), area(), near()], 'distance', SYDNEY);
      expect(sorted.map(a => a.id)).toEqual(['area', 'near', 'far']);
    });

    it('breaks ties on severity then onset, like the severity order', () => {
      const early = area({ id: 'early', onsetTs: parseTimestamp('2026-03-06T10:00:00Z') });
      const late = area({ id: 'late', onsetTs: parseTimestamp('2026-03-06T14:00:00Z') });
      const extreme = area({ id: 'extreme', severity: 'extreme' });
      expect(sortAlerts([late, early, extreme], 'distance', SYDNEY).map(a => a.id))
        .toEqual(['extreme', 'early', 'late']);
      // Two incidents at one spot rank by severity too.
      const twinMinor = makeAlert({ id: 'twin-minor', severity: 'minor', point: [150.7776, -33.8688] });
      const twinSevere = makeAlert({ id: 'twin-severe', severity: 'severe', point: [150.7776, -33.8688] });
      expect(sortAlerts([twinMinor, twinSevere], 'distance', SYDNEY).map(a => a.id))
        .toEqual(['twin-severe', 'twin-minor']);
    });

    it('keeps default order when there is no reference point', () => {
      const input = [far(), near()];
      expect(sortAlerts(input, 'distance')).toBe(input);
    });

    it('does not reorder the caller\'s array', () => {
      const input = [far(), near()];
      sortAlerts(input, 'distance', SYDNEY);
      expect(input.map(a => a.id)).toEqual(['far', 'near']);
    });
  });
});

describe('alertMatchesZones', () => {
  it('matches when alert has matching zone', () => {
    const alert = makeAlert({ zones: ['COZ039'] });
    expect(alertMatchesZones(alert, new Set(['COZ039']))).toBe(true);
  });

  it('matches case-insensitively', () => {
    const alert = makeAlert({ zones: ['coz039'] });
    expect(alertMatchesZones(alert, new Set(['COZ039']))).toBe(true);
  });

  it('returns false when no match', () => {
    const alert = makeAlert({ zones: ['COZ039'] });
    expect(alertMatchesZones(alert, new Set(['NYZ001']))).toBe(false);
  });

  it('returns false for empty zones', () => {
    const alert = makeAlert({ zones: [] });
    expect(alertMatchesZones(alert, new Set(['COZ039']))).toBe(false);
  });
});

describe('alertEndTs', () => {
  const SENT = 1000, ONSET = 5000;

  it('takes the later of the hazard end and the lapse', () => {
    expect(alertEndTs(SENT, ONSET, 9000, 7000)).toBe(9000);
    expect(alertEndTs(SENT, ONSET, 7000, 9000)).toBe(9000);
    expect(alertEndTs(SENT, ONSET, 0, 7000)).toBe(7000);
    expect(alertEndTs(SENT, ONSET, 7000, 0)).toBe(7000);
  });

  it('is open-ended when neither is known, or the lapse falls between sent and onset', () => {
    expect(alertEndTs(SENT, ONSET, 0, 0)).toBe(0);
    expect(alertEndTs(SENT, ONSET, 0, 3000)).toBe(0);
    expect(alertEndTs(SENT, ONSET, 0, ONSET)).toBe(0);
    // A hazard end past the onset settles it, whatever the lapse says.
    expect(alertEndTs(SENT, ONSET, 9000, 3000)).toBe(9000);
  });

  it('leaves a message that was dead when sent as expired', () => {
    expect(alertEndTs(SENT, SENT, 0, SENT)).toBe(SENT);
    expect(alertEndTs(SENT, ONSET, 0, 900)).toBe(900);
  });
});

describe('parseTimestamp', () => {
  it('parses ISO 8601 timestamps', () => {
    const ts = parseTimestamp('2026-03-06T12:00:00Z');
    expect(ts).toBeGreaterThan(0);
  });

  it('returns 0 for None', () => {
    expect(parseTimestamp('None')).toBe(0);
  });

  it('returns 0 for empty string', () => {
    expect(parseTimestamp('')).toBe(0);
  });

  it('returns 0 for undefined', () => {
    expect(parseTimestamp(undefined)).toBe(0);
  });

  it('parses timestamps with timezone offsets', () => {
    const ts = parseTimestamp('2026-03-06T14:30:00+10:00');
    expect(ts).toBeGreaterThan(0);
  });
});

describe('formatRelativeTime', () => {
  const now = 1709737200; // fixed reference

  it('returns "just now" for recent past', () => {
    expect(formatRelativeTime(now - 30, now)).toBe('just now');
  });

  it('returns minutes for short durations', () => {
    expect(formatRelativeTime(now + 300, now)).toBe('in 5m');
    expect(formatRelativeTime(now - 300, now)).toBe('5m ago');
  });

  it('returns hours and minutes', () => {
    expect(formatRelativeTime(now + 5400, now)).toBe('in 1h 30m');
  });

  it('does not produce 60m at minute/hour boundaries', () => {
    // 3599s = 59m 59s — should be "59m", not "60m"
    expect(formatRelativeTime(now + 3599, now)).toBe('in 59m');
    // 7199s = 1h 59m 59s — should be "1h 59m", not "1h 60m"
    expect(formatRelativeTime(now + 7199, now)).toBe('in 1h 59m');
  });

  it('returns days for long durations', () => {
    expect(formatRelativeTime(now + 172800, now)).toBe('in 2d');
  });

  it('returns French relative time', () => {
    expect(formatRelativeTime(now - 30, now, 'fr')).toBe("a l'instant");
    expect(formatRelativeTime(now + 300, now, 'fr')).toBe('dans 5m');
    expect(formatRelativeTime(now - 300, now, 'fr')).toBe('il y a 5m');
    expect(formatRelativeTime(now + 5400, now, 'fr')).toBe('dans 1h 30m');
    expect(formatRelativeTime(now + 172800, now, 'fr')).toBe('dans 2j');
  });

  it('returns Spanish relative time', () => {
    expect(formatRelativeTime(now - 30, now, 'es')).toBe('ahora mismo');
    expect(formatRelativeTime(now + 300, now, 'es')).toBe('en 5m');
    expect(formatRelativeTime(now - 300, now, 'es')).toBe('hace 5m');
    expect(formatRelativeTime(now + 5400, now, 'es')).toBe('en 1h 30m');
    expect(formatRelativeTime(now + 172800, now, 'es')).toBe('en 2d');
  });
});

describe('deduplicateAlerts', () => {
  it('returns empty array for empty input', () => {
    expect(deduplicateAlerts([])).toEqual([]);
  });

  it('returns single alert unchanged', () => {
    const alert = makeAlert();
    const result = deduplicateAlerts([alert]);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('test-1');
  });

  it('does not merge alerts with different events', () => {
    const a = makeAlert({ id: 'a', event: 'Tornado Warning' });
    const b = makeAlert({ id: 'b', event: 'Flood Warning' });
    const result = deduplicateAlerts([a, b]);
    expect(result).toHaveLength(2);
  });

  it('does not merge alerts with different onsetTs', () => {
    const a = makeAlert({ id: 'a', onsetTs: 1000 });
    const b = makeAlert({ id: 'b', onsetTs: 2000 });
    const result = deduplicateAlerts([a, b]);
    expect(result).toHaveLength(2);
  });

  it('does not merge alerts with different severity', () => {
    const a = makeAlert({ id: 'a', severity: 'severe' });
    const b = makeAlert({ id: 'b', severity: 'moderate' });
    const result = deduplicateAlerts([a, b]);
    expect(result).toHaveLength(2);
  });

  it('merges two alerts with same key', () => {
    const a = makeAlert({ id: 'a', zones: ['COZ039'], areaDesc: 'Zone A' });
    const b = makeAlert({ id: 'b', zones: ['COZ040'], areaDesc: 'Zone B' });
    const result = deduplicateAlerts([a, b]);
    expect(result).toHaveLength(1);
    // Merged alerts get a stable synthetic id derived from the merge key, not
    // the first member's id (which depends on emission order).
    expect(result[0].id.startsWith('merged:')).toBe(true);
    expect(result[0].zones).toContain('COZ039');
    expect(result[0].zones).toContain('COZ040');
    expect(result[0].areaDesc).toBe('Zone A; Zone B');
    expect(result[0].mergedCount).toBe(2);
  });

  it('gives merged alerts an id invariant to member order', () => {
    // Regression: the representative id must not flip when the upstream
    // integration reorders zone-split alerts, or browser-local dismissals
    // (keyed on id) would resurface on every reorder.
    const a = makeAlert({ id: 'a', zones: ['COZ039'], areaDesc: 'Zone A' });
    const b = makeAlert({ id: 'b', zones: ['COZ040'], areaDesc: 'Zone B' });
    const forward = deduplicateAlerts([a, b]);
    const reversed = deduplicateAlerts([b, a]);
    expect(forward[0].id).toBe(reversed[0].id);
  });

  it('represents a merged group by its latest-issued member, whatever the order', () => {
    // Review finding 6: sentTs and phase feed the dismissal signature, so
    // taking group[0] let a reorder resurface a dismissed alert.
    const a = makeAlert({ id: 'a', zones: ['Z1'], sentTs: 100, phase: 'New' });
    const b = makeAlert({ id: 'b', zones: ['Z2'], sentTs: 200, phase: 'Update' });
    for (const order of [[a, b], [b, a]]) {
      const [merged] = deduplicateAlerts(order);
      expect(merged.sentTs).toBe(200);
      expect(merged.phase).toBe('Update');
      expect(merged.dismissAliases).toEqual(order.map(x => x.id));
    }
  });

  it('breaks a sentTs tie by id, so the representative is still order-free', () => {
    const a = makeAlert({ id: 'a', zones: ['Z1'], sentTs: 100, headline: 'from a' });
    const b = makeAlert({ id: 'b', zones: ['Z2'], sentTs: 100, headline: 'from b' });
    expect(deduplicateAlerts([a, b])[0].headline).toBe('from a');
    expect(deduplicateAlerts([b, a])[0].headline).toBe('from a');
  });

  it('gives a lone alert its group id as a dismissal alias', () => {
    const a = makeAlert({ id: 'a', zones: ['Z1'] });
    const b = makeAlert({ id: 'b', zones: ['Z2'] });
    const [merged] = deduplicateAlerts([a, b]);
    const [alone] = deduplicateAlerts([a]);
    expect(alone.id).toBe('a');
    expect(alone.dismissAliases).toEqual([merged.id]);
  });

  it('merges three alerts with same key', () => {
    const a = makeAlert({ id: 'a', zones: ['Z1'], areaDesc: 'Area 1' });
    const b = makeAlert({ id: 'b', zones: ['Z2'], areaDesc: 'Area 2' });
    const c = makeAlert({ id: 'c', zones: ['Z3'], areaDesc: 'Area 3' });
    const result = deduplicateAlerts([a, b, c]);
    expect(result).toHaveLength(1);
    expect(result[0].zones).toHaveLength(3);
    expect(result[0].areaDesc).toBe('Area 1; Area 2; Area 3');
    expect(result[0].mergedCount).toBe(3);
  });

  it('deduplicates zones across merged alerts', () => {
    const a = makeAlert({ id: 'a', zones: ['COZ039', 'COZ040'] });
    const b = makeAlert({ id: 'b', zones: ['coz039', 'COZ041'] });
    const result = deduplicateAlerts([a, b]);
    expect(result).toHaveLength(1);
    expect(result[0].zones).toHaveLength(3);
  });

  it('deduplicates identical areaDesc values', () => {
    const a = makeAlert({ id: 'a', areaDesc: 'Same Area' });
    const b = makeAlert({ id: 'b', areaDesc: 'Same Area' });
    const result = deduplicateAlerts([a, b]);
    expect(result).toHaveLength(1);
    expect(result[0].areaDesc).toBe('Same Area');
  });

  it('draws every member\'s polygon on a merged row', () => {
    const ringA = [[-105.3, 39.9], [-105.1, 39.9], [-105.1, 40.1], [-105.3, 39.9]];
    const ringB = [[-104.0, 38.0], [-103.5, 38.0], [-103.5, 38.4], [-104.0, 38.0]];
    const result = deduplicateAlerts([
      makeAlert({ id: 'a', polygon: { type: 'Polygon', coordinates: [ringA] }, bbox: [-105.3, 39.9, -105.1, 40.1] }),
      makeAlert({ id: 'b', polygon: { type: 'Polygon', coordinates: [ringB] }, bbox: [-104.0, 38.0, -103.5, 38.4] }),
      makeAlert({ id: 'c' }), // zone-based: no shape of its own
    ]);
    expect(result).toHaveLength(1);
    expect(result[0].mergedCount).toBe(3);
    expect(result[0].polygon).toEqual({ type: 'MultiPolygon', coordinates: [[ringA], [ringB]] });
    expect(result[0].bbox).toEqual([-105.3, 38.0, -103.5, 40.1]);
  });

  it('leaves a merged row as it was when no member carries a polygon', () => {
    const result = deduplicateAlerts([
      makeAlert({ id: 'a', bbox: [1, 2, 3, 4], geometryRef: 'ref-a' }),
      makeAlert({ id: 'b', bbox: [5, 6, 7, 8], geometryRef: 'ref-b' }),
    ]);
    expect(result[0].polygon).toBeUndefined();
    expect(result[0].bbox).toEqual([1, 2, 3, 4]);
    expect(result[0].geometryRef).toBe('ref-a');
  });

  it('sets mergedCount when zones are empty', () => {
    const a = makeAlert({ id: 'a', zones: [], areaDesc: 'Area A' });
    const b = makeAlert({ id: 'b', zones: [], areaDesc: 'Area B' });
    const result = deduplicateAlerts([a, b]);
    expect(result).toHaveLength(1);
    expect(result[0].mergedCount).toBe(2);
    expect(result[0].zones).toHaveLength(0);
  });

  it('does not set mergedCount for non-merged alerts', () => {
    const a = makeAlert();
    const result = deduplicateAlerts([a]);
    expect(result[0].mergedCount).toBeUndefined();
  });

  it('preserves first-occurrence order', () => {
    const tornado = makeAlert({ id: 't', event: 'Tornado Warning', zones: ['Z1'] });
    const flood1 = makeAlert({ id: 'f1', event: 'Flood Warning', zones: ['Z1'] });
    const flood2 = makeAlert({ id: 'f2', event: 'Flood Warning', zones: ['Z2'] });
    const result = deduplicateAlerts([tornado, flood1, flood2]);
    expect(result).toHaveLength(2);
    // Unmerged single alert keeps its real id; the merged flood group follows
    // in first-occurrence order with a stable synthetic id.
    expect(result[0].id).toBe('t');
    expect(result[1].event).toBe('Flood Warning');
    expect(result[1].mergedCount).toBe(2);
    expect(result[1].id.startsWith('merged:')).toBe(true);
  });
});

describe('getDisplayHeadline', () => {
  it('returns empty string when headline is empty', () => {
    expect(getDisplayHeadline(makeAlert({ headline: '' }))).toBe('');
    expect(getDisplayHeadline(makeAlert({ headline: '' }), false)).toBe('');
  });

  it('smart: filters headline that matches event name', () => {
    expect(getDisplayHeadline(makeAlert({ event: 'Flood Warning', headline: 'Flood Warning' }))).toBe('');
  });

  it('smart: filters NWS boilerplate (headline starts with event name)', () => {
    expect(getDisplayHeadline(makeAlert({
      event: 'Flood Warning',
      headline: 'Flood Warning issued March 25 at 1:45PM CDT by NWS Chicago',
    }))).toBe('');
    expect(getDisplayHeadline(makeAlert({
      event: 'Flood Warning',
      headline: 'FLOOD WARNING REMAINS IN EFFECT UNTIL WEDNESDAY, APRIL 01',
    }))).toBe('');
    expect(getDisplayHeadline(makeAlert({
      event: 'Small Craft Advisory',
      headline: 'SMALL CRAFT ADVISORY THROUGH LATE TONIGHT',
    }))).toBe('');
  });

  it('smart: filters BoM reverse redundancy (event starts with headline)', () => {
    expect(getDisplayHeadline(makeAlert({
      event: 'Flood Warning for Bokhara River',
      headline: 'Flood Warning',
    }))).toBe('');
    expect(getDisplayHeadline(makeAlert({
      event: 'Sheep Graziers Warning for Upper Western forecast district',
      headline: 'Sheep Graziers Warning',
    }))).toBe('');
  });

  it('smart: shows genuinely additive headlines verbatim', () => {
    expect(getDisplayHeadline(makeAlert({
      event: 'Special Weather Statement',
      headline: 'INCREASED THREAT FOR GRASS AND BRUSH FIRE SPREAD THIS AFTERNOON',
    }))).toBe('INCREASED THREAT FOR GRASS AND BRUSH FIRE SPREAD THIS AFTERNOON');
    expect(getDisplayHeadline(makeAlert({
      event: 'Moderate Wind warning',
      headline: 'Wind - Warnings for Texel - The Netherlands',
    }))).toBe('Wind - Warnings for Texel - The Netherlands');
  });

  it('raw: shows all headlines verbatim regardless of overlap', () => {
    expect(getDisplayHeadline(makeAlert({
      event: 'Flood Warning',
      headline: 'FLOOD WARNING REMAINS IN EFFECT UNTIL WEDNESDAY, APRIL 01',
    }), false)).toBe('FLOOD WARNING REMAINS IN EFFECT UNTIL WEDNESDAY, APRIL 01');
    expect(getDisplayHeadline(makeAlert({
      event: 'Flood Warning for Bokhara River',
      headline: 'Flood Warning',
    }), false)).toBe('Flood Warning');
  });
});

describe('deduplicateAlerts cross-provider', () => {
  const priority: AlertProvider[] = ['nws', 'pirateweather', 'bom'];
  // Every fixture here gets its own body text, so only the event + expiry
  // match is under test. Identical text is the text match's case, below.
  const timed = (overrides: Partial<WeatherAlert> = {}): WeatherAlert =>
    makeAlert({ description: `Body of ${overrides.id ?? 'test-1'}`, ...overrides });

  it('returns empty array for empty input', () => {
    expect(deduplicateAlerts([], priority)).toEqual([]);
  });

  it('single alert passes through unchanged', () => {
    const alert = timed({ provider: 'nws' });
    const result = deduplicateAlerts([alert], priority);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('test-1');
  });

  it('keeps higher-priority provider when event + endsTs match across providers', () => {
    const nws = timed({ id: 'nws-1', provider: 'nws', event: 'Flood Warning', endsTs: 5000 });
    const pw = timed({ id: 'pw-1', provider: 'pirateweather', event: 'Flood Warning', endsTs: 5000 });
    const result = deduplicateAlerts([nws, pw], priority);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('nws-1');
  });

  it('keeps both when event matches but endsTs differs', () => {
    const a = timed({ id: 'a', provider: 'nws', event: 'Flood Warning', endsTs: 5000 });
    const b = timed({ id: 'b', provider: 'pirateweather', event: 'Flood Warning', endsTs: 6000 });
    const result = deduplicateAlerts([a, b], priority);
    expect(result).toHaveLength(2);
  });

  it('keeps both when endsTs matches but event differs', () => {
    const a = timed({ id: 'a', provider: 'nws', event: 'Flood Warning', endsTs: 5000 });
    const b = timed({ id: 'b', provider: 'pirateweather', event: 'Wind Advisory', endsTs: 5000 });
    const result = deduplicateAlerts([a, b], priority);
    expect(result).toHaveLength(2);
  });

  it('never matches alerts with endsTs === 0', () => {
    const a = timed({ id: 'a', provider: 'nws', event: 'Flood Warning', endsTs: 0 });
    const b = timed({ id: 'b', provider: 'pirateweather', event: 'Flood Warning', endsTs: 0 });
    const result = deduplicateAlerts([a, b], priority);
    expect(result).toHaveLength(2);
  });

  it('three providers, two matching — keeps highest priority', () => {
    const bom = timed({ id: 'bom-1', provider: 'bom', event: 'Flood Warning', endsTs: 5000 });
    const pw = timed({ id: 'pw-1', provider: 'pirateweather', event: 'Flood Warning', endsTs: 5000 });
    const nws = timed({ id: 'nws-1', provider: 'nws', event: 'Flood Warning', endsTs: 5000 });
    const result = deduplicateAlerts([bom, pw, nws], priority);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('nws-1');
  });

  it('preserves all alerts from same provider with different within-provider keys', () => {
    const a = timed({ id: 'a', provider: 'nws', event: 'Flood Warning', endsTs: 5000, severity: 'severe' });
    const b = timed({ id: 'b', provider: 'nws', event: 'Flood Warning', endsTs: 5000, severity: 'moderate' });
    const result = deduplicateAlerts([a, b], priority);
    expect(result).toHaveLength(2);
  });

  it('mixed: some match cross-provider, some do not — correct filtering and ordering', () => {
    const nwsFlood = timed({ id: 'nws-flood', provider: 'nws', event: 'Flood Warning', endsTs: 5000 });
    const pwFlood = timed({ id: 'pw-flood', provider: 'pirateweather', event: 'Flood Warning', endsTs: 5000 });
    const nwsWind = timed({ id: 'nws-wind', provider: 'nws', event: 'Wind Advisory', endsTs: 7000 });
    const result = deduplicateAlerts([nwsFlood, pwFlood, nwsWind], priority);
    expect(result).toHaveLength(2);
    expect(result[0].id).toBe('nws-flood');
    expect(result[1].id).toBe('nws-wind');
  });

  it('second entity provider loses to first entity provider', () => {
    const pwFirst: AlertProvider[] = ['pirateweather', 'nws'];
    const nws = timed({ id: 'nws-1', provider: 'nws', event: 'Flood Warning', endsTs: 5000 });
    const pw = timed({ id: 'pw-1', provider: 'pirateweather', event: 'Flood Warning', endsTs: 5000 });
    const result = deduplicateAlerts([nws, pw], pwFirst);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('pw-1');
  });

  it('is a no-op when only one provider in priority list', () => {
    const a = timed({ id: 'a', provider: 'nws', event: 'Flood Warning', endsTs: 5000, severity: 'severe' });
    const b = timed({ id: 'b', provider: 'nws', event: 'Flood Warning', endsTs: 5000, severity: 'moderate' });
    const result = deduplicateAlerts([a, b], ['nws']);
    expect(result).toHaveLength(2);
  });
});

describe('deduplicateAlerts cross-provider text match (DWD + NINA, #234)', () => {
  // The pair the dev HA held on 2026-11-15: one DWD warning for Märkischer
  // Kreis and NINA's relay of it. Same words, different title case, and a
  // NINA start that is the message time, not the hazard's onset.
  const DESCRIPTION = 'Es treten oberhalb 600 m Sturmböen mit Geschwindigkeiten zwischen 65 km/h '
    + '(18 m/s, 35 kn, Bft 8) und 80 km/h (22 m/s, 44 kn, Bft 9) aus südwestlicher Richtung auf.';
  const dwdAttrs = (warning: Record<string, unknown> = {}) => ({
    warning_count: 1,
    region_name: 'Märkischer Kreis',
    warning_1: {
      start_time: '2026-11-16T05:00:00+00:00',
      end_time: '2026-11-16T17:00:00+00:00',
      event: 'STURMBÖEN',
      event_code: 52,
      headline: 'Amtliche WARNUNG vor STURMBÖEN',
      description: DESCRIPTION,
      instruction: 'Gefahr durch: \n\u00a0·\u00a0einzelne herabstürzende Äste',
      level: 2,
      color: '#fb8c00',
      ...warning,
    },
  });
  const ninaAttrs = (overrides: Record<string, unknown> = {}) => ({
    id: 'dwd.2.49.0.0.276.0.DWD.PVW.1794760920000.7f79edc6-121a-4081-84e8-b6fd3c5445fe.MUL',
    headline: 'Amtliche WARNUNG vor STURMBÖEN',
    description: DESCRIPTION,
    sender: 'Deutscher Wetterdienst',
    severity: 'Moderate',
    recommended_actions: 'Gefahr durch: einzelne herabstürzende Äste',
    affected_areas: 'Stadt Medebach, Gemeinde Kirchhundem und 28 weitere.',
    web: 'https://dwd.de/warnungen',
    sent: '2026-11-15T17:41:40+01:00',
    start: '2026-11-15T17:42:00+01:00',
    expires: '2026-11-16T18:00:00+01:00',
    ...overrides,
  });
  const dwd = (warning?: Record<string, unknown>) =>
    new DwdAdapter().parseAlerts(dwdAttrs(warning));
  const nina = (overrides?: Record<string, unknown>) =>
    new NinaAdapter().parseAlerts(ninaAttrs(overrides));

  it('collapses the live pair, which shares neither title nor start', () => {
    const pair = [...dwd(), ...nina()];
    expect(pair[0].event).not.toBe(pair[1].event);
    expect(pair[0].onsetTs).not.toBe(pair[1].onsetTs);
    const result = deduplicateAlerts(pair, ['dwd', 'nina']);
    expect(result).toHaveLength(1);
    expect(result[0].provider).toBe('dwd');
  });

  it('collapses a pair whose end times differ too', () => {
    const result = deduplicateAlerts(
      [...dwd(), ...nina({ expires: '2026-11-16T19:30:00+01:00' })], ['dwd', 'nina']);
    expect(result).toHaveLength(1);
  });

  it('keeps the provider listed first when neither is a relay', () => {
    const result = deduplicateAlerts([...nina(), ...dwd()], ['nina', 'dwd']);
    expect(result).toHaveLength(1);
    expect(result[0].provider).toBe('nina');
  });

  it('keeps DWD over the NINA relay even with NINA listed first', () => {
    const result = deduplicateAlerts(
      [...nina(), ...dwd()], ['nina', 'dwd'], undefined, new Set(['nina']));
    expect(result).toHaveLength(1);
    expect(result[0].provider).toBe('dwd');
    // The start that survives is the hazard's onset, not NINA's message time.
    expect(result[0].onsetTs).toBe(parseTimestamp('2026-11-16T05:00:00+00:00'));
    // Nor is NINA's issued time borrowed: it would change the dismissal signature.
    expect(result[0].sentTs).toBe(0);
  });

  it('ignores markup, case and spacing in the body', () => {
    const noisy = `<p>${DESCRIPTION.toUpperCase().replace(/ /g, '\n ')}</p>`;
    const result = deduplicateAlerts([...dwd(), ...nina({ description: noisy })], ['dwd', 'nina']);
    expect(result).toHaveLength(1);
  });

  it('keeps both when the body differs', () => {
    const other = nina({ description: 'Es treten Sturmböen bis 85 km/h aus westlicher Richtung auf.' });
    expect(deduplicateAlerts([...dwd(), ...other], ['dwd', 'nina'])).toHaveLength(2);
  });

  it('keeps both when the headline differs', () => {
    const other = nina({ headline: 'Amtliche WARNUNG vor ORKANBÖEN' });
    expect(deduplicateAlerts([...dwd(), ...other], ['dwd', 'nina'])).toHaveLength(2);
  });

  it('never matches on a headline alone', () => {
    const result = deduplicateAlerts(
      [...dwd({ description: '' }), ...nina({ description: '' })], ['dwd', 'nina']);
    expect(result).toHaveLength(2);
  });

  it('keeps two same-text warnings of the winning provider and drops the relay of each', () => {
    // A heat warning repeats word for word from one day to the next.
    const today = dwd();
    const tomorrow = dwd({
      start_time: '2026-11-17T05:00:00+00:00', end_time: '2026-11-17T17:00:00+00:00',
    });
    const relays = [...nina(), ...nina({ id: 'dwd.second', expires: '2026-11-17T18:00:00+01:00' })];
    const result = deduplicateAlerts([...today, ...tomorrow, ...relays], ['dwd', 'nina']);
    expect(result.map(a => a.provider)).toEqual(['dwd', 'dwd']);
  });

  it('leaves a NINA warning from another sender alone', () => {
    const civil = nina({
      id: 'mow.DE-NW-MK-SE095-20261115-95-001',
      headline: 'Geruchsbelästigung durch Rauchgase - Iserlohner Heide',
      description: 'Durch ein Brandereignis kommt es im Bereich Iserlohner Heide zu einer '
        + 'Geruchsbelästigung!',
      sender: '',
    });
    expect(deduplicateAlerts([...dwd(), ...civil], ['dwd', 'nina'])).toHaveLength(2);
  });

  it('does nothing when the card reads a single provider', () => {
    expect(deduplicateAlerts([...dwd(), ...nina()], ['dwd'])).toHaveLength(2);
  });
});

describe('deduplicateAlerts cross-provider: who is kept, what is filled', () => {
  const relays = new Set<AlertProvider>(['pirateweather', 'nina']);
  const FLOOD = { event: 'Flood Warning', endsTs: 5000 };
  const SAME_TEXT = { headline: 'H', description: 'Same body' };
  const pair = (first: Partial<WeatherAlert>, second: Partial<WeatherAlert>): WeatherAlert[] => [
    makeAlert({ id: 'first', ...FLOOD, description: 'Body one', ...first }),
    makeAlert({ id: 'second', ...FLOOD, description: 'Body two', ...second }),
  ];
  const dedup = (alerts: WeatherAlert[], priority: AlertProvider[]) =>
    deduplicateAlerts(alerts, priority, undefined, relays);

  it('drops a relay listed first in favor of the issuer', () => {
    const result = dedup(
      pair({ provider: 'pirateweather' }, { provider: 'nws' }), ['pirateweather', 'nws']);
    expect(result.map(a => a.provider)).toEqual(['nws']);
  });

  it('falls back to collection order between two issuers, and between two relays', () => {
    const issuers = dedup(pair({ provider: 'nws' }, { provider: 'cap' }), ['nws', 'cap']);
    expect(issuers[0].provider).toBe('nws');
    const relayPair = dedup(
      pair({ provider: 'pirateweather' }, { provider: 'nina' }), ['pirateweather', 'nina']);
    expect(relayPair[0].provider).toBe('pirateweather');
  });

  it('does not let geometry decide who is kept', () => {
    const result = dedup(
      pair({ provider: 'nws' }, { provider: 'cap', geometryRef: 'abc' }), ['nws', 'cap']);
    expect(result.map(a => a.provider)).toEqual(['nws']);
  });

  it('leaves an unmatched relay row alone', () => {
    const result = dedup(
      pair({ provider: 'pirateweather' }, { provider: 'nws', endsTs: 6000 }),
      ['pirateweather', 'nws']);
    expect(result).toHaveLength(2);
  });

  it('fills every field the kept copy lacks from the dropped one', () => {
    const [kept] = dedup(pair(
      {
        provider: 'nws', zones: [], eventCode: '', certainty: '', certaintyInferred: false,
        urgency: '', instruction: '', url: '',
      },
      {
        provider: 'cap', zones: ['COC059'], eventCode: 'FLW', certainty: 'Observed',
        certaintyInferred: true, urgency: 'Expected', instruction: 'Move to higher ground.',
        url: 'https://example.org/alert', geometryRef: 'abc', bbox: [1, 2, 3, 4], point: [1, 2],
      },
    ), ['nws', 'cap']);
    expect(kept).toMatchObject({
      id: 'first', provider: 'nws', description: 'Body one',
      zones: ['COC059'], eventCode: 'FLW', certainty: 'Observed', certaintyInferred: true,
      urgency: 'Expected', instruction: 'Move to higher ground.', url: 'https://example.org/alert',
      geometryRef: 'abc', bbox: [1, 2, 3, 4], point: [1, 2],
    });
  });

  it('never overwrites a field the kept copy has', () => {
    const [kept] = dedup(pair(
      { provider: 'nws', zones: ['COZ039'], eventCode: 'FFW', instruction: 'Stay put.' },
      { provider: 'cap', zones: ['COC059'], eventCode: 'FLW', instruction: 'Move.' },
    ), ['nws', 'cap']);
    expect(kept).toMatchObject({ zones: ['COZ039'], eventCode: 'FFW', instruction: 'Stay put.' });
  });

  it('never takes title, text, severity, area or times from the dropped copy', () => {
    const [kept] = dedup(pair(
      { provider: 'nws', headline: '', areaDesc: '', onsetTs: 0, sentTs: 0 },
      {
        provider: 'cap', headline: 'Other headline', areaDesc: 'Other area',
        onsetTs: 1000, sentTs: 900, severity: 'extreme',
      },
    ), ['nws', 'cap']);
    expect(kept).toMatchObject({
      headline: '', areaDesc: '', onsetTs: 0, sentTs: 0, severity: 'moderate', description: 'Body one',
    });
  });

  it('moves an inline polygon with its box', () => {
    const polygon = { type: 'Polygon' as const, coordinates: [[[1, 2], [3, 2], [3, 4], [1, 2]]] };
    const [kept] = dedup(pair(
      { provider: 'cap' },
      { provider: 'nws', polygon, bbox: [1, 2, 3, 4] },
    ), ['cap', 'nws']);
    expect(kept.provider).toBe('cap');
    expect(kept.polygon).toEqual(polygon);
    expect(kept.bbox).toEqual([1, 2, 3, 4]);
  });

  it('keeps the geometry the kept copy has, whole, even when the dropped one has more', () => {
    const [kept] = dedup(pair(
      { provider: 'nws', point: [5, 6] },
      { provider: 'cap', geometryRef: 'abc', bbox: [1, 2, 3, 4] },
    ), ['nws', 'cap']);
    expect(kept.point).toEqual([5, 6]);
    expect(kept.geometryRef).toBeUndefined();
    expect(kept.bbox).toBeUndefined();
  });

  it('makes the zone filter see the dropped copy\'s codes', () => {
    const [kept] = dedup(
      pair({ provider: 'nws', zones: [] }, { provider: 'cap', zones: ['COC059'] }), ['nws', 'cap']);
    expect(alertMatchesZones(kept, new Set(['COC059']))).toBe(true);
  });

  it('does not mutate the alerts it was given', () => {
    const alerts = pair({ provider: 'nws', zones: [] }, { provider: 'cap', zones: ['COC059'] });
    dedup(alerts, ['nws', 'cap']);
    expect(alerts[0].zones).toEqual([]);
  });

  it('names the dropped provider on the kept row', () => {
    const [kept] = dedup(pair({ provider: 'nws' }, { provider: 'cap' }), ['nws', 'cap']);
    expect(kept.alsoFrom).toEqual(['cap']);
  });

  it('names every dropped provider once, across both passes', () => {
    // NWS and CAP share event + end; Pirate Weather shares only the text.
    const alerts = [
      makeAlert({ id: 'a', provider: 'nws', ...FLOOD, ...SAME_TEXT }),
      makeAlert({ id: 'b', provider: 'cap', ...FLOOD, ...SAME_TEXT }),
      makeAlert({ id: 'c', provider: 'pirateweather', event: 'Flood', endsTs: 7000, ...SAME_TEXT }),
    ];
    const result = dedup(alerts, ['nws', 'cap', 'pirateweather']);
    expect(result).toHaveLength(1);
    expect(result[0].alsoFrom).toEqual(['cap', 'pirateweather']);
  });

  it('leaves alsoFrom unset on a row nothing was folded into', () => {
    const result = dedup(
      pair({ provider: 'nws' }, { provider: 'cap', endsTs: 6000 }), ['nws', 'cap']);
    expect(result.map(a => a.alsoFrom)).toEqual([undefined, undefined]);
  });

  it('fills nothing when two rows are kept, since the pairing is unknown', () => {
    const alerts = [
      makeAlert({ id: 'd1', provider: 'dwd', ...SAME_TEXT, endsTs: 5000, url: '' }),
      makeAlert({ id: 'd2', provider: 'dwd', ...SAME_TEXT, endsTs: 9000, url: '', onsetTs: 7000 }),
      makeAlert({ id: 'n1', provider: 'nina', ...SAME_TEXT, endsTs: 5100, url: 'https://example.org/n1' }),
    ];
    const result = dedup(alerts, ['dwd', 'nina']);
    expect(result.map(a => `${a.id}:${a.url}`)).toEqual(['d1:', 'd2:']);
    // Both still say a NINA copy stood behind them.
    expect(result.map(a => a.alsoFrom)).toEqual([['nina'], ['nina']]);
  });
});

describe('reflowAlertText', () => {
  it('joins single newlines within a paragraph', () => {
    const input = 'The National Weather Service in Denver has issued a\nRed Flag Warning for wind and low relative humidity.';
    expect(reflowAlertText(input)).toBe(
      'The National Weather Service in Denver has issued a Red Flag Warning for wind and low relative humidity.',
    );
  });

  it('preserves paragraph breaks (double newlines)', () => {
    const input = 'First paragraph line one\nline two.\n\nSecond paragraph line one\nline two.';
    expect(reflowAlertText(input)).toBe(
      'First paragraph line one line two.\n\nSecond paragraph line one line two.',
    );
  });

  it('preserves NWS bullet structure separated by blank lines', () => {
    const input = '* AFFECTED AREA...Fire Weather Zones 238, 239,\n240, 241, 242.\n\n* TIMING...From 8 AM to 7 PM MDT Friday.';
    expect(reflowAlertText(input)).toBe(
      '* AFFECTED AREA...Fire Weather Zones 238, 239, 240, 241, 242.\n\n* TIMING...From 8 AM to 7 PM MDT Friday.',
    );
  });

  it('collapses multiple spaces after join', () => {
    const input = 'word   one\n  word two';
    expect(reflowAlertText(input)).toBe('word one word two');
  });

  it('returns empty string for empty/whitespace input', () => {
    expect(reflowAlertText('')).toBe('');
    expect(reflowAlertText('   ')).toBe('');
  });

  it('leaves already-clean text unchanged', () => {
    const input = 'A clean single-line paragraph.\n\nAnother paragraph.';
    expect(reflowAlertText(input)).toBe(input);
  });

  it('preserves DWD bullet lists with · markers and indentation', () => {
    const input = 'Hinweis auf:\n · mögliche Frostschäden\n\nHandlungsempfehlungen:\n · ggf. Frostschutzmaßnahmen ergreifen';
    expect(reflowAlertText(input)).toBe(
      'Hinweis auf:\n · mögliche Frostschäden\n\nHandlungsempfehlungen:\n · ggf. Frostschutzmaßnahmen ergreifen',
    );
  });

  it('preserves lines after a colon-terminated header', () => {
    const input = 'Section header:\nsome detail on next line';
    expect(reflowAlertText(input)).toBe('Section header:\nsome detail on next line');
  });

  it('preserves dash bullet lists', () => {
    const input = 'Actions:\n- Stay indoors\n- Close windows';
    expect(reflowAlertText(input)).toBe('Actions:\n- Stay indoors\n- Close windows');
  });

  it('preserves NWS period forecast lines (.TONIGHT... .SUN... etc)', () => {
    const input =
      '.TONIGHT...NW wind 25 kt. Seas 6 ft. Freezing spray.\n' +
      '.SUN...W wind 25 kt. Seas 5 ft. Freezing spray.\n' +
      '.SUN NIGHT...W wind 25 kt. Seas 6 ft. Freezing spray.\n' +
      '.MON AND MON NIGHT...W wind 15 kt. Seas 4 ft.';
    expect(reflowAlertText(input)).toBe(input);
  });

  it('reflows prose above NWS period forecast lines', () => {
    const input =
      'Wind forecasts reflect the predominant speed and\n' +
      'direction expected.\n\n' +
      '.TONIGHT...NW wind 25 kt.\n' +
      '.SUN...W wind 25 kt.';
    expect(reflowAlertText(input)).toBe(
      'Wind forecasts reflect the predominant speed and direction expected.\n\n' +
      '.TONIGHT...NW wind 25 kt.\n' +
      '.SUN...W wind 25 kt.',
    );
  });
});


// #322: the detail panel's AREA row collapses long lists to a count.
describe('summarizeAreaDesc', () => {
  const names = (n: number) => Array.from({ length: n }, (_, i) => `R.M. of Place ${i + 1}`);

  it('collapses a comma-joined list longer than AREA_LIST_MAX (cap_alerts join)', () => {
    const out = summarizeAreaDesc(names(AREA_LIST_MAX + 1).join(', '));
    expect(out).toEqual({ first: 'R.M. of Place 1', more: AREA_LIST_MAX });
  });

  it('renders a list of AREA_LIST_MAX or fewer names in full', () => {
    const text = names(AREA_LIST_MAX).join(', ');
    expect(summarizeAreaDesc(text)).toEqual({ first: text, more: 0 });
  });

  it('prefers semicolons so an NWS county keeps its state', () => {
    const out = summarizeAreaDesc('Pinellas, FL; Hillsborough, FL; Manatee, FL; Sarasota, FL; Pasco, FL');
    expect(out).toEqual({ first: 'Pinellas, FL', more: 4 });
  });

  it('leaves prose with commas alone', () => {
    const text = 'A Bushfire Advice is in place for people in Malaburra, Wulununjur and Jinyaadi Communities in DAMPIER PENINSULA in the SHIRE OF BROOME.';
    expect(summarizeAreaDesc(text)).toEqual({ first: text, more: 0 });
  });

  it('does not count a cap_alerts cut ellipsis as a name', () => {
    expect(summarizeAreaDesc(names(6).join(', ') + '\u2026').more).toBe(5);
  });

  it('returns an empty summary for empty text', () => {
    expect(summarizeAreaDesc('')).toEqual({ first: '', more: 0 });
    expect(summarizeAreaDesc('  ')).toEqual({ first: '', more: 0 });
  });
});

describe('haversineKm', () => {
  // lon-first, matching the WeatherAlert.point tuple order
  const SYDNEY: [number, number] = [151.2093, -33.8688];
  const MELBOURNE: [number, number] = [144.9631, -37.8136];
  const BRISBANE: [number, number] = [153.0251, -27.4698];

  it('returns 0 for identical points', () => {
    expect(haversineKm(...SYDNEY, ...SYDNEY)).toBe(0);
  });

  it('measures Sydney → Melbourne at ~713 km', () => {
    expect(Math.abs(haversineKm(...SYDNEY, ...MELBOURNE) - 713)).toBeLessThan(5);
  });

  it('handles southern/negative latitudes (Sydney → Brisbane ~732 km)', () => {
    expect(Math.abs(haversineKm(...SYDNEY, ...BRISBANE) - 732)).toBeLessThan(10);
  });

  it('is symmetric in argument order', () => {
    expect(haversineKm(...SYDNEY, ...MELBOURNE)).toBe(haversineKm(...MELBOURNE, ...SYDNEY));
  });

  it('crosses the antimeridian without wrapping the long way round', () => {
    // 1 degree of longitude at the equator ≈ 111 km, not ~40 000
    expect(haversineKm(179.5, 0, -179.5, 0)).toBeCloseTo(111, 0);
  });
});

describe('extractPoint', () => {
  it('returns a lon-first tuple from (lat, lon) arguments', () => {
    expect(extractPoint(-33.8688, 151.2093)).toEqual([151.2093, -33.8688]);
  });

  it('accepts the exact coordinate bounds and the null island', () => {
    expect(extractPoint(90, 180)).toEqual([180, 90]);
    expect(extractPoint(-90, -180)).toEqual([-180, -90]);
    expect(extractPoint(0, 0)).toEqual([0, 0]);
  });

  it('returns undefined for missing, non-numeric or non-finite coords', () => {
    expect(extractPoint(undefined, 151.2)).toBeUndefined();
    expect(extractPoint(-33.8, undefined)).toBeUndefined();
    expect(extractPoint(null, null)).toBeUndefined();
    expect(extractPoint(NaN, 151.2)).toBeUndefined();
    expect(extractPoint(-33.8, Infinity)).toBeUndefined();
    // numeric strings are a provider bug, not a coordinate
    expect(extractPoint('-33.8', '151.2')).toBeUndefined();
  });

  it('returns undefined for out-of-range coords', () => {
    expect(extractPoint(91, 0)).toBeUndefined();
    expect(extractPoint(-91, 0)).toBeUndefined();
    expect(extractPoint(0, 181)).toBeUndefined();
    expect(extractPoint(0, -181)).toBeUndefined();
  });
});

describe('kmToDisplay / displayToKm', () => {
  it('is an exact identity in both directions for km', () => {
    for (const v of [1, 47, 50, 12.5, 0.001]) {
      expect(kmToDisplay(v, 'km')).toBe(v);
      expect(displayToKm(v, 'km')).toBe(v);
    }
  });

  it('converts miles to km', () => {
    expect(displayToKm(30, 'mi')).toBe(48.28);
    expect(displayToKm(1, 'mi')).toBe(1.609);
  });

  it('converts km to miles for display', () => {
    expect(kmToDisplay(48.28, 'mi')).toBe(30);
    expect(kmToDisplay(100, 'mi')).toBe(62.14);
  });

  it('round-trips a miles value unchanged', () => {
    for (const v of [1, 5, 30, 50, 100, 12.5]) {
      expect(kmToDisplay(displayToKm(v, 'mi'), 'mi')).toBe(v);
    }
  });
});

describe('toLengthUnit', () => {
  it('only switches to miles on an explicit "mi"', () => {
    expect(toLengthUnit('mi')).toBe('mi');
    expect(toLengthUnit('km')).toBe('km');
    expect(toLengthUnit(undefined)).toBe('km');
    expect(toLengthUnit('miles')).toBe('km');
  });
});

describe('formatDistance', () => {
  it('keeps one decimal under 10 and rounds to a whole number from 10 up', () => {
    expect(formatDistance(7.46, 'km', 'en')).toBe('7.5 km');
    expect(formatDistance(9.96, 'km', 'en')).toBe('10 km');
    expect(formatDistance(12.4, 'km', 'en')).toBe('12 km');
    expect(formatDistance(713.2, 'km', 'en')).toBe('713 km');
  });

  it('drops a trailing zero rather than printing "5.0 km"', () => {
    expect(formatDistance(5, 'km', 'en')).toBe('5 km');
    expect(formatDistance(0, 'km', 'en')).toBe('0 km');
  });

  it('converts to miles and applies the same rounding to the converted value', () => {
    // 12.07 km = 7.5 mi: under 10 in miles even though over 10 in km.
    expect(formatDistance(12.07, 'mi', 'en')).toBe('7.5 mi');
    expect(formatDistance(100, 'mi', 'en')).toBe('62 mi');
  });

  it('uses the locale decimal separator', () => {
    expect(formatDistance(7.5, 'km', 'de')).toBe('7,5 km');
    expect(formatDistance(1234, 'km', 'en')).toBe('1,234 km');
  });
});

describe('deduplicateAlerts same-id (phase 0, #256)', () => {
  const stable = new Set<AlertProvider>(['cap', 'nws']);

  it('keeps one copy of the same alert seen through two sources, first seen wins', () => {
    const zone = makeAlert({ id: 'urn:oid:1', provider: 'cap', sourceEntityId: 'sensor.zone_a' });
    const gps = makeAlert({ id: 'urn:oid:1', provider: 'cap', sourceEntityId: 'sensor.gps_b' });
    const result = deduplicateAlerts([zone, gps], undefined, stable);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('urn:oid:1');
    expect(result[0].sourceEntityId).toBe('sensor.zone_a');
    // A same-id collapse is not a zone merge, so the "N zones" badge stays off.
    expect(result[0].mergedCount).toBeUndefined();
  });

  it('leaves distinct ids alone even when the text is identical', () => {
    const a = makeAlert({ id: 'quake-1', provider: 'cap', event: 'Earthquake', onsetTs: 1000 });
    const b = makeAlert({ id: 'quake-2', provider: 'cap', event: 'Earthquake', onsetTs: 2000 });
    expect(deduplicateAlerts([a, b], undefined, stable)).toHaveLength(2);
  });

  it('ignores providers outside the stable-id set, leaving them to the zone merge', () => {
    // DWD synthesises ids from event + onset, so two regions collide on id;
    // that pair is a phase 1 zone merge, not a same-alert collapse.
    const a = makeAlert({ id: 'dwd_x_1', provider: 'dwd', zones: ['A'], areaDesc: 'A' });
    const b = makeAlert({ id: 'dwd_x_1', provider: 'dwd', zones: ['B'], areaDesc: 'B' });
    const result = deduplicateAlerts([a, b], undefined, stable);
    expect(result).toHaveLength(1);
    expect(result[0].mergedCount).toBe(2);
    expect(result[0].zones).toEqual(['A', 'B']);
  });

  it('does not collapse the same id across providers', () => {
    const a = makeAlert({ id: 'shared', provider: 'cap', event: 'Flood', endsTs: 0 });
    const b = makeAlert({ id: 'shared', provider: 'nws', event: 'Wind', endsTs: 0 });
    expect(deduplicateAlerts([a, b], undefined, stable)).toHaveLength(2);
  });

  it('skips alerts with an empty id', () => {
    const a = makeAlert({ id: '', provider: 'cap', onsetTs: 1000 });
    const b = makeAlert({ id: '', provider: 'cap', onsetTs: 2000 });
    expect(deduplicateAlerts([a, b], undefined, stable)).toHaveLength(2);
  });

  it('is a no-op without a stable-id set', () => {
    const a = makeAlert({ id: 'same', provider: 'cap', onsetTs: 1000 });
    const b = makeAlert({ id: 'same', provider: 'cap', onsetTs: 2000 });
    expect(deduplicateAlerts([a, b])).toHaveLength(2);
    expect(deduplicateAlerts([a, b], undefined, new Set())).toHaveLength(2);
  });

  it('feeds the surviving copy into the cross-provider pass', () => {
    const capA = makeAlert({ id: 'urn:1', provider: 'cap', event: 'Flood Warning', endsTs: 5000 });
    const capB = makeAlert({ id: 'urn:1', provider: 'cap', event: 'Flood Warning', endsTs: 5000 });
    const pw = makeAlert({ id: 'pw-1', provider: 'pirateweather', event: 'Flood Warning', endsTs: 5000 });
    const result = deduplicateAlerts([capA, capB, pw], ['cap', 'pirateweather'], stable);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('urn:1');
  });
});

describe('resolveReferencePoint', () => {
  const HOME = { latitude: -33.8688, longitude: 151.2093 };
  const hassWith = (
    states: Record<string, { state: string; attributes: Record<string, unknown> }>,
    config: Record<string, unknown> | null = HOME,
  ): HomeAssistant => {
    const hass: Record<string, unknown> = { states, locale: { language: 'en' } };
    if (config !== null) hass.config = config;
    return hass as unknown as HomeAssistant;
  };
  const tracker = (attributes: Record<string, unknown>) => ({
    'device_tracker.phone': { state: 'not_home', attributes },
  });

  it('returns hass.config home, lon-first, when no entity is named', () => {
    expect(resolveReferencePoint(hassWith({}))).toEqual([151.2093, -33.8688]);
    expect(resolveReferencePoint(hassWith({}), undefined)).toEqual([151.2093, -33.8688]);
  });

  it('prefers the entity coordinates when they resolve', () => {
    const hass = hassWith(tracker({ latitude: -37.8136, longitude: 144.9631 }));
    expect(resolveReferencePoint(hass, 'device_tracker.phone')).toEqual([144.9631, -37.8136]);
  });

  it('falls back to home when the entity is missing', () => {
    expect(resolveReferencePoint(hassWith({}), 'device_tracker.phone')).toEqual([151.2093, -33.8688]);
  });

  it('falls back to home when the entity has no coordinates (router-based tracker)', () => {
    const hass = hassWith(tracker({ source_type: 'router' }));
    expect(resolveReferencePoint(hass, 'device_tracker.phone')).toEqual([151.2093, -33.8688]);
  });

  it('falls back to home when the entity coordinates are malformed or out of range', () => {
    for (const attrs of [
      { latitude: '-37.8', longitude: '144.9' },
      { latitude: NaN, longitude: 144.9 },
      { latitude: 91, longitude: 144.9 },
      { latitude: -37.8, longitude: 181 },
    ]) {
      expect(resolveReferencePoint(hassWith(tracker(attrs)), 'device_tracker.phone')).toEqual([151.2093, -33.8688]);
    }
  });

  it('returns undefined when neither the entity nor home resolves', () => {
    expect(resolveReferencePoint(hassWith({}, {}), 'device_tracker.phone')).toBeUndefined();
    expect(resolveReferencePoint(hassWith({}, null))).toBeUndefined();
    expect(resolveReferencePoint(hassWith(tracker({ latitude: 'x' }), null), 'device_tracker.phone')).toBeUndefined();
  });

  it('returns undefined without a hass object', () => {
    expect(resolveReferencePoint(undefined)).toBeUndefined();
    expect(resolveReferencePoint(undefined, 'zone.work')).toBeUndefined();
  });
});

describe('computeTimelineWindow', () => {
  const H = 3600;
  const now = 1_800_000_000;

  it('fixed horizon: forward span from now with a one-eighth lead, now at 11%', () => {
    const win = computeTimelineWindow([], '24h', now);
    expect(win.endTs).toBe(now + 24 * H);
    expect(win.startTs).toBe(now - 24 * H * TIMELINE_LEAD_FRACTION);
    expect(win.nowPct).toBeCloseTo(100 / 9, 5);
    for (const [h, hours] of [['6h', 6], ['12h', 12], ['72h', 72]] as const) {
      expect(computeTimelineWindow([], h, now).endTs).toBe(now + hours * H);
    }
  });

  it('auto fits the latest end, counts a future onset, ignores open-ended alerts', () => {
    const alerts = [
      makeAlert({ onsetTs: now - H, endsTs: now + 10 * H }),
      makeAlert({ onsetTs: now + 30 * H, endsTs: now + 31 * H }), // prep: onset and end both count
      makeAlert({ onsetTs: now - 5 * H, endsTs: 0 }),             // open-ended: no contribution
    ];
    // Plus the pad, so the last bar's cap sits inside the axis.
    expect(computeTimelineWindow(alerts, 'auto', now).endTs).toBeCloseTo(now + 31 * H * (1 + TIMELINE_AUTO_PAD), 3);
    expect(computeTimelineWindow(alerts, undefined, now).endTs).toBeCloseTo(now + 31 * H * (1 + TIMELINE_AUTO_PAD), 3);
  });

  it('auto floors the span at 6 h and caps it at 7 d', () => {
    expect(computeTimelineWindow([makeAlert({ endsTs: now + 600 })], 'auto', now).endTs).toBe(now + 6 * H);
    expect(computeTimelineWindow([makeAlert({ endsTs: 0 })], 'auto', now).endTs).toBe(now + 6 * H);
    expect(computeTimelineWindow([], 'auto', now).endTs).toBe(now + 6 * H);
    expect(computeTimelineWindow([makeAlert({ endsTs: now + 400 * H })], 'auto', now).endTs).toBe(now + 168 * H);
  });
});

describe('timelineBarGeometry', () => {
  const H = 3600;
  const now = Date.now() / 1000;
  const win = computeTimelineWindow([], '24h', now); // [now-3h, now+24h]
  const geo = (overrides: Partial<WeatherAlert>) =>
    timelineBarGeometry(computeAlertProgress(makeAlert({ sentTs: now - 10 * H, ...overrides })), win);

  it('places an active alert inside the window with no clipping', () => {
    const g = geo({ onsetTs: now - H, endsTs: now + 5 * H });
    expect(g.offAxis).toBeNull();
    expect(g.clipStart).toBe(false);
    expect(g.clipEnd).toBe(false);
    expect(g.openEnd).toBe(false);
    expect(g.startPct).toBeCloseTo((2 / 27) * 100, 3);
    expect(g.endPct).toBeCloseTo((8 / 27) * 100, 3);
  });

  it('clips a bar that crosses the window start and one that crosses the end', () => {
    const early = geo({ onsetTs: now - 10 * H, endsTs: now + H });
    expect(early.clipStart).toBe(true);
    expect(early.startPct).toBe(0);
    const late = geo({ onsetTs: now - H, endsTs: now + 48 * H });
    expect(late.clipEnd).toBe(true);
    expect(late.endPct).toBe(100);
  });

  it('collapses a bar entirely outside the window to its edge', () => {
    const past = geo({ onsetTs: now - 30 * H, endsTs: now - 20 * H });
    expect(past.offAxis).toBe('start');
    expect(past.startPct).toBe(0);
    expect(past.endPct).toBe(0);
    expect(past.clipStart).toBe(true);
    const future = geo({ onsetTs: now + 40 * H, endsTs: now + 50 * H });
    expect(future.offAxis).toBe('end');
    expect(future.startPct).toBe(100);
    expect(future.clipEnd).toBe(true);
  });

  it('runs an open-ended alert to the right edge, fading from now or its onset, with no end chevron', () => {
    const ongoing = geo({ onsetTs: now - H, endsTs: 0 });
    expect(ongoing.openEnd).toBe(true);
    expect(ongoing.endPct).toBe(100);
    expect(ongoing.clipEnd).toBe(false);
    expect(ongoing.offAxis).toBeNull();
    // [now-1h, now+24h] of a 27 h axis: the fade starts at now, 1/25 in.
    expect(ongoing.fadeFromPct).toBeCloseTo(4, 3);
    const prep = geo({ onsetTs: now + 2 * H, endsTs: 0 });
    expect(prep.openEnd).toBe(true);
    expect(prep.startPct).toBeGreaterThan(win.nowPct);
    expect(prep.endPct).toBe(100);
    expect(prep.fadeFromPct).toBeCloseTo(0, 3);
    // A bounded bar has no fade.
    expect(geo({ onsetTs: now - H, endsTs: now + 5 * H }).fadeFromPct).toBeNull();
    // Never the synthesized one-hour end computeAlertProgress reports for itself.
    expect(computeAlertProgress(makeAlert({ onsetTs: now - H, endsTs: 0 })).endsTs).toBe(now - H + H);
  });

  it('never draws the synthesized end: an open-ended alert beyond the window is still off-axis at the end', () => {
    const g = geo({ onsetTs: now + 40 * H, endsTs: 0 });
    expect(g.offAxis).toBe('end');
    expect(g.clipEnd).toBe(false);
  });
});

describe('labelTimelineTicks', () => {
  const tick = (pct: number, minor = false) => ({ ts: 0, pct, dayBoundary: true, minutes: false, minor });
  const text = (marks: ReturnType<typeof labelTimelineTicks>) => marks.map(m => (m.quiet ? '-' : m.edge ? 'E' : 'L')).join('');
  // A phone-width lane: 52 px labels on 163 px, now one eighth in.
  const LABEL = (52 / 163) * 100;
  const NOW = 12.5;
  const EDGE = 88;

  it('labels the major tick and leaves the minor one a mark', () => {
    expect(text(labelTimelineTicks([tick(50), tick(78.5, true)], NOW, LABEL, EDGE))).toBe('L-');
  });

  it('gives the date to the first free mark when the now label covers the only major tick', () => {
    // 13:50 on that lane: the labelled day sits within one label of the now
    // head and the next labelled day is not in the window yet. The axis used
    // to carry no date at all for about half an hour a day.
    const marks = labelTimelineTicks([tick(43.4), tick(71.8, true)], NOW, LABEL, EDGE);
    expect(text(marks)).toBe('-L');
    expect(marks[1]?.tick.minor).toBe(true);
  });

  it('hangs a promoted mark leftward when it sits at the right edge', () => {
    expect(text(labelTimelineTicks([tick(43.4), tick(95, true)], NOW, LABEL, EDGE))).toBe('-E');
  });

  it('leaves the usual case alone once the next labelled day enters the window', () => {
    expect(text(labelTimelineTicks([tick(42.9), tick(71.4, true), tick(99.9)], NOW, LABEL, EDGE))).toBe('--E');
  });

  it('stays silent when no mark is clear of the now label', () => {
    expect(text(labelTimelineTicks([tick(20)], NOW, LABEL, EDGE))).toBe('-');
    expect(labelTimelineTicks([], NOW, LABEL, EDGE)).toEqual([]);
  });
});

describe('computeTimelineTicks', () => {
  const H = 3600;
  // 2026-03-06T12:00:00Z — no DST edge nearby in Europe or the US.
  const now = Date.UTC(2026, 2, 6, 12, 0, 0) / 1000;

  it('picks a step that yields four to eight ticks for every horizon', () => {
    for (const h of ['6h', '12h', '24h', '72h'] as const) {
      const ticks = computeTimelineTicks(computeTimelineWindow([], h, now), 'UTC');
      expect(ticks.length).toBeGreaterThanOrEqual(4);
      expect(ticks.length).toBeLessThanOrEqual(8);
      for (const t of ticks) {
        expect(t.pct).toBeGreaterThanOrEqual(0);
        expect(t.pct).toBeLessThanOrEqual(100);
      }
    }
    const week = computeTimelineTicks(computeTimelineWindow([makeAlert({ endsTs: now + 400 * H })], 'auto', now), 'UTC');
    expect(week.length).toBeGreaterThanOrEqual(4);
    expect(week.length).toBeLessThanOrEqual(8);
  });

  it('aligns ticks to whole hours in the display timezone, including a half-hour zone', () => {
    const win = computeTimelineWindow([], '6h', now);
    const utc = computeTimelineTicks(win, 'UTC');
    expect(utc.every(t => t.ts % H === 0)).toBe(true);
    const kolkata = computeTimelineTicks(win, 'Asia/Kolkata'); // UTC+5:30
    expect(kolkata.every(t => (t.ts + 5.5 * H) % H === 0)).toBe(true);
    expect(kolkata.every(t => t.ts % H !== 0)).toBe(true);
  });

  it('marks local midnight as a day boundary and labels it with the date', () => {
    const win = computeTimelineWindow([], '72h', now);
    const ticks = computeTimelineTicks(win, 'America/Denver');
    const midnights = ticks.filter(t => t.dayBoundary);
    expect(midnights.length).toBeGreaterThan(0);
    const locale = { language: 'en', time_format: 'language' as const, date_format: 'language' as const, timeZone: 'America/Denver' };
    for (const m of midnights) {
      expect(new Date(m.ts * 1000).toLocaleTimeString('en-US', { timeZone: 'America/Denver', hour12: false })).toMatch(/^(24|00):00:00$/);
      expect(formatTimelineTick(m, locale)).toMatch(/^([A-Z][a-z]{2} \d{1,2}|\d{1,2} [A-Z][a-z]{2})$/);
    }
    const plain = ticks.find(t => !t.dayBoundary)!;
    expect(formatTimelineTick(plain, locale)).toMatch(/\d/);
  });

  it('honours the budget under the seven-day cap with two- and three-day steps', () => {
    const win = computeTimelineWindow([makeAlert({ endsTs: now + 400 * H })], 'auto', now);
    expect(computeTimelineTicks(win, 'UTC').length).toBe(8); // a day step at the full budget
    for (const budget of [2, 3, 4]) {
      const ticks = computeTimelineTicks(win, 'UTC', budget);
      const labeled = ticks.filter(t => !t.minor);
      expect(labeled.length, `budget ${budget}`).toBeLessThanOrEqual(budget);
      expect(labeled.length).toBeGreaterThan(0);
      // The walk stays at a day: every midnight is still a mark.
      expect(ticks.length).toBe(8);
      expect(ticks.every(t => t.dayBoundary)).toBe(true);
    }
    // Under a day step nothing is minor.
    expect(computeTimelineTicks(win, 'UTC').every(t => !t.minor)).toBe(true);
  });

  it('orders a midnight label by the HA date format, and by the locale under language', () => {
    const win = computeTimelineWindow([], '72h', now);
    const midnight = computeTimelineTicks(win, 'UTC').find(t => t.dayBoundary)!;
    const base = { language: 'en', time_format: 'language' as const, timeZone: 'UTC' };
    expect(formatTimelineTick(midnight, { ...base, date_format: 'DMY' })).toMatch(/^\d{1,2} [A-Z][a-z]{2}$/);
    expect(formatTimelineTick(midnight, { ...base, date_format: 'MDY' })).toMatch(/^[A-Z][a-z]{2} \d{1,2}$/);
    expect(formatTimelineTick(midnight, { ...base, date_format: 'YMD' })).toMatch(/^[A-Z][a-z]{2} \d{1,2}$/);
    expect(formatTimelineTick(midnight, { ...base, date_format: 'language' })).toMatch(/^([A-Z][a-z]{2} \d{1,2}|\d{1,2} [A-Z][a-z]{2})$/);
  });

  it('coarsens the step to honour a smaller tick budget', () => {
    const win = computeTimelineWindow([], '24h', now);
    const wide = computeTimelineTicks(win, 'UTC');
    const narrow = computeTimelineTicks(win, 'UTC', 3);
    expect(narrow.length).toBeLessThanOrEqual(3);
    expect(narrow.length).toBeLessThan(wide.length);
    // Every narrow tick is also a wide one: coarser, never shifted.
    for (const t of narrow) expect(wide.some(w => w.ts === t.ts)).toBe(true);
    // Budgets below two and above the cap are clamped, never a crash or an
    // empty axis: the first step to fit two labels is longer than half the
    // window, so the window always holds a boundary.
    expect(computeTimelineTicks(win, 'UTC', 0).filter(t => !t.minor).length).toBeGreaterThan(0);
    expect(computeTimelineTicks(win, 'UTC', 50).length).toBeLessThanOrEqual(8);
  });

  it('labels whole-hour ticks hour-only in a day-period locale and HH:MM otherwise', () => {
    const win = computeTimelineWindow([], '6h', now);
    const [tick] = computeTimelineTicks(win, 'UTC');
    expect(tick.minutes).toBe(false);
    const twelve = { language: 'en', time_format: '12' as const, date_format: 'language' as const, timeZone: 'UTC' };
    expect(formatTimelineTick(tick, twelve)).toMatch(/^\d{1,2} [AP]M$/);
    const twentyFour = { ...twelve, time_format: '24' as const };
    expect(formatTimelineTick(tick, twentyFour)).toMatch(/^\d{2}:00$/);
    // A sub-hour step keeps its minutes.
    const short = computeTimelineTicks({ startTs: now, endTs: now + 3600, nowTs: now, nowPct: 0 }, 'UTC');
    expect(short.every(t => t.minutes)).toBe(true);
    expect(formatTimelineTick(short[1], twelve)).toMatch(/^\d{1,2}:\d{2} [AP]M$/);
  });

  it('falls back to the browser zone for an unknown timezone and yields nothing for an empty window', () => {
    const win = computeTimelineWindow([], '6h', now);
    expect(computeTimelineTicks(win, 'Not/AZone').length).toBeGreaterThan(0);
    expect(computeTimelineTicks({ startTs: now, endTs: now, nowTs: now, nowPct: 0 })).toEqual([]);
  });
});

describe('progressTimestampParts', () => {
  const locale = { language: 'en', timeZone: 'America/Denver', time_format: '12', date_format: 'MDY' } as const;
  const now = Date.UTC(2025, 5, 15, 20, 0, 0) / 1000;

  it('splits a same-day time into clock and zone, with no date', () => {
    const p = progressTimestampParts(now + 3600, locale, 'en', now);
    expect(p.time).toMatch(/^3:00\sPM$/);
    expect(p.tz).toBe('MDT');
    expect(p.date).toBe('');
  });

  // 08:05 UTC. A 12-hour clock drops the leading zero, as Home Assistant's own
  // times do. A 24-hour clock keeps it: 'numeric' there prints "8:05" in every
  // locale but English.
  describe('hour digits', () => {
    const morning = Date.UTC(2025, 5, 15, 8, 5, 0) / 1000;
    const time = (language: string, time_format: 'language' | '12' | '24') =>
      progressTimestampParts(morning, { language, time_format, timeZone: 'UTC' }, language, morning).time;

    it('has no leading zero on a 12-hour clock', () => {
      expect(time('en', '12')).toMatch(/^8:05\sAM$/);
      expect(time('de', '12')).toMatch(/^8:05\sAM$/);
    });

    it('keeps two digits on a 24-hour clock, in English and elsewhere', () => {
      for (const language of ['en', 'de', 'fr', 'pl', 'zh-Hans']) expect(time(language, '24'), language).toBe('08:05');
    });

    // The detail panel's timestamps and the timeline's now label share the
    // rule. They used to drop the zero on every clock: "8:05" in German.
    it('applies to the detail timestamps and the timeline now label', () => {
      const de = { language: 'de', time_format: '24', timeZone: 'UTC' } as const;
      const en = { language: 'en', time_format: '12', timeZone: 'UTC' } as const;
      expect(formatLocalTimestamp(morning, de, 'de')).toContain('08:05');
      expect(formatLocalTimestamp(morning, en, 'en')).toMatch(/, 8:05\sAM/);
      expect(formatTimelineNow(morning, de)).toBe('08:05');
      expect(formatTimelineNow(morning, en)).toMatch(/^8:05\sAM$/);
      const halfPast = { ts: morning + 25 * 60, pct: 0, minutes: true, dayBoundary: false, minor: false };
      expect(formatTimelineTick(halfPast, de)).toBe('08:30');
      expect(formatTimelineTick(halfPast, en)).toMatch(/^8:30\sAM$/);
    });

    it('follows the language when the clock is left to it', () => {
      expect(time('en', 'language')).toMatch(/^8:05\sAM$/);
      for (const language of ['en-GB', 'de', 'fr', 'sr']) expect(time(language, 'language'), language).toBe('08:05');
    });
  });

  it('adds the bracketed date on another day', () => {
    expect(progressTimestampParts(now + 86400, locale, 'en', now).date).toBe('(6/16/2025)');
  });

  it('has no zone without a time zone, and only the N/A text without a time', () => {
    expect(progressTimestampParts(now, { language: 'en', time_format: '12' }, 'en', now).tz).toBe('');
    expect(progressTimestampParts(0, locale, 'en', now)).toEqual({ time: 'N/A', tz: '', date: '' });
  });

  it('joins to the single string the timeline tooltip uses', () => {
    const p = progressTimestampParts(now + 86400, locale, 'en', now);
    expect(formatProgressTimestamp(now + 86400, locale, 'en', now)).toBe(`${p.time} ${p.tz} ${p.date}`);
    expect(formatProgressTimestamp(0, locale, 'en', now)).toBe('N/A');
  });
});
