import { describe, it, expect } from 'vitest';
import { cardStyles } from '../src/styles';

// Contract / regression guard for the --wac-* surface-theming tokens
// (issue #215) and for the one-frame default (#467): <ha-card> draws the only
// border, the alerts inside it are plain rows with a divider between them.
describe('cardStyles surface tokens', () => {
  const css = cardStyles.cssText;

  it('routes each themeable surface declaration through a --wac-* token', () => {
    expect(css).toContain('var(--wac-alert-background, transparent)');
    expect(css).toContain('var(--wac-alert-border-radius, 0px)');
    expect(css).toContain('var(--wac-alert-border, none)');
    expect(css).toContain('var(--wac-alert-shadow, none)');
    expect(css).toContain('var(--wac-alert-gap, 0px)');
    expect(css).toContain('var(--wac-card-background, var(--ha-card-background, var(--card-background-color)))');
  });

  it('gives a row no border, shadow or radius of its own by default (#467)', () => {
    // Home Assistant's ha-card already draws a 1px border and no shadow. A row
    // border beside it read as one thick line, and a shadow matched no core card.
    expect(css).not.toContain('var(--wac-alert-border, 1px solid var(--divider-color))');
    expect(css).not.toMatch(/--wac-alert-shadow,\s*var\(--ha-card-box-shadow/);
    expect(css).not.toContain('0 2px 5px rgba(0,0,0,0.1)');
    // Compact shares the defaults, so it carries no overrides of its own.
    expect(css).not.toMatch(/\.compact \.alert-card\s*{[^}]*--wac-alert-(gap|border-radius)/);
    expect(css).not.toContain('.compact .alert-card:last-child');
  });

  it('draws a divider only between rows that touch', () => {
    const rule = css.match(/\.alert-card \+ \.alert-card\s*{([^}]*)}/)?.[1] ?? '';
    expect(rule).toContain('--wac-alert-divider');
    // 1px minus the gap, clamped: a gap of a pixel or more drops the line.
    expect(rule).toMatch(/clamp\(0px, calc\(1px - var\(--wac-alert-gap, 0px\)\), 1px\) solid var\(--divider-color\)/);
  });

  it('clips the square rows to the frame, except in the timeline', () => {
    // ha-card does not clip its own content, so a square row would poke past
    // the rounded corners.
    expect(css).toMatch(/ha-card:not\(\.timeline\)\s*{\s*overflow:\s*var\(--wac-card-overflow, hidden\)/);
    // A focus ring outside the row would be clipped with it.
    expect(css).toMatch(/\.alert-card\.tappable:focus-visible\s*{[^}]*outline-offset:\s*-2px/);
  });

  it('rounds the pulse ring to the frame on the first and last row', () => {
    // The first row is flush with the frame only without a title or strip
    // above it, which the card marks with .flush-top.
    expect(css).toContain('--wac-ring-corner: max(var(--wac-alert-border-radius, 0px), var(--ha-card-border-radius, 12px))');
    expect(css).toMatch(/ha-card\.flush-top:not\(\.compact\) > :nth-child\(1 of \.alert-card\) > \.pulse-ring\s*{[^}]*border-top-left-radius:\s*var\(--wac-ring-corner\)/);
    expect(css).toMatch(/ha-card:not\(\.compact\) > :nth-last-child\(1 of \.alert-card\) > \.pulse-ring\s*{[^}]*border-bottom-right-radius/);
    // No calc() on the frame's border width: themes set it to a unitless 0.
    expect(css).not.toContain('--wac-frame-inner-radius');
  });

  it('pulses a compact row on its left edge, not as a ring', () => {
    // A ring around a one-line row merged with the progress bar under it.
    const rule = css.match(/\.compact \.alert-card > \.pulse-ring\s*{([^}]*)}/)?.[1] ?? '';
    expect(rule).toContain('inset: 0 auto 0 0');
    expect(rule).toContain('width: calc(4px * var(--wac-scale, 1))');
    expect(rule).toContain('background: var(--color)');
    expect(rule).toContain('box-shadow: none');
  });

  it('keeps the severity ring off unless a theme asks for it', () => {
    // An outline, not border-color: the divider is a border and must keep its
    // own color on a severe row.
    const rule = css.match(/\.alert-card\.severity-extreme,\s*\.alert-card\.severity-severe\s*{([^}]*)}/)?.[1] ?? '';
    expect(rule).toContain('outline: var(--wac-alert-severity-outline, 0px) solid var(--color)');
    expect(rule).not.toContain('border-color');
  });

  it('no longer paints the inner alert body with the opaque card background', () => {
    // The pre-change literal must be gone: an opaque inner fill over the
    // painted outer surface is exactly the compounding bug #215 removes.
    expect(css).not.toContain('background: var(--card-background-color);');
  });
});

// Guard for the configurable per-phase decoration refactor: decoration is now
// carried by phase-independent .deco-* classes + per-phase --wac-flow, so the
// default rendering must resolve byte-identically to the former phase-coupled
// rules.
describe('cardStyles progress decorations', () => {
  const css = cardStyles.cssText;

  it('defines each pattern class for both full and compact fills', () => {
    for (const pattern of ['solid', 'striped', 'shimmer', 'pulse']) {
      // Full-mode selector (.deco-x .progress-fill)
      expect(css).toContain(`.deco-${pattern} .progress-fill`);
      // Compact-mode selector (.compact .deco-x.alert-card::before)
      expect(css).toContain(`.compact .deco-${pattern}.alert-card::before`);
    }
  });

  it('retires the direction-specific stripe keyframes for one parametrized march', () => {
    expect(css).not.toContain('stripe-march-sm');
    expect(css).not.toContain('stripe-march-lg');
    expect(css).toContain('@keyframes stripe-march');
    // The march reads the phase's flow sign and tile size.
    expect(css).toContain('var(--wac-flow, 1) * var(--wac-stripe-tile, 24px)');
  });

  it('pins the per-phase flow direction (preparation flows left, active/ongoing right)', () => {
    // preparation is the only phase that reverses (--wac-flow: -1); active and
    // ongoing use the default +1, so a reassigned texture marches with the bar.
    expect(css).toContain('.preparation .progress-fill');
    expect(css).toMatch(/\.preparation \.progress-fill\s*{[^}]*--wac-flow:\s*-1/);
    expect(css).toMatch(/\.compact \.preparation\.alert-card::before\s*{[^}]*--wac-flow:\s*-1/);
  });

  it('gives every configurable phase a filled base so solid/shimmer are visible', () => {
    // Regression: preparation was transparent (tuned for its default striped
    // look), which made solid/shimmer render invisibly. Every configurable phase
    // now fills with the progress color; striped is the one decoration that
    // clears the fill (see the barber-pole test).
    expect(css).toMatch(/\.preparation \.progress-fill\s*{[^}]*background-color:\s*var\(--wac-progress-fg\)/);
    expect(css).toMatch(/\.active \.progress-fill\s*{[^}]*background-color:\s*var\(--wac-progress-fg\)/);
  });

  it('renders striped as a barber pole (color stripes on an empty track) in every phase', () => {
    // Regression: striped-on-active first drew same-color stripes over a
    // same-color fill (invisible), then a white highlight that washed out the
    // event color. Striped now always clears the fill and paints stripes in the
    // progress color — no highlight anywhere.
    expect(css).toMatch(/\.deco-striped \.progress-fill\s*{[^}]*background-color:\s*transparent/);
    expect(css).toContain('.compact .active.deco-striped.alert-card::before');
    expect(css).toContain('.compact .ongoing.deco-striped.alert-card::before');
    expect(css).toContain('.compact .preparation.deco-striped.alert-card::before');
    // The former white-highlight stripe paint must be gone.
    expect(css).not.toContain('rgba(255, 255, 255, 0.35)');
    // Stripe bands are the progress color everywhere; the --wac-stripe-paint
    // indirection (once used to pre-tint compact preparation) is gone.
    expect(css).not.toContain('--wac-stripe-paint');
    expect(css).toMatch(/\.deco-striped \.progress-fill::after,\s*\.compact \.deco-striped\.alert-card::before\s*{[^}]*var\(--wac-progress-fg\) 25%/);
  });

  it('renders every phase at full opacity (dimness is not a phase cue)', () => {
    // Preparation no longer dims its fill (was opacity: 0.6), and the ongoing
    // fill no longer carries an inline dim — phase is read from motion/labels,
    // not brightness. (The .expired *card* still fades via a separate rule.)
    expect(css).not.toMatch(/\.preparation \.progress-fill\s*{[^}]*opacity/);
    expect(css).not.toMatch(/\.progress-fill\s*{[^}]*opacity:\s*0\.8/);
  });

  it('pulses the ongoing bar from full progress color (matches active brightness)', () => {
    // The ongoing-pulse breathe peaks at the solid progress color (opacity 1)
    // and dips to ~70%, so ongoing is never fainter than active. It animates
    // opacity rather than the background color so it stays off the paint path
    // (#364).
    expect(css).toMatch(/@keyframes ongoing-pulse\s*{[^}]*0%\s*{\s*opacity:\s*1\s*;\s*}/);
    expect(css).toMatch(/@keyframes ongoing-pulse\s*{[\s\S]*?50%\s*{\s*opacity:\s*0\.7\s*;\s*}/);
  });

  it('keeps the expired fill as a fixed dimmed solid bar (no deco class)', () => {
    expect(css).toContain('.expired .progress-fill');
    expect(css).toMatch(/\.expired \.progress-fill\s*{\s*background-color:\s*var\(--divider-color\)/);
  });

  it('adds per-phase icon-ring border-style overrides', () => {
    expect(css).toContain('.icon-border-dashed .icon-box');
    expect(css).toContain('.icon-border-solid .icon-box');
    // The default preparation dashed ring is retained.
    expect(css).toContain('.preparation .icon-box');
  });

  it('freezes the shimmer sweep by decoration class when animations are off', () => {
    // Retargeted from .active to .deco-shimmer so the freeze follows the pattern
    // into any phase it is placed in.
    expect(css).toContain('.no-animations .deco-shimmer .progress-fill');
    expect(css).toContain('.no-animations.compact:not(.fill-mode-background) .deco-shimmer.alert-card::before');
  });
});

// Guard for the whole-row progress wash (progressFill: background). The wash is
// a low-opacity surface behind content (#215 legibility), so these pin the
// tokens, the per-layout fill elements, the expired dim, the hidden track, and
// the content z-index lift.
describe('cardStyles progress-fill wash', () => {
  const css = cardStyles.cssText;

  // The three public tokens are read with a fallback and never declared by
  // the card. Declared on .alert-card (as they were from #220) they shadowed
  // any value a theme or card_mod set on ha-card: documented, and unsettable.
  it('reads the three --wac-progress-fill-* tokens with fallbacks and declares none of them', () => {
    expect(css).toContain('var(--wac-progress-fill-color, var(--wac-progress-fg))');
    expect(css).toContain('var(--wac-progress-fill-opacity, var(--wac-fill-opacity-default))');
    expect(css).toContain('var(--wac-progress-fill-expired-opacity, 0.06)');
    expect(css).not.toMatch(/--wac-progress-fill-(color|opacity|expired-opacity)\s*:/);
    // The default strength, lifted on dark themes.
    expect(css).toContain('--wac-fill-opacity-default: 0.10');
    expect(css).toMatch(/\[data-theme-mode="dark"\] \.alert-card\s*{[^}]*--wac-fill-opacity-default:\s*0\.14/);
  });

  it('paints a full-height wash behind content in both layouts, positioned by --progress', () => {
    // Full mode uses ::after (::before is the 6px accent bar); compact grows its
    // existing ::before fill. Both sit at z-index:0 with the low-opacity token.
    expect(css).toContain('.fill-mode-background:not(.compact) .alert-card::after');
    expect(css).toMatch(/\.fill-mode-background:not\(\.compact\) \.alert-card::after\s*{[^}]*left:\s*var\(--progress, 0%\)/);
    expect(css).toMatch(/\.fill-mode-background:not\(\.compact\) \.alert-card::after\s*{[^}]*opacity:\s*var\(--wac-progress-fill-opacity, /);
    expect(css).toContain('.fill-mode-background.compact .alert-card::before');
    expect(css).toMatch(/\.fill-mode-background\.compact \.alert-card::before\s*{[^}]*top:\s*0/);
  });

  it('dims the expired wash to its own token in both layouts', () => {
    expect(css).toMatch(/\.fill-mode-background:not\(\.compact\) \.expired\.alert-card::after\s*{[^}]*opacity:\s*var\(--wac-progress-fill-expired-opacity, 0\.06\)/);
    expect(css).toMatch(/\.fill-mode-background\.compact \.expired\.alert-card::before\s*{[^}]*opacity:\s*var\(--wac-progress-fill-expired-opacity, 0\.06\)/);
  });

  it('hides the redundant thin track and grey base when the wash is on', () => {
    expect(css).toMatch(/\.fill-mode-background \.progress-track\s*{\s*display:\s*none/);
    expect(css).toMatch(/\.fill-mode-background\.compact \.alert-card::after\s*{\s*display:\s*none/);
  });

  it('lifts content wrappers above the z-index:0 wash', () => {
    expect(css).toMatch(/\.fill-mode-background \.alert-header-row[\s\S]*?z-index:\s*1/);
    expect(css).toContain('.fill-mode-background .progress-section');
    expect(css).toContain('.fill-mode-background .alert-details-section');
  });

  it('leaves the default track-mode rules untouched', () => {
    // The wash is strictly additive: the thin track and its fill still exist.
    expect(css).toContain('.progress-track');
    expect(css).toContain('.progress-fill');
  });
});

// Guard for #364: every keyframe animates only transform or opacity. Animating
// box-shadow (the former severe/extreme pulse-border) or background-position
// (the stripe march and shimmer sweep) repaints and re-rasters the card on
// every frame; two idle compact alerts held an Echo Show 8 at ~78% CPU.
describe('cardStyles compositor-only motion (#364)', () => {
  const css = cardStyles.cssText;

  it('declares only transform/opacity inside every @keyframes block', () => {
    const blocks = [...css.matchAll(/@keyframes\s+([\w-]+)\s*{([\s\S]*?)}\s*}/g)];
    expect(blocks.length).toBeGreaterThanOrEqual(4);
    for (const [, name, body] of blocks) {
      const props = [...body.matchAll(/([a-z-]+)\s*:/g)].map(m => m[1]);
      expect(props.length, name).toBeGreaterThan(0);
      for (const prop of props) expect(['transform', 'opacity'], `${name} animates ${prop}`).toContain(prop);
    }
  });

  it('replaces the box-shadow pulse-border with an opacity-only .pulse-ring', () => {
    expect(css).not.toContain('pulse-border');
    expect(css).toContain('@keyframes pulse-ring');
    expect(css).toMatch(/\.pulse-ring\s*{[^}]*animation:\s*pulse-ring/);
    // The ring is hidden, not merely frozen, when animations are off: a static
    // inner ring is not part of the still rendering.
    expect(css).toMatch(/\.no-animations \.pulse-ring\s*{\s*display:\s*none/);
  });

  it('moves the stripe and shimmer patterns onto an overhanging, translated surface', () => {
    // Full mode: the pattern lives on .progress-fill::after, clipped by the fill.
    expect(css).toMatch(/\.progress-fill\s*{[^}]*overflow:\s*hidden/);
    expect(css).toMatch(/\.deco-striped \.progress-fill::after,\s*\.deco-shimmer \.progress-fill::after\s*{[^}]*left:\s*-100%;\s*right:\s*-100%/);
    // Compact: the ::before bar is itself the surface, and ::after covers the
    // elapsed portion on top instead of laying a track underneath.
    expect(css).toMatch(/\.compact \.alert-card::before\s*{[^}]*left:\s*-100%;\s*right:\s*-100%/);
    expect(css).toMatch(/\.compact \.alert-card::after\s*{[^}]*width:\s*var\(--progress, 0%\)[^}]*z-index:\s*2/);
    // The wash re-asserts a positioned edge: no cover, no pattern.
    expect(css).toMatch(/\.fill-mode-background\.compact \.alert-card::before\s*{[^}]*left:\s*var\(--progress, 0%\)[^}]*transform:\s*none/);
    expect(css).not.toContain('background-position: -33%');
  });

  it('steps the stripe march one device pixel at a time so the composited texture stays crisp', () => {
    // A linear transform leaves the layer at fractional offsets, where it is
    // bilinear-resampled and the diagonal edges blur; steps() tied to the tile
    // size (and doubled/tripled per dppx) keeps every frame pixel-exact.
    expect(css).toMatch(/animation:\s*stripe-march var\(--wac-stripe-dur, 6s\) steps\(var\(--wac-stripe-steps, 24\)\) infinite/);
    expect(css).toMatch(/\.compact \.alert-card::before\s*{[^}]*--wac-stripe-steps:\s*12/);
    expect(css).toMatch(/@media \(min-resolution: 2dppx\)\s*{[^@]*--wac-stripe-steps:\s*48[^@]*--wac-stripe-steps:\s*24/);
  });
});

describe('cardStyles timeline layout', () => {
  const css = cardStyles.cssText;

  it('strips the row chrome and both pseudo-elements under .timeline', () => {
    expect(css).toMatch(/\.timeline \.alert-card\s*{[^}]*border:\s*none/);
    expect(css).toMatch(/\.timeline \.alert-card::before,\s*\.timeline \.alert-card::after\s*{\s*content:\s*none/);
  });

  it('draws the now marker from one token on every lane and the axis head', () => {
    expect(css).toMatch(/\.timeline-lane::after\s*{[^}]*left:\s*var\(--wac-tl-now, 11\.111%\)/);
    expect(css).toMatch(/\.timeline-now-head\s*{[^}]*left:\s*var\(--wac-tl-now, 11\.111%\)/);
  });

  it('gives each phase a fixed bar: static stripes, divider grey, ongoing breathe', () => {
    const prep = css.match(/\.timeline \.preparation \.timeline-bar\s*{([^}]*)}/)?.[1] ?? '';
    expect(prep).toContain('background-image: linear-gradient(');
    expect(prep).not.toContain('animation');
    expect(css).toMatch(/\.timeline \.expired \.timeline-bar\s*{[^}]*background-color:\s*var\(--divider-color\)/);
    // Bar and arrowheads breathe as one layer, the span that holds them both.
    expect(css).toMatch(/\.timeline \.ongoing \.timeline-span\s*{\s*animation:\s*ongoing-pulse 5s infinite/);
    expect(css).not.toMatch(/\.timeline-(bar|clip)[^{]*{[^}]*animation/);
    expect(css).toMatch(/\.no-animations \.timeline-span\s*{\s*animation:\s*none !important/);
  });

  it('gives each right end its own sign: arrowhead for clipped, a fade and no glyph for open-ended', () => {
    expect(css).toMatch(/\.timeline-clip\.start\s*{[^}]*border-right:\s*var\(--wac-tl-arrow-len\) solid var\(--wac-progress-fg\)/);
    expect(css).toMatch(/\.timeline-clip\.end\s*{[^}]*border-left:\s*var\(--wac-tl-arrow-len\) solid var\(--wac-progress-fg\)/);
    // Full strength at now (a per-bar stop the card sets), fading to the edge.
    expect(css).toMatch(/\.timeline-bar\.open-end\s*{[^}]*mask-image:\s*linear-gradient\(to right, #000 var\(--wac-tl-fade-from, 0%\), [^;]*transparent 100%\)/);
    // Bar and arrowhead follow --wac-scale like the row and the chip.
    expect(css).toMatch(/--wac-tl-bar:\s*calc\(10px \* var\(--wac-scale, 1\)\)/);
    expect(css).toMatch(/--wac-tl-arrow-len:\s*calc\(7px \* var\(--wac-scale, 1\)\)/);
    expect(css).not.toContain('.timeline-open-tail');
  });
});

// Narrow cards (half a sections column). The row used to clip at the card's
// edge below about 190px; these are the three rules that stop it.
describe('cardStyles narrow card', () => {
  const css = cardStyles.cssText;

  it('lets the text column shrink below its longest word', () => {
    expect(css).toMatch(/\.info-box\s*{[^}]*min-width:\s*0/);
    expect(css).toMatch(/\.alert-title, \.alert-headline, \.area-desc-text\s*{\s*overflow-wrap:\s*break-word/);
  });

  it('sizes the narrow rules by the card, not the viewport', () => {
    expect(css).toMatch(/:host\s*{[^}]*container:\s*wac \/ inline-size/);
    expect(css).toContain('@container wac (max-width: 280px)');
  });

  it('leaves the compact and timeline rows out of the narrow rules', () => {
    const narrow = css.slice(css.indexOf('@container wac'));
    expect(narrow).toContain('ha-card:not(.compact):not(.timeline) .alert-header-row');
    // Scoped under ha-card, so the detail pop-up (a sibling of it) is untouched.
    expect(narrow).not.toMatch(/^\s*\.(badge|progress-section|progress-labels)/m);
  });
});

// The public token set (README and docs/theming.md tables). 4.0 audit: one
// name per job, and nothing public declared by the card itself.
describe('cardStyles public tokens', () => {
  const css = cardStyles.cssText;

  it('uses one token, --wac-surface, for every opaque knock-out', () => {
    // The provider tag had its own --wac-provider-tag-background for the two
    // 4.0 alphas; it did the mini-map marker's job under a second name.
    expect(css).not.toContain('--wac-provider-tag-background');
    expect(css).toMatch(/\.provider-tag\s*{[^}]*background:\s*var\(--wac-surface, var\(--card-background-color\)\)/);
    expect(css).toMatch(/\.geometry-reference-core\s*{[^}]*stroke:\s*var\(--wac-surface, /);
  });

  it('reads --wac-focus-ring on both focus outlines', () => {
    expect(css.match(/outline:\s*2px solid var\(--wac-focus-ring, var\(--primary-color\)\)/g)).toHaveLength(2);
  });

  it('never declares a documented token, so a value from a theme or card_mod arrives', () => {
    const PUBLIC = ['card-background', 'card-overflow', 'alert-background', 'alert-border-radius', 'alert-border', 'alert-shadow',
      'alert-gap', 'alert-divider', 'alert-severity-outline', 'progress-fill-color', 'progress-fill-opacity',
      'progress-fill-expired-opacity', 'surface', 'focus-ring'];
    const code = css.replace(/\/\*[\s\S]*?\*\//g, ''); // comments name tokens too
    for (const name of PUBLIC) {
      expect(code, name).toMatch(new RegExp(`var\\(\\s*--wac-${name}\\b`));
      expect(code, name).not.toMatch(new RegExp(`(^|[;{\\s])--wac-${name}\\s*:`));
    }
  });
});

// One frame, plain rows (#468): the divider between two alerts is the only
// thing that marks where one ends, so nothing inside a row may look like it.
describe('cardStyles row hierarchy', () => {
  const css = cardStyles.cssText;

  it('stops the line above "Read Details" at the text gutters', () => {
    // Edge to edge it computed to the same 1px line as the alert divider.
    expect(css).not.toMatch(/\.alert-details-section\s*{[^}]*border-top/);
    expect(css).toMatch(/\.alert-details-section::before\s*{[^}]*margin:\s*0 16px;[^}]*background:\s*var\(--divider-color\)/);
    // The alert divider itself still runs the full width.
    expect(css).toMatch(/\.alert-card \+ \.alert-card\s*{[^}]*border-top:/);
  });

  it('sets the title line-height on the row, where it takes effect', () => {
    // .alert-title is an inline span: its own line-height never spaced two
    // wrapped lines, the row's inherited one did.
    expect(css).toMatch(/\.title-row\s*{[^}]*line-height:\s*1\.2/);
  });

  it('puts the icon beside the title in a narrow card', () => {
    const narrow = css.slice(css.indexOf('@container wac (max-width: 280px)'));
    expect(narrow).toMatch(/ha-card:not\(\.compact\):not\(\.timeline\) \.alert-header-row\s*{[^}]*align-items:\s*flex-start/);
    expect(narrow).toMatch(/ha-card \.alert-details-section::before\s*{[^}]*margin:\s*0 8px 0 12px/);
  });
});
