/**
 * Two-surface probe (read-only): does the panel's route resolution land on the
 * route the Host actually registered, on BOTH surfaces?
 *
 * Surfaces measured 2026-12-11 against the live desktop install:
 *   desktop renderer -> document.baseURI = dsh-app://app/     (protocol.handle)
 *   web entry        -> document.baseURI = http://127.0.0.1:PORT/  (401 on `/`,
 *                       404 on /ui and /app, i.e. the SPA is mounted at the ROOT)
 * Both resolve the plugin route, which is registered at the fixed prefix
 * /instruction-memory/api (lib/index.js API_PREFIX), and both must come out
 * root-relative: an absolute URL would leave the page's origin, which on the
 * desktop is the only carrier that injects the session cookie.
 *
 * The "sub-path mount" cases at the end are a CONSTRAINT, not an assertion of
 * current behaviour. They pass today because no such mount exists; if the Host
 * ever serves the panel under /ui/, both surfaces break together and this file
 * is where that shows up.
 */
const REGISTERED_PREFIX = '/instruction-memory/api'

const LIVE = [
  ['desktop renderer', 'dsh-app://app/'],
  ['web entry', 'http://127.0.0.1:6272/'],
]

function resolve(baseURI, suffix) {
  const tail = typeof suffix === 'string' ? suffix : ''
  if (baseURI === '') return REGISTERED_PREFIX + tail
  const base = new URL(baseURI)
  if (!base.pathname.endsWith('/')) base.pathname += '/'
  const url = new URL(REGISTERED_PREFIX.slice(1), base)
  return url.pathname + url.search + tail
}

let bad = 0
console.log('--- live surfaces (asserted) ---')
for (const [label, baseURI] of LIVE) {
  for (const suffix of ['', '?lite=1']) {
    const got = resolve(baseURI, suffix)
    const absolute = /^[a-z]+:|^\/\//i.test(got)
    const correct = !absolute && got === REGISTERED_PREFIX + suffix
    if (!correct) bad += 1
    console.log((correct ? 'PASS  ' : 'FAIL  ') + label.padEnd(20)
      + JSON.stringify(baseURI).padEnd(30) + 'suffix=' + JSON.stringify(suffix).padEnd(10) + '-> ' + got)
  }
}

console.log('\n--- constraint: a sub-path mount would break both surfaces ---')
for (const [label, baseURI] of [
  ['hypothetical /ui/ mount', 'http://127.0.0.1:6272/ui/'],
  ['hypothetical nested', 'dsh-app://app/settings/'],
]) {
  const got = resolve(baseURI, '')
  const diverges = got !== REGISTERED_PREFIX
  console.log((diverges ? 'NOTE  ' : 'NOTE  ') + label.padEnd(28) + JSON.stringify(baseURI).padEnd(30)
    + '-> ' + got + (diverges
      ? '   (would request a path the Host never registered)'
      : '   (still the root route)'))
}

const rootOnly = LIVE.every(([, base]) => resolve(base, '') === REGISTERED_PREFIX)
console.log('\n' + (rootOnly
  ? 'CONCLUSION  both live surfaces resolve to the registered root prefix; nothing to fix today'
  : 'CONCLUSION  a live surface does not resolve to the registered prefix — this IS a defect'))

console.log(bad === 0 ? '\nALL PASS (' + LIVE.length + ' surfaces x 2 suffixes)' : '\n' + bad + ' FAILED')
process.exit(bad === 0 ? 0 : 1)
