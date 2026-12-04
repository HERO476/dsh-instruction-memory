/**
 * Pre-publish guard: refuse to publish while identity placeholders remain.
 *
 *   node check-metadata.mjs
 *
 * Runs automatically via the `prepublishOnly` script, so `npm publish` aborts
 * rather than shipping a package whose repository/author fields — or whose
 * LICENSE copyright line — still say TODO.
 */
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

const FILES = ['package.json', 'LICENSE']
const hits = []

for (const file of FILES) {
  let text
  try {
    text = readFileSync(new URL('./' + file, import.meta.url), 'utf8')
  } catch {
    hits.push(file + ': missing')
    continue
  }
  for (const line of text.split('\n')) {
    if (line.includes('TODO')) hits.push(file + ': ' + line.trim())
  }
}

if (hits.length > 0) {
  console.error('发布前检查失败——以下占位符尚未替换：\n')
  for (const hit of hits) console.error('  ' + hit)
  console.error('\n替换后重试：package.json 的 repository / homepage / bugs / author，以及 LICENSE 的版权行。')
  process.exit(1)
}

// 1.4.4 shipped with `"dsh-instruction-memory": "^1.4.3"` inside its own
// `dependencies`: `npm install`/pnpm then pulled a second, older copy of the
// plugin into the profile. The package has no runtime dependencies at all, so
// a self-dependency is always an accident (usually a stray `npm install <self>`
// run inside the repo). Refuse to publish that shape.
let manifest
try {
  manifest = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
} catch (err) {
  console.error('package.json 无法解析：' + String(err && err.message ? err.message : err))
  process.exit(1)
}
if (manifest.dependencies !== undefined && Object.hasOwn(manifest.dependencies, manifest.name)) {
  console.error('发布前检查失败：package.json 依赖了自身（' + manifest.name + '）。')
  console.error('删除 `dependencies` 里的自依赖后重试（本插件没有运行时依赖）。')
  process.exit(1)
}

/**
 * 1.6.7 (A5): every `## [x.y.z]` heading in the changelog is a claim that this
 * exact version exists. 1.6.4 was written as a RELEASED section — with a date,
 * a P0, tests and its own "known boundaries" — but it was never tagged, never
 * carried its own `version` in package.json, and never reached npm; its client
 * changes were folded into 1.6.5's commit. That made "1.6.5 fixed the 1.6.4 P0"
 * impossible to bisect, and it sent an auditor looking for three versions where
 * only two exist.
 *
 * The rule: a version section either resolves to a real `v<version>` tag, or it
 * says out loud that it was not published. Nothing is inferred from silence.
 */
// 1.0.13 is where CI + OIDC Trusted Publishing starts (see the file header), so
// that is also where tags become trustworthy. The sections below it describe
// releases published from a local token — several with no tag at all — and
// judging those would bury the one case this guard exists for (1.6.4) under
// nine historical ones.
const FIRST_TAGGED_RELEASE = '1.0.13'
const versionAtLeast = (value, floor) => {
  const a = value.split('.').map((part) => Number(part) || 0)
  const b = floor.split('.').map((part) => Number(part) || 0)
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i]
  }
  return 0
}
const changelog = readFileSync(new URL('./CHANGELOG.md', import.meta.url), 'utf8')
const sections = [...changelog.matchAll(/^##\s+\[([0-9]+\.[0-9]+\.[0-9]+)\]([^\n]*)$/gm)]
/**
 * Tag parity, but only where tags are trustworthy.
 *
 * `actions/checkout` is a shallow clone, and a tag-triggered run fetches just
 * that one tag: `git tag --list` there returns `v1.6.7` and nothing else, so
 * every historical section looked untagged and the guard turned CI and Publish
 * red (runs 47321210937 / 47321215014). "No tags in this clone" answers a
 * different question from "no tags exist" — ask git which clone this is, and
 * skip the tag half unless the history is complete.
 */
let tags = null
let shallow = true
try {
  shallow = execFileSync('git', ['rev-parse', '--is-shallow-repository'], { encoding: 'utf8' }).trim() === 'true'
} catch {
  shallow = true // no git at all: the same "cannot answer here"
}
if (!shallow) {
  try {
    const listed = execFileSync('git', ['tag', '--list', 'v*'], { encoding: 'utf8' })
    tags = new Set(listed.split('\n').map((line) => line.trim()).filter((line) => line !== '').map((line) => line.replace(/^v/, '')))
  } catch {
    tags = null
  }
  if (tags !== null && tags.size === 0) tags = null
}
if (tags === null) {
  console.log('提示：当前检出是浅克隆或没有 git（tags 不可信），跳过 tag 一致性校验；发布请在完整检出上复核。')
}
const unrevealed = []
for (let index = 0; index < sections.length; index += 1) {
  const version = sections[index][1]
  const tail = sections[index][2]
  const bodyStart = sections[index].index + sections[index][0].length
  const bodyEnd = index + 1 < sections.length ? sections[index + 1].index : changelog.length
  const body = changelog.slice(bodyStart, Math.min(bodyEnd, bodyStart + 600))
  if (versionAtLeast(version, FIRST_TAGGED_RELEASE) < 0) continue
  if (/未发布|unreleased|无 ?tag|not published/i.test(tail + body)) continue
  if (tags === null) continue
  if (!tags.has(version)) unrevealed.push(version)
}
if (unrevealed.length > 0) {
  console.error('发布前检查失败——CHANGELOG 声称已发布、却没有对应 git tag 的版本：\n')
  for (const version of unrevealed) console.error('  ' + version)
  console.error('\n两种改法：打上 v<版本> tag；或在该节标题/开头写明「未发布（已并入 x.y.z）」。')
  process.exit(1)
}
// The inverse direction: the version being published must have its own section.
if (!sections.some((match) => match[1] === manifest.version)) {
  console.error('发布前检查失败：CHANGELOG.md 里没有 [' + manifest.version + '] 这一节。')
  process.exit(1)
}
// The CURRENT version is allowed to be untagged here: CI publishes through OIDC
// and tags afterwards, so requiring the tag before `npm publish` would deadlock
// the release. A HISTORICAL section with no tag is the failure this guard is
// for (1.6.4), and that case is handled above.
if (tags !== null && !tags.has(manifest.version) && !unrevealed.includes(manifest.version)) {
  console.log('提示：v' + manifest.version + ' 还没有 tag。发布后请补上——否则下一次审计会看到又一个"声称已发布但不可二分"的版本。')
}

console.log('元数据检查通过：没有残留占位符，也没有自依赖。')
