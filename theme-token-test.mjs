/**
 * Theme-token tests (1.7.1): the panel's CSS must stay readable in BOTH DSH
 * themes, and it must only reference theme tokens that actually exist.
 *
 * They exist because 1.7.0 shipped a panel whose primary buttons were white
 * text on a white slab in the dark theme. Two independent defects produced it,
 * and neither is a typo a reviewer would spot in a diff:
 *
 *   - `.im-btn-primary` painted a hard-coded `#fff` label over
 *     `--dsw-alias-brand-primary`. That token is the theme's *contrast*
 *     surface: near-black (#0f1115) in the light theme, near-white in the
 *     dark one. Measured contrast in the dark theme was 1.05:1.
 *   - `.im-confirm` asked for `--dsw-alias-bg-l2`, which the theme has never
 *     defined, so it always fell back to a light grey while inheriting the
 *     dark theme's near-white label: 1.03:1.
 *
 * No browser and no DSH install are involved: these are static properties of
 * the stylesheet text, which is why this file can hold them.
 */

import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

let failures = 0
function check(name, actual, detail) {
  if (actual) {
    console.log('PASS  ' + name)
  } else {
    failures += 1
    console.log('FAIL  ' + name + (detail === undefined ? '' : '  -> ' + detail))
  }
}

const clientPath = new URL('./lib/client.js', import.meta.url)
if (!existsSync(clientPath)) {
  console.log('SKIP  lib/client.js is not present in this checkout')
  console.log('\nSKIPPED')
  process.exit(0)
}

const source = readFileSync(clientPath, 'utf8')

/** Pull the `const CSS = \`…\`` block out of the module source. */
function stylesheet(text) {
  const opener = 'const CSS = `'
  const start = text.indexOf(opener)
  if (start < 0) return null
  const bodyStart = start + opener.length
  const end = text.indexOf('`', bodyStart)
  if (end < 0) return null
  return text.slice(bodyStart, end)
}

const raw = stylesheet(source)
check('client: the stylesheet block is present', raw !== null)
if (raw === null) {
  console.log('\n' + failures + ' CHECK(S) FAILED')
  process.exit(1)
}

// Comments are prose: they may mention tokens and colours ("#fff") without
// declaring anything. Strip them before every structural assertion.
const css = raw.replace(/\/\*[\s\S]*?\*\//g, '')

/**
 * Split the stylesheet into declarations per selector. One level of nesting
 * (@media) is enough for this file: inner rules are collected on their own and
 * container blocks (whose body is only nested rules) end up empty and drop out.
 */
function parseRules(text) {
  const rules = []
  const stack = []
  let pending = ''
  for (const ch of text) {
    if (ch === '{') {
      // The text that just opened this block belongs to it, not to the parent:
      // without this trim, a container (@media) keeps the nested selector in
      // its own body and looks like a rule with declarations.
      if (stack.length > 0) {
        const parent = stack[stack.length - 1]
        parent.body = parent.body.slice(0, Math.max(0, parent.body.length - pending.length))
      }
      stack.push({ selector: pending.trim(), body: '' })
      pending = ''
    } else if (ch === '}') {
      const rule = stack.pop()
      if (rule !== undefined && rule.body.trim() !== '') rules.push(rule)
      pending = ''
    } else if (stack.length > 0) {
      stack[stack.length - 1].body += ch
      pending += ch
    } else {
      pending += ch
    }
  }
  return rules
}

/** `a:b; c:d` -> [{ prop: 'a', value: 'b' }, …] */
function declarations(body) {
  const out = []
  for (const part of body.split(';')) {
    const cut = part.indexOf(':')
    if (cut < 0) continue
    out.push({ prop: part.slice(0, cut).trim().toLowerCase(), value: part.slice(cut + 1).trim() })
  }
  return out
}

const rules = parseRules(css).map((rule) => ({ selector: rule.selector, decls: declarations(rule.body) }))
check('parse: the stylesheet yields rules', rules.length > 10, rules.length + ' rule(s)')
check(
  'parse: every rule carries declarations',
  rules.every((rule) => rule.decls.length > 0),
)

const varNames = new Set()
for (const match of css.matchAll(/var\(\s*(--[a-z0-9-]+)/g)) varNames.add(match[1])

/**
 * The alias tokens DSH's own theme package defines (dsh-client-ui-theme,
 * design-platform stylesheet, both `body` and `body[data-ds-dark-theme]`).
 * A name outside this list is a token nothing will ever resolve, so its `var()`
 * fallback paints unconditionally — exactly how `--dsw-alias-bg-l2` caused a
 * light slab under a near-white label.
 */
const THEME_ALIAS_TOKENS = new Set([
  '--dsw-alias-bg-base',
  '--dsw-alias-bg-layer-1',
  '--dsw-alias-bg-layer-2',
  '--dsw-alias-bg-layer-3',
  '--dsw-alias-bg-mask-1',
  '--dsw-alias-bg-mask-2',
  '--dsw-alias-bg-mask-3',
  '--dsw-alias-bg-overlay',
  '--dsw-alias-bg-skeleton',
  '--dsw-alias-border-inverted',
  '--dsw-alias-border-l1',
  '--dsw-alias-border-l2',
  '--dsw-alias-border-l3',
  '--dsw-alias-border-l4',
  '--dsw-alias-brand-primary',
  '--dsw-alias-brand-primary-invert',
  '--dsw-alias-brand-text',
  '--dsw-alias-button-primary-fill',
  '--dsw-alias-button-primary-hover',
  '--dsw-alias-button-primary-dimmed',
  '--dsw-alias-interactive-bg-active',
  '--dsw-alias-interactive-bg-hover',
  '--dsw-alias-label-caption',
  '--dsw-alias-label-dimmed',
  '--dsw-alias-label-primary',
  '--dsw-alias-label-primary-foreground',
  '--dsw-alias-label-primary-inverted',
  '--dsw-alias-label-secondary',
  '--dsw-alias-label-tertiary',
  '--dsw-alias-link',
  '--dsw-alias-scrollbar-bg-l1',
  '--dsw-alias-scrollbar-hover-l1',
  '--dsw-alias-state-error-primary',
  '--dsw-alias-state-error-secondary',
  '--dsw-alias-state-success-primary',
  '--dsw-alias-state-success-secondary',
  '--dsw-alias-state-warn-label',
  '--dsw-alias-state-warn-primary',
  '--dsw-alias-state-warn-secondary',
  '--dsw-alias-state-warn-tertiary',
  '--dsw-alias-switch-thumb',
  '--dsw-alias-tooltip-bg',
])

const unknown = [...varNames].filter((name) => !THEME_ALIAS_TOKENS.has(name)).sort()
check(
  'tokens: every --dsw alias referenced by the panel is defined by the theme',
  unknown.length === 0,
  unknown.join(', '),
)

// Cross-check the frozen list against an installed theme package when one is
// reachable, so a renamed token upstream cannot hide behind this allowlist.
const themeCandidates = [
  fileURLToPath(new URL('node_modules/@deepseek-ai/dsh-client-ui-theme/lib/client.js', import.meta.url)),
  join(homedir(), '.dsh', 'profiles', 'node_modules', '@deepseek-ai', 'dsh-client-ui-theme', 'lib', 'client.js'),
  join(homedir(), '.dsh', 'profiles', 'desktop', 'node_modules', '@deepseek-ai', 'dsh-client-ui-theme', 'lib', 'client.js'),
  join(homedir(), '.dsh', 'profiles', 'web', 'node_modules', '@deepseek-ai', 'dsh-client-ui-theme', 'lib', 'client.js'),
]
const themePath = themeCandidates.find((candidate) => existsSync(candidate))
if (themePath === undefined) {
  console.log('SKIP  no installed dsh-client-ui-theme to cross-check the allowlist against')
} else {
  const themeSource = readFileSync(themePath, 'utf8')
  const defined = new Set()
  for (const match of themeSource.matchAll(/(--dsw-alias-[a-z0-9-]+)\s*:/g)) defined.add(match[1])
  const stale = [...THEME_ALIAS_TOKENS].filter((name) => !defined.has(name)).sort()
  check(
    'tokens: the allowlist still matches the installed theme package',
    stale.length === 0,
    stale.join(', '),
  )
}

// The theme's contrast surface flips with the theme, so any surface that
// *carries words* must take its foreground from the paired token. Pure
// swatches (.im-meter-fill, .im-active-dot) hold no text and are exempt.
const CARRIES_TEXT = /(button|\.im-btn|\.im-filter-chip|\.im-chip|\.im-more|\.im-tag)/
const brandSurfaceRules = rules.filter((rule) =>
  CARRIES_TEXT.test(rule.selector) &&
  rule.decls.some(
    (decl) =>
      (decl.prop === 'background' || decl.prop === 'background-color') &&
      /var\(\s*--dsw-alias-brand-primary/.test(decl.value),
  ),
)
check('brand surface: at least one text-bearing rule paints on --dsw-alias-brand-primary', brandSurfaceRules.length > 0)
for (const rule of brandSurfaceRules) {
  const color = rule.decls.find((decl) => decl.prop === 'color')
  check(
    'brand surface: ' + rule.selector + ' pairs its fill with the foreground token',
    color !== undefined && /var\(\s*--dsw-alias-label-primary-foreground/.test(color.value),
    color === undefined ? 'no color declaration' : color.value,
  )
}

const literalWhite = rules.flatMap((rule) =>
  rule.decls
    .filter((decl) => decl.prop === 'color' && /^(#fff(fff)?|white|rgba?\(\s*255\s*,\s*255\s*,\s*255\s*(,\s*1\s*)?\))$/i.test(decl.value))
    .map((decl) => rule.selector + ' { color: ' + decl.value + ' }'),
)
check(
  'ink: no rule hard-codes a white foreground (it must follow the theme)',
  literalWhite.length === 0,
  literalWhite.join(' | '),
)

// `.im-btn:hover` outranks `.im-btn-primary`, so the primary button needs its
// own hover block or the browser paints body-hover grey over a white label.
const primaryHover = rules.filter((rule) => /\.im-btn-primary:hover/.test(rule.selector))
check('hover: the primary button declares its own hover state', primaryHover.length > 0)
for (const rule of primaryHover) {
  const background = rule.decls.find((decl) => decl.prop === 'background' || decl.prop === 'background-color')
  const color = rule.decls.find((decl) => decl.prop === 'color')
  check(
    'hover: ' + rule.selector + ' keeps a primary fill',
    background !== undefined && /--dsw-alias-(button-primary-hover|brand-primary)/.test(background.value),
    background === undefined ? 'no background' : background.value,
  )
  check(
    'hover: ' + rule.selector + ' keeps the primary foreground',
    color !== undefined && /--dsw-alias-label-primary-foreground/.test(color.value),
    color === undefined ? 'no color' : color.value,
  )
}

// A LITERAL light background with no paired ink is the same bug from the other
// side: the dark theme inherits a near-white label onto it. A `var()` whose
// fallback happens to be white is fine — the token resolves and follows the
// theme; an undefined token is caught by the allowlist check above instead.
const lightBackgrounds = rules.flatMap((rule) => {
  const background = rule.decls.find((decl) => decl.prop === 'background' || decl.prop === 'background-color')
  if (background === undefined) return []
  const value = background.value
  if (value.includes('var(')) return []
  if (!/^(#f[0-9a-f]{2}(f[0-9a-f]{2}){0,2}|#fff(fff)?|white|rgba?\([^)]*\))$/i.test(value.trim())) return []
  const color = rule.decls.find((decl) => decl.prop === 'color')
  const followsTheme = color !== undefined && /var\(\s*--dsw-alias-/.test(color.value)
  return followsTheme ? [] : [rule.selector + ' { background: ' + value + ' }']
})
check(
  'slabs: a light surface always carries a theme-driven ink',
  lightBackgrounds.length === 0,
  lightBackgrounds.join(' | '),
)

/* ------------------------------------------------------------------ *
 * 1.7.2 — warning words cleared 4.5:1 in BOTH themes
 *
 * Measured before the fix on the 0.3.0-rc.3 theme package:
 *   --dsw-alias-state-warn-label = --dsw-static-amber-600 = #dd8629
 *   on the white card (#fff) 2.79:1; on the light layer (#f9fafb) 2.67:1.
 * `.im-warn` (12px body copy) had the same problem and still used warn-label
 * even though 1.7.1's changelog said it had moved to label-primary.
 *
 * The fix mixes warn-label with the theme's own primary ink (which flips
 * with the theme) and uses primary ink for `.im-warn`. These assertions pin
 * both the shape of that fix and the resulting contrast, computed from the
 * installed theme package's real values — not from numbers copied into a
 * comment. If no theme package is installed the numeric half is skipped,
 * exactly like the allowlist cross-check above.
 * ------------------------------------------------------------------ */
const warnInkRules = rules.filter((rule) =>
  rule.decls.some((decl) => decl.prop === 'color' && decl.value.includes('--dsw-alias-state-warn-label')),
)
check(
  'warn ink: at least three warning-tag rules carry an ink colour',
  warnInkRules.length >= 3,
  'found ' + warnInkRules.length,
)
for (const rule of warnInkRules) {
  const color = rule.decls.find((decl) => decl.prop === 'color')
  const mixedWithInk = color !== undefined
    && /^color-mix\(\s*in srgb,/.test(color.value)
    && color.value.includes('--dsw-alias-state-warn-label')
    && color.value.includes('--dsw-alias-label-primary')
  check(
    'warn ink: ' + rule.selector + ' mixes warn-label with label-primary instead of using it raw',
    mixedWithInk,
    color === undefined ? 'no color' : color.value,
  )
}
const warnRule = rules.find((rule) => rule.selector === '.im-warn')
check(
  'warn ink: .im-warn uses the primary ink token',
  warnRule !== undefined
    && warnRule.decls.some((decl) => decl.prop === 'color' && /^var\(\s*--dsw-alias-label-primary/.test(decl.value)),
  warnRule === undefined ? 'rule not found' : JSON.stringify(warnRule.decls.filter((decl) => decl.prop === 'color')),
)

if (themePath === undefined) {
  console.log('SKIP  no installed dsh-client-ui-theme to compute warning-ink contrast against')
} else {
  const themeText = readFileSync(themePath, 'utf8')
  /** Parse `--x: value;` pairs out of one declaration block. */
  const parseVars = (body) => {
    const map = new Map()
    for (const part of body.split(';')) {
      const cut = part.indexOf(':')
      if (cut < 0) continue
      map.set(part.slice(0, cut).trim(), part.slice(cut + 1).trim())
    }
    return map
  }
  /** Static palette values are literals; collect them once from the whole sheet. */
  const statics = new Map()
  for (const match of themeText.matchAll(/(--dsw-static-[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,8})\b/g)) {
    if (!statics.has(match[1])) statics.set(match[1], match[2])
  }
  const bodyBlocks = new Map()
  // The closing brace is a lookahead, not part of the match: consecutive
  // blocks (`body{…}body[data-ds-dark-theme]{…}`) must both be reachable.
  for (const match of themeText.matchAll(/(?:^|[}\s])(body(?:\[data-ds-dark-theme\])?)\s*\{([^}]*)(?=\})/g)) {
    const vars = parseVars(match[2])
    if (vars.has('--dsw-alias-state-warn-label')) bodyBlocks.set(match[1], vars)
  }
  const resolveColor = (vars, name, depth = 0) => {
    if (depth > 8) return undefined
    const raw = vars.get(name) ?? statics.get(name)
    if (typeof raw !== 'string') return undefined
    const ref = raw.match(/^var\(\s*(--[a-z0-9-]+)\s*\)$/)
    if (ref !== null) return resolveColor(vars, ref[1], depth + 1)
    return /^#[0-9a-fA-F]{3,8}$/.test(raw) ? raw : undefined
  }
  const rgb = (hex) => {
    let h = hex.replace('#', '')
    if (h.length === 3) h = h.split('').map((ch) => ch + ch).join('')
    return [0, 2, 4].map((index) => parseInt(h.slice(index, index + 2), 16))
  }
  const luminance = (c) => {
    const lin = c.map((value) => {
      const s = value / 255
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
    })
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
  }
  const contrast = (a, b) => {
    const la = luminance(a)
    const lb = luminance(b)
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
  }
  const mixed = (a, b, p) => a.map((value, index) => Math.round(value * p + b[index] * (1 - p)))
  const pctMatch = warnInkRules.length === 0
    ? null
    : (warnInkRules[0].decls.find((decl) => decl.prop === 'color')?.value ?? '').match(/var\([^)]*\)\s*([0-9.]+)%/)
  const mixPercent = pctMatch === null || pctMatch === undefined ? NaN : Number(pctMatch[1])
  check(
    'warn ink: the mix ratio is declared explicitly in the stylesheet',
    Number.isFinite(mixPercent) && mixPercent > 0 && mixPercent <= 100,
    String(mixPercent),
  )
  if (Number.isFinite(mixPercent)) {
    const themes = [
      ['light', 'body', '#ffffff'],
      ['dark', 'body[data-ds-dark-theme]', '#232324'],
    ]
    for (const [label, selector, cardBg] of themes) {
      const vars = bodyBlocks.get(selector)
      const warn = vars === undefined ? undefined : resolveColor(vars, '--dsw-alias-state-warn-label')
      const ink = vars === undefined ? undefined : resolveColor(vars, '--dsw-alias-label-primary')
      const layer = vars === undefined ? undefined : resolveColor(vars, '--dsw-alias-bg-layer-1')
      check(
        'warn ink:' + label + ' theme resolves warn-label, label-primary and bg-layer-1',
        warn !== undefined && ink !== undefined && layer !== undefined,
        JSON.stringify({ warn, ink, layer }),
      )
      if (warn === undefined || ink === undefined || layer === undefined) continue
      const mixedInk = mixed(rgb(warn), rgb(ink), mixPercent / 100)
      const ratio = contrast(mixedInk, rgb(layer))
      console.log('INFO  warn ink ' + label + ': ' + warn + ' @ ' + mixPercent + '% + ' + ink + ' -> rgb(' + mixedInk.join(',') + ') on ' + layer + ' = ' + ratio.toFixed(2) + ':1')
      check(
        'warn ink: ' + label + ' theme mixed warning ink clears WCAG AA 4.5:1 on the card',
        ratio >= 4.5,
        ratio.toFixed(2) + ':1',
      )
      const cardRatio = contrast(mixedInk, rgb(cardBg))
      console.log('INFO  warn ink ' + label + ' on measured card ' + cardBg + ' = ' + cardRatio.toFixed(2) + ':1')
      check(
        'warn ink: ' + label + ' theme mixed warning ink clears 4.5:1 on the measured card background',
        cardRatio >= 4.5,
        cardRatio.toFixed(2) + ':1',
      )
      const bodyInk = contrast(rgb(ink), rgb(layer))
      console.log('INFO  .im-warn ' + label + ': label-primary on ' + layer + ' = ' + bodyInk.toFixed(2) + ':1')
      check(
        'warn ink: ' + label + ' theme .im-warn primary ink clears 4.5:1 on the card',
        bodyInk >= 4.5,
        bodyInk.toFixed(2) + ':1',
      )
    }
  }

  /* 1.7.3 — error words clear 4.5:1 in both themes too. The light theme's
     --dsw-alias-state-error-primary is #ec1313: 4.4976:1 on the white card,
     a hair under AA. Mixing it 80/20 with the theme's primary ink fixes it. */
  const errorInkRules = rules.filter((rule) =>
    rule.decls.some((decl) => decl.prop === 'color' && decl.value.includes('--dsw-alias-state-error-primary')),
  )
  check(
    'error ink: the error-text rules were found',
    errorInkRules.length >= 4,
    'found ' + errorInkRules.length,
  )
  for (const rule of errorInkRules) {
    const color = rule.decls.find((decl) => decl.prop === 'color')
    const mixedWithInk = color !== undefined
      && /^color-mix\(\s*in srgb,/.test(color.value)
      && color.value.includes('--dsw-alias-state-error-primary')
      && color.value.includes('--dsw-alias-label-primary')
    check(
      'error ink: ' + rule.selector + ' mixes error-primary with label-primary instead of using it raw',
      mixedWithInk,
      color === undefined ? 'no color' : color.value,
    )
  }
  const errorPctMatch = errorInkRules.length === 0
    ? null
    : (errorInkRules[0].decls.find((decl) => decl.prop === 'color')?.value ?? '').match(/var\([^)]*\)\s*([0-9.]+)%/)
  const errorPct = errorPctMatch === null || errorPctMatch === undefined ? NaN : Number(errorPctMatch[1])
  check(
    'error ink: the mix ratio is declared explicitly in the stylesheet',
    Number.isFinite(errorPct) && errorPct > 0 && errorPct <= 100,
    String(errorPct),
  )
  if (Number.isFinite(errorPct)) {
    const themes = [
      ['light', 'body', '#ffffff'],
      ['dark', 'body[data-ds-dark-theme]', '#232324'],
    ]
    for (const [label, selector, cardBg] of themes) {
      const vars = bodyBlocks.get(selector)
      const error = vars === undefined ? undefined : resolveColor(vars, '--dsw-alias-state-error-primary')
      const ink = vars === undefined ? undefined : resolveColor(vars, '--dsw-alias-label-primary')
      const layer = vars === undefined ? undefined : resolveColor(vars, '--dsw-alias-bg-layer-1')
      check(
        'error ink:' + label + ' theme resolves error-primary, label-primary and bg-layer-1',
        error !== undefined && ink !== undefined && layer !== undefined,
        JSON.stringify({ error, ink, layer }),
      )
      if (error === undefined || ink === undefined || layer === undefined) continue
      const mixedInk = mixed(rgb(error), rgb(ink), errorPct / 100)
      const ratio = contrast(mixedInk, rgb(layer))
      console.log('INFO  error ink ' + label + ': ' + error + ' @ ' + errorPct + '% + ' + ink + ' -> rgb(' + mixedInk.join(',') + ') on ' + layer + ' = ' + ratio.toFixed(2) + ':1')
      check(
        'error ink: ' + label + ' theme mixed error ink clears WCAG AA 4.5:1 on the card',
        ratio >= 4.5,
        ratio.toFixed(2) + ':1',
      )
      const cardRatio = contrast(mixedInk, rgb(cardBg))
      console.log('INFO  error ink ' + label + ' on measured card ' + cardBg + ' = ' + cardRatio.toFixed(2) + ':1')
      check(
        'error ink: ' + label + ' theme mixed error ink clears 4.5:1 on the measured card background',
        cardRatio >= 4.5,
        cardRatio.toFixed(2) + ':1',
      )
    }
  }
}

/* ------------------------------------------------------------------ *
 * 1.7.2 — narrow settings dialog: the master row must stack
 *
 * At 390x844 the right half of the master row was squeezed to ~50px:
 * "暂停注入…" rendered one character per line and "总开关" wrapped. The
 * stylesheet below 560px only fixed .im-grid2 and the batch-tag field.
 * These checks pin the responsive rules AND the JSX hook that lets them
 * target this one row (a rule on `.im-row` alone would restyle every row).
 * ------------------------------------------------------------------ */
const narrowStart = css.indexOf('@media (max-width:560px)')
const narrowBlock = narrowStart < 0 ? '' : css.slice(narrowStart, css.indexOf('\n}', narrowStart))
check('narrow: the 560px media block exists', narrowBlock !== '')
check(
  'narrow: the master row is the one that wraps inside the 560px media block',
  /\.im-master-row\s*\{[^}]*flex-wrap\s*:\s*wrap/.test(narrowBlock),
  narrowBlock.slice(0, 300),
)
check(
  'narrow: the master column takes the full row and left-aligns its controls',
  /\.im-master-row\s+\.im-master-col\s*\{[^}]*flex\s*:\s*1\s+1\s+100%[^}]*align-items\s*:\s*flex-start/.test(narrowBlock),
  narrowBlock.slice(0, 300),
)
check(
  'narrow: pause controls left-align when stacked',
  /\.im-master-row\s+\.im-pause-row[\s\S]*?justify-content\s*:\s*flex-start/.test(narrowBlock),
  narrowBlock.slice(0, 400),
)
const btnRule = rules.find((rule) => rule.selector === '.im-btn')
check(
  'narrow: buttons never break a label into one character per line',
  btnRule !== undefined && btnRule.decls.some((decl) => decl.prop === 'white-space' && decl.value === 'nowrap'),
  JSON.stringify(btnRule === undefined ? null : btnRule.decls),
)
const switchRule = rules.find((rule) => rule.selector === '.im-switch')
check(
  'narrow: the master switch label stays on one line',
  switchRule !== undefined && switchRule.decls.some((decl) => decl.prop === 'white-space' && decl.value === 'nowrap'),
  JSON.stringify(switchRule === undefined ? null : switchRule.decls),
)
check(
  'narrow: the master row JSX actually carries the im-master-row hook',
  source.includes("className: 'im-row im-master-row'"),
)

/* ------------------------------------------------------------------ *
 * 1.7.3 — filter row: the labelled selects must not squeeze their labels
 *
 * `.im-select { width:100% }` is right for the form fields but wrong inside
 * the `.im-fselect` flex label: with one or more entries in the list, the
 * 生效方式 / 状态 / 排序 labels collapsed to 38px-high two-line stacks at
 * 1440px (measured in DSH 0.3.0-rc.4 web) and looked vertical at 390px.
 * The label must stay one line and take its natural width; the wrapping
 * container `.im-filter-selects` moves whole labels to the next row.
 * ------------------------------------------------------------------ */
const fselectRule = rules.find((rule) => rule.selector === '.im-fselect')
check(
  'filter row: the label never wraps and never shrinks below its content',
  fselectRule !== undefined
    && fselectRule.decls.some((decl) => decl.prop === 'white-space' && decl.value === 'nowrap')
    && fselectRule.decls.some((decl) => decl.prop === 'flex' && /^0\s+0\s+auto$/.test(decl.value)),
  JSON.stringify(fselectRule === undefined ? null : fselectRule.decls),
)
const fselectSelectRule = rules.find((rule) => rule.selector === '.im-fselect .im-select-sm')
check(
  'filter row: the select inside the flex label keeps its natural width',
  fselectSelectRule !== undefined
    && fselectSelectRule.decls.some((decl) => decl.prop === 'width' && decl.value === 'auto')
    && fselectSelectRule.decls.some((decl) => decl.prop === 'flex' && /^0\s+0\s+auto$/.test(decl.value)),
  JSON.stringify(fselectSelectRule === undefined ? null : fselectSelectRule.decls),
)
check(
  'filter row: the wrapping container still exists for narrow layouts',
  rules.some((rule) => rule.selector === '.im-filter-selects'
    && rule.decls.some((decl) => decl.prop === 'flex-wrap' && decl.value === 'wrap')),
)

if (failures > 0) {
  console.log('\n' + failures + ' CHECK(S) FAILED')
  process.exit(1)
}
console.log('\nALL PASS')
