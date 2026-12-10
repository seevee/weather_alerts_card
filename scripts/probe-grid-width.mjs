// Probe: how narrow can the card get in a sections view before it breaks?
//
// Home Assistant's sections grid is 12 columns with 8 px gaps inside a section
// 320 to 500 px wide. A card returning `min_columns` from getGridOptions()
// caps how far the layout editor lets a user shrink it. This mounts the built
// card at the width of every 3-column step, for both ends of the section
// range and all three layouts, and reports what gives out first.
//
//   npm run build && node scripts/probe-grid-width.mjs [outDir]
//   PROBE_WIDTHS=160,180,200 node scripts/probe-grid-width.mjs   # exact card widths, to find a threshold
//
// Read-only: nothing is fetched from the network, files are served from the
// repo by route interception. With outDir, one PNG per case is written there.

import { chromium } from 'playwright';
import { readFileSync, realpathSync, mkdirSync } from 'node:fs';
import { resolve, sep, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.argv[2] ? resolve(process.argv[2]) : null;
const ORIGIN = 'http://probe.invalid';
const NOW = Date.UTC(2025, 5, 15, 20, 0, 0); // SCREENSHOT_NOW in screenshot-fixtures.js
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };

const GAP = 8;
const SECTION_WIDTHS = [320, 500];
const COLUMNS = [3, 6, 9, 12];
const LAYOUTS = ['default', 'compact', 'timeline'];
const cardWidth = (section, cols) => ((section - 11 * GAP) / 12) * cols + (cols - 1) * GAP;

const PAGE = `<!DOCTYPE html><html><head>
<link rel="stylesheet" href="/scripts/screenshot-fonts.css">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: Roboto, sans-serif; background: #fafafa; padding: 8px;
    --primary-text-color: #1a1c22; --secondary-text-color: #4a4e59;
    --primary-background-color: #fafafa; --secondary-background-color: rgba(0,0,0,.08);
    --card-background-color: #fff; --divider-color: rgba(0,0,0,.14);
    --error-color: #db4437; --warning-color: #ffa600; --info-color: #4f86f7;
    --rgb-primary-text-color: 26, 28, 34;
  }
</style></head><body><div id="slot"></div>
<script type="module">
  import '/dist/weather-alerts-card.js';
  import { ALERTS, ALERTS_TIMELINE } from '/scripts/screenshot-fixtures.js';
  customElements.define('ha-card', class extends HTMLElement {
    constructor() {
      super();
      this.attachShadow({ mode: 'open' }).innerHTML =
        '<style>:host{display:block;background:var(--card-background-color);border:1px solid var(--divider-color);border-radius:12px}</style><slot></slot>';
    }
  });
  customElements.define('ha-icon', class extends HTMLElement {
    connectedCallback() {
      this.style.display = 'inline-flex';
      this.attachShadow({ mode: 'open' }).innerHTML =
        '<svg viewBox="0 0 24 24" style="width:var(--mdc-icon-size,24px);height:var(--mdc-icon-size,24px);fill:currentColor"><circle cx="12" cy="12" r="9"/></svg>';
    }
  });
  const ENTITY = 'sensor.nws_alerts_alerts';
  window.mount = async (layout, width) => {
    const slot = document.getElementById('slot');
    slot.replaceChildren();
    slot.style.width = width + 'px';
    const alerts = layout === 'timeline' ? ALERTS_TIMELINE : ALERTS;
    const card = document.createElement('weather-alerts-card');
    card.setConfig({ type: 'custom:weather-alerts-card', entity: ENTITY, layout, animations: false, showProvider: true });
    card.hass = {
      locale: { language: 'en', time_format: '12', date_format: 'MDY' },
      config: { time_zone: 'America/Denver' },
      states: { [ENTITY]: { state: String(alerts.length), attributes: { Alerts: alerts } } },
    };
    slot.append(card);
    await card.updateComplete;
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const host = card.getBoundingClientRect();
    const all = [...card.shadowRoot.querySelectorAll('*')];
    // Boxes that stick out past the card's right edge.
    const spill = all.filter(el => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.right > host.right + 1;
    }).map(el => el.className || el.tagName.toLowerCase());
    // Text boxes cut off by their own overflow rule (ellipsis or clip).
    const cut = all.filter(el => el.children.length === 0 && el.textContent.trim() && el.scrollWidth > el.clientWidth + 1)
      .map(el => el.className || el.tagName.toLowerCase());
    const titles = [...card.shadowRoot.querySelectorAll('.alert-title')].map(el => {
      const r = el.getBoundingClientRect();
      const lh = parseFloat(getComputedStyle(el).lineHeight) || r.height;
      return { text: el.textContent, width: Math.round(r.width), lines: Math.round(r.height / lh) };
    });
    const lane = card.shadowRoot.querySelector('.timeline-row .timeline-lane');
    return {
      height: Math.round(host.height),
      spill: [...new Set(spill)],
      cut: [...new Set(cut)],
      maxTitleLines: Math.max(0, ...titles.map(t => t.lines)),
      minTitleWidth: Math.min(...titles.map(t => t.width)),
      laneWidth: lane ? Math.round(lane.getBoundingClientRect().width) : null,
    };
  };
  window.ready = true;
</script></body></html>`;

const browser = await chromium.launch({
  args: ['--no-sandbox'],
  ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}),
});
const page = await browser.newPage({ viewport: { width: 560, height: 1400 } });
await page.addInitScript(now => { Date.now = () => now; }, NOW);
await page.route(ORIGIN + '/**', route => {
  const path = new URL(route.request().url()).pathname;
  if (path === '/') return route.fulfill({ contentType: 'text/html', body: PAGE });
  try {
    const file = realpathSync(resolve(ROOT, '.' + path));
    if (!file.startsWith(ROOT + sep)) return route.fulfill({ status: 403 });
    return route.fulfill({ contentType: MIME[extname(file)] || 'application/octet-stream', body: readFileSync(file) });
  } catch {
    return route.fulfill({ status: 404 });
  }
});
page.on('pageerror', e => console.error('page error:', e.message));
await page.goto(ORIGIN + '/');
await page.waitForFunction(() => window.ready);
await page.evaluate(() => document.fonts.ready);
if (OUT) mkdirSync(OUT, { recursive: true });

const CASES = process.env.PROBE_WIDTHS
  ? process.env.PROBE_WIDTHS.split(',').map(w => ({ section: '-', cols: '-', width: Number(w) }))
  : SECTION_WIDTHS.flatMap(section => COLUMNS.map(cols => ({ section, cols, width: Math.round(cardWidth(section, cols)) })));

const rows = [];
for (const layout of LAYOUTS) {
  for (const { section, cols, width } of CASES) {
    const m = await page.evaluate(([l, w]) => window.mount(l, w), [layout, width]);
    if (OUT) await page.locator('#slot').screenshot({ path: `${OUT}/${layout}-w${width}.png` });
    rows.push({ layout, section, cols, width, ...m, spill: m.spill.join(' ') || '-', cut: m.cut.join(' ') || '-' });
  }
}
console.table(rows);
await browser.close();
