// UI tokens: every text/surface pair meets WCAG 2.2 AA in the light and the
// blackout (dark) theme, and no page, script or island component carries a
// raw colour outside public/tokens.css.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const css = readFileSync(path.join(root, 'public/tokens.css'), 'utf8');

function block(start) {
  const open = css.indexOf('{', start);
  let depth = 0;
  let end = open;
  for (let i = open; i < css.length; i++) {
    if (css[i] === '{') depth++;
    if (css[i] === '}') depth--;
    if (depth === 0) {
      end = i;
      break;
    }
  }
  const out = {};
  for (const m of css.slice(open, end).matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})\s*;/g)) out[m[1]] = m[2];
  return out;
}

const light = block(css.indexOf(':root'));
const darkAt = css.indexOf(':root', css.indexOf('prefers-color-scheme: dark'));
const dark = { ...light, ...block(darkAt) };

function luminance(hex) {
  const [r, g, b] = [1, 3, 5]
    .map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

const STATUS = ['standby', 'go', 'missed', 'recovered', 'unknown'];
const TEXT = ['text-primary', 'text-secondary', 'text-muted', 'action-primary', ...STATUS.map((s) => `status-${s}`)];
const SURFACES = ['surface-canvas', 'surface-panel', 'surface-subtle'];
const NON_TEXT = ['border-control', 'focus-ring'];

for (const [name, t] of [['light', light], ['dark', dark]]) {
  test(`${name}: text tokens reach 4.5:1 on every surface`, () => {
    for (const fg of TEXT) {
      for (const bg of SURFACES) {
        assert.ok(t[fg] && t[bg], `${fg} or ${bg} missing`);
        const c = contrast(t[fg], t[bg]);
        assert.ok(c >= 4.5, `${fg} on ${bg} = ${c.toFixed(2)}`);
      }
    }
  });

  test(`${name}: each status word reads on its own tint`, () => {
    for (const s of STATUS) {
      const c = contrast(t[`status-${s}`], t[`tint-${s}`]);
      assert.ok(c >= 4.5, `status-${s} on tint-${s} = ${c.toFixed(2)}`);
    }
  });

  test(`${name}: the blackout block and the accent button read`, () => {
    for (const fg of ['ink-text', 'ink-muted']) {
      for (const bg of ['ink-bg', 'ink-raised']) {
        const c = contrast(t[fg], t[bg]);
        assert.ok(c >= 4.5, `${fg} on ${bg} = ${c.toFixed(2)}`);
      }
    }
    const btn = contrast(t['on-action-primary'], t['action-primary']);
    assert.ok(btn >= 4.5, `on-action-primary = ${btn.toFixed(2)}`);
    for (const tint of ['tint-missed', 'tint-recovered', 'tint-standby', 'surface-selected', 'surface-hover']) {
      const c = contrast(t['action-primary'], t[tint]);
      assert.ok(c >= 4.5, `action-primary on ${tint} = ${c.toFixed(2)}`);
      const m = contrast(t['text-muted'], t[tint]);
      assert.ok(m >= 4.5, `text-muted on ${tint} = ${m.toFixed(2)}`);
    }
    const cue = contrast(t['cue-light'], t['ink-bg']);
    assert.ok(cue >= 3, `cue-light on ink-bg = ${cue.toFixed(2)}`);
  });

  test(`${name}: controls and the focus ring reach 3:1`, () => {
    for (const fg of NON_TEXT) {
      for (const bg of ['surface-canvas', 'surface-panel']) {
        const c = contrast(t[fg], t[bg]);
        assert.ok(c >= 3, `${fg} on ${bg} = ${c.toFixed(2)}`);
      }
    }
  });
}

// a 3, 4, 6 or 8 digit hex not followed by more name characters, or a colour function
// only in a value position: after `:` / `=` / `,` (optionally quoted) or later in a
// `prop: a b #hex` declaration, so id selectors like `#fade {` or $('#add') pass
const HEX = '#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\\w-])';
const RAW_COLOUR = new RegExp(`(?:[:=,]\\s*['"]?|:[^;{}]*\\s)${HEX}|\\brgba?\\(|\\bhsla?\\(`);

test('no raw colours outside the tokens file', () => {
  const files = [
    ...readdirSync(path.join(root, 'public'))
      .filter((f) => /\.(html|js|css)$/.test(f) && f !== 'tokens.css')
      .map((f) => path.join(root, 'public', f)),
    ...readdirSync(path.join(root, 'client/ask'))
      .filter((f) => /\.(tsx?|css)$/.test(f))
      .map((f) => path.join(root, 'client/ask', f)),
  ];
  for (const f of files) {
    const lines = readFileSync(f, 'utf8').split('\n');
    lines.forEach((line, i) => {
      assert.ok(!RAW_COLOUR.test(line), `${path.relative(root, f)}:${i + 1} has a raw colour: ${line.trim()}`);
    });
  }
});

test('the raw-colour check flags colours and passes ids', () => {
  for (const c of ['color: #fff;', 'fill="#e06c5c"', 'stroke:#9aa0a8', 'rgba(0, 0, 0, .2)', 'hsl(10 20% 30%)']) {
    assert.ok(RAW_COLOUR.test(c), c);
  }
  for (const c of ['color: #fade;', "setAttribute('fill', '#e06c5c')", 'border: 1px solid #abc;']) {
    assert.ok(RAW_COLOUR.test(c), c);
  }
  for (const id of ["$('#ask-root')", '#compare-table tbody', 'href="#"', '#rev-csv',
    "document.querySelector('#add')", '.pane #fade { padding: 0; }']) {
    assert.ok(!RAW_COLOUR.test(id), id);
  }
});
