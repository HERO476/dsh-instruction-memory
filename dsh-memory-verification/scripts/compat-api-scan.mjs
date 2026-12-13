/**
 * Static API-surface check for plugins that the running host refuses by version.
 *
 * A version exemption only removes the INSTALL gate; it cannot make a plugin
 * work against a host whose packages disappeared or were renamed. This scan
 * answers the one question an exemption cannot: does the plugin import any
 * `@deepseek-ai/*` package the installed host no longer ships?
 *
 *   node compat-api-scan.mjs
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, extname } from 'node:path'
import { homedir } from 'node:os'

const DSH_HOME = typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.trim() !== ''
  ? process.env.DSH_HOME.trim()
  : join(homedir(), '.dsh')
const profileDir = join(DSH_HOME, 'profiles', 'desktop')
const ASAR = 'C:/Users/34332/AppData/Local/Programs/DeepSeek Harness/resources/app.asar'
const RUNTIME_MANIFEST_MEMBER = 'dsh/package.json'

/* --- host package inventory, read out of app.asar --- */
function readAsarMember(archivePath, relativePath) {
  const archive = readFileSync(archivePath)
  const headerPickleSize = archive.readUInt32LE(4)
  const stringLength = archive.readUInt32LE(12)
  const directory = JSON.parse(archive.subarray(16, 16 + stringLength).toString('utf8'))
  let node = directory
  for (const part of relativePath.split('/').filter((part) => part !== '')) {
    node = node?.files?.[part]
    if (node === undefined) return null
  }
  if (node.files !== undefined) return null
  const start = 8 + headerPickleSize + Number(node.offset)
  return archive.subarray(start, start + Number(node.size)).toString('utf8')
}

const runtimeManifest = JSON.parse(readAsarMember(ASAR, RUNTIME_MANIFEST_MEMBER))
const shipped = new Set(Object.keys(runtimeManifest.dependencies ?? {}))
console.log('host packages shipped: ' + shipped.size)

/* --- every bundle the profile declares --- */
const manifest = JSON.parse(readFileSync(join(profileDir, 'package.json'), 'utf8'))
const dependencies = manifest.dependencies ?? {}
const bundles = manifest.dsh?.profile?.bundles ?? []

function packageDir(name) {
  const direct = join(profileDir, 'node_modules', name)
  try {
    if (statSync(join(direct, 'package.json')).isFile()) return direct
  } catch { /* fall through to the link target */ }
  const spec = dependencies[name]
  if (typeof spec === 'string' && (spec.startsWith('link:') || spec.startsWith('file:'))) {
    const target = spec.slice(spec.indexOf(':') + 1)
    const absolute = /^[A-Za-z]:/.test(target) || target.startsWith('/') ? target : join(profileDir, target)
    try {
      if (statSync(join(absolute, 'package.json')).isFile()) return absolute
    } catch { /* unresolved */ }
  }
  return null
}

function walk(dir, out, depth = 0) {
  if (depth > 4) return
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    // Audit/evidence folders inside a plugin checkout carry historical copies of
    // host sources (2026-11-24/…, work/…). They are records, not shipped code,
    // and reading them produced false "missing package" hits.
    if (entry.name === 'node_modules' || entry.name === '.git') continue
    if (/^\d{4}-\d{2}-\d{2}$/.test(entry.name)) continue
    if (entry.name === 'work' || entry.name === 'docs' || entry.name === 'contrib') continue
    const path = join(dir, entry.name)
    if (entry.isDirectory()) walk(path, out, depth + 1)
    else if (['.js', '.mjs', '.cjs'].includes(extname(entry.name))) out.push(path)
  }
}

const IMPORT = /(?:from\s*|require\s*\(\s*|import\s*\(\s*)['"](@deepseek-ai\/[^'"]+)['"]/g
const rows = []
for (const bundle of bundles) {
  const dir = packageDir(bundle)
  if (dir === null) continue
  const files = []
  walk(dir, files)
  const imported = new Set()
  for (const file of files) {
    let text
    try {
      text = readFileSync(file, 'utf8')
    } catch {
      continue
    }
    let match
    while ((match = IMPORT.exec(text)) !== null) imported.add(match[1])
    IMPORT.lastIndex = 0
  }
  // Compare the PACKAGE, not the deep specifier (`@deepseek-ai/x/sub` ships with
  // `@deepseek-ai/x`), and drop prose placeholders such as `@deepseek-ai/…`.
  const packages = new Set()
  for (const spec of imported) {
    const parts = spec.split('/')
    const name = parts.length >= 2 ? parts[0] + '/' + parts[1] : spec
    if (/[^\x20-\x7e]/.test(name)) continue
    packages.add(name)
  }
  const missing = [...packages].filter((name) => !shipped.has(name))
  if (missing.length > 0) rows.push({ bundle, dir, missing })
}

if (rows.length === 0) {
  console.log('no bundle imports a package the host no longer ships')
} else {
  for (const row of rows) {
    console.log('[MISSING] ' + row.bundle + '  (' + row.dir + ')')
    for (const name of row.missing) console.log('    ' + name)
  }
}
console.log('checked: ' + bundles.length + ' bundles, ' + rows.length + ' with missing imports')
