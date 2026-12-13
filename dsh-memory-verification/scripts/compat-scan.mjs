/**
 * Offline compatibility scan for one DSH profile.
 *
 * Reads the profile's `dsh.profile.bundles`, resolves each package's manifest
 * from the profile's node_modules, and re-implements the host gate
 * (`dsh-app-boot`'s `unmetRequirements`): top-level `engines.dsh` when present,
 * otherwise every `@deepseek-ai/*` peerDependency, each compared against the
 * RUNTIME version with `{ includePrerelease: true }`.
 *
 * Output is one line per incompatible bundle plus a summary, so a fix list can
 * be produced without asking the running host.
 *
 *   node compat-scan.mjs [profileDir] [runtimeVersion]
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { createRequire } from 'node:module'

const DSH_HOME = typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.trim() !== ''
  ? resolve(process.env.DSH_HOME.trim())
  : join(homedir(), '.dsh')
const profileDir = process.argv[2] ?? join(DSH_HOME, 'profiles', 'desktop')
const runtime = process.argv[3] ?? '0.3.0-rc.1'

const profileRequire = createRequire(join(profileDir, 'package.json'))
const semver = profileRequire('semver')

const manifestPath = join(profileDir, 'package.json')
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
const bundles = manifest.dsh?.profile?.bundles ?? []
const dependencies = manifest.dependencies ?? {}

/** Resolve a package directory: node_modules first, then a local `link:`/`file:` target. */
function packageDir(name) {
  const direct = join(profileDir, 'node_modules', name)
  if (existsSync(join(direct, 'package.json'))) return direct
  const spec = dependencies[name]
  if (typeof spec === 'string' && (spec.startsWith('link:') || spec.startsWith('file:'))) {
    const target = spec.slice(spec.indexOf(':') + 1)
    const absolute = /^[A-Za-z]:/.test(target) || target.startsWith('/') ? target : join(profileDir, target)
    if (existsSync(join(absolute, 'package.json'))) return absolute
  }
  return null
}

const rows = []
let scanned = 0
let missing = 0

for (const bundle of bundles) {
  const dir = packageDir(bundle)
  if (dir === null) {
    missing += 1
    rows.push({ bundle, state: 'unresolved' })
    continue
  }
  let pkg
  try {
    pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  } catch (err) {
    rows.push({ bundle, state: 'unreadable', detail: String(err.message ?? err) })
    continue
  }
  scanned += 1
  const engines = pkg.engines?.dsh ?? pkg.dsh?.engines?.dsh
  const peers = Object.entries(pkg.peerDependencies ?? {})
    .filter(([name]) => name === '@deepseek-ai/dsh' || name.startsWith('@deepseek-ai/dsh-'))
  const requirements = []
  if (typeof engines === 'string' && engines !== '') {
    requirements.push({ field: 'engines.dsh', range: engines, ok: satisfied(runtime, engines) })
  } else {
    for (const [name, range] of peers) {
      requirements.push({ field: name, range, ok: satisfied(runtime, range) })
    }
  }
  const failing = requirements.filter((entry) => entry.ok !== true)
  rows.push({
    bundle,
    state: failing.length === 0 ? 'ok' : 'incompatible',
    version: pkg.version,
    dir,
    local: dir !== join(profileDir, 'node_modules', bundle),
    failing,
  })
}

function satisfied(version, range) {
  try {
    return semver.satisfies(version, range, { includePrerelease: true }) === true
  } catch {
    return false
  }
}

const bad = rows.filter((row) => row.state === 'incompatible')
console.log('profile: ' + profileDir)
console.log('runtime: ' + runtime)
console.log('bundles: ' + bundles.length + ', scanned: ' + scanned + ', unresolved: ' + missing)
console.log('')
for (const row of bad) {
  console.log('[INCOMPATIBLE] ' + row.bundle + '@' + (row.version ?? '?') + (row.local === true ? '  (local source: ' + row.dir + ')' : '  (installed copy)'))
  for (const entry of row.failing) {
    console.log('    ' + entry.field + ' = ' + entry.range)
  }
}
const other = rows.filter((row) => row.state === 'unresolved' || row.state === 'unreadable')
for (const row of other) console.log('[' + row.state.toUpperCase() + '] ' + row.bundle + (row.detail === undefined ? '' : ' — ' + row.detail))
console.log('')
console.log('incompatible: ' + bad.length + ' / ' + bundles.length)
if (process.argv[4] === '--json') {
  console.log(JSON.stringify(rows, null, 2))
}
void readdirSync
