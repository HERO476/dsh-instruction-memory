/**
 * Host-range contract test: pin the declared DSH compatibility range.
 *   node host-range-test.mjs
 *
 * Why this exists (the bug it prevents):
 *
 * `dsh.engines.dsh` used to end with a single `>=0.1.5-alpha.1`. That LOOKS
 * unbounded, but npm's prerelease gate is evaluated per `||` set: a version
 * carrying a prerelease tag satisfies a set only when some comparator in that
 * set shares its [major, minor, patch] tuple AND carries a prerelease of its
 * own. The gate runs before the comparisons, so
 * `>=0.1.5-alpha.1` + `0.1.6-alpha.2` failed on `0.1.5 !== 0.1.6` alone —
 * the host actually installed on this machine was judged incompatible by
 * standard semver while passing under `includePrerelease: true` (which is
 * what dshmarket's discovery path happens to pass). A silent, environment-
 * dependent false negative.
 *
 * The fix enumerates each prerelease tuple explicitly, so both evaluation
 * modes agree. This test freezes that: it reads the range from package.json
 * (never a copy — a hand-kept duplicate is how the two drifted) and asserts
 * the full version matrix under BOTH modes.
 *
 * It happened AGAIN, one minor later: DSH shipped 0.1.7-rc.2 against a range
 * whose last prerelease tuple was 0.1.6. Same silent false negative, same
 * masking by includePrerelease. Two lessons are baked into this file now —
 * (1) the matrix enumerates every line the range claims, and (2) a LIVE guard
 * reads whatever host is actually installed and asserts it, so the next
 * uncovered prerelease line fails here rather than shipping.
 *
 * Runs on the semver instance the profile ships, falling back to node's own
 * resolution, so it needs no dependency of its own.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

let failures = 0
const check = (label, ok, detail) => {
  if (!ok) failures += 1
  console.log((ok ? 'PASS  ' : 'FAIL  ') + label + (ok || detail === undefined ? '' : '  -> ' + detail))
}

/* ---------------- read the range from the single source of truth ---------------- */

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
const declared = pkg.dsh?.engines?.dsh
const compatibility = pkg.dsh?.compatibility?.dsh

// The range is live in two places, and the host enforces exactly one of them.
// `dsh-app-boot` decides inside `unmetRequirements(manifest, runtimeVersion)`:
//
//     if (Object.hasOwn(engines, "dsh")) return satisfies(runtimeVersion, engines.dsh) ? {} : {...}
//     if (!Object.hasOwn(fields, "peerDependencies")) return {}
//     for (const [name, range] of Object.entries(fields.peerDependencies))
//       if (name === "@deepseek-ai/dsh" || name.startsWith("@deepseek-ai/dsh-")) ...
//
// Both calls pass `{ includePrerelease: true }`. Note WHAT is read: the
// manifest's TOP-LEVEL `engines.dsh`, not this package's nested
// `dsh.engines.dsh` — no host code reads the nested one, and this package has
// no top-level `engines.dsh` (its top-level `engines` only carries `node`), so
// in practice `peerDependencies` is the enforced gate. That is why the peer
// entry must never disagree with the nested copy the market shows on the card,
// and why 1.6.1 deleted the third copy (`dsh.compatibility.dsh`) rather than
// pretend all three were load-bearing.
//
// Peer names are compared against the RUNTIME version, not the named package's
// own version, so the name only has to be the service this plugin hard-depends
// on. Three hand-kept copies of one long `||` string is exactly how the two
// shipped false negatives began, so all three are pinned to one generated value.
const PEER_NAME = '@deepseek-ai/dsh-system-prompt'
const peerNames = Object.keys(pkg.peerDependencies ?? {})
const peer = pkg.peerDependencies?.[PEER_NAME]

check('package.json declares dsh.engines.dsh', typeof declared === 'string' && declared !== '')
// 1.6.1 removed the third copy. `dsh.compatibility.dsh` had no consumer at all:
// dsh-app-boot decides from `engines.dsh`, else `peerDependencies` (see
// unmetRequirements below), and dshmarket was grepped for the field with zero
// hits. A declaration nothing reads is worse than no declaration — it let us
// believe a range had been widened when only the dead copy had changed.
check('package.json no longer ships dsh.compatibility.dsh', compatibility === undefined,
  'found a third copy: it has no reader, so an edit there changes nothing')
check('package.json declares the ENFORCED peerDependencies entry', typeof peer === 'string' && peer !== '',
  'without it the host skips its compatibility gate entirely')
check('peerDependencies names exactly ' + PEER_NAME, peerNames.length === 1 && peerNames[0] === PEER_NAME,
  JSON.stringify(peerNames))
check('the two live declarations are identical', declared === peer,
  JSON.stringify({ engines: declared, peer }))

/* ---------------- the range's single source of truth ---------------- */

// Enumerating one `||` segment per prerelease tuple IS the fix for the two
// shipped false negatives — but it is also a maintenance trap: 1.0.8 stopped
// enumerating at 0.1.6, so DSH's 0.1.7-rc.2 was silently judged incompatible.
// Hand-editing a long `||` string is how that happens.
//
// So the segments are declared here as data, and the string in package.json is
// GENERATED from them. Adding a DSH minor means adding one line to this list;
// the drift check below then prints the exact string to paste.
const COVERED_LINES = [
  // Each line covers [floor, below); RANGE_TAIL is the unbounded tail.
  { floor: '0.1.3-alpha.2', below: '0.1.4' },
  { floor: '0.1.4-0', below: '0.1.5-0' },
  // 1.6.1: this read `0.1.5-alpha.1`, which left `0.1.5-alpha.0` (and
  // `0.1.5-0`) outside every line while the rest of the 0.1.5 prereleases were
  // inside — a hole in the floor of an otherwise contiguous line. `-0` is the
  // lowest possible prerelease, so it catches every 0.1.5 prerelease that
  // exists or ever will.
  { floor: '0.1.5-0', below: '0.1.6-0' },
  { floor: '0.1.6-alpha.0', below: '0.1.7-0' },
  { floor: '0.1.7-alpha.0', below: '0.2.0-0' },
  // 0.2.0 prereleases are reached by the tail's own tuple; the 0.2.1
  // prereleases need their own tuple (npm's gate matches [maj,min,patch]
  // exactly), which is why 0.2.1-alpha.1 needed this line in 1.0.16.
  { floor: '0.2.1-alpha.0', below: '0.3.0-0' },
  // 0.2.2 (the alpha channel; npm dist-tag `alpha` pointed at 0.2.2-alpha.2
  // on 2026-10-29). semver only matches a prerelease when a comparator carries
  // the SAME tuple, so the 0.2.0 tail tuple cannot reach 0.2.2-alpha.N — it
  // needs this line. Live booted 2026-10-29 against 0.2.2-alpha.2: route 200,
  // section registered, settings page rendered; 21/21 HTTP assertions after
  // fixing the verification script's two path assertions (false negatives).
  { floor: '0.2.2-alpha.0', below: '0.3.0-0' },
  // 0.3.0 (the 0.3.0-rc.1 desktop release, 2026-12-12). The tail above stops
  // at `<0.3.0-0`, so this tuple needs its own line — and `-0` is the floor so
  // every 0.3.0 prerelease (`alpha.N`, `rc.N`) rides it. Verified live on
  // 0.3.0-rc.1: the plugin had been judged incompatible and never mounted
  // (no loader entry, `/instruction-memory/api` 404, no settings section), so
  // widening this line is what makes the panel and the injection exist at all.
  { floor: '0.3.0-0', below: '0.4.0-0' },
  // 0.4.0 (npm dist-tag `alpha` pointed at 0.4.0-alpha.1 on 2026-12-23). Same
  // tuple rule as every line above: `-0` is the floor so alpha.N / rc.N / the
  // released form all ride it. Verified live on 0.4.0-alpha.1 (2026-12-24):
  // before this line the loader printed `skipping profile bundle
  // "dsh-instruction-memory": ... incompatible with dsh 0.4.0-alpha.1` and the
  // plugin never mounted; with it the settings section renders and the route
  // answers 23/23 live assertions.
  { floor: '0.4.0-0', below: '0.5.0-0' },
]
// The tail used to be `>=0.2.0-0` with no upper bound, which asserted
// compatibility with EVERY future host (9.9.9 satisfied it). It is now a
// bounded window that ends before 0.3.0: `0.4.0-0` still admitted the
// unreleased 0.3.0, so the "a new minor needs a deliberate line" promise was
// not actually enforced. 0.2.0 prereleases still ride this tail tuple.
const RANGE_TAIL = '>=0.2.0-0 <0.3.0-0'

const generateRange = (lines, tail) =>
  [...lines.map((line) => '>=' + line.floor + ' <' + line.below), tail].join(' || ')

const generated = generateRange(COVERED_LINES, RANGE_TAIL)

// Both live copies are checked against the generated value, so a hand-edit of
// either one — including the peer that the host actually enforces — fails here
// instead of shipping.
const drift = [
  ['dsh.engines.dsh', declared],
  ['peerDependencies', peer],
].filter(([, value]) => value !== generated)

check('all three package.json ranges equal the range generated from COVERED_LINES',
  drift.length === 0,
  drift.length === 0
    ? ''
    : 'the list generates:  ' + generated + '   but these differ:  '
      + drift.map(([name, value]) => name + ' = ' + value).join(' ; '))

/**
 * The exact edit that would cover a host version this range does not admit.
 *
 * A range edit is unavoidable: npm's prerelease gate matches the
 * [major, minor, patch] tuple exactly, so no range can reach `0.1.8-rc.1` while
 * also reaching `0.1.8`. What this removes is the guesswork — it names the line
 * to append and the bound to move, and the LIVE GUARD below proves the
 * suggestion actually admits the version before printing it.
 */
function remedyFor(version) {
  const parsed = /^(\d+)\.(\d+)\.(\d+)/.exec(version)
  if (parsed === null) return null
  const major = Number(parsed[1])
  const minor = Number(parsed[2])
  const patch = Number(parsed[3])
  const tuple = major + '.' + minor + '.' + patch
  const previousBelow = tuple + '-0'
  const appended = { floor: tuple + '-alpha.0', below: major + '.' + (minor + 1) + '.0-0' }
  // Insert the new tuple at its sorted position instead of always appending:
  // remedying an older tuple (e.g. 0.1.8 while 0.2.1 is already enumerated)
  // must keep the later, already-shipping lines in the generated range. The
  // direct predecessor's upper bound moves down to the new tuple; lines after
  // the insertion point are untouched.
  const index = COVERED_LINES.findIndex((line) => semver.gt(line.floor, appended.floor))
  const at = index === -1 ? COVERED_LINES.length : index
  const applied = COVERED_LINES.slice()
  if (at > 0) applied[at - 1] = { ...applied[at - 1], below: previousBelow }
  applied.splice(at, 0, appended)
  return {
    hint: 'insert { floor: \'' + appended.floor + '\', below: \'' + appended.below + '\' } into COVERED_LINES '
      + 'at its sorted position and set the preceding line\'s below to \'' + previousBelow + '\'',
    applied,
  }
}

/* ---------------- load a semver ---------------- */

// Same resolution as install.mjs and the plugin itself: explicit $DSH_HOME,
// else ~/.dsh.
const DSH_HOME = typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.trim() !== ''
  ? resolve(process.env.DSH_HOME.trim())
  : join(homedir(), '.dsh')

/**
 * Every visible profile's node_modules, plus the shared one under
 * `profiles/node_modules`.
 *
 * Both probes below used to hardcode the `web` profile. On a machine whose DSH
 * runs another profile (this one runs `superagent`) that pointed at a tree the
 * host never loads: the semver lookup quietly fell back to the global copy, and
 * the host lookup missed the running host entirely — which turned a real
 * mismatch into `SKIP`, the most misleading outcome this suite can print.
 */
function profileNodeModulesRoots() {
  const profilesDir = join(DSH_HOME, 'profiles')
  const roots = []
  try {
    const entries = readdirSync(profilesDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
    for (const name of entries) roots.push(join(profilesDir, name, 'node_modules'))
  } catch {
    // No profiles directory: the shared and global roots below still apply.
  }
  roots.push(join(profilesDir, 'node_modules'))
  return roots
}

// Prefer the profile's own semver (the one every DSH host actually evaluates
// with); fall back to whatever node resolves so the suite still runs on a
// machine with no DSH profile.
function loadSemver() {
  for (const root of profileNodeModulesRoots()) {
    try {
      return createRequire(join(root, 'noop.js'))('semver')
    } catch {
      // try the next root
    }
  }
  try {
    return createRequire(import.meta.url)('semver')
  } catch {
    return null
  }
}

const semver = loadSemver()
if (semver === null) {
  // A missing semver is only benign when there is no DSH to judge (bare
  // checkout, CI). If a host IS installed, skipping is precisely the false
  // green this file exists to prevent: the version gate would go unexercised
  // while printing "ALL PASS". Name the tree that needs semver and fail.
  const detected = hostPackageCandidates().find((path) => existsSync(path))
  if (detected !== undefined) {
    console.log('FAIL  no semver implementation available, but a DSH install was found at')
    console.log('      ' + detected)
    console.log('      add semver where that tree can resolve it, or set DSH_HOME to the profile')
    console.log('\n1 FAILED')
    process.exit(1)
  }
  console.log('SKIP  no semver implementation available on this machine')
  console.log('\nALL PASS (skipped)')
  process.exit(0)
}
console.log('#       semver ' + semver.SEMVER_SPEC_VERSION + ' semantics\n')

/* ---------------- the enumerated lines must be live and ordered ---------------- */

// Every declared line must actually be reachable, and the lines must ascend.
// This is the meaningful form of "no gaps": a line no version can satisfy is
// dead weight, and a line whose floor sits below the previous line's floor
// means the enumeration drifted out of order (how 1.0.8 missed 0.1.7).
{
  const unreachable = COVERED_LINES
    .filter((line) => semver.satisfies(line.floor, generated) !== true)
    .map((line) => line.floor)
  check('every enumerated line is reachable from the generated range',
    unreachable.length === 0, unreachable.join(', '))

  const outOfOrder = []
  for (let i = 1; i < COVERED_LINES.length; i += 1) {
    if (semver.gt(COVERED_LINES[i].floor, COVERED_LINES[i - 1].floor) !== true) {
      outOfOrder.push(COVERED_LINES[i].floor + ' after ' + COVERED_LINES[i - 1].floor)
    }
  }
  check('the enumerated lines ascend strictly', outOfOrder.length === 0, outOfOrder.join('; '))
}

/* ---------------- locate the DSH actually installed here ---------------- */

// Where an installed host package may live: every visible profile's tree first
// (a profile can pin an older host than the machine ships), then the global
// installs that `npm -g` and editor-bundled runtimes produce.
function hostPackageCandidates() {
  const candidates = profileNodeModulesRoots().map((root) =>
    join(root, '@deepseek-ai', 'dsh', 'package.json'))
  candidates.push(
    join('/usr', 'lib', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'),
    join('/usr', 'local', 'lib', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'),
    // Windows: the TRAE-packaged runtime. Kept as a literal rather than a scan
    // so a failing lookup costs one stat, not a directory walk.
    join(homedir(), 'AppData', 'Roaming', 'TRAE SOLO CN', 'ModularData', 'ai-agent',
      'vm', 'tools', 'node', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'),
  )
  return candidates
}

// The profile's own dependency tree is the authoritative "what is running"
// answer when a profile exists; a global install (npm -g, the editor-bundled
// runtime) is the other way DSH reaches a machine.
//
// Returns null (→ SKIP, not FAIL) when none is present: this suite has to stay
// runnable on a bare checkout and in CI, where no DSH is installed.
/**
 * Where a DESKTOP install records the host version it actually runs.
 *
 * The desktop distribution does not ship the host as a resolvable package: the
 * whole `@deepseek-ai/dsh` tree lives inside `app.asar`, so not one path in
 * hostPackageCandidates() can point at the host that is really serving the
 * user. That turned the LIVE GUARD into a false green on this very machine — it
 * found an unrelated TRAE-bundled `0.2.2-alpha.2` behind a stale
 * `profiles/node_modules` symlink and printed
 *
 *     PASS  LIVE GUARD: the installed host 0.2.2-alpha.2 is admitted ...
 *
 * while the desktop app was serving `0.2.2-rc.3`. A host upgrade to an
 * uncovered prerelease line would have kept printing PASS, which is precisely
 * the false negative this guard exists to prevent.
 *
 * `resources/runtime/primary-runtime/runtime.json` carries `desktopVersion`
 * next to the Node/pnpm versions the app launches with — a supported, readable
 * fact, unlike guessing at asar internals.
 */
function desktopRuntimeManifests() {
  const out = []
  const override = process.env.DSH_DESKTOP_RUNTIME_ROOT
  if (typeof override === 'string' && override !== '') {
    out.push(join(override, 'primary-runtime', 'runtime.json'))
    out.push(join(override, 'runtime.json'))
  }
  const localAppData = process.env.LOCALAPPDATA
  if (typeof localAppData === 'string' && localAppData !== '') {
    const programs = join(localAppData, 'Programs')
    try {
      // Harness-shaped install names only: one readdir plus a few stats, not a
      // directory walk.
      for (const name of readdirSync(programs).sort()) {
        if (!/harness|deepseek/i.test(name)) continue
        out.push(join(programs, name, 'resources', 'runtime', 'primary-runtime', 'runtime.json'))
      }
    } catch {
      // No per-user Programs directory: the fixed paths below still apply.
    }
  }
  out.push(join('/Applications', 'DeepSeek Harness.app', 'Contents', 'Resources',
    'runtime', 'primary-runtime', 'runtime.json'))
  out.push(join(homedir(), 'Applications', 'DeepSeek Harness.app', 'Contents', 'Resources',
    'runtime', 'primary-runtime', 'runtime.json'))
  return out
}

/**
 * The host versions this machine can evidence, each with the file it came from,
 * plus which kind of install supplied them.
 *
 * Desktop evidence WINS when present, and that precedence is the fix: a desktop
 * app is the thing actually running, while `profiles/node_modules/@deepseek-ai/
 * dsh` is frequently a leftover symlink into some editor-bundled runtime that
 * has nothing to do with the user's host. Asserting the leftover instead of the
 * live host is how the guard went green for the wrong version.
 *
 * With no desktop install (a plain `npm i -g` or a checkout-only machine) the
 * package trees remain the only evidence, so they are used as before.
 */
function installedHostEvidence() {
  const desktop = []
  for (const path of desktopRuntimeManifests()) {
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf8'))
      const version = parsed.desktopVersion
      if (typeof version === 'string' && semver.valid(version) !== null) {
        // `desktopVersion` is the DESKTOP SHELL version, not the runtime one the
        // host's own gate compares (README: the compatibility check reads
        // `@deepseek-ai/dsh`). An official install keeps the two equal, so this
        // distinction never showed; a fork can ship a calendar-versioned shell
        // (`2026.1123.0`) around a runtime that is still inside the range, and
        // then asserting the shell number is a false negative that also blocks
        // `prepublishOnly`.
        const runtime = runtimeVersionBesideManifest(path)
        desktop.push({
          version: runtime === null ? version : runtime,
          shellVersion: version,
          runtimeKnown: runtime !== null,
          source: path,
        })
      }
    } catch {
      // not a desktop install at this path
    }
  }
  if (desktop.length > 0) return { kind: 'desktop', items: desktop }

  const packages = []
  for (const path of hostPackageCandidates()) {
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf8'))
      const version = parsed.version
      if (typeof version !== 'string' || semver.valid(version) === null) continue
      if (packages.some((item) => item.version === version)) continue
      packages.push({ version, shellVersion: version, runtimeKnown: true, source: path })
    } catch {
      // try the next candidate
    }
  }
  return { kind: packages.length > 0 ? 'package' : 'none', items: packages }
}

/**
 * The RUNTIME version of the install a `runtime/primary-runtime/runtime.json`
 * belongs to, or null when this install keeps it inside an archive.
 *
 * Layouts seen on this machine: an official install has an unpacked
 * `resources/app/dsh/node_modules/@deepseek-ai/dsh/package.json` (equal to the
 * shell version); a fork has only `resources/app.asar` plus
 * `app.asar.unpacked`, so the number cannot be read without parsing the archive.
 * Returning null is the honest answer — the LIVE GUARD then says SKIP instead
 * of asserting a number that is not the one the host gate uses.
 */
function runtimeVersionBesideManifest(manifestPath) {
  const resources = resolve(dirname(manifestPath), '..', '..')
  // ONLY the runtime package. `resources/app/package.json` is the Electron app
  // package: on an official build its version equals the runtime's (0.2.2-rc.5),
  // so reading it looked correct — but a fork ships a calendar-versioned app
  // package (`2026.1123.0`) around a runtime we cannot see, and that number is
  // exactly what this guard must NOT feed into the range.
  const runtime = join(resources, 'app', 'dsh', 'node_modules', '@deepseek-ai', 'dsh', 'package.json')
  try {
    const parsed = JSON.parse(readFileSync(runtime, 'utf8'))
    if (typeof parsed.version === 'string' && semver.valid(parsed.version) !== null) return parsed.version
  } catch {
    // unpacked runtime not present: the install keeps it inside app.asar
  }
  return null
}

// Kept for the "no semver implementation" diagnostic above, which only needs to
// know that SOME host exists.
function readInstalledHostVersion() {
  const evidence = installedHostEvidence()
  return evidence.items.length === 0 ? null : evidence.items[0].version
}

/* ---------------- the matrix ---------------- */

// Every host version this plugin has actually been exercised against, plus the
// surrounding prereleases that the old range silently rejected. All must pass.
//
// Only the 0.1.3 … 0.1.7 prerelease lines can be listed here. npm's gate
// matches the [major, minor, patch] tuple EXACTLY, so a prerelease on a line
// that has no comparator of its own is unreachable from any range —
// `0.1.8-rc.1` cannot be admitted while `0.1.8` itself is admitted, just as
// `^0.1.0` can never match `0.1.8-rc.1`. Future prerelease lines therefore
// require a range edit; the released forms below need no such care.
const MUST_PASS = [
  // verified on Windows / Node 22 (README's tested table)
  '0.1.3-alpha.2',
  // 1.6.1: both were rejected before — the 0.1.5 line started at `-alpha.1`,
  // so the lowest 0.1.5 prereleases fell outside every line.
  '0.1.5-0',
  '0.1.5-alpha.0',
  '0.1.5-alpha.1',
  '0.1.5-alpha.2',
  '0.1.5-rc.1',
  '0.1.5-rc.2',
  // the 0.1.4 line and its prereleases
  '0.1.4-0',
  '0.1.4-1',
  '0.1.4-alpha.0',
  '0.1.4',
  // the exact host that exposed the first bug: 0.1.6 prereleases
  '0.1.6-alpha.0',
  '0.1.6-alpha.2',
  // the 0.1.7 line — the second occurrence of the same bug, and the reason
  // this file enumerates tuples instead of trusting one `>=` tail
  '0.1.7-alpha.0',
  '0.1.7-rc.1',
  '0.1.7-rc.2',
  // released forms.
  // `0.1.8-rc.1` is deliberately absent — see the note above.
  '0.1.3',
  '0.1.5',
  '0.1.6',
  '0.1.7',
  // the 0.2.x line: 0.2.0 prereleases ride the tail tuple, 0.2.1 prereleases
  // ride the explicitly enumerated 0.2.1 line (added in 1.0.16).
  '0.2.0-alpha.1',
  '0.2.0-rc.1',
  '0.2.0-rc.2',
  '0.2.0',
  '0.2.1-alpha.0',
  '0.2.1-alpha.1',
  '0.2.1-alpha.2',
  '0.2.1-alpha.3',
  '0.2.1-alpha.4',
  '0.2.1-rc.2',
  '0.2.1-rc.3',
  '0.2.1-rc.4',
  '0.2.1-rc.5',
  '0.2.1',
  '0.2.2-alpha.2',
  // the host 1.4.8 was verified against (2026-11-03, live GUI on this machine)
  '0.2.2-alpha.3',
  '0.2.2',
  // the 0.3.x line: 0.3.0-rc.1 is the desktop release this machine runs
  // (2026-12-12), and it is the first host the old range actively BLOCKED —
  // the bundle was dropped with `incompatible-version` before any of its code
  // ran. `0.3.0-0` is the enumerated floor, so every 0.3.0 prerelease and the
  // released form ride that line.
  '0.3.0-0',
  '0.3.0-alpha.0',
  '0.3.0-rc.1',
  '0.3.0',
  // the 0.4.x line: 0.4.0-alpha.1 is npm's `alpha` tag (2026-12-23) and the
  // first host whose loader dropped this bundle for want of a line. Live on
  // 2026-12-24: without the line `dsh 0.4.0-alpha.1` printed
  // `skipping profile bundle "dsh-instruction-memory"` and the plugin was
  // absent; with it the panel mounts and 23/23 live assertions pass.
  '0.4.0-0',
  '0.4.0-alpha.0',
  '0.4.0-alpha.1',
  '0.4.0',
  // `0.5.0` is NOT admitted: the 0.4.0 line ends before it, and no line
  // enumerates that tuple. A future minor has to be added deliberately (see
  // RANGE_TAIL). `2.0.0-rc.1` is deliberately absent for the same reason as
  // `0.1.8-rc.1`: its tuple has no comparator, so no range can reach it.
]

// Above the declared window, or below the floor: both must be rejected, so
// neither "supports everything" nor "supports nothing new" can quietly become
// true. `1.0.0` used to sit in MUST_PASS only because the tail was unbounded.
const MUST_FAIL = ['0.0.9', '0.1.0', '0.1.2', '0.1.3-alpha.0', '0.1.3-alpha.1', '0.5.0', '1.0.0', '9.9.9']

for (const version of MUST_PASS) {
  const plain = semver.satisfies(version, declared)
  const pre = semver.satisfies(version, declared, { includePrerelease: true })
  check('range admits ' + version + ' (both evaluation modes)', plain && pre,
    'default=' + plain + ' includePrerelease=' + pre)
}

for (const version of MUST_FAIL) {
  const plain = semver.satisfies(version, declared)
  const pre = semver.satisfies(version, declared, { includePrerelease: true })
  check('range rejects ' + version + ' (outside the window, both modes)', !plain && !pre,
    'default=' + plain + ' includePrerelease=' + pre)
}

/* ---------------- the shipped hosts must never regress ---------------- */

// The concrete false negatives this suite was written for. Pinned by name so a
// future edit that reintroduces the tail-only `>=0.1.5-alpha.1` form fails here
// with an unmistakable label.
//
// 0.1.6-alpha.2 was the first occurrence (fixed in 1.0.8). 0.1.7-rc.2 was the
// second (fixed in 1.0.9) — the same bug, one minor later, which is why the
// matrix above now enumerates every line the range claims.
// 0.2.1-alpha.1 was the third (fixed in 1.0.16): the tail admits the 0.2.0
// tuple only, so a 0.2.1 prerelease failed under npm's default semantics
// while the host's includePrerelease gate still admitted it — the exact
// silent two-mode split this file exists to prevent.
// 0.2.1-alpha.2 (published 2026-10-09) was verified live end to end on
// 2026-10-10 (contract matrix + a real host boot, 21/21); pinned here so a
// future range rewrite cannot silently drop the newest line. The same rule
// pinned 0.2.1-alpha.3 / 0.2.1-alpha.4 after their 2026-10-16 verification
// (contract matrix + a real host boot each, 21/21 both); alpha.4 has been the
// alpha dist-tag since 2026-10-15 and is the version this machine actually runs.
for (const host of ['0.1.6-alpha.2', '0.1.7-rc.2', '0.2.1-alpha.1', '0.2.1-alpha.2', '0.2.1-alpha.3', '0.2.1-alpha.4']) {
  const plain = semver.satisfies(host, declared)
  const pre = semver.satisfies(host, declared, { includePrerelease: true })
  check('REGRESSION GUARD: the shipped host ' + host + ' is admitted by both modes',
    plain === true && pre === true,
    'default=' + plain + ' includePrerelease=' + pre)
}

// The strongest form of the guard: read whatever DSH is actually installed on
// this machine and assert it directly. The named guards above are frozen
// facts; this one is a live check, so a host upgrade to an uncovered
// prerelease line fails here instead of shipping as a false negative.
{
  const evidence = installedHostEvidence()
  if (evidence.items.length === 0) {
    console.log('SKIP  no installed DSH found to check against')
  }
  for (const item of evidence.items) {
    // A install whose RUNTIME version cannot be read must not be asserted. Its
    // `runtime.json` only carries the desktop shell number, and the host's own
    // gate compares `@deepseek-ai/dsh`; asserting the shell number produced a
    // false negative on a fork that ships a calendar-versioned shell around a
    // runtime we cannot see — and that false negative blocked `prepublishOnly`.
    // Saying "not declared here" is honest; inventing a 2026 range line to make
    // this green would advertise a host nobody has ever booted.
    if (item.runtimeKnown === false) {
      console.log('SKIP  LIVE GUARD (' + evidence.kind + '): runtime version unavailable for [' + item.source + ']'
        + ' (shell ' + item.shellVersion + ') — not asserting a number the host gate does not use')
      continue
    }
    const installed = item.version
    const plain = semver.satisfies(installed, declared)
    const pre = semver.satisfies(installed, declared, { includePrerelease: true })
    const admitted = plain === true && pre === true

    // When this fails, say exactly what to change — the 1.0.8 and 1.0.9 misses
    // were both "the guard knew but told nobody how to fix it".
    let detail = 'default=' + plain + ' includePrerelease=' + pre
    const remedy = admitted ? null : remedyFor(installed)
    if (remedy !== null) {
      detail += '  -> NOT COVERED. Fix: ' + remedy.hint
      // Prove the suggested edit works before recommending it, so the advice
      // can never be stale or wrong.
      const patched = generateRange(remedy.applied, RANGE_TAIL)
      const patchedOk = semver.satisfies(installed, patched) === true
        && semver.satisfies(installed, patched, { includePrerelease: true }) === true
      detail += patchedOk
        ? '  [verified: that edit admits ' + installed + ']'
        : '  [WARNING: that suggested edit does NOT admit ' + installed + ' — fix remedyFor()]'
    }
    // The source is part of the label, not a comment: a version read from the
    // wrong tree is indistinguishable from a correct one in the old output, and
    // that is exactly how this guard printed PASS for 0.2.2-alpha.2 while the
    // desktop app ran 0.2.2-rc.3.
    check('LIVE GUARD (' + evidence.kind + '): the installed host ' + installed
      + ' is admitted by both modes  [' + item.source + ']',
    admitted, admitted ? '' : detail)
  }
}

/* ---------------- the remedy recipe is itself verified ---------------- */

// The one hard limit: a prerelease on an UNDECLARED future minor can never be
// reached by any range, because npm matches the [major, minor, patch] tuple
// exactly. `0.1.8-rc.1` is unreachable today. That cannot be fixed — but the
// remedy for it can be, so it is exercised here instead of trusted: if the
// recipe ever stops working, this fails before a user hits it.
{
  const hypothetical = '0.1.8-rc.1'
  check('0.1.8-rc.1 is unreachable from the current range (the documented limit)',
    semver.satisfies(hypothetical, declared) === false,
    'it was unexpectedly admitted')

  const remedy = remedyFor(hypothetical)
  const patched = generateRange(remedy.applied, RANGE_TAIL)
  check('the documented remedy makes 0.1.8-rc.1 reachable (both modes)',
    semver.satisfies(hypothetical, patched) === true
    && semver.satisfies(hypothetical, patched, { includePrerelease: true }) === true,
    remedy.hint)
  check('the remedied range still rejects everything below the floor',
    semver.satisfies('0.1.3-alpha.1', patched) === false
    && semver.satisfies('0.0.9', patched) === false)
  check('the remedied range still admits every currently covered version',
    MUST_PASS.every((version) => semver.satisfies(version, patched) === true),
    MUST_PASS.filter((version) => semver.satisfies(version, patched) !== true).join(', '))
}

/* ---------------- the two modes must agree on every declared line ---------------- */

// No version on a line this range explicitly covers may be judged differently
// by npm's default semantics and by the wider includePrerelease mode. That
// divergence is exactly how the shipped bug hid: dshmarket's discovery passes
// includePrerelease, so the market said "compatible" while plain npm said
// "incompatible" for the same host.
{
  const disagreeing = []
  const sweep = []
  const tuples = [['0.1', [3, 4, 5, 6, 7]], ['0.2', [0, 1]]]
  for (const [majorMinor, patches] of tuples) {
    for (const patch of patches) {
      for (const tag of ['-alpha.0', '-alpha.1', '-alpha.2', '-beta.0', '-rc.1', '-rc.9', '']) {
        sweep.push(majorMinor + '.' + patch + tag)
      }
    }
  }
  for (const version of sweep) {
    const plain = semver.satisfies(version, declared)
    const pre = semver.satisfies(version, declared, { includePrerelease: true })
    if (plain !== pre) disagreeing.push(version + ' (default=' + plain + ' pre=' + pre + ')')
  }
  check('no disagreement on the covered 0.1.3-0.2.1 lines (' + sweep.length + ' swept)',
    disagreeing.length === 0, disagreeing.join(', '))
}

/* ---------------- the declared lines are covered contiguously ---------------- */

// Guard against a future edit that drops a tuple: every prerelease on the
// 0.1.3+ covered lines must be admitted, and nothing below 0.1.3-alpha.2 may
// sneak in. 0.1.8+ is intentionally out of scope (see MUST_PASS note).
{
  const admitted = []
  const tuples = [['0.1', [3, 4, 5, 6, 7]], ['0.2', [0, 1]]]
  for (const [majorMinor, patches] of tuples) {
    for (const patch of patches) {
      for (const tag of ['-alpha.1', '-alpha.2', '-rc.1', '']) {
        admitted.push(majorMinor + '.' + patch + tag)
      }
    }
  }
  const gaps = admitted
    .filter((version) => !semver.satisfies(version, declared))
    .filter((version) => version !== '0.1.3-alpha.1')
  check('the covered 0.1.3-0.2.1 lines have no gaps', gaps.length === 0, gaps.join(', '))
}

console.log(failures === 0 ? '\nALL PASS' : '\n' + failures + ' FAILED')
process.exit(failures === 0 ? 0 : 1)
