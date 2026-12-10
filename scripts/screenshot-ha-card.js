// The <ha-card> every screenshot harness renders the card in. The figures are
// built outside Home Assistant, so this stands in for the real element and
// has to draw the same frame: the card's one-frame look (#467) depends on it.
//
// Copied from home-assistant/frontend src/components/ha-card.ts (2026.12):
// a 1px border in the divider color, no shadow unless a theme sets
// --ha-card-box-shadow, and no clipping. The card clips its own rows to the
// rounded corners, which a stub that clipped for it would hide. Spacing and
// type tokens are written out as their default values (--ha-space-4 is 16px,
// --ha-font-size-2xl is 24px), since no harness loads Home Assistant's theme.
//
// When ha-card changes upstream, change it here and nowhere else.
class HaCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).innerHTML = `
      <style>
        :host {
          background: var(--ha-card-background, var(--card-background-color, white));
          box-shadow: var(--ha-card-box-shadow, none);
          box-sizing: border-box;
          border-radius: var(--ha-card-border-radius, 12px);
          border-width: var(--ha-card-border-width, 1px);
          border-style: solid;
          border-color: var(--ha-card-border-color, var(--divider-color, #e0e0e0));
          color: var(--primary-text-color);
          display: block;
          position: relative;
        }
        .card-header {
          display: none;
          color: var(--ha-card-header-color, var(--primary-text-color));
          font-size: 24px;
          font-weight: 400;
          letter-spacing: -0.012em;
          line-height: 1.2;
          margin: 0;
          padding: 20px 16px 24px;
        }
      </style>
      <h1 class="card-header"></h1>
      <slot></slot>
    `;
    this._header = this.shadowRoot.querySelector('.card-header');
  }

  // Real ha-card renders the header only when one is set.
  set header(value) {
    this._header.textContent = value || '';
    this._header.style.display = value ? 'block' : 'none';
  }
}

customElements.define('ha-card', HaCard);
