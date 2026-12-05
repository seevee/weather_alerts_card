#!/usr/bin/env node
// Captures README screenshots using a standalone HTML harness + headless Chromium.
// Run via: npm run screenshot  (requires dist/ to be current)
//          npm run screenshot:update  (rebuilds first)
//
// Env: PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH  override Playwright's managed Chromium with a system binary
//      SCREENSHOT_THEMES  comma-separated subset: severity,nws,hero,themes  (default: all)

'use strict';

const { chromium } = require('playwright');
const { createServer } = require('http');
const { readFileSync, realpathSync } = require('fs');
const { extname, resolve, sep } = require('path');

const ROOT = realpathSync(resolve(__dirname, '..'));

// ---- MDI icon map (paths injected into the page before load) ----
const {
  mdiWeatherTornado, mdiWeatherLightning, mdiHomeFlood, mdiWeatherSnowyHeavy,
  mdiSnowflake, mdiLandslide, mdiWeatherWindy, mdiFire, mdiWeatherSunnyAlert,
  mdiWeatherFog, mdiWeatherHurricane, mdiAlertCircleOutline, mdiWeatherSunny,
  mdiChevronDown, mdiOpenInNew, mdiCheckDecagram, mdiEyeCheck,
  mdiHelpCircleOutline, mdiBullseyeArrow, mdiMapMarker, mdiAlertOutline,
} = require('@mdi/js');

const MDI_ICONS = {
  'mdi:weather-tornado': mdiWeatherTornado,
  'mdi:weather-lightning': mdiWeatherLightning,
  'mdi:home-flood': mdiHomeFlood,
  'mdi:weather-snowy-heavy': mdiWeatherSnowyHeavy,
  'mdi:snowflake': mdiSnowflake,
  'mdi:landslide': mdiLandslide,
  'mdi:weather-windy': mdiWeatherWindy,
  'mdi:fire': mdiFire,
  'mdi:weather-sunny-alert': mdiWeatherSunnyAlert,
  'mdi:weather-fog': mdiWeatherFog,
  'mdi:weather-hurricane': mdiWeatherHurricane,
  'mdi:alert-circle-outline': mdiAlertCircleOutline,
  'mdi:alert-outline': mdiAlertOutline,
  'mdi:weather-sunny': mdiWeatherSunny,
  'mdi:chevron-down': mdiChevronDown,
  'mdi:open-in-new': mdiOpenInNew,
  'mdi:check-decagram': mdiCheckDecagram,
  'mdi:eye-check': mdiEyeCheck,
  'mdi:help-circle-outline': mdiHelpCircleOutline,
  'mdi:bullseye-arrow': mdiBullseyeArrow,
  'mdi:map-marker': mdiMapMarker,
};

// ---- Static file server ----
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css',
  '.png': 'image/png',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
};

function startServer(port) {
  return new Promise((done, fail) => {
    const server = createServer((req, res) => {
      const urlPath = req.url.split('?')[0];
      const filePath = resolve(ROOT, '.' + (urlPath === '/' ? '/scripts/screenshot-harness.html' : urlPath));
      // Reject `..` escapes before touching the filesystem, so 403 vs 404 cannot reveal what exists outside the root.
      if (!filePath.startsWith(ROOT + sep)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }
      try {
        const realFilePath = realpathSync(filePath);
        // Check the canonical path so symlinks cannot escape the repo root.
        if (!realFilePath.startsWith(ROOT + sep)) {
          res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Forbidden');
          return;
        }
        const data = readFileSync(realFilePath);
        const mime = MIME[extname(realFilePath)] || 'application/octet-stream';
        res.writeHead(200, { 'Content-Type': mime });
        res.end(data);
      } catch {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
      }
    });
    server.listen(port, '127.0.0.1', () => done(server));
    server.on('error', fail);
  });
}

// ---- Screenshot scenarios ----
// Two card instances in the harness; each is shot in light and dark.
//   card-severity-open: default layout, severity colors.  Shot collapsed and
//                       with "Read Details" expanded (via Playwright click).
//   card-nws-compact:   compact layout, NWS event colors, all alerts collapsed.
const ALL_SCENARIOS = [
  //{ cardId: 'card-severity-open', colorScheme: 'light', label: 'severity light open   ', out: 'img/severity-light-open.png' },
  //{ cardId: 'card-severity-open', colorScheme: 'dark', label: 'severity dark  open   ', out: 'img/severity-dark-open.png' },
  { cardId: 'card-severity-open', colorScheme: 'light', label: 'severity light details', out: 'img/severity-light-details.png', expand: true },
  { cardId: 'card-severity-open', colorScheme: 'dark', label: 'severity dark  details', out: 'img/severity-dark-details.png', expand: true },
  { cardId: 'card-nws-compact', colorScheme: 'light', label: 'nws     light compact ', out: 'img/nws-light-compact.png' },
  { cardId: 'card-nws-compact', colorScheme: 'dark', label: 'nws     dark  compact ', out: 'img/nws-dark-compact.png' },
  { cardId: 'card-meteoswiss-sparse', colorScheme: 'light', label: 'mswiss  light sparse  ', out: 'img/meteoswiss-light-sparse.png', expand: true },
  { cardId: 'card-meteoswiss-sparse', colorScheme: 'dark', label: 'mswiss  dark  sparse  ', out: 'img/meteoswiss-dark-sparse.png', expand: true },
];

// Filter by SCREENSHOT_THEMES env var if set (e.g. "nws" or "severity,nws")
const themeFilter = (process.env.SCREENSHOT_THEMES || '').split(',').map(s => s.trim()).filter(Boolean);
const SCENARIOS = themeFilter.length
  ? ALL_SCENARIOS.filter(s => themeFilter.some(t => s.cardId.startsWith(`card-${t}`)))
  : ALL_SCENARIOS;

// Fixed timestamp anchor — must match SCREENSHOT_NOW in screenshot-fixtures.js.
// Injected into the browser so Date.now() returns a stable value and all
// rendered timestamps / progress bars are deterministic across runs.
const SCREENSHOT_NOW = Date.UTC(2025, 5, 15, 20, 0, 0);

const PORT = 3742;

(async () => {
  const server = await startServer(PORT);
  console.log(`Serving project root on http://127.0.0.1:${PORT}`);

  const launchOptions = { args: ['--no-sandbox', '--disable-setuid-sandbox'] };
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
    launchOptions.executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  }
  const browser = await chromium.launch(launchOptions);

  const context = await browser.newContext({ viewport: { width: 600, height: 900 }, deviceScaleFactor: 2 });
  const page = await context.newPage();

  // Inject MDI icon map before any page script runs (persists across navigations)
  await page.addInitScript(icons => { window.__MDI_ICONS__ = icons; }, MDI_ICONS);

  // Freeze Date.now() so rendered timestamps and progress bars are deterministic
  await page.addInitScript(now => { Date.now = () => now; }, SCREENSHOT_NOW);

  const URL = `http://127.0.0.1:${PORT}/scripts/screenshot-harness.html`;

  for (const scenario of SCENARIOS) {
    const { cardId, colorScheme, label, out } = scenario;
    console.log(`  ${label} → ${out}`);

    // Set color scheme BEFORE navigation so the page's @media rules resolve
    // correctly from the first paint — avoids stale CSS custom properties in
    // shadow DOM that can linger when toggling emulateMedia mid-session.
    await page.emulateMedia({ colorScheme });
    await page.goto(URL);

    // Wait for both card instances to finish their initial Lit render
    await page.waitForFunction(() => {
      const ids = ['card-severity-open', 'card-nws-compact', 'card-meteoswiss-sparse'];
      return ids.every(id => document.getElementById(id)?.shadowRoot?.querySelector('.alert-card') !== null);
    }, { timeout: 10000 });

    // Disable animations for deterministic screenshots. This style stops at
    // the document: it does not reach inside a card's shadow root, where the
    // chevron and the hover transitions live. Every screenshot() call below
    // passes animations: 'disabled', which finishes those before the shot.
    await page.addStyleTag({
      content: '*, *::before, *::after { animation: none !important; transition: none !important; }',
    });

    // One rAF to let layout settle after style injection
    await page.evaluate(() => new Promise(r => requestAnimationFrame(r)));

    // Click "Read Details" on the first alert to expand its details content
    if (scenario.expand) {
      await page.locator(`#${cardId} .details-summary`).first().click();
      // Wait for Lit to finish its async re-render after the state change
      await page.evaluate(id => document.getElementById(id).updateComplete, cardId);
      await page.evaluate(() => new Promise(r => requestAnimationFrame(r)));
    }

    // Screenshot the wrapper (parent) so the ha-card shadow and page bg are visible
    await page.locator(`#${cardId}`).locator('xpath=..').screenshot({ path: resolve(ROOT, out), type: 'png', animations: 'disabled' });
  }

  // ---- Composite images (hero + themes) at 2x DPR for retina sharpness ----
  // Each composite is captured in light and dark variants. The adaptive SVG
  // encoder combines each pair into a single theme-switching SVG for the README.

  const COMPOSITE_SETS = [
    {
      name: 'hero',
      url: `http://127.0.0.1:${PORT}/scripts/screenshot-hero.html`,
      canvasId: 'hero-canvas',
      cardIds: ['card-severity', 'card-nws'],
      variants: [
        { theme: 'theme-light', label: 'hero light  ', out: 'img/hero-light.png' },
        { theme: 'theme-dark',  label: 'hero dark   ', out: 'img/hero-dark.png' },
      ],
      afterRender: async (page) => {
        // Expand the last compact alert (Snowflake Watch) so the hero image
        // showcases the expanded details view and balances the vertical height.
        await page.locator('#card-nws .compact-row').last().click();
        await page.evaluate(id => document.getElementById(id).updateComplete, 'card-nws');
        await page.evaluate(() => new Promise(r => requestAnimationFrame(r)));

        // Also expand its "Read Details" section to show the full description
        await page.locator('#card-nws .details-summary').last().click();
        await page.evaluate(id => document.getElementById(id).updateComplete, 'card-nws');
        await page.evaluate(() => new Promise(r => requestAnimationFrame(r)));
      },
    },
    {
      name: 'themes',
      url: `http://127.0.0.1:${PORT}/scripts/screenshot-themes.html`,
      canvasId: 'themes-canvas',
      cardIds: ['card-severity', 'card-nws', 'card-meteoalarm'],
      variants: [
        { theme: 'theme-light', label: 'themes light', out: 'img/themes-light.png' },
        { theme: 'theme-dark',  label: 'themes dark ', out: 'img/themes-dark.png' },
      ],
    },
    {
      name: 'contrast',
      url: `http://127.0.0.1:${PORT}/scripts/screenshot-contrast.html`,
      canvasId: 'contrast-canvas',
      cardIds: [
        'card-contrast-compact-off', 'card-contrast-compact-subtle', 'card-contrast-compact-strict',
        'card-contrast-default-off', 'card-contrast-default-subtle', 'card-contrast-default-strict',
      ],
      variants: [
        { theme: 'theme-light', label: 'contrast light', out: 'img/contrast-light.png' },
        { theme: 'theme-dark',  label: 'contrast dark ', out: 'img/contrast-dark.png' },
      ],
    },
    {
      name: 'dedup',
      url: `http://127.0.0.1:${PORT}/scripts/screenshot-dedup.html`,
      canvasId: 'dedup-canvas',
      cardIds: ['card-dedup-off', 'card-dedup-on'],
      variants: [
        { theme: 'theme-light', label: 'dedup  light', out: 'img/dedup-light.png' },
        { theme: 'theme-dark',  label: 'dedup  dark ', out: 'img/dedup-dark.png' },
      ],
      afterRender: async (page) => {
        // Expand details on the dedup-on card's first alert to show the Source row
        await page.locator('#card-dedup-on .compact-row').first().click();
        await page.evaluate(id => document.getElementById(id).updateComplete, 'card-dedup-on');
        await page.evaluate(() => new Promise(r => requestAnimationFrame(r)));

        await page.locator('#card-dedup-on .details-summary').first().click();
        await page.evaluate(id => document.getElementById(id).updateComplete, 'card-dedup-on');
        await page.evaluate(() => new Promise(r => requestAnimationFrame(r)));
      },
    },
    {
      name: 'surface-theming',
      url: `http://127.0.0.1:${PORT}/scripts/screenshot-surface-theming.html`,
      canvasId: 'surface-canvas',
      cardIds: ['card-surface-translucent', 'card-surface-pill'],
      variants: [
        { theme: 'theme-light', label: 'surface light', out: 'img/surface-theming-light.png' },
        { theme: 'theme-dark',  label: 'surface dark ', out: 'img/surface-theming-dark.png' },
      ],
    },
    {
      name: 'geometry',
      cropMap: true,
      url: `http://127.0.0.1:${PORT}/scripts/screenshot-geometry.html`,
      canvasId: 'geometry-canvas',
      cardIds: ['card-geometry'],
      variants: [
        { theme: 'theme-light', label: 'geom   light', out: 'img/geometry-light.png' },
        { theme: 'theme-dark',  label: 'geom   dark ', out: 'img/geometry-dark.png' },
      ],
      afterRender: async (page) => {
        // Expand "Read Details" to reveal the affected-area mini-map in the
        // detail panel.
        await page.locator('#card-geometry .details-summary').first().click();
        await page.evaluate(id => document.getElementById(id).updateComplete, 'card-geometry');

        // The polygon is fetched out-of-band (cap_alerts/geometry) and overlays
        // the bbox frame on a later render. Wait for the resolved shape so the
        // screenshot captures the polygon, not just the frame.
        await page.waitForFunction(() => {
          const card = document.getElementById('card-geometry');
          return !!card?.shadowRoot?.querySelector('.alert-geometry .geometry-shape');
        }, { timeout: 10000 });
        await page.evaluate(id => document.getElementById(id).updateComplete, 'card-geometry');

        // 'map' style draws raster tiles as SVG <image> elements fetched over
        // the network (via the map_tiles route above). The polygon-shape wait
        // fires before those tiles finish loading, so capture too early and the
        // basemap is blank.
        // Re-load each tile href via HTMLImageElement (hits the browser cache)
        // and wait for them all to settle before screenshotting.
        await page.evaluate(async () => {
          const card = document.getElementById('card-geometry');
          const svg = card?.shadowRoot?.querySelector('.alert-geometry.map');
          if (!svg) return; // 'shape' style (no tiles) — nothing to wait for
          const hrefs = [...svg.querySelectorAll('image')]
            .map(im => im.getAttribute('href') || im.getAttribute('xlink:href'))
            .filter(Boolean);
          await Promise.all(hrefs.map(href => new Promise(resolve => {
            const probe = new Image();
            probe.onload = probe.onerror = () => resolve();
            probe.src = href;
          })));
        });
        await page.evaluate(() => new Promise(r => requestAnimationFrame(r)));
      },
    },
    {
      name: 'geometry-point',
      cropMap: true,
      url: `http://127.0.0.1:${PORT}/scripts/screenshot-geometry-point.html`,
      canvasId: 'geometry-canvas',
      cardIds: ['card-geometry-point'],
      variants: [
        { theme: 'theme-light', label: 'point  light', out: 'img/geometry-point-light.png' },
        { theme: 'theme-dark',  label: 'point  dark ', out: 'img/geometry-point-dark.png' },
      ],
      afterRender: async (page) => {
        // Expand "Read Details" to reveal the mini-map in the detail panel.
        await page.locator('#card-geometry-point .details-summary').first().click();
        await page.evaluate(id => document.getElementById(id).updateComplete, 'card-geometry-point');

        // A point incident has nothing to fetch out of band: the marker and the
        // you-are-here ring render synchronously from the entity attributes
        // and hass.config. Wait for both so a missing reference point can't
        // slip through as a "successful" capture.
        await page.waitForFunction(() => {
          const root = document.getElementById('card-geometry-point')?.shadowRoot;
          return !!root?.querySelector('.alert-geometry .geometry-marker')
            && !!root?.querySelector('.alert-geometry .geometry-reference-ring');
        }, { timeout: 10000 });

        // Same tile-settle dance as the geometry set: the raster basemap is
        // SVG <image> elements loaded over the map_tiles route, and they land
        // after the marker does.
        await page.evaluate(async () => {
          const card = document.getElementById('card-geometry-point');
          const svg = card?.shadowRoot?.querySelector('.alert-geometry.map');
          if (!svg) return;
          const hrefs = [...svg.querySelectorAll('image')]
            .map(im => im.getAttribute('href') || im.getAttribute('xlink:href'))
            .filter(Boolean);
          await Promise.all(hrefs.map(href => new Promise(resolve => {
            const probe = new Image();
            probe.onload = probe.onerror = () => resolve();
            probe.src = href;
          })));
        });
        await page.evaluate(() => new Promise(r => requestAnimationFrame(r)));
      },
    },
    {
      name: 'geometry-watch',
      cropMap: true,
      url: `http://127.0.0.1:${PORT}/scripts/screenshot-geometry-watch.html`,
      canvasId: 'geometry-canvas',
      cardIds: ['card-geometry-watch'],
      variants: [
        { theme: 'theme-light', label: 'watch  light', out: 'img/geometry-watch-light.png' },
        { theme: 'theme-dark',  label: 'watch  dark ', out: 'img/geometry-watch-dark.png' },
      ],
      afterRender: async (page) => {
        // Expand "Read Details" to reveal the mini-map in the detail panel.
        await page.locator('#card-geometry-watch .details-summary').first().click();
        await page.evaluate(id => document.getElementById(id).updateComplete, 'card-geometry-watch');

        // The MultiPolygon arrives via cap_alerts/geometry on a later render
        // (fetched from the static server, then handed to the card). Wait for
        // the resolved shape so the capture shows the 112 regions merged into
        // one outline (#348), not just the province-scale bbox frame.
        await page.waitForFunction(() => {
          const root = document.getElementById('card-geometry-watch')?.shadowRoot;
          return !!root?.querySelector('.alert-geometry .geometry-shape');
        }, { timeout: 10000 });
        await page.evaluate(id => document.getElementById(id).updateComplete, 'card-geometry-watch');

        // Same tile-settle dance as the geometry set: the raster basemap is
        // SVG <image> elements loaded over the map_tiles route, and they land
        // after the marker does.
        await page.evaluate(async () => {
          const card = document.getElementById('card-geometry-watch');
          const svg = card?.shadowRoot?.querySelector('.alert-geometry.map');
          if (!svg) return;
          const hrefs = [...svg.querySelectorAll('image')]
            .map(im => im.getAttribute('href') || im.getAttribute('xlink:href'))
            .filter(Boolean);
          await Promise.all(hrefs.map(href => new Promise(resolve => {
            const probe = new Image();
            probe.onload = probe.onerror = () => resolve();
            probe.src = href;
          })));
        });
        await page.evaluate(() => new Promise(r => requestAnimationFrame(r)));
      },
    },
    {
      name: 'tap-action',
      url: `http://127.0.0.1:${PORT}/scripts/screenshot-tap-action.html`,
      canvasId: 'tap-action-canvas',
      cardIds: ['card-tap-chip', 'card-tap-popup'],
      variants: [
        { theme: 'theme-light', label: 'tap    light', out: 'img/tap-action-light.png' },
        { theme: 'theme-dark',  label: 'tap    dark ', out: 'img/tap-action-dark.png' },
      ],
    },
    {
      name: 'timeline',
      url: `http://127.0.0.1:${PORT}/scripts/screenshot-timeline.html`,
      canvasId: 'timeline-canvas',
      cardIds: ['card-timeline'],
      variants: [
        { theme: 'theme-light', label: 'timeline light', out: 'img/timeline-light.png' },
        { theme: 'theme-dark',  label: 'timeline dark ', out: 'img/timeline-dark.png' },
      ],
    },
    {
      name: 'unavailable',
      url: `http://127.0.0.1:${PORT}/scripts/screenshot-unavailable.html`,
      canvasId: 'unavailable-canvas',
      cardIds: [
        'card-u-r1-msg', 'card-u-r1-cmp', 'card-u-r1-hide',
        'card-u-r2-msg', 'card-u-r2-cmp', 'card-u-r2-hide',
        'card-u-r3-msg', 'card-u-r3-cmp', 'card-u-r3-hide',
        'card-u-r4-msg', 'card-u-r4-cmp', 'card-u-r4-hide',
      ],
      variants: [
        { theme: 'theme-light', label: 'unavail light', out: 'img/unavailable-light.png' },
        { theme: 'theme-dark',  label: 'unavail dark ', out: 'img/unavailable-dark.png' },
      ],
      // Unavailable/hidden cards never render `.alert-card` (and the `hide` card
      // renders nothing at all), so the default gate would time out. Wait on
      // Lit's updateComplete for every card instead.
      readyCheck: async (page, cardIds) => {
        await page.evaluate(async (ids) => {
          await Promise.all(ids.map(id => document.getElementById(id)?.updateComplete));
        }, cardIds);
        await page.evaluate(() => new Promise(r => requestAnimationFrame(r)));
      },
    },
  ];

  // Close the 1x context and create a 2x one for composite captures
  await context.close();
  const compositeContext = await browser.newContext({
    viewport: { width: 1600, height: 900 },
    deviceScaleFactor: 2,
  });
  const compositePage = await compositeContext.newPage();
  await compositePage.addInitScript(icons => { window.__MDI_ICONS__ = icons; }, MDI_ICONS);
  await compositePage.addInitScript(now => { Date.now = () => now; }, SCREENSHOT_NOW);
  // The geometry set's 'map' style asks HA's map_tiles proxy for raster tiles,
  // which resolve against the harness origin and would 404 on the static
  // server. Stand in for the proxy: fetch the same OSM tile upstream with the
  // User-Agent the OSMF tile policy asks for (a browser can't set one, which is
  // the whole reason the proxy exists). A handful of tiles a few times a year.
  await compositePage.route('**/api/map_tiles/raster/**', async (route) => {
    const m = route.request().url().match(/\/raster\/(\d+)\/(\d+)\/(\d+)\.png/);
    if (!m) return route.fulfill({ status: 404 });
    try {
      const res = await fetch(`https://tile.openstreetmap.org/${m[1]}/${m[2]}/${m[3]}.png`, {
        headers: { 'User-Agent': 'weather-alerts-card screenshot harness (+https://github.com/seevee/weather_alerts_card)' },
      });
      if (!res.ok) return route.fulfill({ status: res.status });
      const body = Buffer.from(await res.arrayBuffer());
      return route.fulfill({ status: 200, contentType: 'image/png', body });
    } catch {
      return route.fulfill({ status: 502 });
    }
  });

  for (const set of COMPOSITE_SETS) {
    if (themeFilter.length && !themeFilter.includes(set.name)) continue;

    for (const { theme, label, out } of set.variants) {
      console.log(`  ${label}         → ${out}`);

      // Emulate prefers-color-scheme so the card's theme-mode getter
      // (hass.themes.darkMode || matchMedia fallback) resolves to the
      // matching side for its initial render. Needed by the contrast
      // harness where CSS boost rules are gated on [data-theme-mode].
      await compositePage.emulateMedia({ colorScheme: theme === 'theme-dark' ? 'dark' : 'light' });

      await compositePage.goto(set.url);

      // Wait for all card instances to render. Sets whose cards never render
      // an `.alert-card` (e.g. the unavailable/hidden showcase) supply their
      // own `readyCheck`, which replaces the default gate.
      if (set.readyCheck) {
        await set.readyCheck(compositePage, set.cardIds);
      } else {
        await compositePage.waitForFunction(ids => {
          return ids.every(id => document.getElementById(id)?.shadowRoot?.querySelector('.alert-card') !== null);
        }, set.cardIds, { timeout: 10000 });
      }

      // Apply theme class to the canvas
      await compositePage.evaluate(([canvasId, cls]) => document.getElementById(canvasId).classList.add(cls), [set.canvasId, theme]);

      // Disable animations
      await compositePage.addStyleTag({
        content: '*, *::before, *::after { animation: none !important; transition: none !important; }',
      });
      await compositePage.evaluate(() => new Promise(r => requestAnimationFrame(r)));

      // Run any post-render actions (e.g. expanding alerts)
      if (set.afterRender) {
        await set.afterRender(compositePage);
      }

      await compositePage.locator(`#${set.canvasId}`).screenshot({ path: resolve(ROOT, out), type: 'png', animations: 'disabled' });

      // Forum-sized companion (#321). Discourse clamps inline images to 500 px
      // tall and scales the width to match, so the full-card figures above
      // land as ~250 px thumbnails there. From the same render, clip the
      // mini-map plus as many metadata rows above it as fit under that clamp
      // at a 560 px display width. The docs site embeds the full figures;
      // this one exists for the community threads.
      if (set.cropMap) {
        const clip = await compositePage.evaluate((cardId) => {
          const host = document.getElementById(cardId);
          const root = host?.shadowRoot;
          const map = root?.querySelector('.alert-geometry-map') || root?.querySelector('.alert-geometry');
          if (!host || !map) return null;
          const PAD = 12;
          const hostRect = host.getBoundingClientRect();
          const mapRect = map.getBoundingClientRect();
          const width = hostRect.width + PAD * 2;
          const maxHeight = Math.floor(width * 500 / 560);
          const bottom = mapRect.bottom + PAD;
          // Candidate tops: each metadata row's top edge, tallest crop first.
          const rows = [...new Set([...root.querySelectorAll('.meta-grid .meta-item')]
            .map(el => Math.round(el.getBoundingClientRect().top)))].sort((a, b) => a - b);
          let top = mapRect.top;
          for (const rowTop of rows) {
            if (bottom - (rowTop - PAD) <= maxHeight) { top = rowTop; break; }
          }
          top -= PAD;
          return {
            x: hostRect.left - PAD,
            y: top,
            width,
            height: bottom - top,
          };
        }, set.cardIds[0]);
        if (!clip) throw new Error(`${set.name}: no mini-map to crop`);
        const cropOut = out.replace(/-(light|dark)\.png$/, '-map-$1.png');
        const displayH = Math.round(560 * clip.height / clip.width);
        console.log(`  ${label} (map)   → ${cropOut}  (560x${displayH} on Discourse)`);
        await compositePage.screenshot({ path: resolve(ROOT, cropOut), type: 'png', clip, animations: 'disabled' });
      }
    }
  }
  await compositeContext.close();

  await browser.close();
  server.close();
  console.log('\nDone. Screenshots written to img/');
})().catch(err => {
  console.error(err);
  process.exit(1);
});
