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

if (failures > 0) {
  console.log('\n' + failures + ' CHECK(S) FAILED')
  process.exit(1)
}
console.log('\nALL PASS')
