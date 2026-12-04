/**
 * dsh-instruction-memory — Host half.
 *
 * Registers one ordered `systemPrompt` section holding the user's long-lived
 * instructions, and persists them under the harness home so they survive a
 * process restart. Also exposes a small same-origin JSON route that the Client
 * half uses to read and edit the same store.
 *
 * Lifecycle: every side effect (prompt section, web route) belongs to this
 * plugin's fiber, so unmounting the row removes all of them.
 *
 * Storage format v2 (F13 多情境配置集 / instruction sets): the file holds a
 * named `sets` list plus one flat `entries`/`profiles` array where every item
 * carries a `setId`; `activeSetId` names the one set that is injected. A v1
 * file (no `sets` field) loads transparently — every item is folded into the
 * single 默认 set — and is rewritten as v2 by the next save. Switching the
 * active set is ALWAYS an explicit user command; nothing here ever derives a
 * set from the process cwd (a real incident: a cwd-derived store location made
 * memory appear to vanish when the user relaunched from another directory).
 *
 * Also in v2: timestamped history snapshots (F14) written into a `history/`
 * subdirectory — deliberately NOT into the watched store directory entry that
 * `fs.watch` listens on — a JSON Schema shipped for hand editing (F15), a raw
 * source read/write pair for the settings page (F16), and an optional
 * user-chosen backup directory (F18).
 */

import { chmod, copyFile, mkdir, open, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { readFileSync, realpathSync, statSync, watch } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { isIP } from 'node:net'
import { homedir, hostname } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  FEEDBACK_ENV,
  FEEDBACK_LIMITS,
  buildFeedbackMessage,
  feedbackCooldownMs,
  feedbackConfigFrom,
  normalizeFeedback,
  sendSmtpMail,
} from './mailer.js'

export const name = 'instruction-memory'

/**
 * `systemPrompt` is the one hard dependency: without it there is nothing to
 * inject into. `webServer` deliberately is NOT declared here any more.
 *
 * It used to be, to fix a real race — this row mounts early, before the web
 * server has published, so a one-shot `ctx.get('webServer')` at apply time
 * resolved `undefined` and the route was lost for the life of the process. But
 * declaring it made the web server a *precondition for the whole plugin*: in a
 * profile that has no web server at all (headless, tui) the row stays pending
 * forever, `apply()` never runs, and the user silently loses BOTH the settings
 * page and the prompt injection — even though `apply()` has always been able to
 * serve memory without any web server. Memory must not be gated on the UI.
 *
 * The route is now registered from a non-blocking `ctx.inject(['webServer'], …)`
 * child fiber, which solves the original race properly: the callback runs
 * whenever the service is published, not only if it beat this row to it.
 *
 * The harness `fs` service is deliberately NOT used. Its default base is the
 * host process cwd, which is exactly what `@deepseek-ai/dsh-home-paths` warns
 * against: a user relaunching DSH from another directory would silently get a
 * second, empty store. Plugin-owned data belongs under the harness home.
 */
export const inject = ['systemPrompt']

const STORE_DIR_NAME = 'instruction-memory'
const STORE_FILE_NAME = 'memory.json'
/** Pre-release location, kept only so existing installs can migrate off it. */
const LEGACY_FILE_NAME = '.dsh-instruction-memory.json'
const SECTION_NAME = 'instruction-memory'
/**
 * The store format this build writes.
 *
 * v2 introduced named instruction sets (F13). The bump is not cosmetic: an
 * OLDER build of this plugin reads `version` and refuses anything that is not
 * 1, so a downgrade meets an explicit "unsupported version" refusal with
 * mutations paused instead of silently loading a v2 file as a v1 one (which
 * would hide every set name and, on the next save, rewrite the file without
 * them). v1 files keep loading here — every entry is folded into the single
 * 默认 set — and the next save writes v2.
 */
const FORMAT_VERSION = 2
const SUPPORTED_VERSIONS = [1, 2]
/** The id/name of the set a fresh or migrated store gets. Stable on purpose. */
const DEFAULT_SET_ID = 'st-default'
const DEFAULT_SET_NAME = '默认'
const MAX_SETS = 20
const MAX_SET_NAME = 30
/** Rolling history snapshots (F14): how many are kept PER writing device. */
const MAX_HISTORY = 20
/**
 * Byte ceiling for one device's snapshots (F14). The count alone bounded
 * nothing in practice: at the 200 × 6,000-character cap a single snapshot is
 * ~3.6 MB, so twenty of them were ~72 MB per device — and a custom backup
 * directory inside a cloud-synced folder meant that much upload traffic for
 * one checkbox toggle. Newest snapshots win; the newest is always kept even
 * when it alone exceeds the budget.
 */
const MAX_HISTORY_BYTES = 32 * 1024 * 1024
/**
 * The largest single snapshot this build will READ back. Every other read path
 * is bounded (the store by MAX_BODY_CHARS, exports by their own ceilings); the
 * restore path historically was not, so a corrupt or hostile file in the
 * history directory could be pulled whole into memory by one click. Snapshots
 * are serialised stores, so this sits above the store ceiling with room to
 * spare while still refusing an absurd file.
 */
const MAX_HISTORY_FILE_BYTES = 8 * 1024 * 1024
/** The feedback config is a handful of keys; anything near this is not one. */
const MAX_FEEDBACK_CONFIG_BYTES = 1024 * 1024
/**
 * F7: the longest single pause. Doubles as the setTimeout guard — 7 days is
 * far below the 2^31-1 ms (≈24.8 days) timer ceiling, so the delay never
 * overflows Node's timer range.
 */
const MAX_MUTE_MS = 7 * 24 * 60 * 60 * 1000
/**
 * The most event streams one host will hold open at once.
 *
 * Each open stream keeps a Map entry, a socket and listeners until the client
 * disconnects; the panel opens one per window and browsers retry on their own,
 * so a handful is normal. The ceiling exists so a misbehaving client (or a
 * duplicated tab left open for weeks) cannot grow the set without bound.
 */
const MAX_SSE_STREAMS = 32
/** Idle keep-alive for event streams; well under the usual 60s proxy idle timeout. */
const SSE_HEARTBEAT_MS = 25 * 1000
/** An SSE comment line: every spec-compliant client ignores it. */
const SSE_PING_FRAME = ': ping\n\n'
const HISTORY_DIR_NAME = 'history'
/** Name of the JSON Schema shipped with the package and copied next to the store. */
const SCHEMA_FILE_NAME = 'memory.schema.json'
/** The `$schema` value written into every store file (resolves next to it). */
const SCHEMA_REF = './' + SCHEMA_FILE_NAME
/** Upper bound for a user-chosen backup directory path. */
const MAX_BACKUP_DIR = 512
const BACKUP_FILE_SUFFIX = '.bak'
/**
 * Placement of the injected instruction block among the system prompt's
 * ordered sections. Sections are concatenated ascending; equal orders fall
 * back to code-unit name order, which is not something a plugin can reason
 * about — so this value must not collide with a reserved slot.
 *
 * `@deepseek-ai/dsh-system-prompt` owns a central `SECTION_ORDERS` table
 * (0.1.7-rc.2): HARNESS_IDENTITY -1000, DEPLOYMENT_PERSONA_PREFIX 0,
 * PLAN_POLICY 500, TEAM_POLICY 600, PTC_ONLY 800, FILE_REFERENCE **900**,
 * TOOL_BASH 1000, … STRUCTURED_OUTPUT 9900, HARNESS_SOURCE 10000,
 * WEB_SURFACE 10100, DEPLOYMENT_PERSONA_SUFFIX 10200.
 *
 * This was 900 through 1.0.8 — an exact tie with FILE_REFERENCE. It never
 * threw (a tie only degrades to dictionary order), and it happened to sort
 * the way we wanted: `instruction-memory` > `file-reference` on code units
 * ('i' 105 > 'f' 102), so the block landed just after the file references.
 * That is an accident of the name, not a decision, and renaming the section
 * would silently move it. 950 states the intent outright: in the gap between
 * FILE_REFERENCE (900) and TOOL_BASH (1000) — after the file-reference block,
 * before the tool descriptions, clear of every reserved value.
 */
const SECTION_ORDER = 950
const API_PREFIX = '/instruction-memory/api'
/**
 * Extra hostnames this route accepts, comma separated (F19).
 *
 * A loopback bind normally only answers to `127.0.0.1`/`localhost`, which is
 * what makes the DNS-rebinding guard meaningful — but it also made the route
 * unusable behind a reverse proxy that forwards the public `Host` (nginx's
 * default `proxy_set_header Host $host`). Listing the published hostname here
 * re-opens exactly that one name and nothing else: the loopback rule still
 * applies to everything else.
 *
 * What it does NOT do is weaken the per-request checks — but those checks are
 * narrower than an earlier version of this comment claimed. `Origin` and
 * `Sec-Fetch-Site` exist only when a browser reaches the route directly. The
 * desktop shell forwards every non-static path through `forwardWebRequest`,
 * which deletes `origin`, `sec-fetch-site`, `host` and `cookie` and injects the
 * host's own cookie (resources/app/lib/main.js). On a desktop the origin rule
 * therefore never runs, and the boundary is the loopback bind plus whatever
 * `connection` enforces.
 */
const TRUSTED_HOSTS_ENV = 'DSH_INSTRUCTION_MEMORY_TRUSTED_HOSTS'
/**
 * Escape hatch for F18 backups outside `$DSH_HOME` (F19). The default refuses
 * them: an unauthenticated route that can create directories anywhere the host
 * process can write is a disk-fill primitive. Setting this to `1` restores the
 * old permissive behaviour for operators who really keep backups on another
 * volume.
 */
const ALLOW_EXTERNAL_BACKUP_ENV = 'DSH_INSTRUCTION_MEMORY_ALLOW_EXTERNAL_BACKUP'
/**
 * Opt-in "no fence, no route" switch.
 *
 * Without a `connection` service the plugin falls back to its own loopback /
 * same-origin rule. On a desktop that is a real boundary; on Android it is not,
 * because loopback lives in a namespace every app on the device shares — any
 * app with INTERNET can then rewrite the instructions of every later turn.
 * DSH Go's build-time route guard normally closes that, but the guard is a
 * platform property: a `dsh web` started without `--patch` silently loses it.
 * Setting this to 1 makes the plugin refuse instead of degrade, so the failure
 * mode becomes a settings page that cannot load rather than a writable one.
 */
const REQUIRE_AUTH_FENCE_ENV = 'DSH_INSTRUCTION_MEMORY_REQUIRE_AUTH_FENCE'
/** Is the fail-closed switch on? Read per request so a restart is not needed. */
const requireAuthFence = () => {
  const raw = process.env[REQUIRE_AUTH_FENCE_ENV]
  return typeof raw === 'string' && raw.trim() === '1'
}
/**
 * The escape hatch for a profile with no `connection` service (1.6.3).
 *
 * Without a host fence there is NO request header this plugin can trust: a
 * same-user process can send `Origin`, `Sec-Fetch-Site: same-origin`, a cookie,
 * anything. v1.6.2 tried to tell "came from a browser" from "came from a
 * program" using those headers, and its own comment admitted the bypass —
 * adding `Sec-Fetch-Site: same-origin` flipped 403 to 200. So the DEFAULT for a
 * fence-less profile is now fail-closed for every mutating method: the panel
 * still reads, and writes answer 503 with an explanation. An operator who
 * accepts the exposure (a single-user Android/DSH Go device, a sandbox) sets
 * this to 1 and gets the header-based behaviour back.
 */
const ALLOW_UNGUARDED_WRITES_ENV = 'DSH_INSTRUCTION_MEMORY_ALLOW_UNGUARDED_WRITES'
const allowUnguardedWrites = () => {
  const raw = process.env[ALLOW_UNGUARDED_WRITES_ENV]
  return typeof raw === 'string' && raw.trim() === '1'
}
/**
 * How often the store file is stat-ed as a fallback for `fs.watch` (F19).
 *
 * Inotify/FSEvents/ReadDirectoryChangesW are reliable on a native filesystem
 * and silently dead on DrvFs (`/mnt/c`, `/mnt/d`), SMB and some container
 * overlays — there the watcher installs without error and then never fires, so
 * an external edit to memory.json was simply invisible until a restart. A
 * 5 s stat of one path costs nothing and turns that silence into a reload.
 */
const WATCH_POLL_MS = 5000
/**
 * Feedback mail: the optional config file next to the store. Kept OUT of
 * the repository on purpose — the operator's SMTP credentials must never be
 * committed, and a published package must work with the environment variables
 * alone.
 */
const FEEDBACK_CONFIG_FILE_NAME = 'feedback.json'

/**
 * The plugin version reported in a feedback mail. Read from the package rather
 * than duplicated here: a hard-coded copy would drift from package.json on the
 * first release and quietly mislabel every report.
 *
 * `../package.json` resolves inside an installed package because npm always
 * ships package.json next to lib/. A broken install must not take the plugin
 * down, so an unreadable manifest degrades to '未知'.
 */
const PLUGIN_VERSION = (() => {
  try {
    const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    return typeof manifest.version === 'string' && manifest.version !== '' ? manifest.version : '未知'
  } catch {
    return '未知'
  }
})()

/**
 * The harness home: the directory this plugin's data lives under.
 *
 * Precedence mirrors `@deepseek-ai/dsh-home-paths`: an explicit `$DSH_HOME`,
 * then `~/.dsh`. A blank override counts as unset and must never resolve to the
 * current working directory. Exported so tests can pin it.
 *
 * Resolved here rather than derived from the store path. `dirname(dirname(
 * storePath))` happens to equal this today, but it is a guess about the layout:
 * one extra directory level (or a store moved up a level) would quietly widen
 * the "may I write outside the harness home" fence to the harness home's
 * PARENT. A guard that guesses its own root is not a guard.
 */
export function resolveDshRoot(env = process.env, home = homedir()) {
  const configured = typeof env.DSH_HOME === 'string' ? env.DSH_HOME.trim() : ''
  // A relative override (`DSH_HOME=./data`) is resolved ONCE against the
  // process cwd. Without this the store path stayed relative for the whole
  // process: the settings page promised an absolute path (README), the
  // watcher's dirname() became '.', and the "same file" identity depended on
  // how the path was spelled. Resolving does not make a relative override
  // cwd-independent — it cannot be — but it pins one absolute location for
  // this process and keeps every displayed path absolute.
  return configured !== '' ? resolve(configured) : join(home, '.dsh')
}

/** Resolve this plugin's data file under the harness home. */
export function resolveStorePath(env = process.env, home = homedir()) {
  return join(resolveDshRoot(env, home), STORE_DIR_NAME, STORE_FILE_NAME)
}

/**
 * Fold the user's home directory for every path published in the snapshot.
 * The settings page only needs to show WHICH file is in use; the absolute path
 * adds nothing there but does put the account name on screen (and into any
 * screenshot or support paste). The real paths stay untouched everywhere else
 * — writes, backups and the watcher all use the absolute form.
 *
 * The token is platform-usable on purpose: Windows Explorer, CMD and PowerShell
 * all expand `%USERPROFILE%`, while they do NOT expand `~` in an arbitrary path
 * (only PowerShell treats it specially in some contexts). POSIX keeps `~`.
 */
export function displayPath(value, home = homedir(), platform = process.platform) {
  if (typeof value !== 'string' || value === '') return value
  const base = home.endsWith(sep) ? home.slice(0, -sep.length) : home
  if (base === '') return value
  const token = platform === 'win32' ? '%USERPROFILE%' : '~'
  // Windows paths are case-insensitive: `c:\users\me` is the same directory as
  // `C:\Users\me`, and a mismatch here would silently publish the raw home.
  const fold = platform === 'win32' ? (text) => text.toLowerCase() : (text) => text
  const cmpValue = fold(value)
  const cmpBase = fold(base)
  if (cmpValue === cmpBase) return token
  if (cmpValue.startsWith(cmpBase + sep)) return token + value.slice(base.length)
  return value
}

/**
 * The inverse of {@link displayPath}, for tooling that has to compare a
 * published path with a real filesystem path. Both tokens are accepted so a
 * snapshot from either platform can be expanded on either platform; a path
 * that carries no token (or is already absolute) is returned unchanged.
 */
export function expandDisplayPath(value, home = homedir(), platform = process.platform) {
  if (typeof value !== 'string' || value === '') return value
  const base = home.endsWith(sep) ? home.slice(0, -sep.length) : home
  if (base === '') return value
  const tokens = platform === 'win32' ? ['%USERPROFILE%', '~'] : ['~', '%USERPROFILE%']
  for (const token of tokens) {
    if (value === token) return base
    if (value.startsWith(token + '/') || value.startsWith(token + '\\')) {
      return base + value.slice(token.length)
    }
  }
  return value
}

/**
 * Error code for "the store file exists but holds nothing usable".
 *
 * It is a distinct code (not a SyntaxError) because the recovery path needs to
 * tell the three states apart: file missing (first run), file present but
 * unparsable, file present and EMPTY. Only the last two are recoverable from
 * .bak — and only the last two may never be treated as "no memory yet".
 */
const EMPTY_STORE_CODE = 'EEMPTYSTORE'
/**
 * A primary that parses as JSON but is not a store at all. Same role as
 * EMPTY_STORE_CODE, for the state JSON.parse cannot flag: the file is valid
 * JSON, so "it read" says nothing about whether it is a store. Keeping it a
 * distinct code is what lets the .bak rotation refuse to copy it over the last
 * good backup while leaving the file itself untouched for hand repair.
 */
const NOT_A_STORE_CODE = 'ENOTASTORE'

const DEFAULT_BUDGET = 4000
const MIN_BUDGET = 800
const MAX_BUDGET = 40000
const MAX_ENTRIES = 200
const MAX_TITLE = 120
const MAX_CONTENT = 6000
const MAX_WHEN = 200
/** Tags are short grouping labels for the settings page only; they never enter the injected block. */
const MAX_TAGS_PER_ENTRY = 8
const MAX_TAG_LENGTH = 24

/**
 * User-persona profiles ("用户形象"): facts about the USER (background,
 * preferences, personality, goals) used to tilt how answers are framed. They
 * are NOT roles the model is asked to play, and they are injected ahead of the
 * instruction block under a header that demotes them to "tilt only, never
 * override correctness or the question itself".
 *
 * They are deliberately kept OUT of the per-entry priority trimming — an
 * identity must never be silently dropped for a low-priority instruction — but
 * they are NOT exempt from the injection ceiling: MAX_PROFILE_INJECT_CHARS caps
 * the whole persona section (and planInjection gives it at most the remaining
 * share of budgetChars), so the number the panel calls 注入字数上限 applies to
 * everything that reaches the prompt.
 */
const MAX_PROFILES = 50
const MAX_PROFILE_NAME = 40
const MAX_PROFILE_CONTENT = 4000
const MAX_PROFILE_INJECT_CHARS = 4000

/**
 * Trigger words per entry, matched against the user's own words every turn.
 * Declared here because LIMITS below publishes them; the sanitiser that
 * consumes them sits further down.
 */
const MAX_TRIGGERS = 8
const MAX_TRIGGER_LENGTH = 24

/**
 * The batch operations the `batch` route accepts. Kept here so the command and
 * the route's dispatch share one list.
 */
const BATCH_OPS = ['set-enabled', 'set-priority', 'add-tags', 'remove-tags', 'delete']

/**
 * The ONE table that decides whether a method may be served to a caller whose
 * identity nobody proved (1.6.3).
 *
 * Before this table there were three lists: the `switch` in `dispatch`, the
 * `READ_ONLY_METHODS` set used by the write gate, and the method names the
 * client calls. They happened to agree, but nothing asserted it, and the two
 * failure directions differ wildly: a WRITE method listed as read is an
 * unauthenticated write endpoint, while a READ method listed as write is a
 * panel button that answers 403 forever (the 1.6.1 `reload` regression). Both
 * derive from this table now, and contract-test asserts the table and the
 * switch cover exactly the same names in both directions.
 */
export const METHOD_KINDS = Object.freeze({
  state: 'read',
  'history-list': 'read',
  'read-source': 'read',
  'export-data': 'read',
  reload: 'read',
  'save-entry': 'write',
  'delete-entry': 'write',
  'set-options': 'write',
  'save-set': 'write',
  'delete-set': 'write',
  'set-active-set': 'write',
  'duplicate-set': 'write',
  'history-restore': 'write',
  'history-delete': 'write',
  'write-source': 'write',
  'restore-data': 'write',
  'export-to-dir': 'write',
  'import-data': 'write',
  'adopt-legacy': 'write',
  'dismiss-legacy': 'write',
  'send-feedback': 'write',
  batch: 'write',
  'save-profile': 'write',
  'delete-profile': 'write',
})

/** The read-only half of METHOD_KINDS, as the write gate consumes it. */
export const READ_ONLY_METHOD_NAMES = Object.freeze(
  Object.keys(METHOD_KINDS).filter((name) => METHOD_KINDS[name] === 'read'))

/**
 * Request body ceiling for the settings-page route; anything larger is refused
 * with a clean 413.
 *
 * Derived from the entry limits instead of hard-coded, because the two must not
 * drift apart. A fixed 1,000,000 sat BELOW the largest legal payload — 200
 * entries carrying 6,000 characters each is already 1.2 M characters of body —
 * so a maximal store could be exported by this plugin and then never imported
 * back into it: the route rejected the plugin's own export with 413. The factor
 * of two covers JSON string escaping (a `"` or a newline costs two characters);
 * the flat slack covers the `{method,args:{payload:{app,…,data:{entries:[…]}}}}`
 * wrapper.
 */
export const MAX_BODY_CHARS = (MAX_ENTRIES * (MAX_CONTENT + MAX_TITLE + MAX_WHEN + MAX_TAGS_PER_ENTRY * MAX_TAG_LENGTH + 200)
  + MAX_PROFILES * (MAX_PROFILE_CONTENT + MAX_PROFILE_NAME + 200)
  + MAX_SETS * (MAX_SET_NAME + 200)) * 2 + 100_000

/**
 * How many request bodies the route will buffer at once. A body can hold up to
 * MAX_BODY_CHARS characters, so this bound is what keeps concurrent posts from
 * being an unbounded allocation (see the note in the handler).
 */
const MAX_BODY_IN_FLIGHT = 8

/**
 * Every numeric ceiling in one object, published on the snapshot and used by
 * verify.mjs to pin `memory.schema.json` (the hand-edit JSON Schema) to the
 * code. Two sources of truth that must never drift: a schema advertising a
 * larger limit than the loader enforces would let a hand edit be silently
 * truncated while the IDE reported it as valid.
 */
export const LIMITS = Object.freeze({
  formatVersion: FORMAT_VERSION,
  maxEntries: MAX_ENTRIES,
  maxTitle: MAX_TITLE,
  maxContent: MAX_CONTENT,
  maxWhen: MAX_WHEN,
  maxTagsPerEntry: MAX_TAGS_PER_ENTRY,
  maxTagLength: MAX_TAG_LENGTH,
  maxTriggers: MAX_TRIGGERS,
  maxTriggerLength: MAX_TRIGGER_LENGTH,
  maxProfiles: MAX_PROFILES,
  maxProfileName: MAX_PROFILE_NAME,
  maxProfileContent: MAX_PROFILE_CONTENT,
  maxSets: MAX_SETS,
  maxSetName: MAX_SET_NAME,
  minBudget: MIN_BUDGET,
  maxBudget: MAX_BUDGET,
  maxHistory: MAX_HISTORY,
  /** Feedback form ceilings, enforced by lib/mailer.js and mirrored in the panel. */
  maxFeedbackTitle: FEEDBACK_LIMITS.maxTitle,
  maxFeedbackBody: FEEDBACK_LIMITS.maxBody,
  maxFeedbackContact: FEEDBACK_LIMITS.maxContact,
})

/**
 * How long a crashed holder's `memory.json.lock` may block writes before it is
 * stolen. This must exceed the worst-case hold time (tmp write + two copies +
 * rename + a large history snapshot), so a LIVE slow holder is not mistaken for
 * debris and swept mid-write: the reclaim path re-checks stat identity, but a
 * wide margin is cheaper than relying on that.
 */
const LOCK_STALE_MS = 30_000
/** How long a write waits for the cross-process lock before proceeding unlocked. */
const LOCK_WAIT_MS = 2_000
/** Coalescing window for store-directory watcher events before a re-read. */
const WATCH_DEBOUNCE_MS = 250

/* ------------------------------------------------------------------ *
 * Pure helpers (no ctx, fully unit-testable)
 * ------------------------------------------------------------------ */

function clampBudget(value) {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : DEFAULT_BUDGET
  if (n < MIN_BUDGET) return MIN_BUDGET
  if (n > MAX_BUDGET) return MAX_BUDGET
  return n
}

/**
 * Cut a string to `max` UTF-16 units without ever ending on half a surrogate
 * pair.
 *
 * `String.prototype.slice` counts UTF-16 units, so cutting at `max` can land
 * between the high and low half of an emoji or a CJK ext-B character. The
 * orphaned high surrogate is then written to memory.json verbatim (JSON
 * escapes it as \ud83d), renders as U+FFFD in the panel, and is injected into
 * every later prompt. The injection path already backed off one unit; this is
 * the same rule, in ONE place, for every other caller (storage sanitising,
 * single-line titles, history keys).
 */
export function cutText(value, max) {
  if (typeof value !== 'string') return ''
  if (!Number.isFinite(max) || max <= 0) return ''
  if (value.length <= max) return value
  let head = value.slice(0, max)
  const last = head.charCodeAt(head.length - 1)
  if (last >= 0xd800 && last <= 0xdbff) head = head.slice(0, -1)
  return head
}

/**
 * Characters that render as nothing (or as a different ORDER than the bytes
 * say) and therefore must never survive into the injected prompt.
 *
 * The store content is user prose that ends up inside the system prompt, so an
 * invisible character is not a cosmetic wart — it is a place where what the
 * settings page shows and what the model reads diverge:
 *
 *  - U+202A…U+202E / U+2066…U+2069 (bidi embeddings, overrides, isolates) can
 *    reverse the visual order of a run, so `evil` can be displayed as `live`
 *    while the model still reads `evil` — the classic Trojan-Source trick, and
 *    it defeats exactly the review the panel exists for.
 *  - U+200B…U+200F / U+FEFF are zero-width: a word can be split so a keyword
 *    filter, a duplicate check or the user's own eye misses it.
 *  - C0 controls (minus tab and newline) and DEL carry nothing but can break
 *    downstream tooling that assumes prompt text is printable.
 *
 * CR/LF are normalised first, and U+2028/U+2029 become real newlines rather
 * than vanishing, so legitimate multi-line prose is preserved byte-for-byte in
 * meaning while nothing invisible is.
 */
const INVISIBLE_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g

function stripInvisible(value) {
  if (typeof value !== 'string') return ''
  return value
    .split('\u2028').join('\n')
    .split('\u2029').join('\n')
    .replace(INVISIBLE_CHARS, '')
}

function cleanText(value, max) {
  if (typeof value !== 'string') return ''
  const normalised = stripInvisible(value.split('\r\n').join('\n').split('\r').join('\n'))
  return cutText(normalised.trim(), max)
}

/**
 * Collapse a value onto a single line.
 *
 * A title carrying newlines breaks the injected block: the header renders as
 * several lines and the title ends up duplicating the body. This bit the
 * auto-title path, which took the first 40 characters of multi-line content —
 * newlines and all. The full text always survives in `content`.
 */
function singleLine(value, max) {
  return cleanText(value, max)
    .split('\n')
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .join(' ')
}

function makeId() {
  return 'im-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)
}

function makeSetId() {
  return 'st-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)
}

function priorityLabel(value) {
  if (value === 2) return '高'
  if (value === 0) return '低'
  return '普通'
}

/**
 * Normalise an entry's `tags`: a de-duplicated, single-line, capped string
 * array used ONLY by the settings page for grouping/filtering. Tags never
 * appear in the injected block, so they do not touch buildBlock. Exported for
 * tests and reused by the batch "add-tags" path so both merge through one
 * rule. Non-array input (an old/hand-made entry without tags) is simply no
 * tags, not an error; non-string/blank items are dropped; anything past
 * MAX_TAGS_PER_ENTRY is ignored after de-duplication.
 */
export function sanitizeTags(raw) {
  if (!Array.isArray(raw)) return []
  const out = []
  const seen = new Set()
  for (const item of raw) {
    if (typeof item !== 'string') continue
    // Collapse ALL whitespace runs (newlines and repeated spaces) so the same
    // typed label normalises identically whether it came from the editor's
    // tag box, an import, or a hand edit — otherwise "a b" and "a  b" would
    // both survive and fail to de-duplicate.
    const tag = singleLine(item, MAX_TAG_LENGTH).replace(/\s+/g, ' ').trim()
    if (tag === '' || seen.has(tag)) continue
    seen.add(tag)
    if (out.length >= MAX_TAGS_PER_ENTRY) break
    out.push(tag)
  }
  return out
}

/**
 * Normalise one entry's `triggers`: the phrases that promote the entry to
 * 「本轮强制」 when they appear in the user's message this turn. Same rules as
 * tags — single line, whitespace collapsed, de-duplicated, capped — because
 * they are matched case-insensitively against prose the user actually typed.
 * (MAX_TRIGGERS / MAX_TRIGGER_LENGTH are declared with the other ceilings so
 * LIMITS can publish them.)
 */
export function sanitizeTriggers(raw) {
  if (!Array.isArray(raw)) return []
  const out = []
  const seen = new Set()
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const trigger = singleLine(item, MAX_TRIGGER_LENGTH).replace(/\s+/g, ' ').trim()
    if (trigger === '' || seen.has(trigger)) continue
    seen.add(trigger)
    if (out.length >= MAX_TRIGGERS) break
    out.push(trigger)
  }
  return out
}

export function sanitizeEntry(raw) {
  if (raw === null || typeof raw !== 'object') return null
  const title = singleLine(raw.title, MAX_TITLE)
  const content = cleanText(raw.content, MAX_CONTENT)
  if (title === '' && content === '') return null
  return {
    id: typeof raw.id === 'string' && raw.id !== '' ? raw.id.slice(0, 64) : makeId(),
    title: title === '' ? singleLine(content, 40) : title,
    content,
    mode: raw.mode === 'auto' ? 'auto' : 'always',
    when: singleLine(raw.when, MAX_WHEN),
    priority: raw.priority === 2 || raw.priority === 0 ? raw.priority : 1,
    enabled: raw.enabled !== false,
    tags: sanitizeTags(raw.tags),
    triggers: sanitizeTriggers(raw.triggers),
    /**
     * Which instruction set (F13) this entry belongs to. Preserved here — NOT
     * re-derived — because both the loader and the importer need to honour a
     * declared membership; the interactive save path overwrites it with the
     * active set instead (an edit can never move an entry between sets).
     * `normalizeData` guarantees a valid value on everything this plugin
     * serves, so a blank/absent id on a hand-built object means "unattributed"
     * (see inScope), not "no set".
     */
    setId: typeof raw.setId === 'string' && raw.setId !== '' ? raw.setId.slice(0, 64) : '',
    updatedAt: typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now(),
  }
}

/**
 * Normalise one instruction set (F13).
 *
 * Shape: { id, name }. A set carries no content of its own — entries and
 * user profiles point AT it through `setId` — so "switching the active set"
 * never moves a byte of user text, which is what makes the operation safe to
 * perform in one transaction. `id` is stable (it is what every item stores);
 * `name` is a short single-line label. A blank name is rejected (null): unlike
 * an entry, a set has nothing else to derive a label from.
 */
export function sanitizeSet(raw) {
  if (raw === null || typeof raw !== 'object') return null
  const name = singleLine(raw.name, MAX_SET_NAME)
  if (name === '') return null
  return {
    id: typeof raw.id === 'string' && raw.id !== '' ? raw.id.slice(0, 64) : makeSetId(),
    name,
  }
}

/**
 * Normalise one "用户形象" (a fact about the USER, not a role for the model).
 *
 * Shape: { id, name, content, enabled, updatedAt }. `name` is a short single-
 * line topic label ("职业背景"、"沟通偏好"、"性格"、"长期追求"); `content` is
 * the multi-line description. Both blank means the profile is discarded
 * (returns null) the same way a blank entry is. A blank name falls back to the
 * first 20 characters of the content so an unnamed profile is still listable.
 * Exported for tests.
 */
export function sanitizeProfile(raw) {
  if (raw === null || typeof raw !== 'object') return null
  const name = singleLine(raw.name, MAX_PROFILE_NAME)
  const content = cleanText(raw.content, MAX_PROFILE_CONTENT)
  if (name === '' && content === '') return null
  return {
    id: typeof raw.id === 'string' && raw.id !== '' ? raw.id.slice(0, 64) : makeId(),
    name: name === '' ? singleLine(content, 20) : name,
    content,
    enabled: raw.enabled !== false,
    /** Instruction set membership (F13); see the note in sanitizeEntry. */
    setId: typeof raw.setId === 'string' && raw.setId !== '' ? raw.setId.slice(0, 64) : '',
    updatedAt: typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now(),
  }
}

/**
 * The scope decision behind everything that renders or lists items: with a
 * usable `sets` list plus a matching `activeSetId`, only the active set is in
 * scope; without them the store is the legacy single-set shape and everything
 * is in scope.
 *
 * Exported because THREE places must never disagree — the injection planner,
 * the snapshot the settings page renders, and the commands that edit — and a
 * missed filter here is exactly how a 某客户 set would leak into a 个人
 * conversation. One predicate, used three times.
 *
 * The fallback when `activeSetId` names nothing (a hand-edited file): the
 * FIRST set, which is also what normalizeData adopts. That keeps a pure
 * consumer (planInjection called directly, as the tests do) in agreement with
 * the loader instead of inventing a third behaviour.
 */
export function activeScope(data) {
  if (data === null || typeof data !== 'object') return { scoped: false, activeId: '', ids: [] }
  const sets = (Array.isArray(data.sets) ? data.sets : [])
    .filter((set) => set !== null && typeof set === 'object' && typeof set.id === 'string' && set.id !== '')
  if (sets.length === 0) return { scoped: false, activeId: '', ids: [] }
  const wanted = typeof data.activeSetId === 'string' && data.activeSetId !== '' ? data.activeSetId : ''
  const activeId = sets.some((set) => set.id === wanted) ? wanted : sets[0].id
  return { scoped: true, activeId, ids: sets.map((set) => set.id) }
}

/**
 * Whether one entry/profile takes part under a scope from activeScope().
 * An item with no `setId` counts as belonging to the active set, mirroring
 * the loader's stamping rule — an unattributed item must follow the user's
 * current context rather than disappear from both the list and the prompt.
 * The comparison is exact and case-sensitive: set ids are minted here.
 */
export function inScope(item, scope) {
  if (scope === null || typeof scope !== 'object' || scope.scoped !== true) return true
  const id = item !== null && typeof item === 'object' && typeof item.setId === 'string' ? item.setId : ''
  return id === '' || id === scope.activeId
}

/* ------------------------------------------------------------------ *
 * History snapshot naming (F14) — pure, so the format is pinnable
 * ------------------------------------------------------------------ */

/**
 * A filesystem-safe UTC stamp: `20261015T072355123Z`. Fixed width, so plain
 * lexicographic sorting on a filename is chronological sorting — which is what
 * lets the history index sort without reading a single file.
 */
export function historyStamp(epoch) {
  const date = new Date(epoch)
  const pad = (value, width) => String(value).padStart(width, '0')
  return pad(date.getUTCFullYear(), 4) + pad(date.getUTCMonth() + 1, 2) + pad(date.getUTCDate(), 2)
    + 'T' + pad(date.getUTCHours(), 2) + pad(date.getUTCMinutes(), 2) + pad(date.getUTCSeconds(), 2)
    + pad(date.getUTCMilliseconds(), 3) + 'Z'
}

/** This machine's short tag, used so two devices sharing one backup folder stay distinguishable. */
export function deviceTag(rawHostname) {
  const source = typeof rawHostname === 'string' && rawHostname !== '' ? rawHostname : 'unknown'
  const tag = source.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 16)
  return tag === '' ? 'unknown' : tag
}

/**
 * `20261015T072355123Z-r12-laptop.json` — stamp, revision, writing device.
 * The revision is IN the name so a snapshot is identifiable in a plain file
 * listing, and the device tag is sanitised to `[a-z0-9_]` so it can never be
 * confused with the separators.
 */
export function historyFileName(epoch, rev, device) {
  return historyStamp(epoch) + '-r' + (Number.isFinite(rev) ? rev : 0) + '-' + device + '.json'
}

/**
 * What counts as one of OUR snapshots, and what we are therefore allowed to
 * prune or delete. Anything else in the history directory — a hand-made file,
 * another tool's backup, a cloud client's conflict copy — fails this pattern
 * and is left strictly alone.
 */
export const HISTORY_FILE_PATTERN = /^\d{8}T\d{9}Z-r\d+-[a-z0-9_]+(?:\.json)$/

/** The device tag inside a snapshot name, or '' when the name is not ours. */
export function historyDeviceOf(name) {
  if (typeof name !== 'string') return ''
  const match = /-r\d+-([a-z0-9_]+)\.json$/.exec(name)
  return match === null ? '' : match[1]
}

/** The revision inside a snapshot name, or 0 when the name is not ours. */
export function historyRevOf(name) {
  if (typeof name !== 'string') return 0
  const match = /-r(\d+)-[a-z0-9_]+\.json$/.exec(name)
  return match === null ? 0 : Number(match[1])
}

/** The epoch (ms) from a snapshot name's UTC stamp, or 0 when it is not ours. */
export function historyEpochOf(name) {
  if (typeof name !== 'string') return 0
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z-r/.exec(name)
  if (match === null) return 0
  return Date.UTC(
    Number(match[1]), Number(match[2]) - 1, Number(match[3]),
    Number(match[4]), Number(match[5]), Number(match[6]), Number(match[7]),
  )
}

/** Exported for the settings page: the stamp a manual export file carries. */
export function exportFileName(epoch) {
  const stamp = historyStamp(epoch)
  return 'dsh-instruction-memory-' + stamp.slice(0, 8) + '-' + stamp.slice(9, 15) + 'Z.json'
}

/**
 * Which snapshots survive retention, for ONE writing device.
 *
 * Two ceilings apply together: the count (MAX_HISTORY) and a byte budget
 * (MAX_HISTORY_BYTES). Counting alone bounded nothing at the top end — see the
 * constant's note — while a byte budget alone would let a flood of tiny saves
 * grow the directory without limit. The newest snapshot is always kept, even
 * when it alone exceeds the byte budget: a history that prunes its own latest
 * version is worse than a large one.
 *
 * Pure and exported so the policy is unit-testable without writing 32 MB.
 *
 * @param {{ name: string, size: number }[]} items ascending by name (chronological)
 * @returns {{ keep: string[], remove: string[] }} `remove` is oldest-first
 */
export function planHistoryPrune(items, maxCount = MAX_HISTORY, maxBytes = MAX_HISTORY_BYTES) {
  const list = (Array.isArray(items) ? items : [])
    .filter((item) => item !== null && typeof item === 'object' && typeof item.name === 'string' && item.name !== '')
  const keep = []
  let bytes = 0
  for (let index = list.length - 1; index >= 0; index -= 1) {
    const size = Number.isFinite(list[index].size) ? Math.max(0, list[index].size) : 0
    // keep.length === 0 keeps the newest unconditionally (see above).
    if (keep.length === 0 || (keep.length < maxCount && bytes + size <= maxBytes)) {
      keep.push(list[index].name)
      bytes += size
    }
  }
  const kept = new Set(keep)
  return {
    keep,
    remove: list.filter((item) => !kept.has(item.name)).map((item) => item.name),
  }
}

/**
 * Which fields of a raw entry had to be cut to fit the stored limits.
 *
 * `sanitizeEntry` silently enforces MAX_TITLE / MAX_CONTENT / MAX_WHEN, which
 * is fine for the editor (its inputs carry the same maxLength) but wrong for
 * import and hand-edited payloads: a 7,000-character instruction came back
 * stored as 6,000 with no indication that anything was lost, contradicting the
 * plugin's stated rule of never discarding user text without saying so. Callers
 * use this to disclose the cut; the sanitizer itself stays pure and unchanged.
 *
 * @returns the names of the fields that were shortened, in field order.
 */
export function truncatedFields(raw) {
  if (raw === null || typeof raw !== 'object') return []
  const cut = []
  const unlimited = Number.MAX_SAFE_INTEGER
  if (typeof raw.title === 'string' && singleLine(raw.title, unlimited) !== singleLine(raw.title, MAX_TITLE)) cut.push('标题')
  if (typeof raw.content === 'string' && cleanText(raw.content, unlimited) !== cleanText(raw.content, MAX_CONTENT)) cut.push('内容')
  if (typeof raw.when === 'string' && singleLine(raw.when, unlimited) !== singleLine(raw.when, MAX_WHEN)) cut.push('适用场景')
  return cut
}

/** Same disclosure as truncatedFields, but for a profile's name/content. */
export function truncatedProfileFields(raw) {
  if (raw === null || typeof raw !== 'object') return []
  const cut = []
  const unlimited = Number.MAX_SAFE_INTEGER
  if (typeof raw.name === 'string' && singleLine(raw.name, unlimited) !== singleLine(raw.name, MAX_PROFILE_NAME)) cut.push('形象名称')
  if (typeof raw.content === 'string' && cleanText(raw.content, unlimited) !== cleanText(raw.content, MAX_PROFILE_CONTENT)) cut.push('形象内容')
  return cut
}

/** Same disclosure, for an instruction set's name. */
export function truncatedSetFields(raw) {
  if (raw === null || typeof raw !== 'object') return []
  const unlimited = Number.MAX_SAFE_INTEGER
  return typeof raw.name === 'string' && singleLine(raw.name, unlimited) !== singleLine(raw.name, MAX_SET_NAME)
    ? ['配置集名称']
    : []
}

/** JSON.stringify keeps quotes/type visible; the String() tail is for values JSON cannot encode. */
const describeValue = (value) => {
  const text = JSON.stringify(value)
  return typeof text === 'string' ? text : String(value)
}

/**
 * Load a parsed memory file. Returns the sanitized data plus how many array
 * items were discarded (blank entries, or valid ones past the cap). The count
 * is surfaced rather than swallowed because the next save rewrites the file
 * without those items — silently destroying user data is exactly what this
 * plugin must never do.
 *
 * `rev` is the store revision, bumped on every committed write and persisted
 * in the file. Clients echo it back as `baseRev` so a write built on a stale
 * snapshot (another window, another process) can be refused instead of
 * silently overwriting it. Missing (pre-rev files) reads as 0.
 *
 * Format versions: 1 and 2 both load; anything else numeric sets
 * `rejectedVersion` and leaves the data untouched — a future format's fields
 * cannot be best-effort parsed, and adopting a misread would let the next save
 * rewrite the file in the wrong shape. A MISSING version still loads as v1 —
 * the field has been written as 1 since the first release, so absence is an
 * old/hand-made file, not a foreign format.
 *
 * v1 → v2 (F13) is fully automatic and never loses an item: with no usable
 * `sets` list the store gets one 默认 set, and every entry/profile is stamped
 * with its id. Items already naming a set that does not exist are re-attributed
 * to the active set and COUNTED (`reattributed`), because that is a hand edit
 * this loader had to overrule and the user must be told.
 *
 * `optionFixes` lists options the file carried but the loader had to correct
 * (a non-boolean `enabled`, an out-of-range or non-numeric `budgetChars`, a
 * non-string/over-long `backupDir`, an `activeSetId` naming no set). Each is a
 * human-readable "field 原值 → 修正值 (原因)" string, surfaced the same way as
 * `dropped`: the next save persists the corrected values, so the user must be
 * told their hand edit did not survive verbatim.
 */
/**
 * Does this PARSED json carry a store's shape, as opposed to merely being
 * valid JSON?
 *
 * The distinction is load-bearing: a file that parses but is an array, a
 * number, or some other tool's object used to be adopted as "an empty
 * memory" with no warning at all, so the very next save wrote that emptiness
 * back over the user's memory and rotated the result into `.bak`. JSON.parse
 * answering is not the same question as "is this a store", and every place
 * that has to ask the second one now asks it here.
 *
 * @returns 'store' for anything adoptable, 'empty-object' for a truthy but
 *   empty store (`{}`, or only option keys — a hand-cleared file), and
 *   'not-object' / 'not-store' for the two states that must never be adopted.
 */
export function storeShapeVerdict(parsed) {
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return 'not-object'
  // A declared, supported version is enough on its own: `{"version":2}` is a
  // store that happens to be empty (and its formatNote says so), not a
  // foreign file. An unsupported one is handled before this test by the
  // version gate in normalizeData.
  if (typeof parsed.version === 'number' && SUPPORTED_VERSIONS.includes(parsed.version)) return 'store'
  if (Array.isArray(parsed.entries) || Array.isArray(parsed.sets)) return 'store'
  // Every key is one the loader itself understands: `{}` and `{"rev":3}` are
  // empty stores, not somebody else's document.
  const OPTION_KEYS = new Set([
    'version', 'rev', 'enabled', 'disabledUntil', 'budgetChars',
    'backupDir', 'activeSetId', 'entries', 'sets', 'profiles',
  ])
  const keys = Object.keys(parsed)
  if (keys.length === 0 || keys.every((key) => OPTION_KEYS.has(key))) return 'empty-object'
  return 'not-store'
}

function normalizeData(raw) {
  const data = {
    version: FORMAT_VERSION,
    rev: 0,
    enabled: true,
    disabledUntil: 0,
    budgetChars: DEFAULT_BUDGET,
    backupDir: '',
    activeSetId: DEFAULT_SET_ID,
    sets: [],
    entries: [],
    profiles: [],
  }
  const loaded = { data, dropped: 0, droppedProfiles: 0, droppedSets: 0, reattributed: 0, optionFixes: [], formatNote: null }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return loaded
  // A declared version this build does not support is refused whatever its
  // TYPE. The old test was `typeof raw.version === 'number'`, so a file
  // carrying `"2.0"` or `"3"` read as "no version declared" and the next save
  // rewrote it as the current format — the exact downgrade this gate exists
  // to prevent, merely reached through a string.
  if ('version' in raw && raw.version !== null && raw.version !== undefined) {
    if (!(typeof raw.version === 'number' && SUPPORTED_VERSIONS.includes(raw.version))) {
      return {
        data, dropped: 0, droppedProfiles: 0, droppedSets: 0, reattributed: 0, optionFixes: [],
        rejectedVersion: typeof raw.version === 'number' ? raw.version : String(raw.version),
      }
    }
  }
  if (typeof raw.rev === 'number' && Number.isFinite(raw.rev) && raw.rev >= 0) {
    data.rev = Math.round(raw.rev)
  }
  // Hand-edited options the loader has to correct are disclosed, not silently
  // adopted: the next save would otherwise rewrite the file with the fixed
  // values and the user would never learn their edit had been ignored.
  const optionFixes = loaded.optionFixes
  if (typeof raw.enabled === 'boolean') {
    data.enabled = raw.enabled
  } else if ('enabled' in raw) {
    optionFixes.push('enabled ' + describeValue(raw.enabled) + ' → true（需要 true/false）')
  }
  if ('budgetChars' in raw) {
    const clamped = clampBudget(raw.budgetChars)
    if (clamped !== raw.budgetChars) {
      optionFixes.push(typeof raw.budgetChars === 'number' && Number.isFinite(raw.budgetChars)
        ? 'budgetChars ' + raw.budgetChars + ' → ' + clamped + '（有效范围 ' + MIN_BUDGET + '–' + MAX_BUDGET + '）'
        : 'budgetChars ' + describeValue(raw.budgetChars) + ' → ' + clamped + '（需要 ' + MIN_BUDGET + '–' + MAX_BUDGET + ' 的数字）')
    }
    data.budgetChars = clamped
  }
  // Custom backup location (F18). A path is machine-local data, so anything
  // unusable is dropped rather than guessed at — with a disclosure, because a
  // silently ignored path would look like "backups point there" while they do
  // not.
  if (typeof raw.backupDir === 'string') {
    const wanted = raw.backupDir.trim()
    if (wanted.length > MAX_BACKUP_DIR) {
      optionFixes.push('backupDir 超过 ' + MAX_BACKUP_DIR + ' 字符上限 → 已清空')
    } else {
      data.backupDir = wanted
    }
  } else if ('backupDir' in raw && raw.backupDir !== null && raw.backupDir !== '') {
    optionFixes.push('backupDir ' + describeValue(raw.backupDir) + ' → ""（需要字符串路径）')
  }
  // F7 temporary mute. The field is OPTIONAL (the format stays v2): missing
  // means "not paused" and is adopted silently, exactly like a v1 file without
  // sets. Present but not a usable instant is reset to 0 with a disclosure,
  // like every other hand-edited option.
  if ('disabledUntil' in raw) {
    const muteValue = raw.disabledUntil
    if (typeof muteValue === 'number' && Number.isFinite(muteValue) && muteValue >= 0) {
      data.disabledUntil = Math.round(muteValue)
    } else {
      optionFixes.push('disabledUntil ' + describeValue(muteValue) + ' → 0（需要 ≥ 0 的 epoch 毫秒数，0 表示未暂停）')
    }
  }

  // Instruction sets (F13). A missing/blank list means a v1 file (or a hand
  // edit that removed it): synthesise the single 默认 set and record the fact,
  // so the panel can say what happened instead of appearing to have invented a
  // set out of nowhere.
  const rawSets = Array.isArray(raw.sets) ? raw.sets : []
  const seenSetIds = new Set()
  let synthesized = false
  for (const candidate of rawSets) {
    const set = sanitizeSet(candidate)
    if (set === null || data.sets.length >= MAX_SETS) {
      loaded.droppedSets += 1
      continue
    }
    if (seenSetIds.has(set.id)) set.id = makeSetId()
    seenSetIds.add(set.id)
    data.sets.push(set)
  }
  if (data.sets.length === 0) {
    data.sets.push({ id: DEFAULT_SET_ID, name: DEFAULT_SET_NAME })
    synthesized = true
  }
  const rawActive = typeof raw.activeSetId === 'string' ? raw.activeSetId.trim() : ''
  if (rawActive !== '' && data.sets.some((set) => set.id === rawActive)) {
    data.activeSetId = rawActive
  } else {
    data.activeSetId = data.sets[0].id
    if (rawActive !== '') {
      optionFixes.push('activeSetId ' + describeValue(raw.activeSetId) + ' → ' + data.activeSetId + '（没有该配置集）')
    } else if ('activeSetId' in raw && raw.activeSetId !== null) {
      optionFixes.push('activeSetId ' + describeValue(raw.activeSetId) + ' → ' + data.activeSetId + '（需要配置集 id 字符串）')
    }
  }
  const knownSet = (id) => data.sets.some((set) => set.id === id)
  // A silent load is the normal path on a current-format file; everything else
  // is stated outright, because both branches change what the NEXT save writes.
  const declaredVersion = typeof raw.version === 'number' ? raw.version : null
  if (synthesized) {
    loaded.formatNote = '存储文件未包含配置集信息（' + (declaredVersion !== null ? '格式版本 ' + declaredVersion : '未声明格式版本')
      + '），其中的条目与形象已归入「' + DEFAULT_SET_NAME + '」配置集；下次保存时文件将写为格式版本 ' + FORMAT_VERSION
  } else if (declaredVersion !== FORMAT_VERSION) {
    loaded.formatNote = declaredVersion === null
      ? '存储文件未声明格式版本，已按格式版本 ' + FORMAT_VERSION + ' 载入；下次保存时文件将补写版本号'
      : '存储文件为旧版格式（版本 ' + declaredVersion + '），已按格式版本 ' + FORMAT_VERSION + ' 载入；下次保存时文件将写为版本 ' + FORMAT_VERSION
  }

  const list = Array.isArray(raw.entries) ? raw.entries : []
  const seen = new Set()
  for (const candidate of list) {
    const entry = sanitizeEntry(candidate)
    if (entry === null) {
      loaded.dropped += 1
      continue
    }
    if (data.entries.length >= MAX_ENTRIES) {
      loaded.dropped += 1
      continue
    }
    if (seen.has(entry.id)) entry.id = makeId()
    seen.add(entry.id)
    if (entry.setId === '' || !knownSet(entry.setId)) {
      // A blank setId is simply an unfiled item (v1 file, hand-added entry) and
      // files silently; a NON-blank id naming a set that does not exist is a
      // broken reference the loader overrules, and that is counted.
      if (entry.setId !== '') loaded.reattributed += 1
      entry.setId = data.activeSetId
    }
    data.entries.push(entry)
  }
  // User profiles ("用户形象") follow the same tolerant rules: a missing
  // field on an old/hand-made file is just an empty list; blank or
  // over-cap profiles are dropped and counted for disclosure, never adopted
  // silently (the next save rewrites the file without them).
  const profileList = Array.isArray(raw.profiles) ? raw.profiles : []
  const seenProfileIds = new Set()
  for (const candidate of profileList) {
    const profile = sanitizeProfile(candidate)
    if (profile === null || data.profiles.length >= MAX_PROFILES) {
      loaded.droppedProfiles += 1
      continue
    }
    if (seenProfileIds.has(profile.id)) profile.id = makeId()
    seenProfileIds.add(profile.id)
    if (profile.setId === '' || !knownSet(profile.setId)) {
      if (profile.setId !== '') loaded.reattributed += 1
      profile.setId = data.activeSetId
    }
    data.profiles.push(profile)
  }
  return loaded
}

/**
 * The scalar half of the store shape, in ONE place.
 *
 * The boot state, normalizeData, persistableData, cloneData and snapshot() all
 * spell these fields out. A new field added to four of them and forgotten in
 * the fifth is dropped on save, lost on rollback, or invisible to the panel —
 * the boot state's own comment already warns about exactly that drift. The
 * array halves stay explicit because each caller transforms them differently
 * (copy, filter to the active set, or map to {id,name}).
 */
const storeScalars = (data) => ({
  version: FORMAT_VERSION,
  rev: typeof data.rev === 'number' && Number.isFinite(data.rev) && data.rev > 0 ? data.rev : 0,
  enabled: data.enabled === true,
  disabledUntil: typeof data.disabledUntil === 'number' && Number.isFinite(data.disabledUntil) && data.disabledUntil > 0
    ? data.disabledUntil
    : 0,
  budgetChars: clampBudget(data.budgetChars),
  backupDir: typeof data.backupDir === 'string' ? data.backupDir : '',
  activeSetId: data.activeSetId,
})

/**
 * A structural copy of the store, shallow per entry.
 *
 * The mutating commands edit `state.data` in place (push, filter, field
 * assignment), so holding a plain reference is not enough to undo one — the
 * "previous" value would already have changed with it. Entries are flat
 * objects, so one spread per entry is a complete copy, and at the 200-entry cap
 * that is a trivial cost on a path that is already doing a disk write.
 */
function cloneData(data) {
  return {
    ...storeScalars(data),
    sets: (Array.isArray(data.sets) ? data.sets : []).map((set) => ({ ...set })),
    entries: (Array.isArray(data.entries) ? data.entries : []).map((entry) => ({ ...entry })),
    profiles: (Array.isArray(data.profiles) ? data.profiles : []).map((profile) => ({ ...profile })),
  }
}

const droppedEntriesMessage = (count) =>
  count > 0
    ? '存储文件中有 ' + count + ' 条条目未能载入（内容为空或超过 ' + MAX_ENTRIES + ' 条上限）；下次保存时它们将从文件中移除'
    : null

const droppedProfilesMessage = (count) =>
  count > 0
    ? '存储文件中有 ' + count + ' 个用户形象未能载入（名称与内容同时为空或超过 ' + MAX_PROFILES + ' 个上限）；下次保存时它们将从文件中移除'
    : null

const droppedSetsMessage = (count) =>
  count > 0
    ? '存储文件中有 ' + count + ' 个配置集未能载入（名称为空或超过 ' + MAX_SETS + ' 个上限）；下次保存时它们将从文件中移除，其条目会归入当前配置集'
    : null

const reattributedMessage = (count) =>
  count > 0
    ? '存储文件中有 ' + count + ' 项（条目或形象）指向不存在的配置集，已归入当前配置集'
    : null

/**
 * The load-time disclosures for one normalizeData result: dropped entries and
 * corrected hand-edited options, joined with a full-width semicolon.
 * Returns null when neither applies, so callers can assign it directly to
 * `state.storageWarning` (a null means "no warning", not an empty string).
 */
const loadWarnings = (loaded) => {
  const parts = []
  if (typeof loaded.formatNote === 'string' && loaded.formatNote !== '') parts.push(loaded.formatNote)
  const dropped = droppedEntriesMessage(loaded.dropped)
  if (dropped !== null) parts.push(dropped)
  const droppedProfiles = droppedProfilesMessage(loaded.droppedProfiles || 0)
  if (droppedProfiles !== null) parts.push(droppedProfiles)
  const droppedSets = droppedSetsMessage(loaded.droppedSets || 0)
  if (droppedSets !== null) parts.push(droppedSets)
  const reattributed = reattributedMessage(loaded.reattributed || 0)
  if (reattributed !== null) parts.push(reattributed)
  if (Array.isArray(loaded.optionFixes) && loaded.optionFixes.length > 0) {
    parts.push('存储文件中的以下选项值无效，已按规则修正：' + loaded.optionFixes.join('；') + '；下次保存时修正值将写入文件')
  }
  return parts.length > 0 ? parts.join('；') : null
}

/**
 * Hostnames a loopback-bound server may legitimately be reached by.
 *
 * `localhost` is included for people who open the GUI that way; the IPv4-mapped
 * form covers a dual-stack listener reporting the client as `::ffff:127.0.0.1`.
 */
const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '::1', '::ffff:127.0.0.1'])

/**
 * The hostname part of a `Host` header, lower-cased and without its port.
 *
 * `127.0.0.1:8080` -> `127.0.0.1`; `[::1]:8080` -> `::1`; `localhost` -> `localhost`.
 * Exported so the parsing itself can be pinned by tests.
 *
 * HTTP requires IPv6 literals in Host to wear brackets, so the bracketed
 * form is the one real traffic uses; the bare form still has to parse instead
 * of being chopped at the last colon (the old code turned a bare `::1` into
 * `:`, which never matched the loopback set). A bare value carrying MORE than
 * one colon is an IPv6 literal with no port — with at most one colon it is
 * host:port.
 */
export function hostnameOf(value) {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim().toLowerCase()
  if (trimmed === '') return ''
  // A single trailing dot is the FQDN spelling of the SAME name (`localhost.`,
  // `127.0.0.1.`). Browsers and some proxies emit it, and leaving it in made
  // the loopback check fail closed — the panel 403'd against its own host. The
  // dot is not a bypass either way (the guard is an allowlist), so normalising
  // it is strictly a compatibility fix.
  const stripTrailingDot = (name) => (name.endsWith('.') ? name.slice(0, -1) : name)
  if (trimmed.startsWith('[')) {
    const end = trimmed.indexOf(']')
    return stripTrailingDot(end === -1 ? trimmed.slice(1) : trimmed.slice(1, end))
  }
  // Unbracketed IPv6 literal: the colons are part of the address, not a port.
  if (trimmed.indexOf(':') !== trimmed.lastIndexOf(':')) return stripTrailingDot(trimmed)
  const colon = trimmed.lastIndexOf(':')
  return stripTrailingDot(colon === -1 ? trimmed : trimmed.slice(0, colon))
}

/**
 * Normalise a hostname the same way on BOTH sides of the Origin comparison.
 *
 * `new URL('http://[::1]:8080').hostname` keeps the brackets (`[::1]`), while
 * `hostnameOf('[::1]:8080')` strips them (`::1`) — comparing the two raw forms
 * rejected every same-origin request that reached the GUI over IPv6 loopback.
 * Strip one surrounding pair of brackets here so both sides spell an IPv6
 * literal identically.
 */
const normalizeHostname = (value) => (
  typeof value === 'string' && value.startsWith('[') && value.endsWith(']') && value.length >= 2
    ? value.slice(1, -1)
    : value
)

/**
 * Expand an IPv6 literal to eight lower-cased zero-padded groups, translating a
 * trailing embedded IPv4 suffix to two hex groups. Returns null for anything
 * that is not a valid literal.
 *
 * Needed because the two sides of the Origin check spell the SAME address
 * differently: a browser sends Host `[::ffff:127.0.0.1]` while the URL parser
 * canonicalises Origin to `[::ffff:7f00:1]` — text comparison says these are
 * different; address comparison must say they are the same.
 */
export function canonicalIp(value) {
  if (typeof value !== 'string') return null
  let addr = normalizeHostname(value.trim().toLowerCase())
  const percent = addr.indexOf('%')
  if (percent !== -1) addr = addr.slice(0, percent)
  if (isIP(addr) === 4) {
    return 'v4:' + addr.split('.').map((part) => Number(part)).join('.')
  }
  if (isIP(addr) !== 6) return null

  // Translate a trailing dotted-quad (e.g. ::ffff:127.0.0.1) into two groups.
  const v4 = /(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(addr)
  if (v4 !== null) {
    const octets = v4[1].split('.').map((part) => Number(part))
    if (octets.some((octet) => octet > 255)) return null
    const prefix = addr.slice(0, v4.index)
    const hi = (octets[0] << 8 | octets[1]).toString(16)
    const lo = (octets[2] << 8 | octets[3]).toString(16)
    // Keep the trailing ':' of the prefix as the separator before the two
    // translated groups; it may also be the second ':' of a '::' compression,
    // which must survive (so do not strip a leading colon afterwards).
    addr = (prefix.endsWith(':') ? prefix : prefix + ':') + hi + ':' + lo
  }

  const halves = addr.split('::')
  if (halves.length > 2) return null
  if (halves.length === 1) {
    const groups = halves[0].split(':')
    if (groups.length !== 8 || groups.some((group) => !/^[0-9a-f]{1,4}$/i.test(group))) return null
    return groups.map((group) => parseInt(group, 16).toString(16).padStart(4, '0')).join(':')
  }
  const [leftRaw, rightRaw] = halves
  const left = leftRaw === '' ? [] : leftRaw.split(':')
  const right = rightRaw === '' ? [] : rightRaw.split(':')
  const missing = 8 - left.length - right.length
  if (missing < 0) return null
  const groups = left.concat(Array(missing).fill('0'), right)
  if (groups.length !== 8 || groups.some((group) => !/^[0-9a-f]{1,4}$/i.test(group))) return null
  return groups.map((group) => parseInt(group, 16).toString(16).padStart(4, '0')).join(':')
}

/** Whether two hostnames are the same endpoint: exact text or same IP literal. */
const sameHostname = (a, b) => {
  if (a === b) return true
  const ca = canonicalIp(a)
  const cb = canonicalIp(b)
  return ca !== null && cb !== null && ca === cb
}

/** Loopback by exact name or by equivalent IP spelling (mapped/hex forms). */
const isLoopbackName = (name) => {
  if (LOOPBACK_HOSTNAMES.has(name)) return true
  const canonical = canonicalIp(name)
  if (canonical === null) return false
  for (const known of LOOPBACK_HOSTNAMES) {
    const knownCanonical = canonicalIp(known)
    if (knownCanonical !== null && knownCanonical === canonical) return true
  }
  return false
}

/**
 * Whether a bind address accepts every local address instead of naming one.
 *
 * Only a concrete bind address tells us which authority a legitimate client
 * must use; `0.0.0.0`, `::` (and the empty default) tell us nothing, because the
 * client may legitimately have reached any of this machine's addresses.
 */
export function isWildcardBindHost(value) {
  const name = normalizeHostname(String(value === undefined || value === null ? '' : value).trim().toLowerCase())
  if (name === '' || name === '*' || name === '0.0.0.0') return true
  const canonical = canonicalIp(name)
  return canonical !== null && /^(:?0{4}:){7}0{4}$/.test(canonical)
}

/**
 * Why the settings-page route checks `Host`, `Origin` and `Sec-Fetch-Site` at
 * all, when it already refuses any content-type that is not
 * `application/json`.
 *
 * The content-type rule stops a cross-site form post, and no CORS headers are
 * sent so a cross-origin `fetch` with a JSON body dies in preflight. Both
 * defences assume the browser sees the request as *cross-origin*. DNS
 * rebinding removes that assumption: a page served from `evil.com` whose DNS
 * is re-pointed at 127.0.0.1 is, to the browser, same-origin with the server it
 * then talks to — so no preflight happens, the JSON content-type is allowed,
 * and the plugin would happily rewrite the user's long-lived instructions,
 * which are injected into every later prompt. The one thing the attacker cannot
 * change is the `Host` header the browser sends: it still carries `evil.com`.
 *
 * So when the server is bound to loopback (the default) the route requires a
 * loopback `Host`. An operator who binds a non-loopback address (`0.0.0.0`,
 * `::`, or a concrete one) has deliberately published the server beyond this
 * machine, where no Host value can be known in advance — the check is disabled
 * there rather than breaking every legitimate client, and that trade-off is
 * documented in the README.
 *
 * `Sec-Fetch-Site` adds a second browser-only signal (absent from curl, Node,
 * and pre-2020 browsers, which is exactly why it can only ADD rejections, never
 * replace the checks above): a modern browser stamps every request with it, so
 * a page at evil.com talking to this route — even through tricks that drop the
 * `Origin` header — still says `cross-site`.
 *
 * `same-site` is refused too, but ONLY on a guarded (loopback-bound) server.
 * Schemeful same-site ignores the port, so `same-site` is also what a page at
 * 127.0.0.1:5555 — any other local app, or a rebinding page that landed on a
 * different port — sends when it talks to this route. The hostname comparison
 * below cannot see that difference (it deliberately ignores ports), so
 * `same-site` used to sail straight through and let any local origin rewrite
 * long-lived instructions. On loopback the GUI and the route are always the
 * same origin, so nothing legitimate is lost. On a non-loopback bind the server
 * may sit behind a proxy that legitimately rewrites ports, so the same-site
 * rule is left off there and the README documents the trade-off.
 *
 * When the server is bound to a CONCRETE address (`--host 192.168.1.5`), that
 * address — not the request's `Host` header — is the authority a browser had to
 * use, so `Origin` must match it. Comparing `Origin` with `Host` is worthless
 * there: both are attacker-controlled, so a published deployment used to accept
 * `Host: attacker.example` plus `Origin: attacker.example`. Wildcard binds keep
 * the old comparison, because the address the client used is unknowable then.
 */
/**
 * Parse the trusted-host list into canonical hostnames.
 *
 * Accepts what an operator actually types: a bare `app.example`, a full
 * origin (`https://app.example:8443`), bracketed IPv6, comma or whitespace
 * separated. Everything is folded to the same lowercase, bracket-free,
 * port-free form `hostnameOf()`/`normalizeHostname()` produce, so a trusted
 * entry compares equal to a parsed `Host` or `Origin` without further work.
 *
 * @param {string|string[]} value raw environment value or an array.
 * @returns {string[]} canonical hostnames, deduplicated, order preserved.
 */
export function normalizeTrustedHosts(value) {
  const raw = Array.isArray(value) ? value.join(',') : typeof value === 'string' ? value : ''
  const out = []
  for (const piece of raw.split(',')) {
    let text = piece.trim()
    if (text === '') continue
    // A full origin is common in copy-pasted docs; keep only its host.
    const scheme = text.indexOf('://')
    if (scheme !== -1) {
      try {
        text = new URL(text).hostname
      } catch {
        text = text.slice(scheme + 3)
      }
    }
    text = text.replace(/^\/+/, '')
    const slash = text.indexOf('/')
    if (slash !== -1) text = text.slice(0, slash)
    // hostnameOf() already drops a port and the IPv6 brackets.
    const name = hostnameOf(text)
    if (name === '') continue
    if (!out.includes(name)) out.push(name)
  }
  return out
}

/** Is this canonical hostname one the operator explicitly trusted? */
function isTrustedHostName(name, trusted) {
  return name !== '' && Array.isArray(trusted) && trusted.includes(name)
}

export function requestOriginVerdict(headers, guarded, expectedHostname = '', trustedHosts = []) {
  const trusted = Array.isArray(trustedHosts) ? trustedHosts : []
  const read = (name) => {
    if (headers === null || typeof headers !== 'object') return ''
    const value = headers[name]
    return typeof value === 'string' ? value : ''
  }
  const requestHost = read('host').trim().toLowerCase()
  const requestHostname = hostnameOf(requestHost)

  if (guarded && !isLoopbackName(requestHostname) && !isTrustedHostName(requestHostname, trusted)) {
    return { ok: false, reason: 'Host 头不是回环地址（可能是 DNS 重绑定攻击）：' + (requestHost === '' ? '(缺失)' : requestHost) }
  }

  const fetchSite = read('sec-fetch-site').trim().toLowerCase()
  if (fetchSite === 'cross-site') {
    return { ok: false, reason: '请求被浏览器标记为跨站（Sec-Fetch-Site: cross-site）' }
  }
  if (guarded && fetchSite === 'same-site') {
    return { ok: false, reason: '请求来自同一站点但不同源（Sec-Fetch-Site: same-site），回环服务只接受同源请求' }
  }

  const origin = read('origin').trim()
  if (origin !== '') {
    let originHostname = ''
    let originPort = null
    try {
      // URL.hostname keeps the brackets on an IPv6 literal; normalizeHostname
      // takes them off so it can meet the bracket-free Host parsing on equal
      // terms.
      const parsed = new URL(origin)
      originHostname = normalizeHostname(parsed.hostname.toLowerCase())
      originPort = parsed.port
    } catch {
      originHostname = ''
    }
    // Compare hostnames, not host:port: a proxy may rewrite the port, and the
    // hostname is the part rebinding actually attacks. `Origin: null`
    // (sandboxed iframe, file://) parses to no hostname and is refused.
    // Canonical IP comparison covers the two spellings of one address:
    // ::1 vs [::1], and ::ffff:127.0.0.1 vs ::ffff:7f00:1.
    // On a NON-loopback bind the request's own Host header proves nothing: it is
    // attacker-controlled and the loopback allowlist is off, so the Origin is
    // held to the concrete address the server actually bound instead.
    //
    // On a loopback bind the allowlist has already restricted Host to loopback
    // names, and aliasing is legitimate there: a client may reach the same
    // server as ::1, 127.0.0.1 or ::ffff:127.0.0.1, and comparing Origin to Host
    // is what keeps those spellings working (the mapped/hex forms canonicalise).
    const expected = !guarded && typeof expectedHostname === 'string' ? expectedHostname : ''
    const authority = expected !== '' ? expected : requestHostname
    if (originHostname === '' || (!sameHostname(originHostname, authority) && !isTrustedHostName(originHostname, trusted))) {
      return {
        ok: false,
        reason: expected !== ''
          ? 'Origin 与服务端绑定的地址不一致：' + origin + '（绑定 ' + expected + '）'
          : 'Origin 与 Host 不同源：' + origin,
      }
    }
    // On loopback the port IS part of the origin, and a different local port is
    // a different application: refuse it when both sides state one. Skipped on
    // a non-loopback bind, where a proxy may legitimately translate the port,
    // and skipped when the Host states none — an absent port is unknown, not
    // port 80, and refusing on that guess would break a loopback proxy that
    // strips it. Default ports compare equal to no port (URL.port omits them).
    const originPortValue = originPort === '80' || originPort === '443' ? '' : originPort
    const hostPortValue = requestPortOf(requestHost)
    if (guarded && originPortValue !== null && originPortValue !== ''
      && hostPortValue !== '' && originPortValue !== hostPortValue) {
      return { ok: false, reason: 'Origin 端口与 Host 端口不一致：' + origin }
    }
  }

  return { ok: true, reason: null }
}

/**
 * The media type of a Content-Type header, lowercased, without parameters.
 *
 * `text/plain; note=application/json` has media type `text/plain`; a substring
 * test would have called it JSON.
 *
 * Node joins repeated headers with `, `, so a gateway that forwards its own
 * `Content-Type` alongside the client's produces
 * `application/json, text/plain`. The first value is the effective one, and
 * taking it keeps a duplicated header from being refused as a wrong type.
 */
function mediaTypeOf(headerValue) {
  if (typeof headerValue !== 'string') return ''
  const first = headerValue.indexOf(',')
  const withoutList = first === -1 ? headerValue : headerValue.slice(0, first)
  const semicolon = withoutList.indexOf(';')
  const mediaType = semicolon === -1 ? withoutList : withoutList.slice(0, semicolon)
  return mediaType.trim().toLowerCase()
}

/**
 * The port stated by a `Host` header, or '' when none is (which is also what
 * URL.port reports for a default port, so the two compare equal).
 */
function requestPortOf(hostHeader) {
  const value = typeof hostHeader === 'string' ? hostHeader.trim() : ''
  const closing = value.lastIndexOf(']')
  const rest = closing === -1 ? value : value.slice(closing + 1)
  // A bare IPv6 literal (`::1`) carries no brackets and several colons: its
  // last colon belongs to the address, not to a port. RFC 7230 requires the
  // brackets, but this tolerant reader must not invent port "1" out of `::1`
  // and then refuse an Origin that states no port at all.
  if (closing === -1 && (rest.match(/:/g) || []).length > 1) return ''
  const index = rest.lastIndexOf(':')
  const port = index === -1 ? '' : rest.slice(index + 1).trim()
  // URL.port is '' for a scheme's default port, so `Host: x:80` must compare
  // equal to `Origin: http://x`.
  return port === '80' || port === '443' ? '' : port
}

/**
 * Defuse text that would read as OUR OWN structure instead of as the user's
 * prose (A2).
 *
 * The injected block distinguishes "this is the harness speaking" from "this is
 * what the user typed" only by its own headings and entry prefixes. Anyone who
 * can write the store (the settings page, a hand edit, an import, or the model
 * itself through the same-permission file path the README documents) can paste
 * `## 用户长期指令记忆（Instruction Memory）` or `[始终｜优先级 高]` into
 * `content`, and the model then sees two headings of which one is forged: a
 * fabricated priority, or a fabricated "system" section that the store's own
 * renderer never produced.
 *
 * Only the markers that NAME this plugin's blocks are neutralised, and only at
 * the start of a line, so ordinary Markdown (`## 实验步骤`) and ordinary
 * bracketed prose survive untouched. The marker character is swapped for a
 * full-width look-alike: the text stays readable to the user, but it can no
 * longer equal the token the model was told to trust.
 */
const FORGED_HEADING = /^([ \t]*)(#{1,6})([ \t]*)(用户长期指令记忆|关于用户（用户形象）|关于用户|用户形象)/gm
/**
 * Every tag `formatEntry()` can emit must appear here. v1.6.0 started emitting
 * 「本轮强制」 and left it out, which broke the invariant "the set of tags we
 * PRINT is a subset of the tags we NEUTRALISE": a pasted or imported line
 * reading `[本轮强制｜优先级 高] …` survived verbatim and read to the model
 * exactly like a structural line this plugin produced. Keep the two lists in
 * lockstep — smoke-test enumerates them and asserts it.
 */
const ENTRY_TAGS = ['始终', '本轮强制', '条件必做', '按需']
const FORGED_ENTRY_PREFIX = new RegExp(
  '^([ \\t]*)\\[(' + ENTRY_TAGS.join('|') + ')(｜优先级)', 'gm')

function neutralizeForgedStructure(value) {
  if (typeof value !== 'string' || value === '') return value
  return value
    // A hand-written copy of the envelope would close the section early and put
    // everything after it outside the block the model was told to trust, which
    // is the whole point of having an envelope. Full-width brackets keep the
    // text readable while making the token unusable.
    .replace(/<\s*(\/?)\s*user-instruction-memory\s*>/gi,
      (match, slash) => '〔' + (slash === '/' ? '/' : '') + 'user-instruction-memory〕')
    .replace(FORGED_HEADING, '$1＃$3$4')
    .replace(FORGED_ENTRY_PREFIX, '$1［$2$3')
}

/**
 * The delimiters around the whole injected section (A2).
 *
 * A heading alone cannot tell the model where this block ends: the section had
 * no closing token, so a content line shaped like the start of something else
 * read as if it were still inside the user's memory. The envelope gives the
 * section an unambiguous start and end that ordinary prose cannot produce by
 * accident, and `neutralizeForgedStructure` keeps a hand-written copy of it from
 * being reproduced inside `content`.
 *
 * The cost is reserved against the character budget in planInjection, so the
 * `text.length <= budget` invariant the panel shows the user still holds.
 */
const MEMORY_ENVELOPE_OPEN = '<user-instruction-memory>\n'
const MEMORY_ENVELOPE_CLOSE = '\n</user-instruction-memory>'

function formatEntry(entry, tag) {
  const lines = ['[' + tag + '｜优先级 ' + priorityLabel(entry.priority) + '] ' + entry.title]
  if (entry.mode === 'auto' && entry.when !== '') lines.push('出现以下情形时必须执行，不得跳过：' + entry.when)
  lines.push(neutralizeForgedStructure(entry.content))
  return lines.join('\n')
}

/**
 * Build the injection plan: the exact text assembled into the system prompt
 * PLUS the per-entry decisions behind it, so the settings page can show how
 * much of the character budget is in use and flag the enabled entries the
 * current budget leaves out.
 *
 * Deliberately deterministic: identical memory produces a byte-identical
 * plan on every step, so the prompt prefix stays cacheable across a session.
 *
 * Returned shape:
 *   {
 *     text:        string  — exactly what buildBlock() returns
 *     budget:      number  — the clamped budgetChars in effect
 *     activeCount: number  — enabled, non-blank candidates considered
 *     included:    [{ id, chars, truncated }] — entries that reach the prompt,
 *                    in consideration order (始终 first, then 按需; within
 *                    each, priority desc then updatedAt desc); chars is the
 *                    rendered length of that entry's block (its cut length
 *                    when truncated)
 *     omitted:     [{ id, chars }] — active entries the budget could not fit;
 *                    chars is the full rendered block length they would need
 *   }
 *
 * Disabled or blank entries are candidates for neither list: they are not
 * competing for the budget at all. When nothing renders, `text` is '' and
 * `included` is [] even though `budget` still reports the effective ceiling.
 */
/**
 * The persona ("用户形象") preamble. One fixed header whether one or several
 * profiles are active: each is a SIDE of the same user (background, tastes,
 * personality, goals), so there is no "play multiple roles" framing. The
 * wording deliberately demotes the whole section to a tilt on framing —
 * correctness, completeness and the question itself always win.
 */
const PERSONA_HEADER = [
  '## 关于用户（用户形象）',
  '以下是用户本人提供的个人形象信息，描述其身份背景、喜好、性格与追求，不是要求你扮演的角色。请在保证回答正确、完整、客观且紧扣问题本身的前提下，结合这些信息调整解释的深浅、详略、举例与建议的侧重；不得为了迎合这些信息而改变事实、省略必要的风险提示或偏离问题核心；与当前问题无关时直接忽略。',
  '',
].join('\n')

/**
 * Build the persona section from enabled profiles with non-empty content, in
 * stored order. Returns the rendered text plus one { id, name, chars } item
 * per rendered profile, in the same shape the snapshot exposes. Deterministic:
 * no timestamps, no counts, identical profiles in produce byte-identical
 * text. An empty/disabled set renders to '' so callers can join unconditionally.
 */
function buildProfilesBlock(profiles, budget) {
  const active = (Array.isArray(profiles) ? profiles : [])
    .filter((profile) => profile !== null && typeof profile === 'object'
      && profile.enabled === true
      && typeof profile.content === 'string' && profile.content !== '')
  if (active.length === 0) return { text: '', profiles: [], chars: 0 }
  /**
   * The persona section is BOUNDED, and it is bounded by the same number the
   * panel calls 注入字数上限.
   *
   * It used to be unbounded: `content` is sanitised at 4000 chars per profile
   * but nothing capped how many profiles, or their total, could reach the
   * prompt. A dozen filled profiles therefore injected ~50k chars before the
   * entry budget was even consulted — the one number the user was told to tune
   * did not apply to the largest part of the block. `budget` is what is LEFT
   * after the persona section in planInjection, so the two together never
   * exceed the configured ceiling.
   */
  const cap = Math.min(
    MAX_PROFILE_INJECT_CHARS,
    Number.isFinite(budget) && budget > 0 ? Math.floor(budget) : MAX_PROFILE_INJECT_CHARS,
  )
  const footerFor = (count) => (count === 0
    ? ''
    : '\n\n（另有 ' + count + ' 个形象因注入字数上限未包含，可在「设置 → 指令记忆」中精简其内容。）')
  const blocks = []
  const items = []
  let used = PERSONA_HEADER.length + 1
  for (const profile of active) {
    const name = typeof profile.name === 'string' && profile.name !== ''
      ? profile.name
      : singleLine(profile.content, 20)
    const id = typeof profile.id === 'string' ? profile.id : ''
    const block = '### ' + name + '\n' + neutralizeForgedStructure(profile.content)
    const sep = blocks.length === 0 ? 0 : 2
    // Reserve the omission footer up front: the disclosure must never be the
    // thing squeezed out by the profiles that caused it. Reserve the WORST
    // CASE (every profile omitted), not `omitted + 1`: the footer grows with
    // the omitted count, so reserving one-more-than-now under-reserves by one
    // character per extra digit and the finished section can exceed `cap`.
    const reserve = footerFor(active.length).length
    const room = cap - used - sep - reserve
    if (block.length <= room) {
      blocks.push(block)
      items.push({ id, name, chars: block.length })
      used += sep + block.length
      continue
    }
    // Too big for the room left: keep a truncated head (never splitting a
    // surrogate pair) and drop the rest, so the section stays informative
    // instead of silently vanishing.
    const note = '\n…（此形象因注入字数上限被截断）'
    const fit = room - note.length
    if (fit > 40) {
      const head = cutText(block, fit)
      blocks.push(head + note)
      items.push({ id, name, chars: head.length + note.length, truncated: true })
      used += sep + head.length + note.length
    }
    break
  }
  const text = PERSONA_HEADER + '\n' + blocks.join('\n\n') + footerFor(Math.max(0, active.length - blocks.length))
  return { text, profiles: items, chars: text.length }
}

/**
 * The disclosure line for entries the budget left out. Shared by the entry
 * plan and by `planInjection`, because a persona section can consume the whole
 * budget and leave the entries with nothing: in that case the entry plan's own
 * text is empty, so its footer would never reach the prompt and the model would
 * silently lose the user's instructions while the persona block still rendered.
 */
export function entryOmittedFooter(count) {
  return count === 0
    ? ''
    : '\n\n（另有 ' + count + ' 条指令因注入字数上限未包含，可在「设置 → 指令记忆」中提高上限或调低其优先级。）'
}

/**
 * The entry half of the plan: the existing instruction block with its budget
 * trimming. Kept as the inner function so planInjection can prepend the
 * persona section without touching (and risking) the trimming logic.
 */
const NO_FORCED = new Set()

/**
 * The identity of a forced entry: `setId\0id`, the same key the rest of the
 * store uses for cross-set bookkeeping. A bare `id` would let a trigger
 * configured in set B promote an entry with the same id in set A, which is
 * exactly the set isolation (F13) this plugin promises.
 */
export function forcedKey(item) {
  const setId = item !== null && typeof item === 'object' && typeof item.setId === 'string' ? item.setId : ''
  const id = item !== null && typeof item === 'object' && typeof item.id === 'string' ? item.id : ''
  return setId + '\u0000' + id
}

function planEntries(data, budget, forcedIds = NO_FORCED) {
  const blank = () => ({ text: '', activeCount: 0, included: [], omitted: [] })
  if (data === null || typeof data !== 'object' || data.enabled !== true) return blank()
  const active = (Array.isArray(data.entries) ? data.entries : [])
    .filter((entry) => entry.enabled === true && entry.content !== '')
  if (active.length === 0) return blank()
  active.sort((a, b) => (b.priority - a.priority) || (b.updatedAt - a.updatedAt))

  // Richest preamble that still leaves room for one real entry plus the
  // worst-case omission footer. A tight budget degrades the preamble instead of
  // silently injecting nothing.
  const HEADERS = [
    [
      '## 用户长期指令记忆（Instruction Memory）',
      '以下条目由用户在 DSH 设置 →「指令记忆」中长期保存，属于本次及后续所有对话的既有要求，请在回答、推理与执行任务时遵守；它们不覆盖系统与安全规则。',
      '· [始终] 条目必须无条件遵守。',
      '· [条件必做] 条目在「适用情形」出现时必须执行；跳过须在回答中说明原因。',
      '· [本轮强制] 条目因本轮消息命中触发情形而临时提升，效力等同 [条件必做]；提升从命中之后的下一次注入开始生效（不追溯已发出的请求），到本回合结束为止。',
      '· 条目之间冲突时，优先遵守优先级更高或更具体的一条；无法判断时向用户确认。',
      '',
    ].join('\n'),
    [
      '## 用户长期指令记忆（Instruction Memory）',
      '[始终] 条目无条件遵守；[条件必做] 条目在适用情形出现时必须执行；[本轮强制] 为命中触发情形后的临时提升，从下一次注入起生效。',
      '',
    ].join('\n'),
    '## 用户长期指令记忆\n',
  ]
  const footerFor = entryOmittedFooter

  const MIN_ROOM = 80
  let header = HEADERS[HEADERS.length - 1]
  for (const candidate of HEADERS) {
    if (candidate.length + MIN_ROOM + footerFor(1).length <= budget) {
      header = candidate
      break
    }
  }

  const blocks = []
  const included = []
  const omittedPlan = []
  let used = header.length
  let omitted = 0

  const consider = (entry, tag) => {
    const block = formatEntry(entry, tag)
    // Reserve the footer up front so a disclosure can never be squeezed out by
    // the very entries that caused it. Worst case again: every entry omitted.
    const reserve = footerFor(active.length).length
    if (used + block.length + 2 + reserve <= budget) {
      used += block.length + 2
      blocks.push(block)
      included.push({ id: entry.id, chars: block.length, truncated: false })
      return
    }
    // The first entry always gets in, truncated if the budget demands it: a
    // memory that loads and then injects nothing is worse than a short one.
    if (blocks.length === 0) {
      const room = budget - used - 2 - reserve
      const note = '\n…（本条因注入字数上限被截断）'
      if (room > note.length + 20) {
        // cutText backs off one UTF-16 unit when the cut would land between a
        // surrogate pair, so the truncation point can never end on the broken
        // half of an emoji or CJK ext-B character.
        const head = cutText(block, room - note.length)
        const body = head + note
        blocks.push(body)
        used += body.length + 2
        included.push({ id: entry.id, chars: body.length, truncated: true })
        return
      }
    }
    omitted += 1
    omittedPlan.push({ id: entry.id, chars: block.length })
  }

  for (const entry of active) if (entry.mode === 'always') consider(entry, '始终')
  for (const entry of active) {
    if (entry.mode === 'always') continue
    consider(entry, forcedIds.has(forcedKey(entry)) ? '本轮强制' : '条件必做')
  }

  if (blocks.length === 0) {
    return { text: '', budget, activeCount: active.length, included: [], omitted: omittedPlan }
  }
  return {
    text: header + blocks.join('\n\n') + footerFor(omitted),
    budget,
    activeCount: active.length,
    included,
    omitted: omittedPlan,
  }
}

/**
 * Compose the full injected section: the persona block ("关于用户", when at
 * least one profile is enabled) followed by the existing instruction block.
 *
 * Returned shape extends the entry plan with:
 *   profiles:    [{ id, name, chars }] — rendered persona profiles, in order
 *   profileChars: total characters of the persona section (0 when none)
 *   entryChars:  length of the entry half alone
 *
 * Guarantees:
 *  - zero enabled profiles => the result is byte-identical to the old
 *    entries-only plan (existing tests pin this);
 *  - personas are NOT subject to the entry budget — the budget/included/
 *    omitted fields still describe instructions only, and an identity is
 *    never silently trimmed;
 *  - a profile-only store (no instructions) still injects, and the master
 *    `enabled` switch suppresses both halves as before.
 */
/**
 * F7 temporary mute: a store-level pause with an expiry. `disabledUntil` is an
 * epoch-ms instant; while it lies in the future (and the master switch is on)
 * the store is muted. The wall clock is only the DEFAULT: both this and the
 * render entry points take `now`, so a fixed clock reproduces the same bytes
 * and tests pin the behaviour without waiting.
 */
export function isMuted(data, now = Date.now()) {
  return data !== null && typeof data === 'object' && data.enabled === true
    && typeof data.disabledUntil === 'number' && Number.isFinite(data.disabledUntil)
    && data.disabledUntil > now
}

/**
 * The lapsed-mute decision the host timer acts on: a mute whose instant has
 * passed needs the section re-registered (and a snapshot pushed), but writes
 * NOTHING — expiry is a state change, not a save; the store file and its rev
 * stay untouched, and the stale value is simply ignored until the next real
 * write rewrites the file without it.
 */
export function muteExpired(data, now = Date.now()) {
  return data !== null && typeof data === 'object' && data.enabled === true
    && typeof data.disabledUntil === 'number' && Number.isFinite(data.disabledUntil)
    && data.disabledUntil > 0 && data.disabledUntil <= now
}

export function planInjection(data, now = Date.now(), forcedIds = NO_FORCED) {
  const budget = clampBudget(data !== null && typeof data === 'object' ? data.budgetChars : undefined)
  const blank = () => ({
    text: '', budget, activeCount: 0, included: [], omitted: [],
    profiles: [], profileChars: 0, entryChars: 0,
  })
  if (data === null || typeof data !== 'object' || data.enabled !== true) return blank()
  // F7 temporary mute: while the pause is live the plan is EXACTLY the
  // enabled:false plan — same fields, same empty text — so the prompt section
  // disappears and the prompt is byte-identical to a deployment without this
  // plugin.
  if (isMuted(data, now)) return blank()
  /**
   * The set filter (F13) is applied HERE, at the one place both the rendered
   * text and the budget decision are produced, so no caller can inject an
   * inactive set by accident. A store with no `sets` at all is the legacy
   * single-set shape and is injected whole (see activeScope).
   */
  const scope = activeScope(data)
  const scoped = {
    ...data,
    entries: (Array.isArray(data.entries) ? data.entries : []).filter((entry) => inScope(entry, scope)),
    profiles: (Array.isArray(data.profiles) ? data.profiles : []).filter((profile) => inScope(profile, scope)),
  }
  /**
   * Persona first, then entries with whatever budget is LEFT. The persona
   * section used to be prepended outside the budget entirely, so the rendered
   * block could exceed 注入字数上限 by the size of the whole persona section.
   * Giving it the first claim and the entries the remainder keeps the total
   * honest: text.length <= budget for every store shape.
   */
  // Worst-case entry disclosure, plus the 2-char separator the two halves are
  // joined with: if the persona section took the whole budget, every entry
  // would be dropped and its footer still has to fit.
  const JOIN = '\n\n'.length
  // The envelope costs characters, so it comes out of the budget BEFORE the
  // persona and the entries spend it. `text.length <= budget` is the one
  // invariant the panel shows the user; an envelope added on top would break it
  // silently, and reserving afterwards would only move the overshoot into the
  // persona, which is never trimmed.
  const envelopeCost = MEMORY_ENVELOPE_OPEN.length + MEMORY_ENVELOPE_CLOSE.length
  const innerBudget = Math.max(0, budget - envelopeCost)
  const activeEntryCount = (scoped.entries || []).filter((entry) => entry && entry.enabled === true && entry.content !== '').length
  const entryReserve = activeEntryCount > 0 ? entryOmittedFooter(activeEntryCount).length + JOIN : 0
  const persona = buildProfilesBlock(scoped.profiles, Math.max(0, innerBudget - entryReserve))
  const entryPlan = planEntries(scoped, Math.max(0, innerBudget - persona.chars), forcedIds)
  const parts = []
  if (persona.text !== '') parts.push(persona.text)
  if (entryPlan.text !== '') parts.push(entryPlan.text)
  else if (parts.length > 0 && entryPlan.omitted.length > 0) parts.push(entryOmittedFooter(entryPlan.omitted.length))
  const inner = parts.join('\n\n')
  return {
    // Empty stays EMPTY, byte for byte: a store with nothing to say must leave
    // the prompt identical to a deployment without this plugin, so no envelope
    // is emitted around nothing.
    text: inner === '' ? '' : MEMORY_ENVELOPE_OPEN + inner + MEMORY_ENVELOPE_CLOSE,
    budget,
    activeCount: entryPlan.activeCount,
    included: entryPlan.included,
    omitted: entryPlan.omitted,
    entryChars: entryPlan.text.length,
    profiles: persona.profiles,
    profileChars: persona.chars,
  }
}

/**
 * Render the injected block text. A thin wrapper over planInjection: the
 * decision process lives in one place, and callers that only need the text
 * (the prompt section) keep this byte-stable entry point.
 */
export function buildBlock(data, now = Date.now(), forcedIds = NO_FORCED) {
  return planInjection(data, now, forcedIds).text
}

/* ------------------------------------------------------------------ *
 * Plugin
 * ------------------------------------------------------------------ */

export function apply(ctx, deps = {}) {
  /**
   * Test seam for the OS watcher. Production passes nothing and this resolves
   * to `node:fs`'s `watch`; the regression that matters — the watcher dying
   * and the 5s poller having to take over — otherwise needs a real directory
   * to be deleted mid-test, which no contract test can do reproducibly.
   */
  const watchStore = typeof deps.watch === 'function' ? deps.watch : watch
  /**
   * A1: the prompt service is held in a mutable slot, not a one-shot capture.
   *
   * `ctx.systemPrompt` read at apply() time is only valid until the host
   * disposes and republishes the service (host restart, fiber remount, a
   * profile reload that swaps the row's dependencies). After that the captured
   * reference points at a DEAD service: `section()` there still returns a
   * disposer and throws nothing, the live service never receives a section, and
   * the prompt silently loses its memory for the rest of the process — the one
   * failure mode this plugin exists to prevent.
   *
   * The webServer registration further down already treats this shape
   * explicitly ("registering on top of the previous registration would LEAK
   * it"). The prompt side now matches it: `systemPromptRef` is rewired by the
   * non-blocking `ctx.inject(['systemPrompt'], …)` right where the route is
   * wired, and `syncSection` re-registers against whatever the slot holds.
   */
  let systemPromptRef = ctx.systemPrompt === undefined ? null : ctx.systemPrompt

  const state = {
    data: {
      // Scalars come from the shared shape (see storeScalars) so this literal
      // cannot drift from normalizeData / persistableData / snapshot. The key
      // ORDER still matters: the watcher's self-write detection compares JSON
      // strings, and a missing or reordered key made every fresh process's
      // first save look like an external change (one redundant reload + frame).
      ...storeScalars({
        rev: 0,
        enabled: true,
        disabledUntil: 0,
        budgetChars: DEFAULT_BUDGET,
        backupDir: '',
        activeSetId: DEFAULT_SET_ID,
      }),
      sets: [{ id: DEFAULT_SET_ID, name: DEFAULT_SET_NAME }],
      entries: [],
      profiles: [],
    },
    storagePath: null,
    storageDisplay: null,
    storageError: null,
    storageWarning: null,
    /** A failed rolling-backup refresh, shown only when no load warning wins. */
    backupError: null,
    /**
     * A failed history snapshot (F14). Non-fatal by design — the store itself
     * was written — but shown, because "history is being kept" is a promise the
     * panel makes on this feature's behalf.
     */
    historyError: null,
    /** Which branch of the load actually produced the current data (diagnostics). */
    loadedFrom: null,
    savedAt: null,
    migratedFrom: null,
    /**
     * A4: a store-shaped file found at the legacy (process cwd) location, held
     * for the user to confirm. `{ path, entries, profiles }` or null.
     *
     * Detection is deliberate and adoption is not: see the load branch. The
     * panel renders this as an explicit "import the old data" action, so the
     * decision belongs to the user the way it always should have.
     */
    legacyPending: null,
    /**
     * Set while the store on disk declares an unsupported format version.
     * Mutating commands are refused in that state: a save would rewrite a
     * future-format file into v1, destroying whatever the newer format meant.
     */
    versionRejected: false,
    rejectedVersion: null,
    /**
     * Set while the file on disk parses as JSON but is not a store at all (an
     * array, a number, another tool's object). Adopting it as "an empty
     * memory" and then saving over it is precisely the silent-loss chain the
     * rolling backup exists to survive, so ordinary edits are refused in this
     * state; the repair doors (history restore, restore-from-backup, import,
     * source mode) stay open and clear it on the first successful write.
     */
    shapeRejected: false,
    sectionRegistered: false,
    sectionError: null,
    /**
     * A7: whether the settings-page route is actually mounted.
     *
     * Without it, a profile that never publishes `webServer` (headless, tui, a
     * custom shell) left the plugin working for injection while the settings
     * page simply had no route — announced by one console.error and nothing
     * else. The panel cannot render, so the SNAPSHOT has to carry the fact for
     * the diagnostics view and for any support dump.
     */
    routeRegistered: false,
    /** Whether a store file is actually present on disk (diagnostics + the panel). */
    storeExists: false,
    /** How many history snapshots the current directory holds (diagnostics). */
    historyCount: 0,
    /**
     * The address the settings route is actually bound to (F12 security panel).
     * `''` until a web server publishes; the panel turns it into a warning when
     * the bind is not loopback.
     */
    boundHost: '',
  }
  let sectionDispose = null
  /**
   * Turn-triggered promotion state (v1.6.0; made per-session in 1.6.3).
   *
   * One set per SESSION, not one for the module. The v1.6.0 implementation kept
   * a single module-level `FORCED_IDS`, so session A hitting a trigger word
   * silently promoted the same entry inside session B — and two plugin
   * instances (tests, two profiles, two stores) shared one set as well. That is
   * the same cross-context leak the set isolation (F13) exists to prevent, only
   * on the tag axis.
   *
   * `lastForcedIds` is a FALLBACK for renders that arrive without any session
   * identity (a bare `buildBlock()` from a test or a panel preview). It is only
   * consulted when the context carries no key of its own, so a real session
   * never reads another session's promotion.
   */
  const forcedBySession = new Map()
  const forcedSignatures = new Map()
  let lastForcedIds = NO_FORCED
  let lastSessionKey = ''
  const activeForced = () => lastForcedIds
  /**
   * Host session identities are not uniform: the section thunk receives an
   * assembly context, `session/event` receives the session itself. Accept a
   * string, or the first of the shapes a host has used, and answer '' rather
   * than guessing.
   */
  const sessionKeyOf = (value) => {
    if (typeof value === 'string') return value
    if (value === null || typeof value !== 'object') return ''
    for (const key of ['sessionId', 'id', 'key']) {
      const hit = value[key]
      if (typeof hit === 'string' && hit !== '') return hit
    }
    const nested = value.session
    if (nested !== null && typeof nested === 'object' && typeof nested.id === 'string') return nested.id
    return ''
  }
  const forcedForContext = (context) => {
    const key = sessionKeyOf(context)
    // A context that NAMES a session answers for that session only: no entry
    // means "this session has no promotion", never "borrow the last one".
    if (key !== '') return forcedBySession.get(key) || NO_FORCED
    return lastForcedIds
  }
  /**
   * Which Host values this route accepts. Set when the route is registered,
   * from the address the web server is actually bound to (see the long note on
   * requestOriginVerdict). Until then the route does not exist at all, so the
   * default only matters if something registers it out of band. Declared next
   * to `state` so the snapshot can publish it at any time without a
   * temporal-dead-zone hazard (F12 publishes it as `security.hostGuarded`).
   */
  let guardHost = true
  /**
   * F19: hostnames the operator explicitly allowed (see TRUSTED_HOSTS_ENV).
   * Read once at mount from the environment; a restart is required to change it,
   * which keeps the allowlist out of the settings page (a route that can widen
   * its own trust boundary is not a boundary).
   */
  const trustedHosts = normalizeTrustedHosts(process.env[TRUSTED_HOSTS_ENV])
  /**
   * The authority a browser had to use to reach this route, when the bind
   * address is concrete (`192.168.1.5`, `[::1]`). Empty for a wildcard/unknown
   * bind, where `Origin` can only be compared with the request's `Host`.
   */
  let expectedOriginHostname = ''
  /**
   * F7: the pending mute-expiry timer, or null. Re-armed by scheduleMuteTimer
   * (from syncSection) and cleared in the effect cleanup.
   */
  let muteTimer = null
  /**
   * Set by the effect cleanup: after unmount, an in-flight queued op may
   * still complete its disk write (the data must land), but it must not
   * re-register the prompt section, restart the watcher, or push snapshots
   * into a torn-down fiber.
   */
  let disposed = false

  /**
   * A first run deliberately writes NOTHING (see readFromDisk step 3). This flag
   * remembers that the store has not been materialised yet, so the file is
   * created by the first action that genuinely needs it — a save, or the
   * settings page asking for `state` — instead of by the bare act of the host
   * booting with no session and no task.
   */
  let needsMaterialize = false

  /**
   * How many times the host has pulled this section into a prompt, since boot.
   *
   * The plugin cannot see sessions or turns; it only knows that the harness
   * evaluated the thunk it registered. That is still the honest answer to "did
   * this actually reach a prompt?", and it is the thing the previous log line
   * could not distinguish: a registered section with pulls=0 has been prepared
   * but never injected.
   */
  let sectionPulls = 0

  const describeError = (err) => {
    if (err === null || err === undefined) return '未知错误'
    if (typeof err === 'string') return err
    if (typeof err.message === 'string' && err.message !== '') return err.message
    return String(err)
  }

  /**
   * describeError for text that LEAVES the process (HTTP responses).
   *
   * A raw fs message names the absolute path it failed on (ENOENT, EACCES,
   * ENOTDIR), which hands any caller the user's home directory and store
   * location for free. The full text still reaches the log; the response gets
   * the same sentence with the home folded to `~` and the store directory to a
   * stable placeholder.
   */
  const describeErrorSafe = (err) => {
    let text = describeError(err)
    const storeDir = dirname(storePath)
    if (storeDir !== '' && storeDir !== '.') text = text.split(storeDir).join('<记忆目录>')
    // F19: a custom backup location is just as revealing (it is usually a
    // cloud-sync path with an account name in it) and used to survive the fold
    // whenever it was not under the home directory.
    const configuredBackup = typeof state.data.backupDir === 'string' ? state.data.backupDir.trim() : ''
    if (configuredBackup !== '' && configuredBackup !== storeDir) {
      text = text.split(configuredBackup).join('<备份目录>')
    }
    try {
      const home = homedir()
      // Same token as `displayPath` so a folded path looks identical wherever
      // the user meets it (snapshot fields and error text).
      if (typeof home === 'string' && home !== '') {
        text = text.split(home).join(process.platform === 'win32' ? '%USERPROFILE%' : '~')
      }
    } catch {
      // No home to redact: keep the text as it is.
    }
    return text
  }

  /* ---------------- diagnostics ---------------- */

  /**
   * The plugin used to be completely silent on success: every load, save and
   * injection produced no record at all, and only failures reached
   * `console.error`. "Is memory actually doing anything?" was therefore
   * unanswerable from logs — verifying it meant substituting route snapshots
   * and transcript forensics for real evidence.
   *
   * This adds an opt-in diagnostic channel on the harness logger. It is
   * log-only: it never touches what gets injected, so the rendered block stays
   * byte-identical with it on or off.
   *
   *   info  — one line per mount (where the store is, how much is injected)
   *   debug — per-operation detail, including the ones the route guards reject
   *
   * With no logger service (the offline harnesses) debug needs
   * DSH_INSTRUCTION_MEMORY_DEBUG=1; info always falls back to console.error so
   * a mount failure is never swallowed.
   */
  const logger = (() => {
    try {
      const candidate = typeof ctx.logger === 'function' ? ctx.logger('instruction-memory') : ctx.logger
      if (candidate !== null && candidate !== undefined && typeof candidate.info === 'function') return candidate
    } catch {
      // A context without a logger service must never break the plugin.
    }
    return null
  })()

  const debugToConsole = (() => {
    const raw = typeof process.env.DSH_INSTRUCTION_MEMORY_DEBUG === 'string'
      ? process.env.DSH_INSTRUCTION_MEMORY_DEBUG.trim().toLowerCase()
      : ''
    return raw === '1' || raw === 'true' || raw === 'yes'
  })()

  const logInfo = (message) => {
    if (logger !== null) logger.info(message)
    else console.error('[instruction-memory] ' + message)
  }

  /**
   * Create (or repair) a directory this plugin owns and make sure it is 0700.
   *
   * `mkdir(..., {mode: 0o700})` only sets the mode on a directory it actually
   * creates: a store first written by 1.4.7 stays 0755 forever, because every
   * later start just resolves the path that already exists. The snapshots in
   * `history/` were therefore still listable by other local users after the
   * mode fix shipped, which the review called out as a real (if minor) gap.
   * The chmod is deliberately best effort: a directory owned by someone else,
   * or a filesystem without POSIX modes (Windows, some network mounts), must
   * not turn a save or a boot into a failure.
   */
  const repairDirMode = async (dir) => {
    if (process.platform === 'win32') return
    try {
      const info = await stat(dir)
      if ((info.mode & 0o777) === 0o700) return
      await chmod(dir, 0o700)
      logInfo('tightened ' + displayPath(dir) + ' to 0700 (was ' + (info.mode & 0o777).toString(8) + ')')
    } catch {
      // Not our directory, or no POSIX modes here: the write itself matters more.
    }
  }

  /**
   * Create the directory if needed and make sure it ends up 0700. Boot-time
   * repair deliberately uses `repairDirMode` alone: a first run must not create
   * the store directory just to look at it (pinned by the "booting does not
   * even create the store directory" contract).
   */
  const hardenDir = async (dir) => {
    await mkdir(dir, { recursive: true, mode: 0o700 })
    await repairDirMode(dir)
  }

  const logDebug = (message) => {
    if (logger !== null) {
      if (typeof logger.debug === 'function') logger.debug(message)
      return
    }
    if (debugToConsole) console.error('[instruction-memory] ' + message)
  }

  const sectionText = (forcedIds = activeForced()) => {
    try {
      return buildBlock(state.data, Date.now(), forcedIds)
    } catch (err) {
      console.error('[instruction-memory] render failed:', err)
      return ''
    }
  }

  /**
   * The full injection plan (text + per-entry budget decisions) behind the
   * registered section. The snapshot publishes it so the settings page can
   * show budget usage and mark the enabled entries that currently do not fit.
   * A render failure degrades to an empty plan at the effective ceiling
   * rather than throwing into the route/SSE path.
   */
  const sectionPlan = (forcedIds = activeForced()) => {
    try {
      return planInjection(state.data, Date.now(), forcedIds)
    } catch (err) {
      console.error('[instruction-memory] render failed:', err)
      return {
        text: '', budget: clampBudget(state.data.budgetChars), activeCount: 0, included: [], omitted: [],
        profiles: [], profileChars: 0, entryChars: 0,
      }
    }
  }

  /**
   * The thunk handed to the harness.
   *
   * It is deliberately NOT `sectionText` itself: wrapping it lets the plugin
   * count the pulls the host performs (`assembled`), which is the only
   * first-hand evidence of "this reached a prompt" available on this side of the
   * API. The returned text is untouched — the render stays byte-identical
   * (verify.mjs pins that with and without a logger attached).
   */
  const assembledSectionText = (context) => {
    sectionPulls += 1
    // The host calls this while assembling the prompt and does NOT wrap it in
    // try/catch, so a throwing logger would abort the whole turn. Counting the
    // pull is diagnostics; it must never be the reason a prompt fails.
    try {
      logDebug('section pulled into a prompt (pull #' + sectionPulls + ')')
    } catch {
      // Diagnostics only.
    }
    return sectionText(forcedForContext(context))
  }

  /**
   * F7: keep one host-side timer pointed at the mute's expiry. Expiry must be
   * automatic — no user action, no write: when the instant passes, the section
   * re-registers (or stays dropped) and open panels get a fresh snapshot,
   * while the store file and its rev stay untouched. syncSection re-arms it
   * on every state change (boot, commit, external reload), and re-arming
   * clears the previous timer first, so there is never more than one.
   */
  const scheduleMuteTimer = () => {
    if (muteTimer !== null) {
      clearTimeout(muteTimer)
      muteTimer = null
    }
    if (!isMuted(state.data)) return
    const delay = Math.min(state.data.disabledUntil - Date.now(), MAX_MUTE_MS)
    muteTimer = setTimeout(() => {
      muteTimer = null
      // Clock skew or an early fire: if the mute is still live, re-arm instead
      // of acting; the sync below happens only on a real expiry.
      if (isMuted(state.data)) {
        scheduleMuteTimer()
        return
      }
      syncSection()
      pushSnapshot()
      logDebug('mute expired: section re-synced without a write')
    }, Math.max(1, delay))
    // A 7-day timer must not hold a shutting-down process open.
    if (typeof muteTimer.unref === 'function') muteTimer.unref()
  }

  /**
   * Keep the registered section exactly in step with the stored data: present
   * when something must be injected, absent otherwise. An empty memory must
   * leave the prompt byte-identical to a deployment without this plugin.
   */
  /**
   * Where the host wants this section to sit, asked of the host itself.
   *
   * `950` is the documented gap between FILE_REFERENCE (900) and TOOL_BASH
   * (1000) in `dsh-system-prompt`'s central `SECTION_ORDERS` table. Hardcoding
   * it works until that table grows an entry at 950 — then the placement is a
   * silent tie, decided by dictionary order, and nothing reports it. The
   * service exposes `getSectionOrder(name)`, so take the midpoint of the two
   * neighbours we actually anchor against and fall back to 950 if the method
   * is gone or answers something unusable.
   */
  const resolveSectionOrder = () => {
    try {
      const service = systemPromptRef
      if (service === null || typeof service.getSectionOrder !== 'function') return SECTION_ORDER
      const lo = service.getSectionOrder('FILE_REFERENCE')
      const hi = service.getSectionOrder('TOOL_BASH')
      if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) return SECTION_ORDER
      return lo + (hi - lo) / 2
    } catch {
      return SECTION_ORDER
    }
  }

  const syncSection = () => {
    if (disposed) return
    const wanted = sectionText() !== ''
    const service = systemPromptRef
    if (wanted && sectionDispose === null) {
      // A1: no live service yet. That is not an error to report — the
      // `ctx.inject(['systemPrompt'], …)` wired below re-runs syncSection the
      // moment one is published — but registering through a null slot would
      // throw a TypeError into the load path instead of leaving the plugin
      // usable without its prompt half.
      if (service === null || typeof service.section !== 'function') {
        state.sectionRegistered = false
        state.sectionError = null
        scheduleMuteTimer()
        return
      }
      try {
        // `interpolate: false` is load-bearing, not a hint. The host runs every
        // section through `{{variable}}` interpolation by DEFAULT and THROWS on
        // a reference it cannot resolve (`unknown prompt variable "{{x}}" in
        // section "instruction-memory"`). Instruction memory is user prose — an
        // nginx snippet (`proxy_pass {{upstream}};`), a Vue/Jinja/Handlebars
        // template or any `{{…}}` pair — so the default would abort the whole
        // agent turn at renderPrompt(). This section is literal text and never
        // references a host variable, so opt out explicitly.
        const order = resolveSectionOrder()
        sectionDispose = service.section({
          name: SECTION_NAME,
          order,
          text: assembledSectionText,
          interpolate: false,
        })
        state.sectionRegistered = true
        state.sectionError = null
        logDebug('prompt section registered: order=' + order + ' chars=' + sectionText().length)
      } catch (err) {
        sectionDispose = null
        state.sectionRegistered = false
        state.sectionError = '注入注册失败：' + describeErrorSafe(err)
        console.error('[instruction-memory] section registration failed:', err)
      }
    } else if (!wanted) {
      if (sectionDispose !== null) {
        const dispose = sectionDispose
        sectionDispose = null
        try {
          dispose()
          logDebug('prompt section disposed (nothing to inject)')
        } catch (err) {
          console.error('[instruction-memory] section dispose failed:', err)
        }
      }
      state.sectionRegistered = false
      state.sectionError = null
    }
    // F7: whatever this sync just published, the mute timer must point at
    // exactly this state (and re-arming clears the previous timer first).
    scheduleMuteTimer()
  }

  ctx.effect(() => () => {
    disposed = true
    if (sectionDispose !== null) {
      const dispose = sectionDispose
      sectionDispose = null
      try {
        dispose()
      } catch (err) {
        console.error('[instruction-memory] cleanup failed:', err)
      }
    }
    if (muteTimer !== null) {
      clearTimeout(muteTimer)
      muteTimer = null
    }
    stopWatching()
    disposeStreams()
  })

  /* ---------------- turn-triggered promotion ---------------- */

  /**
   * Promote entries whose `triggers` appear in THIS turn's user message to
   * 「本轮强制」. Without this the auto mode is only advisory: the model reads
   * 「条件必做」 at turn one and has forgotten it by the time the work is done.
   * Matching runs on the user's own words rather than on the model's judgement,
   * so a missed instruction becomes a plugin bug instead of a compliance
   * failure. No triggers configured = no promotion, i.e. the old behaviour.
   */
  const refreshSection = () => {
    if (disposed) return
    // The section text is a LIVE thunk (`assembledSectionText`), re-evaluated by
    // the host on every assemble, so a tag change needs no re-registration.
    //
    // v1.6.0 disposed and re-registered here instead, from inside the
    // `session/event` handler — that is, concurrently with the prompt being
    // assembled. Worse, when the dispose threw, `sectionDispose` had already
    // been set to null, so `syncSection()` registered a SECOND section while
    // the old registration was still alive: two copies of the memory block in
    // one prompt (or none at all in the turn that triggered the promotion).
    // syncSection stays for the present/absent edges; the snapshot push lets
    // the panel show which entries are currently promoted.
    syncSection()
    try {
      pushSnapshot()
    } catch (err) {
      console.error('[instruction-memory] snapshot push failed:', err)
    }
  }
  const recomputeForced = (sessionKey, text) => {
    const key = typeof sessionKey === 'string' ? sessionKey : ''
    const scope = activeScope(state.data)
    const list = Array.isArray(state.data.entries) ? state.data.entries : []
    const lower = String(text || '').toLowerCase()
    const hit = new Set()
    for (const entry of list) {
      if (entry === null || typeof entry !== 'object') continue
      if (entry.enabled !== true || entry.mode !== 'auto') continue
      // Only the INJECTED set can be promoted. A trigger configured on an entry
      // the active scope excludes must have no effect on the active prompt,
      // otherwise set B's trigger words would rewrite set A's tags (F13).
      if (!inScope(entry, scope)) continue
      const triggers = Array.isArray(entry.triggers) ? entry.triggers : []
      for (const trigger of triggers) {
        if (typeof trigger === 'string' && trigger !== ''
          && lower.includes(trigger.toLowerCase())) {
          hit.add(forcedKey(entry))
          break
        }
      }
    }
    const signature = Array.from(hit).sort().join(',')
    if (forcedSignatures.get(key) === signature) return
    if (signature === '') {
      forcedBySession.delete(key)
      forcedSignatures.delete(key)
    } else {
      forcedBySession.set(key, hit)
      forcedSignatures.set(key, signature)
    }
    lastSessionKey = key
    lastForcedIds = hit
    logDebug('forced promotion [' + (key === '' ? 'no-session' : key) + ']: '
      + (signature === '' ? 'none' : signature.replace(/\u0000/g, ':')))
    refreshSection()
  }

  /**
   * v1.6.0 never cleared the promotion: it lived in a module global until some
   * later message happened to recompute it, so a finished turn kept injecting
   * 「本轮强制」 into whatever session rendered next. The promotion is defined as
   * "this turn", so the end of the turn drops it.
   */
  const dropForced = (sessionKey) => {
    const key = typeof sessionKey === 'string' ? sessionKey : ''
    if (!forcedBySession.has(key) && !forcedSignatures.has(key)) return
    forcedBySession.delete(key)
    forcedSignatures.delete(key)
    if (lastSessionKey === key) {
      lastForcedIds = NO_FORCED
      lastSessionKey = ''
    }
    logDebug('forced promotion cleared [' + (key === '' ? 'no-session' : key) + ']')
    refreshSection()
  }

  /**
   * The text of a `user/message` event.
   *
   * The host hands over the MESSAGE OBJECT itself — `{ id, role, content:
   * ContentBlock[], source }` (dsh-llm `MessageBase`; dsh-session resolves
   * `event.type === 'user/message' ? data : data.message`). v1.6.0 read
   * `data.text`, which no host sets, so on a real turn `text` was always '' and
   * the whole trigger feature was dead code: it only fired for a hand-built
   * `{ text }` fixture. Read the content blocks, and keep the two string
   * fallbacks for fixtures and for any host that still flattens the message.
   */
  const userMessageText = (data) => {
    const blocks = data !== null && typeof data === 'object' ? data.content : null
    if (Array.isArray(blocks)) {
      const parts = []
      for (const block of blocks) {
        if (block !== null && typeof block === 'object'
          && block.type === 'text' && typeof block.text === 'string') parts.push(block.text)
      }
      return parts.join('\n')
    }
    if (data !== null && typeof data === 'object' && typeof data.text === 'string') return data.text
    if (typeof blocks === 'string') return blocks
    return ''
  }

  const onSessionEvent = (session, event) => {
    try {
      if (disposed || !event || typeof event.type !== 'string') return
      const key = sessionKeyOf(session) || sessionKeyOf(event.session)
      if (event.type === 'turn/end' || event.type === 'turn/abort') {
        dropForced(key)
        return
      }
      if (event.type !== 'user/message') return
      const data = event.data || {}
      const source = data.source || {}
      // Only human input promotes. runtime-context, notices and plugin messages
      // are not the user asking for anything.
      const kind = typeof source.kind === 'string' ? source.kind : ''
      if (kind !== '' && kind !== 'user') return
      const text = userMessageText(data)
      if (text === '') return
      recomputeForced(key, text)
    } catch (err) {
      console.error('[instruction-memory] trigger match failed:', err)
    }
  }
  // Fake hosts (tests) may expose no event bus; the plugin must still mount.
  if (typeof ctx.on === 'function') ctx.on('session/event', onSessionEvent)

  /* ---------------- external-change watching (SSE) ---------------- */

  /**
   * Live subscribers to the settings page's event stream. Each entry is
   * `{ cleanup, lite }`: `cleanup` is that stream's own teardown, so a write
   * that fails (the socket went away) can dispose THAT stream instead of just
   * dropping it from the broadcast set while its response stays open. `lite`
   * records whether the subscriber asked for lightweight frames (see
   * pushSnapshot).
   */
  const sseStreams = new Map()
  /**
   * Monotonic counter of pushed frames. It exists because `rev` is a DISK
   * revision: it only moves when the store is written. Two legitimate pushes
   * change what the prompt sees without writing anything — the F7 pause
   * expiring (see the mute timer) and an external reload that keeps the file's
   * rev — and a lite subscriber compares rev to decide whether to refetch. Both
   * therefore produced a frame identical to the one already on screen, so the
   * panel kept showing the muted/old state while the host had already moved on.
   * `seq` is process-local and never persisted; a full-frame subscriber never
   * reads it.
   */
  let stateSeq = 0
  /**
   * Shared heartbeat over every live event stream, started with the first
   * subscriber and stopped with the last. Two jobs:
   *
   *  - intermediaries (and some client stacks) close an idle stream; a comment
   *    frame every 25s keeps it warm, and SSE clients are required to ignore
   *    `:` lines, so an older panel sees no difference;
   *  - it is the only place that can PROVE a subscriber stopped reading.
   *    `res.write()` returning false means the socket buffer is full. Without
   *    checking it, a crashed or sleeping client keeps its Map entry, socket and
   *    file handle until TCP notices — minutes — and enough such zombies hold
   *    MAX_SSE_STREAMS so that every later subscriber is refused with 503 until
   *    the host is restarted.
   */
  let sseHeartbeat = null
  const stopHeartbeat = () => {
    if (sseHeartbeat === null) return
    clearInterval(sseHeartbeat)
    sseHeartbeat = null
  }
  const ensureHeartbeat = () => {
    if (sseHeartbeat !== null || disposed) return
    sseHeartbeat = setInterval(() => {
      if (disposed || sseStreams.size === 0) {
        stopHeartbeat()
        return
      }
      for (const [send, entry] of Array.from(sseStreams)) {
        try {
          // The RETURN VALUE is deliberately not read as a liveness signal:
          // res.write() answers false when THIS write exceeded the socket's
          // high-water mark, which a healthy but momentarily slow reader
          // produces too — killing on it tore down live streams. A dead peer
          // is detected the reliable way instead: the write fails, which fires
          // the close/error handler this stream has already registered.
          send(SSE_PING_FRAME)
        } catch {
          entry.cleanup()
        }
      }
    }, SSE_HEARTBEAT_MS)
    if (typeof sseHeartbeat.unref === 'function') sseHeartbeat.unref()
  }
  let storeWatcher = null
  let watchDebounce = null
  /**
   * Fallback poller for filesystems where `fs.watch` installs but never fires
   * (DrvFs `/mnt/*`, SMB/NFS, some overlays). Null when not running.
   */
  let storePoll = null
  /** Last `size:mtime:ino` signature the poller saw, so it only reacts to a change. */
  let storeSignature = ''

  const pushSnapshot = () => {
    if (disposed || sseStreams.size === 0) return
    // Every broadcast bumps the counter, whether or not the disk rev moved.
    stateSeq += 1
    // A lite stream only needs to know that the store moved: it fetches the
    // snapshot through POST `state` when the rev it sees differs from the one
    // on screen. The full frame is built LAZILY, so a page whose subscribers
    // are all lite (the current client) never pays for serialising the whole
    // store — up to ~3.4 MB at the 200 × 6,000-character cap — on every save.
    const litePayload = 'data: ' + JSON.stringify({ rev: state.data.rev || 0, lite: true, seq: stateSeq }) + '\n\n'
    let fullPayload = null
    for (const [send, entry] of Array.from(sseStreams)) {
      try {
        if (entry.lite === true) {
          send(litePayload)
        } else {
          if (fullPayload === null) fullPayload = 'data: ' + JSON.stringify(snapshot()) + '\n\n'
          send(fullPayload)
        }
      } catch {
        // The response is dead: run its full teardown (end + unsubscribe),
        // not just a set delete that leaves the stream half-registered.
        entry.cleanup()
      }
    }
  }

  /**
   * A store file changed on disk. Debounced (one atomic save fires rename +
   * copy events), then serialised through the same diskQueue as every other
   * mutation so a watcher re-read can never interleave with a save.
   *
   * The file is read WITHOUT adopting it first, because this plugin's own
   * writes fire the watcher too: if the sanitised content is identical to the
   * in-memory state, the event was ours and there is nothing to tell anyone.
   * A failed read (the file is momentarily absent mid-replace, or corrupt) is
   * skipped rather than recovered-from — recovery belongs to reload, which a
   * human asked for.
   */
  const onStoreFileEvent = () => {
    if (watchDebounce !== null) clearTimeout(watchDebounce)
    watchDebounce = setTimeout(() => {
      watchDebounce = null
      void enqueue(async () => {
        try {
          const parsed = await readStoreFile(storePath)
          if (parsed === null) return
          const loaded = normalizeData(parsed)
          if (loaded.rejectedVersion === undefined
            && JSON.stringify(loaded.data) === JSON.stringify(state.data)) {
            return
          }
          await readFromDisk()
          syncSection()
          pushSnapshot()
        } catch (err) {
          // Transient: the next event, or the panel's 重新载入, catches up.
          // An EMPTY file is the one exception — a save in progress looks like
          // that for a moment, but a file that stays empty is data loss waiting
          // to happen, so route it through the recovery path that knows about
          // .bak instead of silently serving stale memory forever.
          if (err !== null && err !== undefined && err.code === EMPTY_STORE_CODE) {
            try {
              await readFromDisk()
              syncSection()
              pushSnapshot()
            } catch {
              // Still transient; the panel's 重新载入 remains available.
            }
          }
        }
      })
    }, WATCH_DEBOUNCE_MS)
  }

  /** The stat signature a poller compares, or '' when the file is absent. */
  const currentStoreSignature = () => {
    try {
      const info = statSync(storePath)
      return String(info.size) + ':' + String(info.mtimeMs) + ':' + String(info.ino)
    } catch {
      return ''
    }
  }

  /**
   * Start the fallback poller (idempotent).
   *
   * It is ALWAYS started alongside the watcher, not only after a failure: an
   * `fs.watch` that never fires cannot be distinguished from a quiet store, so
   * there is no event to trigger a downgrade. On a native filesystem the poller
   * finds the same signature the watcher just acted on and does nothing —
   * `onStoreFileEvent` already drops no-op reloads by comparing content.
   */
  const startPolling = () => {
    if (disposed || storePoll !== null) return
    storeSignature = currentStoreSignature()
    storePoll = setInterval(() => {
      if (disposed) return
      const signature = currentStoreSignature()
      if (signature === storeSignature) return
      storeSignature = signature
      // A vanished file is not an edit; the next save recreates it.
      if (signature === '') return
      onStoreFileEvent()
    }, WATCH_POLL_MS)
    // A background timer must never be a reason for the host process to stay
    // alive after the plugin is unmounted.
    if (typeof storePoll.unref === 'function') storePoll.unref()
  }

  const stopWatching = () => {
    if (watchDebounce !== null) {
      clearTimeout(watchDebounce)
      watchDebounce = null
    }
    if (storePoll !== null) {
      clearInterval(storePoll)
      storePoll = null
    }
    if (storeWatcher !== null) {
      const watcher = storeWatcher
      storeWatcher = null
      try {
        watcher.close()
      } catch {
        // Already closed by the OS side.
      }
    }
  }

  /**
   * Watch the store DIRECTORY, not the file: this plugin's saves replace
   * memory.json through an atomic rename, which on Windows can orphan a
   * file-level watch handle (the watched inode is gone). Directory events
   * survive replaces. A missing directory (first run, nothing materialised
   * yet) throws and is retried by the first successful write.
   */
  const startWatching = () => {
    if (disposed || storeWatcher !== null) return
    try {
      storeWatcher = watchStore(dirname(storePath), { persistent: false }, (event, filename) => {
        // Only events naming memory.json matter; the .tmp/.bak/.lock churn of
        // our own writes is filtered out here (the content compare in
        // onStoreFileEvent catches what slips through).
        if (typeof filename === 'string' && filename !== basename(storePath)) return
        onStoreFileEvent()
      })
      storeWatcher.on('error', (err) => {
        // Losing the OS watcher is survivable (the poller below still notices
        // an external edit) but it must not happen silently: the downgrade is
        // invisible otherwise.
        logInfo('store watcher failed, falling back to the 5s poller: ' + describeError(err))
        // Drop the WATCHER only. stopWatching() also clears the poller, which
        // is the one mechanism still able to notice an external edit after this
        // error — calling it here contradicted the log line above and left the
        // process with NO change detection at all until the next successful
        // save re-armed both. The poller is idempotent, so re-asserting it is a
        // no-op when it is already running.
        const dead = storeWatcher
        storeWatcher = null
        try {
          dead.close()
        } catch {
          // The OS side already dropped the handle.
        }
        startPolling()
      })
    } catch {
      storeWatcher = null
    }
    // Started whether or not the watcher attached: on a filesystem where the
    // watch handle exists but never fires this is the ONLY reload signal, and
    // on a healthy one it is a cheap no-op.
    startPolling()
  }

  const disposeStreams = () => {
    stopHeartbeat()
    for (const entry of Array.from(sseStreams.values())) {
      try {
        entry.cleanup()
      } catch {
        // The response is already gone.
      }
    }
    sseStreams.clear()
  }

  /* ---------------- storage ---------------- */

  const storePath = resolveStorePath()

  /**
   * The rev a PARSED store carries, or 0 when it carries none usable.
   *
   * Defined BEFORE writeToDisk on purpose: the missing-primary recovery path
   * calls writeToDisk from the boot sequence, and a `const` declared later in
   * apply() would still be in its temporal dead zone if that write ever ran
   * before apply() reached the declaration. Ordering it here removes the
   * question instead of relying on the await that happens to come first today.
   */
  const diskRevFrom = (parsed) => {
    const rev = parsed !== null && parsed !== undefined && typeof parsed === 'object' ? parsed.rev : null
    return typeof rev === 'number' && Number.isFinite(rev) && rev > 0 ? Math.round(rev) : 0
  }

  const readDiskRev = async () => {
    try {
      return diskRevFrom(await readStoreFile(storePath))
    } catch {
      return 0
    }
  }

  /**
   * The exact object written to memory.json — and the one an export carries.
   *
   * `$schema` comes first on purpose: opening the file in an editor then offers
   * validation and field completion against the copy of memory.schema.json the
   * host keeps next to the store (see ensureSchemaFile). The loader ignores the
   * key, so it costs nothing to anyone who never opens the file.
   */
  const persistableData = () => ({
    $schema: SCHEMA_REF,
    ...storeScalars(state.data),
    sets: (Array.isArray(state.data.sets) ? state.data.sets : []).map((set) => ({ ...set })),
    entries: (Array.isArray(state.data.entries) ? state.data.entries : []).map((entry) => ({ ...entry })),
    profiles: (Array.isArray(state.data.profiles) ? state.data.profiles : []).map((profile) => ({ ...profile })),
  })

  const serialize = () => JSON.stringify(persistableData(), null, 2) + '\n'

  /* ---------------- backup location + history snapshots (F14 / F18) ---------------- */

  const backupDirOf = () => (typeof state.data.backupDir === 'string' ? state.data.backupDir : '')
  /** The harness home this plugin's data lives under (`$DSH_HOME` or `~/.dsh`). */
  const dshRootPath = () => resolveDshRoot()
  /**
   * F19: are we allowed to write outside `$DSH_HOME`?
   *
   * The settings route can be reached without a login on profiles with no
   * `connection` service, and `backupDir` used to accept ANY absolute path (it
   * was probe-written on set and then created on every save). That is a
   * disk-fill primitive, so the default is now "inside the harness home only";
   * an operator who really keeps backups on another volume opts in explicitly.
   */
  const allowExternalBackup = () => {
    const raw = process.env[ALLOW_EXTERNAL_BACKUP_ENV]
    return typeof raw === 'string' && raw.trim() === '1'
  }
  /**
   * The "set this env var and restart" footer shared by the three backup paths.
   *
   * On Linux — and therefore on every Android build, DSH Go included — the
   * engine is started through `/usr/bin/env -i`, which leaves no way for the
   * user to set it. Telling them to export a variable they cannot export is a
   * dead instruction; point at the route that does work instead.
   */
  const externalBackupHint = () => (process.platform === 'linux'
    ? '要使用其他磁盘请设置 ' + ALLOW_EXTERNAL_BACKUP_ENV + '=1 后重启宿主（DSH Go / Android 用 env -i 启动引擎，该变量设不了，请改用「导出」把 JSON 复制出来备份）'
    : '要使用其他磁盘请设置 ' + ALLOW_EXTERNAL_BACKUP_ENV + '=1 后重启宿主')
  /** `path`'s real location, or null when it (or a parent) is unavailable. */
  const realPathOrNull = (path) => {
    try {
      return realpathSync(path)
    } catch {
      return null
    }
  }
  /** Is `inner` the same as `root` or below it? */
  const containsPath = (root, inner) => {
    const rel = relative(root, inner)
    return rel === '' || (!rel.startsWith('..' + sep) && rel !== '..' && !isAbsolute(rel))
  }
  /**
   * Is `target` inside `$DSH_HOME` (equal to it counts)?
   *
   * Spelling alone is not containment. A junction or symlink INSIDE the
   * harness home can point anywhere — on Windows a junction needs no privilege
   * at all — so the lexical check answers "does this text start with the root"
   * while the write lands in another volume. Both ends are therefore compared
   * by real path; a target that does not exist yet is judged by the real path
   * of its deepest existing ancestor plus the part still to be created.
   */
  const isInsideDshRoot = (target) => {
    if (typeof target !== 'string' || target === '') return false
    const root = dshRootPath()
    const absolute = resolve(target)
    if (!containsPath(root, absolute)) return false
    const realRoot = realPathOrNull(root)
    if (realRoot === null) return true
    let existing = absolute
    for (let depth = 0; depth < 64; depth += 1) {
      const realExisting = realPathOrNull(existing)
      if (realExisting !== null) {
        const rest = absolute.slice(existing.length)
        return containsPath(realRoot, rest === '' ? realExisting : join(realExisting, rest))
      }
      const parent = dirname(existing)
      if (parent === existing) return false
      existing = parent
    }
    return false
  }
  /** Where the rolling pre-write copy lives: ALWAYS next to the store (crash recovery). */
  const localBackupPath = () => storePath + BACKUP_FILE_SUFFIX
  /**
   * The backup directory the WRITE path may use, or '' when the configured one
   * must be ignored.
   *
   * `setOptions` and `exportToDir` each check the subtree rule, but they are
   * not the only writers: every save also drops a `.bak` and a history
   * snapshot into this directory. A store hand-edited to point outside
   * `$DSH_HOME` therefore escaped the fence on the very next save, which
   * contradicted the promise that every write stays inside the harness home.
   * The same rule now runs where the writes actually happen; the refusal is
   * disclosed once per process instead of silently relocated.
   */
  let refusedBackupDir = null
  const effectiveBackupDir = () => {
    const configured = backupDirOf()
    if (configured === '') return ''
    if (allowExternalBackup() || isInsideDshRoot(configured)) return configured
    if (refusedBackupDir !== configured) {
      refusedBackupDir = configured
      state.storageWarning = '备份位置 ' + displayPath(configured) + ' 不在 DSH 主目录内，已忽略（备份与历史快照一律写回默认位置）；'
        + externalBackupHint()
      logInfo('ignoring backupDir outside the harness home: ' + configured)
    }
    return ''
  }
  /** The user-facing copy under a custom backup location, or null (F18). */
  const customBackupPath = () => {
    const dir = effectiveBackupDir()
    return dir !== '' ? join(dir, basename(storePath) + BACKUP_FILE_SUFFIX) : null
  }
  /**
   * History snapshots live in a `history/` SUBDIRECTORY of the backup location
   * (default: the store directory). Two reasons for the subdirectory:
   *   1. the external-change watcher listens on the store directory and must
   *      never see a snapshot as a change to memory.json — a subdirectory is
   *      not reported by a non-recursive watch, and the filename filter drops
   *      anything that is not memory.json anyway;
   *   2. a custom (e.g. cloud-synced) backup directory stays tidy: one known
   *      folder holds the history, nothing else is touched.
   */
  const historyDirPath = () => {
    const dir = effectiveBackupDir()
    return join(dir !== '' ? dir : dirname(storePath), HISTORY_DIR_NAME)
  }

  /**
   * Cross-process write lock: a `memory.json.lock` marker created exclusively
   * (`wx`) holding a random owner token, kept for the duration of one atomic
   * replace, and removed afterwards ONLY BY ITS OWNER.
   *
   * The in-process diskQueue serialises this plugin's own writes, but two DSH
   * processes sharing a `$DSH_HOME` (e.g. `web` and `tui` profiles running at
   * once) can interleave a copy-backup/atomic-rename sequence. The rename
   * itself keeps the file uncorrupted; what the lock narrows is the
   * last-write-wins window in which one process's edit silently erases the
   * other's.
   *
   * Availability beats exclusion for a user-facing store: a lock that cannot
   * be acquired within a short wait is NEVER allowed to fail the save — the
   * write proceeds anyway (disclosed in the debug log). A lock older than
   * LOCK_STALE_MS is treated as crashed-holder debris and stolen, so a killed
   * process cannot wedge every later save behind a stale marker.
   *
   * The token matters: stealing used to be a plain unlink, and the slow
   * holder's `finally` then unlinked the lock the NEW owner had just created —
   * a classic TOCTOU that silently unlocked the third writer. The marker
   * carries this attempt's UUID, and release deletes it only when the file
   * still carries that UUID, so a finished holder can never remove a lock it
   * no longer owns.
   *
   * @returns `{ path, token }` while held, or `null` when the wait elapsed
   * (the save proceeds unlocked by design).
   */
  const acquireStoreLock = async () => {
    const lockPath = storePath + '.lock'
    const token = randomUUID()
    const deadline = Date.now() + LOCK_WAIT_MS
    for (;;) {
      // The deadline is checked at the TOP of every attempt, not only on the
      // "someone else holds it" branch. It used to sit below the stale-lock
      // branch, which `continue`d after a failed unlink — so a stale marker
      // that could not be deleted (a Windows handle without delete sharing, a
      // read-only volume) spun here forever, and every later disk operation
      // queued behind a save that would never return. Waiting is always
      // bounded; proceeding unlocked is the documented fallback.
      if (Date.now() >= deadline) return null
      try {
        await writeFile(lockPath, token, { flag: 'wx' })
        return { path: lockPath, token }
      } catch (err) {
        if (err.code !== 'EEXIST') throw err
        const info = await stat(lockPath).catch(() => null)
        if (info !== null && Date.now() - info.mtimeMs > LOCK_STALE_MS) {
          // Confirm the marker we are about to delete is STILL the one we just
          // judged stale. Between the stat above and the unlink a live holder
          // can release it and a new owner can create a fresh marker; deleting
          // THAT would unlock a live writer, the same TOCTOU the token closed
          // on release. The mtime+size re-check makes the sweep ownership-safe
          // without needing to know the dead holder's token.
          const after = await stat(lockPath).catch(() => null)
          if (after !== null && after.mtimeMs === info.mtimeMs && after.size === info.size
            && Date.now() - after.mtimeMs > LOCK_STALE_MS) {
            // Crashed-holder debris. It may be recreated by a live process
            // between this unlink and the next wx attempt — that case simply
            // loops and re-evaluates freshness instead of forcing its way in.
            // A failed unlink must not become a tight loop, so every attempt
            // still sleeps below.
            await unlink(lockPath).catch(() => {})
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
    }
  }

  /**
   * Release a lock only when THIS attempt still owns it. Reading the marker
   * back and comparing the token closes the window in which a finished slow
   * holder deleted a lock the next owner had already taken over.
   */
  const releaseStoreLock = async (lock) => {
    if (lock === null) return
    try {
      const owner = await readFile(lock.path, 'utf8').catch(() => null)
      if (owner === lock.token) await unlink(lock.path).catch(() => {})
    } catch {
      // Cleanup must never throw into the save's finally.
    }
  }

  /* ---------------- custom backup location (F18) ---------------- */

  /**
   * Can this directory actually hold backups right now? Setting a path is a
   * promise ("my backups live there"), so it is verified at the moment it is
   * set — exists, is a directory, and accepts a write — instead of being
   * discovered to be wrong by the first save that silently failed to copy.
   *
   * @returns null when usable, otherwise a human-readable reason.
   */
  const probeBackupDir = async (dir) => {
    try {
      const info = await stat(dir)
      if (!info.isDirectory()) return '该路径不是目录'
    } catch {
      return '目录不存在或不可访问'
    }
    const probe = join(dir, '.dsh-instruction-memory-probe-' + randomUUID())
    try {
      await writeFile(probe, 'probe', 'utf8')
      await unlink(probe).catch(() => {})
      return null
    } catch (err) {
      return '目录不可写：' + describeErrorSafe(err)
    }
  }

  /* ---------------- history snapshots and the schema copy (both best-effort) ---------------- */

  /** This machine's tag inside snapshot filenames; see deviceTag(). */
  const DEVICE = deviceTag((() => {
    try {
      return hostname()
    } catch {
      return ''
    }
  })())

  /**
   * Identity of the last snapshot's CONTENT, so two writes that produce the
   * same store (a no-op-ish save, a repeat restore) do not each mint a
   * "version".
   *
   * This used to compare the serialised file byte-for-byte, which never
   * matched twice: `rev` is bumped on every save, so the "identical" comparison
   * could not fire and every no-op save still appended a version. The key is
   * the serialised store with `rev` normalised away — the field that exists
   * only to differ.
   */
  let lastHistoryKey = null

  /**
   * Content identity of the store as last PERSISTED (rev normalised away), so a
   * save that changes nothing is skipped instead of bumping rev and appending a
   * version-history file.
   */
  let lastPersistedKey = null

  /**
   * Enforce the retention policy: the count and byte ceilings from
   * planHistoryPrune(), applied PER DEVICE first. Grouping by the device tag
   * inside the filename is deliberate: two machines sharing one backup folder
   * (the documented F18 setup) each keep their OWN budget, so a device that
   * saves a lot cannot prune a quiet device's history.
   *
   * The GLOBAL byte ceiling afterwards is the documented exception to that:
   * per-device budgets multiply by the number of machines (ten machines = ten
   * × 32 MB), so the folder as a whole is also bounded, and that pass deletes
   * the oldest snapshots whichever device they came from. It is disclosed
   * rather than hidden — the name ordering is chronological across devices
   * because the stamp is fixed-width UTC.
   *
   * Files that do not match our naming pattern are never touched. Sizes come
   * from stat() rather than a maintained index because the directory is shared
   * with other processes and a stale index would prune the wrong files.
   */
  const pruneHistory = async (dir) => {
    const names = (await readdir(dir)).filter((name) => HISTORY_FILE_PATTERN.test(name))
    const byDevice = new Map()
    for (const name of names) {
      const key = historyDeviceOf(name)
      const bucket = byDevice.get(key)
      if (bucket === undefined) byDevice.set(key, [name])
      else bucket.push(name)
    }
    let removed = 0
    let kept = 0
    // Survivors of the per-device plan, kept with their size so a GLOBAL byte
    // ceiling can be enforced afterwards: the plan bounds each device on its
    // own, so N devices multiply the budget (ten machines = ten × 32 MB). The
    // total is capped below by deleting the oldest snapshots first, whichever
    // device they came from — the fixed-width stamp makes name order
    // chronological across devices too.
    const survivors = []
    for (const bucket of byDevice.values()) {
      // Fixed-width UTC stamp first => lexicographic order is chronological.
      bucket.sort()
      const sized = []
      for (const name of bucket) {
        const info = await stat(join(dir, name)).catch(() => null)
        sized.push({ name, size: info === null ? 0 : info.size })
      }
      const plan = planHistoryPrune(sized)
      for (const name of plan.remove) {
        await unlink(join(dir, name)).catch(() => {})
        removed += 1
      }
      const sizeOf = new Map(sized.map((item) => [item.name, item.size]))
      kept += plan.keep.length
      // plan.keep holds NAMES (newest first), so re-attach the sizes here: the
      // global ceiling below sums bytes, not file counts.
      for (const name of plan.keep) survivors.push({ name, size: sizeOf.get(name) || 0 })
    }
    let total = survivors.reduce((sum, item) => sum + item.size, 0)
    if (total > MAX_HISTORY_BYTES) {
      survivors.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      for (const item of survivors) {
        if (total <= MAX_HISTORY_BYTES) break
        await unlink(join(dir, item.name)).catch(() => {})
        total -= item.size
        removed += 1
        kept -= 1
      }
    }
    return { removed, kept }
  }

  /**
   * Record the just-written store as a new history snapshot (F14).
   *
   * Written AFTER the atomic replace, so a snapshot always equals a state that
   * really was committed; a failure here is disclosed and never fails the save,
   * because the store itself is already safely on disk.
   */
  const writeHistorySnapshot = async (text, key) => {
    const identity = typeof key === 'string' && key !== '' ? key : text
    if (typeof text !== 'string' || text === '' || identity === lastHistoryKey) return
    try {
      const dir = historyDirPath()
      await hardenDir(dir)
      const epoch = Date.now()
      let written = false
      // `wx` never overwrites: same-millisecond saves (two rapid bulk actions)
      // bump the stamp by a millisecond instead of losing one of the two.
      for (let attempt = 0; attempt < 5 && !written; attempt += 1) {
        try {
          await writeFile(join(dir, historyFileName(epoch + attempt, state.data.rev || 0, DEVICE)), text, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
          written = true
        } catch (err) {
          if (err.code !== 'EEXIST') throw err
        }
      }
      if (!written) throw new Error('快照文件名重复')
      lastHistoryKey = identity
      const { kept } = await pruneHistory(dir)
      state.historyCount = kept
      state.historyError = null
    } catch (err) {
      state.historyError = '版本历史快照未能写入（' + describeErrorSafe(err) + '）；本次保存本身已完成'
    }
  }

  /**
   * Keep a copy of the shipped JSON Schema next to the store, so the `$schema`
   * reference inside memory.json resolves for a hand editor who has no idea
   * where the package lives. Content-compared: one small read on a save, a
   * write only when the shipped schema actually changed. Never throws — the
   * schema is a convenience, not a precondition for holding memory.
   */
  const ensureSchemaFile = async () => {
    try {
      const source = await readFile(fileURLToPath(new URL('../' + SCHEMA_FILE_NAME, import.meta.url)), 'utf8')
      const target = join(dirname(storePath), SCHEMA_FILE_NAME)
      const existing = await readFile(target, 'utf8').catch(() => null)
      if (existing !== source) {
        // Atomic like the store itself: a crash mid-copy must not leave a
        // truncated schema for the user's editor to validate against. The 0600
        // bit matches every other file this plugin writes, and on POSIX that is
        // the whole story. On Windows `mode` is ignored by the filesystem: the
        // file simply inherits the directory's ACLs, so the bit is a POSIX
        // convenience, never a Windows permission boundary. See the icacls note
        // in the README before treating this store as private on a shared box.
        const tmp = target + '.tmp-' + randomUUID()
        try {
          // Exclusive create for the same reason the store temp uses `wx`: a
          // name that already exists (something outside tidied the directory
          // and left a link there) must fail instead of being written through.
          await writeFile(tmp, source, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
          await rename(tmp, target)
        } catch (err) {
          await unlink(tmp).catch(() => {})
          throw err
        }
      }
    } catch {
      // Best effort by design.
    }
  }

  /**
   * Recount the snapshot directory for the panel's diagnostics. Best effort:
   * an unreadable directory simply leaves the count as it was, because the
   * history list (the actual UI, which reports its own errors) is what the
   * user acts on.
   */
  const refreshHistoryCount = async () => {
    try {
      const names = await readdir(historyDirPath())
      state.historyCount = names.filter((name) => HISTORY_FILE_PATTERN.test(name)).length
    } catch {
      // No directory yet (nothing written) — count stays 0.
    }
  }

  /**
   * Best-effort durability fence. `rename` is atomic against a crash but NOT
   * durable on its own: without an fsync the directory entry can reach disk
   * after the data does, so power loss may leave the previous file or a 0-byte
   * one even though the save reported success. A failure here is deliberately
   * not a save failure (the bytes are already in the page cache, and Windows
   * refuses to open directories at all), so it degrades durability only.
   */
  const syncPath = async (target) => {
    try {
      const fh = await open(target, 'r')
      try { await fh.sync() } finally { await fh.close() }
    } catch { /* unsupported here: durability degrades, correctness does not */ }
  }

  const writeToDisk = async () => {
    // Atomic replace (write a sibling temp file, then rename) with a rolling
    // one-version backup: a crash mid-write must never leave a truncated
    // memory.json, and an edit the user regrets must still be recoverable
    // from memory.json.bak. The .bak holds the previous good version.
    //
    // The backup is a COPY, not a rename. Renaming the live file out of the way
    // first opened a window in which memory.json did not exist: if the rename
    // that followed failed (a lock, a full disk, an indexer holding the file)
    // the primary path stayed missing, and the next boot — finding no
    // memory.json — materialised an EMPTY store and silently discarded the
    // user's memory while their real data sat untouched in .bak. Copying keeps
    // the primary in place until the atomic replace succeeds, so a failure at
    // any step leaves the previous store readable at its own path.
    // A UNIQUE tmp name per attempt: two processes sharing a $DSH_HOME must
    // never interleave their writes into one temp file. The fixed
    // `storePath + '.tmp'` meant the second writer's rename could publish a
    // half-written mix of both serialisations. The lock narrows the window; a
    // per-attempt name removes the shared resource, so the window cannot
    // corrupt anything even when the lock is unavailable.
    const tmpPath = storePath + '.tmp-' + process.pid + '-' + randomUUID()
    let lock = null
    let previousRev = null
    try {
      await hardenDir(dirname(storePath))
      lock = await acquireStoreLock()
      if (lock === null) {
        // The lock could not be taken within the wait. That is either a stale
        // lock left by a crashed process (the file on disk is still exactly
        // what we loaded, so writing is safe) or a LIVE one, in which case the
        // other process may have committed since we loaded and writing our
        // whole-file snapshot would silently drop their change. Only the first
        // case may proceed: compare the on-disk rev with the one we hold.
        const diskRev = await readDiskRev()
        if (diskRev > (state.data.rev || 0)) {
          state.storageError = '另一个 DSH 进程刚刚保存了记忆（磁盘 rev ' + diskRev
            + '，本进程 rev ' + (state.data.rev || 0) + '），本次未写入以免覆盖，请重试'
          return false
        }
        logDebug('store lock held by a stale owner and the disk rev is unchanged; writing anyway')
      }
      // The lock is ours, but the DISK may have moved on since this process
      // loaded it: another DSH window committed while our watcher had not yet
      // refreshed. Bumping the rev from max(ours, disk) kept the NUMBER
      // monotonic while the CONTENT of their save was dropped without an error
      // — "rev 3" looked healthy and the entry was simply gone. Refuse instead,
      // so the caller retries against the newer store.
      //
      // ONE read serves both this check and the ".bak" shape guard further
      // down: the previous shape read the same file three times inside the lock
      // (twice just to obtain the rev) while another DSH process could already
      // be waiting on that very lock. `diskReadError` preserves the exact
      // failure the later guard would have raised itself, so its ENOENT / empty
      // / not-a-store branches keep their current behaviour.
      let diskReadError = null
      const diskSnapshot = await readStoreFile(storePath).catch((err) => {
        diskReadError = err === null || err === undefined ? new Error('unreadable store') : err
        return undefined
      })
      const diskRevNow = diskRevFrom(diskSnapshot)
      if (diskRevNow > (state.data.rev || 0)) {
        state.storageError = '另一个 DSH 进程刚刚保存了记忆（磁盘 rev ' + diskRevNow
          + '，本进程 rev ' + (state.data.rev || 0) + '），本次未写入以免覆盖，请重试'
        return false
      }
      // A save that changes NOTHING must not bump the rev, rewrite the file or
      // mint a history snapshot. The mutation still counts as committed (the
      // in-memory state already matches), so callers keep their success path.
      //
      // The identity is the serialised store with `rev` normalised away,
      // because rev is bumped on every save and would make the comparison
      // always differ.
      const contentKey = JSON.stringify({ ...persistableData(), rev: 0 })
      if (state.storeExists && lastPersistedKey !== null && contentKey === lastPersistedKey) {
        logDebug('save skipped: the store content did not change')
        // The caller's "上次保存" clock reports the last successful SAVE, and
        // this call is one, even though the bytes were already correct. Leaving
        // it untouched made the panel look stalled after a no-op save.
        state.savedAt = Date.now()
        return true
      }
      // The rev is bumped before serialising so the file on disk and the state
      // in memory agree on it; a failed write restores the old value.
      //
      // It is bumped from max(ours, the one on disk) so it stays monotonic
      // ACROSS processes: two windows that loaded rev 5 would otherwise both
      // write rev 6, and anything that watches the rev for change (the lite
      // SSE stream) cannot tell the second save from a repeat of the first.
      // Same read as the check above: the lock is ours, so the file cannot have
      // moved in between.
      previousRev = Math.max(state.data.rev || 0, diskRevNow)
      state.data.rev = previousRev + 1
      const text = serialize()
      // mode 0600: the store holds the user's private instructions and (with a
      // user profile) personal notes, so on a multi-user POSIX host it must not
      // land world-readable the way a bare writeFile (0666 & ~umask = 0644)
      // would. Windows ignores the bit and inherits the directory ACL instead.
      //
      // Kept as a closure rather than inlined because the rename below may have
      // to reconstruct the temp file: a cleaner process that removes files in
      // $TMPDIR (a security scanner, an indexer, a CI runner tidying /tmp)
      // deletes it between close() and rename(), and the user would then be told
      // their save failed even though nothing about the store was wrong.
      const persistTemp = async () => {
        // `wx` (exclusive create), not `w` (truncate): this closure also runs
        // from the retry path, after something outside deleted the temp file
        // between close() and rename(). A plain `w` would happily follow a
        // symlink planted at the same path and write the user's private
        // instructions (or truncate an arbitrary file) wherever it pointed.
        // Exclusive create turns that into an EEXIST failure — the save reports
        // the error instead of writing through the link.
        const tmpHandle = await open(tmpPath, 'wx', 0o600)
        try {
          await tmpHandle.writeFile(text, 'utf8')
          // Flush the temp file BEFORE the rename publishes it: otherwise a
          // power cut can leave the new name pointing at unwritten blocks.
          await tmpHandle.sync()
        } finally {
          await tmpHandle.close()
        }
      }
      await persistTemp()
      // Both rolling copies stand for the PREVIOUS good version, so both are
      // taken before the atomic replace, and neither may ever be renamed into
      // place (see the long note above).
      //
      // The copy is GUARDED against an UNUSABLE primary, not merely an empty
      // one: the states the backup exists to survive are a 0-byte file, a
      // whitespace stub, and a truncated or hand-mangled JSON — all of which
      // parse to nothing, and only the first is zero bytes. Copying any of them
      // over a good .bak destroys the only remaining copy at the exact moment
      // the user needs it, so the test is "does this file read as a store?".
      // An unusable primary therefore keeps the existing backup untouched and
      // discloses it (the .bak may be stale, and the panel says so).
      let hadPrevious = true
      try {
        // Reuse the read taken above instead of touching the file a third
        // time. The captured failure is rethrown so every branch of the catch
        // below keeps exactly its current meaning.
        if (diskReadError !== null) throw diskReadError
        const previous = diskSnapshot
        // "Reads as a store", not merely "reads as JSON" — this is the test the
        // comment above promises. A foreign-but-parseable primary (an array, a
        // scalar, another tool's object) must NOT be copied over the last good
        // backup: that is exactly what turns a recoverable state into a
        // permanent one.
        const previousShape = storeShapeVerdict(previous)
        if (previousShape === 'not-object' || previousShape === 'not-store') {
          const shapeError = new Error('memory.json is not a store (' + previousShape + ')')
          shapeError.code = NOT_A_STORE_CODE
          throw shapeError
        }
        await copyFile(storePath, localBackupPath())
        // The recovery copy exists to survive a crash; an unflushed copy may
        // roll back with the very crash it is meant to answer.
        await syncPath(localBackupPath())
        state.backupError = null
      } catch (err) {
        if (err !== null && err !== undefined && err.code === 'ENOENT') {
          // The very first save: there is no previous version to roll, and
          // writing a .bak here would leave a 0-byte copy that a later recovery
          // would adopt as an "empty store" — the trap this guard exists for.
          hadPrevious = false
          state.backupError = null
        } else if (err !== null && err !== undefined && err.code === NOT_A_STORE_CODE) {
          hadPrevious = false
          const previous = await stat(localBackupPath()).catch(() => null)
          state.backupError = previous !== null && previous.size > 0
            ? 'memory.json 的内容不是记忆存储，已保留上一版备份 ' + localBackupPath() + ' 不被覆盖'
            : 'memory.json 的内容不是记忆存储，且没有可用的上一版备份'
        } else {
          hadPrevious = false
          const previous = await stat(localBackupPath()).catch(() => null)
          state.backupError = previous !== null && previous.size > 0
            ? 'memory.json 当前不可用（' + describeErrorSafe(err) + '），已保留上一版备份 '
              + localBackupPath() + ' 不被覆盖'
            : 'memory.json 当前不可用，且没有可用的上一版备份（' + describeErrorSafe(err) + '）'
        }
      }
      // The user-facing copy under a custom backup location (F18). The LOCAL
      // copy above stays the one crash recovery reads, so a failure here
      // degrades the extra copy only — never the plugin's own safety net.
      const customBak = customBackupPath()
      if (customBak !== null && hadPrevious) {
        try {
          await copyFile(storePath, customBak)
        } catch (err) {
          if (state.backupError === null) {
            state.backupError = '备份位置未能保留上一版（' + customBak + '）：' + describeErrorSafe(err)
          }
        }
      }
      try {
        await rename(tmpPath, storePath)
      } catch (err) {
        if (err === null || err === undefined || err.code !== 'ENOENT') {
          await unlink(tmpPath).catch(() => {})
          throw err
        }
        // The temp file was removed by something outside this process between
        // close() and rename(). Rewriting it once costs one small write and
        // turns a spurious "保存失败" into a normal save; a missing store
        // DIRECTORY (the other meaning of ENOENT here) fails again immediately
        // and keeps its original error.
        logInfo('the store temp file disappeared before rename; rewriting it once')
        await persistTemp()
        try {
          await rename(tmpPath, storePath)
        } catch (retryErr) {
          await unlink(tmpPath).catch(() => {})
          throw retryErr
        }
      }
      // Make the directory entry itself durable: without this the rename can be
      // lost on power failure even though the file contents were flushed.
      await syncPath(dirname(storePath))
      state.storagePath = storePath
      state.storageDisplay = storePath
      state.storageError = null
      state.storeExists = true
      // A successful write is the one thing that makes the file real, so it is
      // also what clears the "not materialised yet" flag set by a first run.
      needsMaterialize = false
      // ...and what guarantees the store directory exists, so the watcher can
      // be (re)armed after a first run that had nothing to watch.
      startWatching()
      state.savedAt = Date.now()
      // Best-effort side files, each guarded inside itself: a failure in either
      // must never be mistaken for "the save failed" — the save already
      // committed, and the store is on disk whatever happens next.
      await writeHistorySnapshot(text, contentKey)
      lastPersistedKey = contentKey
      // The disk holds a store again, so a "primary is not a store" refusal no
      // longer describes reality — this is the one place that can prove it.
      state.shapeRejected = false
      await ensureSchemaFile()
      logDebug('store written: ' + storePath + ' bytes=' + text.length
        + ' entries=' + state.data.entries.length + ' rev=' + state.data.rev
        + ' sets=' + state.data.sets.length + ' activeSet=' + state.data.activeSetId
        + ' history=' + state.historyCount
        + (state.backupError === null ? ' backup=refreshed' : ' backup=FAILED'))
      return true
    } catch (err) {
      if (previousRev !== null) state.data.rev = previousRev
      state.storageError = '保存失败：' + describeErrorSafe(err)
      return false
    } finally {
      await releaseStoreLock(lock)
    }
  }

  /**
   * Read + parse one store file.
   *
   * An EMPTY file is NOT "no file". Returning null for it made the loader treat
   * a 0-byte memory.json — a truncated write, an editor that saved blank, a
   * quarantine stub — as a first run, so the plugin materialised an empty store
   * and the very next save copied that empty file over memory.json.bak,
   * destroying the last good copy. It now throws a tagged error, which sends it
   * down the corrupt-file recovery path (the one that knows about .bak).
   */
  const readStoreFile = async (path) => {
    const text = await readFile(path, 'utf8')
    if (text.trim() === '') {
      const empty = new Error('store file is empty (0 bytes or whitespace only)')
      empty.code = EMPTY_STORE_CODE
      throw empty
    }
    return JSON.parse(text)
  }

  /**
   * The `rev` currently on disk, or 0 when there is no readable store.
   *
   * writeToDisk needs this for two questions the in-memory copy cannot answer:
   * (a) keeping the rev monotonic ACROSS processes — two DSH windows each doing
   * their own `data.rev + 1` from the same loaded rev mint the SAME number, and
   * a consumer that detects change by "the rev differs" (the lite SSE stream)
   * then silently misses the second save; and (b) deciding whether a save made
   * while another process holds the lock would clobber a newer store.
   */
  /**
   * Load the store from disk. Most branches only read; two of them also write —
   * the missing-primary recovery promotes the backup to memory.json, and the
   * legacy-location migration writes the migrated store. The return value says
   * which happened, because `reload` reports it as its `saved` field: the
   * response envelope's `saved` means "this operation persisted the store",
   * and a read-only reload claiming true would be indistinguishable from a
   * real save.
   *
   * @returns whether this load performed a successful write.
   */
  /**
   * A13: sweep temp files a crashed write left behind.
   *
   * `writeToDisk` is atomic by rename: it writes `memory.json.tmp-<pid>-<uuid>`,
   * fsyncs, then renames. A crash between `open` and `rename` leaves a COMPLETE
   * COPY OF THE USER'S INSTRUCTION MEMORY on disk under that name, in the same
   * directory, forever — and nothing ever looked for it. It is the store's own
   * content (not a redacted log line), so it inherits exactly the exposure of
   * memory.json while being invisible to every UI path.
   *
   * Only the plugin's own name shape is touched, and a temp file whose recorded
   * pid is still alive is left alone: that is another process in the middle of
   * a legitimate write, not debris.
   */
  const cleanupOrphanTempFiles = async () => {
    const dir = dirname(storePath)
    const prefix = basename(storePath) + '.tmp-'
    let names = []
    try {
      names = await readdir(dir)
    } catch {
      return 0
    }
    let removed = 0
    for (const name of names) {
      if (!name.startsWith(prefix)) continue
      const rest = name.slice(prefix.length)
      const dash = rest.indexOf('-')
      const pidText = dash === -1 ? rest : rest.slice(0, dash)
      const pid = Number.parseInt(pidText, 10)
      if (Number.isFinite(pid) && pid > 0 && pid !== process.pid) {
        let alive = true
        try {
          process.kill(pid, 0)
        } catch (err) {
          // ESRCH means the writer is gone; EPERM means it exists but belongs to
          // someone else — treat that as alive and leave the file alone.
          alive = err !== null && err !== undefined && err.code === 'EPERM'
        }
        if (alive) continue
      }
      try {
        await unlink(join(dir, name))
        removed += 1
      } catch {
        // Best effort: a file we cannot remove must not stop the load.
      }
    }
    if (removed > 0) {
      logInfo('removed ' + removed + ' orphaned temp store file(s) left by an interrupted write')
    }
    return removed
  }

  /**
   * Read the store from disk.
   *
   * `write: false` makes the read PURE. The backup-promotion branch below loads
   * `memory.json.bak` into memory and, by default, writes the recovered data
   * back to `memory.json`. That promotion is a DISK WRITE, and `reload` is
   * advertised as a read-only method (it is the one call the panel makes on its
   * own, and a desktop shell strips `Origin`/`Sec-Fetch-Site` when it forwards,
   * so it cannot carry a write gate). A read-only method must not be able to
   * land a file, so `reload` passes `write: false` and the promotion is left to
   * the next save.
   */
  const readFromDisk = async (options = {}) => {
    const allowWrite = options === null || typeof options !== 'object' ? true : options.write !== false
    state.storagePath = storePath
    state.storageDisplay = storePath
    state.storageWarning = null
    state.loadedFrom = null
    state.storeExists = false
    state.versionRejected = false
    state.rejectedVersion = null
    state.shapeRejected = false
    // A reload replaces what "the last persisted content" means. Leaving the
    // old identity in place made a later save that happened to match the
    // PRE-reload content skip the write while reporting saved:true, so the disk
    // and the panel silently disagreed. Forcing the next save to write is the
    // cheap side of that trade.
    lastPersistedKey = null
    // A13: drop temp copies a crashed write left in the store directory.
    await cleanupOrphanTempFiles()

    /**
     * A store declaring an unsupported format version: adopt nothing, write
     * nothing, and say why. The one thing that must NEVER happen in this
     * state is a save — it would rewrite the file in this build's format and
     * destroy whatever the newer format meant (the mutating commands refuse
     * while versionRejected is set).
     *
     * This is also the guard that makes a DOWNGRADE safe: a file written by a
     * newer plugin (e.g. version 2 from an F13-aware build) opened by an older
     * one is refused here, with the data left untouched, instead of being
     * half-read and then rewritten without the fields the old build cannot
     * see.
     */
    const rejectVersion = (version, source) => {
      state.versionRejected = true
      state.rejectedVersion = version
      // A string that spells a supported number ("2") produced the absurd
      // "declared version 2, supported versions 1 / 2". The TYPE is the
      // problem, so say that instead of comparing it to the list.
      state.storageError = (typeof version === 'number'
        ? '存储文件声明为格式版本 ' + version + '，本插件支持的格式版本为 ' + SUPPORTED_VERSIONS.join(' / ')
        : '存储文件的 version 字段类型不正确：必须是数字，当前是 ' + JSON.stringify(version === undefined ? null : version)
          + '；本插件支持的格式版本为 ' + SUPPORTED_VERSIONS.join(' / '))
        + '；已拒绝载入以防数据损坏，原文件已保留，修改操作已暂停。请升级插件，或手动将文件改回受支持的版本后点「重新载入」'
      state.loadedFrom = source + ' (unsupported version ' + version + ')'
      state.storeExists = true
    }

    /**
     * The primary parses as JSON but is not a store (an array, a scalar, or
     * another tool's object). Adopt NOTHING from it: the in-memory data — a
     * freshly booted empty store, or whatever this process already had — stays
     * authoritative, ordinary edits are refused, and both files stay on disk.
     * The repair doors (history restore, restore-from-backup, import, source
     * mode) remain open and clear the flag on the first successful write.
     */
    const rejectShape = (describe) => {
      state.shapeRejected = true
      state.storageError = 'memory.json 的内容不是本插件的记忆存储：' + describe
        + '。已暂停写入以免覆盖原文件（原文件已保留）。请用「历史回滚」或「用备份整体替换」恢复，或修正该文件后点「重新载入」'
      state.loadedFrom = 'memory.json (not a store; writes paused)'
      state.storeExists = true
    }

    /**
     * A primary that is not a store still leaves the rolling backup intact, so
     * the last good version is usually one file away. Promote it into memory
     * (never back onto disk here) and disclose both facts: the primary is
     * foreign, and the panel is temporarily showing the backup.
     */
    const recoverFromForeignPrimary = async (shape) => {
      state.storeExists = true
      const describe = shape === 'not-object'
        ? '顶层不是对象（是数组或标量）'
        : '顶层对象里没有 entries / sets / version 等记忆字段'
      try {
        const backup = await readStoreFile(storePath + '.bak')
        if (backup !== null && storeShapeVerdict(backup) === 'store') {
          const loaded = normalizeData(backup)
          if (loaded.rejectedVersion !== undefined) {
            rejectVersion(loaded.rejectedVersion, 'memory.json.bak')
            return
          }
          state.data = loaded.data
          const warnings = loadWarnings(loaded)
          state.storageWarning = (warnings !== null ? warnings + '；' : '')
            + 'memory.json ' + describe + '，不是本插件的记忆存储（原文件已保留）；已临时回退到最近备份 memory.json.bak'
          state.loadedFrom = 'memory.json.bak (primary is not a store)'
          return
        }
      } catch {
        // No usable backup either; refuse rather than guess.
      }
      rejectShape(describe)
    }

    // 1. The canonical location under the harness home.
    try {
      const parsed = await readStoreFile(storePath)
      if (parsed !== null) {
        const loaded = normalizeData(parsed)
        if (loaded.rejectedVersion !== undefined) {
          rejectVersion(loaded.rejectedVersion, 'memory.json')
          return false
        }
        // Parsing is not the same as being a store: an array or a foreign
        // object used to be adopted as "empty memory" with no warning, and the
        // next save wrote that emptiness back. Never adopt it.
        const shape = storeShapeVerdict(parsed)
        if (shape === 'not-object' || shape === 'not-store') {
          await recoverFromForeignPrimary(shape)
          return false
        }
        state.data = loaded.data
        state.storageWarning = loadWarnings(loaded)
        state.loadedFrom = 'memory.json'
        state.storeExists = true
        // A real file is now in memory, so the "materialise on first need"
        // flag is spent — see ensureStoreMaterialized.
        needsMaterialize = false
      }
      state.storageError = null
      // The primary read cleanly, so a "memory.json 当前不可用" note from an
      // earlier save describes a state that no longer exists. The panel reports
      // current state, not a log; keeping the stale sentence would leave the
      // user reading about a broken file they just fixed.
      state.backupError = null
      return false
    } catch (err) {
      if (err === null || err === undefined || err.code !== 'ENOENT') {
        // The main file is unreadable or corrupt. A previous good version
        // may survive in the rolling backup — recover from it rather than
        // presenting an empty memory, but say so loudly. The corrupt file
        // itself stays untouched for hand repair; it gets overwritten on the
        // next save (the pre-existing and disclosed behaviour).
        //
        // "Corrupt" covers BOTH a file that was read but would not parse and a
        // file that parsed to nothing at all (0 bytes / whitespace only). The
        // empty case used to be silently treated as "no file yet", which is the
        // exact shape that loses data: see readStoreFile.
        const unreadable = err instanceof SyntaxError || err.code === EMPTY_STORE_CODE
        if (unreadable) {
          // The file was READ, so a store file is physically present on disk.
          // Saying onDisk=no here contradicted the branch's own story ("损坏
          // 文件已保留") and produced a mounted log line reading
          // "from=memory.json.bak (main file corrupt) onDisk=no". (Other
          // non-ENOENT errors stay no: ENOTDIR, say, means nothing exists at
          // the store path at all.)
          state.storeExists = true
          const reason = err.code === EMPTY_STORE_CODE
            ? 'memory.json 为空（0 字节或只有空白）'
            : 'memory.json 解析失败（' + describeErrorSafe(err) + '）'
          try {
            const backup = await readStoreFile(storePath + '.bak')
            if (backup !== null && storeShapeVerdict(backup) === 'store') {
              const loaded = normalizeData(backup)
              if (loaded.rejectedVersion !== undefined) {
                rejectVersion(loaded.rejectedVersion, 'memory.json.bak')
                return false
              }
              state.data = loaded.data
              const warnings = loadWarnings(loaded)
              state.storageWarning = (warnings !== null ? warnings + '；' : '')
                + reason + '，已临时回退到最近备份 memory.json.bak；原文件已保留，下次保存时会覆盖它'
              state.loadedFrom = 'memory.json.bak (main file corrupt)'
              return false
            }
          } catch {
            // No usable backup either; fall through to the error below.
          }
        }
        // A file we cannot understand must never be silently overwritten.
        state.storageError = unreadable
          ? (err.code === EMPTY_STORE_CODE
            ? '配置文件为空（0 字节或只有空白），原文件已保留；你下次保存时会覆盖它'
            : '配置文件解析失败（' + describeErrorSafe(err) + '），原文件已保留；你下次保存时会覆盖它')
          : '读取失败：' + describeErrorSafe(err)
        return false
      }
    }

    // 1b. The primary file is gone but a rolling backup survives. That is the
    //     state an interrupted save leaves behind (the backup step used to
    //     rename the primary out of the way before the replace), and it is also
    //     what a stray delete looks like. Falling through to "first run" here
    //     would materialise an EMPTY store and silently present the user with
    //     no memory at all while their previous version sat right there in
    //     .bak — so recover it, and promote the recovered data back to the
    //     canonical path so the next boot finds it normally.
    try {
      const backup = await readStoreFile(storePath + '.bak')
      if (backup !== null && storeShapeVerdict(backup) === 'store') {
        const loaded = normalizeData(backup)
        if (loaded.rejectedVersion !== undefined) {
          rejectVersion(loaded.rejectedVersion, 'memory.json.bak')
          return false
        }
        state.data = loaded.data
        const promoted = allowWrite ? await writeToDisk() : false
        const warnings = loadWarnings(loaded)
        state.storageWarning = (warnings !== null ? warnings + '；' : '')
          + 'memory.json 不存在，已从最近备份 memory.json.bak 恢复'
          + (allowWrite
            ? (promoted ? '，并已写回 memory.json' : '；写回 memory.json 失败，下次保存时会重试')
            : '；本次为只读载入，未写回 memory.json（下次保存时写回）')
        state.loadedFrom = 'memory.json.bak (main file missing)'
        return promoted
      }
    } catch {
      // An unusable backup must never block a fresh store; fall through.
    }

    // 2. A pre-release store at the host process cwd (the legacy location) is
    //    DETECTED here, never adopted here (A4).
    //
    //    This used to write it straight into memory.json and inject it on the
    //    next turn, with no user action and no confirmation. It was the only
    //    write path in the plugin with neither an authentication fence nor a
    //    human in the loop, and `process.cwd()` is not the plugin's to trust:
    //    any process running as the same user could drop a store-shaped JSON
    //    there and have it become the long-lived instruction memory injected
    //    into every subsequent prompt.
    //
    //    The file is now only ANNOUNCED. Adopting it takes the explicit
    //    `adopt-legacy` command from the settings page, which is a deliberate
    //    user action behind the same fence every other mutation uses.
    const legacyPath = join(process.cwd(), LEGACY_FILE_NAME)
    try {
      const parsed = await readStoreFile(legacyPath)
      if (parsed !== null) {
        const legacyShape = storeShapeVerdict(parsed)
        if (legacyShape === 'not-object' || legacyShape === 'not-store') {
          // Some other program's JSON beside the old store path is not a store
          // to migrate, and must never become memory.json.
          state.storageError = '旧位置文件不是本插件的记忆存储，已忽略'
        } else {
          const loaded = normalizeData(parsed)
          if (loaded.rejectedVersion !== undefined) {
            // A legacy file in a future format is not ours to migrate or judge.
            state.storageError = '旧位置文件为不支持的格式版本 ' + loaded.rejectedVersion + '，已忽略'
          } else {
            const entryCount = loaded.data.entries.length
            const profileCount = loaded.data.profiles.length
            state.legacyPending = { path: legacyPath, entries: entryCount, profiles: profileCount }
            const warnings = loadWarnings(loaded)
            state.storageWarning = (warnings !== null ? warnings + '；' : '')
              + '检测到旧位置（启动目录）有一份记忆：' + legacyPath
              + '（' + entryCount + ' 条指令、' + profileCount + ' 个形象）。'
              + '为避免未经确认就注入一个外部文件，本次没有自动导入；'
              + '确认内容无误后在设置页点击「导入旧位置数据」。'
            state.loadedFrom = 'legacy cwd file (detected, awaiting confirmation)'
          }
        }
      }
    } catch (err) {
      // A missing or unreadable legacy file must never block a fresh store.
      if (err instanceof SyntaxError) state.storageError = '旧位置文件解析失败，已忽略：' + describeErrorSafe(err)
    }

    // 3. First run: there is no store anywhere. Deliberately write NOTHING.
    //
    //    This used to materialise an empty memory.json so the settings page had
    //    a real path to show. That made the plugin perform a disk write at
    //    process boot — i.e. with no session, no turn and no task — which is the
    //    one side effect that a behaviour audit can legitimately call "running
    //    with nothing to do". The file is now created by the first action that
    //    genuinely needs it: a save, an import, or the settings page reading
    //    `state` (see ensureStoreMaterialized). Until then the panel shows
    //    "尚未写入磁盘", a state its UI already renders.
    needsMaterialize = true
    // A detected-but-unconfirmed legacy file keeps its own `loadedFrom`: the
    // panel must be able to say "there is a store next door, waiting for you"
    // rather than "first run, nothing anywhere" (A4).
    if (state.legacyPending === null) state.loadedFrom = 'first run (no store on disk yet)'
    state.storeExists = false
    return false
  }

  /**
   * Write the empty store, once, the first time something actually needs the
   * file to exist. A failed attempt leaves the flag set so the next caller
   * retries instead of silently pretending the file is there.
   *
   * @returns whether a write was performed and succeeded.
   */
  const ensureStoreMaterialized = async () => {
    if (!needsMaterialize) return false
    /**
     * A store may have APPEARED since boot — a hand-copied memory.json, a
     * backup restored by another tool, a second process. Three cases, and the
     * difference between the last two is the whole point:
     *   - nothing there: materialise the empty store (the documented first run);
     *   - READABLE: adopt it instead of overwriting whatever the user just put
     *     there (the gap is wide — the panel's first `state` call can come
     *     minutes after boot);
     *   - present but UNREADABLE: write nothing at all and let the loader's own
     *     disclosure say why. Overwriting would destroy the very file a user
     *     could still repair by hand, and it would report `ok:true` while doing
     *     it — the silent data loss this plugin must never commit.
     */
    let appeared = null
    let unreadable = false
    try {
      appeared = await readStoreFile(storePath)
    } catch (err) {
      // ENOENT is the FIRST RUN itself — nothing to adopt, so materialise.
      // Anything else (EACCES, EISDIR, a parse failure …) means a file IS
      // there and could not be adopted; readFromDisk() below reports exactly
      // what it was, and nothing is written.
      unreadable = !(err !== null && typeof err === 'object' && err.code === 'ENOENT')
    }
    if (unreadable || appeared !== null) {
      const wrote = await readFromDisk()
      syncSection()
      return wrote
    }
    return writeToDisk()
  }

  /* ---------------- boot ---------------- */

  // Load the store, then register the section if anything must be injected.
  // Every entry point awaits this, so a request that arrives before the disk
  // read settles can never overwrite the file with an empty in-memory state.
  //
  // `bootSettled` flips only after the read lands. The SSE connect frame is
  // gated on it: a stream opened in the gap between apply() and the read
  // finishing must wait, or its first frame would describe the EMPTY boot
  // state and the panel would flash "no instructions" before the real
  // snapshot arrived (POST /state already awaited boot; the stream did not).
  let bootSettled = false
  const boot = readFromDisk()
    .catch((err) => {
      state.storageError = '读取失败：' + describeErrorSafe(err)
    })
    .then(async () => {
      bootSettled = true
      // Upgrade path: directories created by an older version keep their old
      // mode because `mkdir` never re-applies it to an existing path. Repair
      // them on every start; a failure here is a warning, never a boot error.
      await repairDirMode(dirname(storePath))
      await repairDirMode(historyDirPath())
      syncSection()
      await refreshHistoryCount()
      // The one always-on line: it answers "is memory mounted, where does it
      // live, and how much is being injected?" without any further digging.
      // 措辞很重要：`section=` 说的是"这个段落已就绪、若被装配会产出多少字符"，
      // 而不是"已经注入"。在零会话时打印 `injected=` 会让人误以为记忆已经进入
      // 了某个提示词。真正的注入证据是 pulls：宿主每拉取一次加一（初始必为 0）。
      const chars = sectionText().length
      logInfo('mounted: store=' + storePath
        + ' from=' + String(state.loadedFrom)
        + ' onDisk=' + (state.storeExists ? 'yes' : 'no')
        + ' entries=' + state.data.entries.length
        + ' sets=' + state.data.sets.length + ' activeSet=' + state.data.activeSetId
        + ' enabled=' + (state.data.enabled === true)
        + ' section=' + (chars > 0 ? chars + ' chars (pending assembly)' : 'nothing to inject')
        + ' pulls=' + sectionPulls
        + (state.storageError !== null ? ' error=' + state.storageError : ''))
      // Arm the external-change watcher once the store is known to exist. A
      // first run has nothing to watch yet; the first successful write rearms.
      if (state.storeExists) startWatching()
    })

  /**
   * All state-mutating work (edits and 重新载入) runs through this chain, so a
   * save that is still flushing to disk can never interleave with a reload
   * reading the file back — the old lost-update window in which the panel
   * briefly resurrected data the user had just replaced. Each operation
   * returns its full response payload, computed in the same tick as the
   * mutation, so a snapshot can never straddle the next queued operation.
   */
  let diskQueue = Promise.resolve()
  const enqueue = (op) => {
    const run = diskQueue.then(op, op)
    diskQueue = run.then(() => undefined, () => undefined)
    return run
  }

  /* ---------------- snapshots ---------------- */

  /**
   * The snapshot the settings page renders (and the SSE frames carry).
   *
   * `data.entries`/`data.profiles` publish ONLY the active set (F13): the panel
   * lists and edits exactly what is being injected, so a 某客户 set can never
   * appear in the 个人 panel — the isolation guarantee the feature exists for.
   * The set list, with per-set counts and the active flag, travels in `sets`,
   * and the raw arrays are in `data.sets`/`data.activeSetId` for the switcher.
   * Anything needing the WHOLE store (export, source mode) goes through
   * persistableData(), which is also what the file holds.
   */
  const snapshot = () => {
    const plan = sectionPlan()
    const preview = plan.text
    const scope = activeScope(state.data)
    const belongsTo = (item, id) => {
      const own = item !== null && typeof item === 'object' && typeof item.setId === 'string' && item.setId !== ''
        ? item.setId
        : state.data.activeSetId
      return own === id
    }
    const activeEntries = state.data.entries.filter((entry) => inScope(entry, scope))
    const activeProfiles = state.data.profiles.filter((profile) => inScope(profile, scope))
    return {
      data: {
        ...storeScalars(state.data),
        sets: state.data.sets.map((set) => ({ id: set.id, name: set.name })),
        entries: activeEntries.map((entry) => ({ ...entry })),
        profiles: activeProfiles.map((profile) => ({ ...profile })),
      },
      /**
       * Instruction sets (F13): the switcher's data source. `total` counts the
       * WHOLE store (all sets), which is what the 200-entry cap is measured
       * against — the panel says "共 N 条" per active set but the cap message
       * must quote the store-wide number.
       */
      sets: {
        activeId: state.data.activeSetId,
        scoped: scope.scoped,
        total: { entries: state.data.entries.length, profiles: state.data.profiles.length },
        list: state.data.sets.map((set) => ({
          id: set.id,
          name: set.name,
          active: set.id === state.data.activeSetId,
          entries: state.data.entries.filter((entry) => belongsTo(entry, set.id)).length,
          profiles: state.data.profiles.filter((profile) => belongsTo(profile, set.id)).length,
        })),
      },
      /**
       * The running plugin version. The panel renders it in the mount-failure
       * notice, which is the one place a user reads a number off the screen
       * when the settings page never appears — reading it from the store would
       * be wrong (the store survives upgrades) and the client cannot import
       * package.json.
       */
      pluginVersion: PLUGIN_VERSION,
      /**
       * F12: the one security signal the panel was missing. `hostGuarded` is
       * the SAME flag the route enforces on every request — false means the
       * Host allowlist is OFF because the server is bound beyond loopback,
       * i.e. the page is reachable without authentication from the local
       * network. `boundHost` says which address produced that decision so the
       * warning can name it instead of guessing.
       */
      security: {
        hostGuarded: guardHost === true,
        boundHost: state.boundHost,
        /**
         * F19 follow-up: whether the harness authentication fence is attached
         * RIGHT NOW. `hostGuarded === false` on its own reads as "no
         * authentication at all", which is only true when this is false too:
         * with the fence attached the route still requires a logged-in browser
         * session (`connection.requestRejection` / `connection.admit`), and the
         * panel must be able to say which of the two situations it is looking
         * at.
         */
        authFence: connectionGate !== null,
        /**
         * How many hostnames DSH_INSTRUCTION_MEMORY_TRUSTED_HOSTS widened the
         * Host/Origin check to. The list relaxes a HOSTNAME rule; it is not an
         * identity check, so the panel must be able to say when a widened
         * allow-list is the only thing standing in front of a fence-less route.
         */
        trustedHostCount: trustedHosts.length,
        /**
         * A7: is the settings route actually mounted? `false` means this
         * profile published no `webServer` (or the registration threw), so the
         * panel has no way in even though injection works. Published here
         * because a panel that cannot render cannot report its own absence.
         */
        routeRegistered: state.routeRegistered === true,
        /**
         * 1.6.3: how a MUTATING request is admitted on this profile. Published
         * so the panel can warn BEFORE a button fails instead of after:
         *  - 'fence'   — the host's session fence authenticates the caller;
         *  - 'opt-in'  — no fence, but the operator accepted the exposure with
         *                ALLOW_UNGUARDED_WRITES=1 (header-only rule applies);
         *  - 'refused' — no fence and no opt-in: every write answers 503 and
         *                the panel should say so up front.
         */
        writeGate: connectionGate !== null
          ? 'fence'
          : (allowUnguardedWrites() ? 'opt-in' : 'refused'),
      },
      /**
       * F12: load-side diagnostics that used to be log-only. `loadedFrom` says
       * which branch of the boot load produced the current data (fresh store,
       * adopted file, recovered .bak, …); `rev` mirrors data.rev so a support
       * dump pairs it with the storage fields without another round trip.
       */
      diagnostics: {
        loadedFrom: state.loadedFrom,
        rev: state.data.rev || 0,
      },
      storage: {
        path: displayPath(state.storageDisplay !== null ? state.storageDisplay : state.storagePath),
        error: state.storageError,
        warning: state.storageWarning !== null ? state.storageWarning : state.backupError,
        savedAt: state.savedAt,
        migratedFrom: state.migratedFrom === null ? null : displayPath(state.migratedFrom),
        /**
         * A4: a store-shaped file sitting at the legacy (startup directory)
         * location, waiting for the user to confirm. `null` when there is
         * nothing pending. The panel renders this as an explicit action; the
         * file is never read into memory.json on its own.
         */
        legacyPending: state.legacyPending === null
          ? null
          : {
            path: displayPath(state.legacyPending.path),
            entries: state.legacyPending.entries,
            profiles: state.legacyPending.profiles,
          },
        /** false until the store file has actually been written (see readFromDisk step 3). */
        onDisk: state.storeExists,
        /** Backup location (F18): '' means "next to the store file". */
        backupDir: displayPath(backupDirOf()),
        isDefaultBackupDir: backupDirOf() === '',
        /** Where the rolling pre-write copy actually sits (diagnostics). */
        backupPath: displayPath(localBackupPath()),
        /** Version history (F14). */
        historyDir: displayPath(historyDirPath()),
        historyCount: state.historyCount,
        historyError: state.historyError,
        schemaFile: displayPath(join(dirname(storePath), SCHEMA_FILE_NAME)),
      },
      injection: {
        registered: state.sectionRegistered,
        // `available` used to be hardcoded true, so a failed section()
        // registration published "available" next to an `error` string and the
        // panel had to guess. It now mirrors the real state.
        available: state.sectionError === null,
        error: state.sectionError,
        /**
         * F7: the pause is decided by the HOST clock (isMuted on the live
         * store) and published as a derived flag; the client only renders a
         * countdown from data.disabledUntil and never decides by itself.
         */
        muted: isMuted(state.data, Date.now()),
        chars: preview.length,
        /**
         * A2: how much of `chars` is the fixed envelope around the block. The
         * panel's meter measures `entryChars + profileChars + envelopeChars`
         * (the parts the budget is actually spent on) instead of `chars`, so
         * it has to know this number; older clients simply ignore the field.
         */
        envelopeChars: preview === '' ? 0 : MEMORY_ENVELOPE_OPEN.length + MEMORY_ENVELOPE_CLOSE.length,
        /**
         * The budget decision behind `preview`, for the settings page's
         * usage meter and per-entry marks. `budget` is the effective ceiling;
         * `included`/`omitted` carry one item per active entry in
         * consideration order; disabled or blank entries appear in neither.
         */
        budget: plan.budget,
        activeCount: plan.activeCount,
        included: plan.included.map((item) => ({ id: item.id, chars: item.chars, truncated: item.truncated === true })),
        omitted: plan.omitted.map((item) => ({ id: item.id, chars: item.chars })),
        /**
         * Persona section detail: rendered profiles (id/name/chars, in order)
         * and their total size. `entryChars` is the instruction half alone,
         * which is what the budget meter measures; `chars` above stays the
         * whole section (personas + instructions) for diagnostics. `truncated`
         * mirrors the entry list: a persona cut by the injection ceiling has to
         * be DISCLOSED, or the panel shows full text the model never received.
         */
        profiles: plan.profiles.map((item) => ({
          id: item.id,
          name: item.name,
          chars: item.chars,
          truncated: item.truncated === true,
        })),
        profileChars: plan.profileChars,
        entryChars: plan.entryChars,
        /**
         * How many times the harness has pulled this section into a prompt since
         * boot. 0 means "prepared, never assembled" — the distinction the old
         * `injected=` log line could not make.
         */
        pulls: sectionPulls,
        /**
         * v1.6.0 promoted entries to 「本轮强制」 with no way for the user to see
         * it: the tag changed the prompt and the panel showed nothing. Publish
         * the ids promoted right now (the most recent turn's set — a snapshot
         * carries no session identity), so the list can mark them.
         */
        forced: Array.from(activeForced()).map((key) => {
          const cut = key.indexOf('\u0000')
          return cut === -1 ? key : key.slice(cut + 1)
        }),
      },
      preview,
      /**
       * `maxBodyChars` is the route's request-body ceiling, published so the
       * Client can refuse an obviously oversized import file BEFORE reading it
       * into memory. It is a character budget against byte sizes, so the
       * Client applies a generous multiplier — see importSizeVerdict there.
       */
      limits: {
        minBudget: MIN_BUDGET,
        maxBudget: MAX_BUDGET,
        maxEntries: MAX_ENTRIES,
        // Per-field ceilings. The editor used to hard-code 120/6000/200 and
        // 8/24 for tags, so changing a limit here left the panel silently
        // disagreeing with the Host (it would accept text the loader then
        // truncated, with a note the user could not have predicted). Every
        // limit the panel enforces is published here instead.
        maxTitle: MAX_TITLE,
        maxContent: MAX_CONTENT,
        maxWhen: MAX_WHEN,
        maxTagsPerEntry: MAX_TAGS_PER_ENTRY,
        maxTagLength: MAX_TAG_LENGTH,
        /**
         * v1.6.0 added `triggers` (the words that promote an entry to
         * 「本轮强制」) with their own ceilings in the HOST, but published
         * nothing: the panel hard-coded `slice(0, 8)` and reused the TAG limits
         * for the trigger box. 8 and 24 matched the tag limits by coincidence,
         * so changing either one would have left the panel silently disagreeing
         * with the loader.
         */
        maxTriggers: MAX_TRIGGERS,
        maxTriggerLength: MAX_TRIGGER_LENGTH,
        maxProfiles: MAX_PROFILES,
        maxProfileName: MAX_PROFILE_NAME,
        maxProfileContent: MAX_PROFILE_CONTENT,
        maxSets: MAX_SETS,
        maxSetName: MAX_SET_NAME,
        maxHistory: MAX_HISTORY,
        maxBackupDir: MAX_BACKUP_DIR,
        maxBodyChars: MAX_BODY_CHARS,
        maxFeedbackTitle: FEEDBACK_LIMITS.maxTitle,
        maxFeedbackBody: FEEDBACK_LIMITS.maxBody,
        maxFeedbackContact: FEEDBACK_LIMITS.maxContact,
      },
    }
  }

  const settle = (message, saved) => {
    if (saved !== true && state.storageError !== null) {
      return { ok: false, saved: false, message: state.storageError, snapshot: snapshot() }
    }
    return { ok: true, saved: saved === true, message, snapshot: snapshot() }
  }

  /* ---------------- commands (shared by route and callers) ---------------- */

  /**
   * Optimistic concurrency: a mutating command may carry `baseRev` — the
   * `data.rev` its caller last saw. A mismatch means another window or process
   * committed in between, and applying this command now would build on a stale
   * view (e.g. resurrect an entry another tab just deleted). The refusal hands
   * back the FRESH snapshot so the panel resyncs immediately; the user retries
   * and the retry carries the new rev.
   *
   * Absent `baseRev` (older clients) disables the check entirely — legacy
   * behaviour, not an error.
   */
  const isStaleBaseRev = (baseRev) =>
    typeof baseRev === 'number' && Number.isFinite(baseRev) && baseRev !== (state.data.rev || 0)

  const conflictResponse = () => ({
    ok: false,
    saved: false,
    conflict: true,
    message: '指令记忆刚被其他窗口或进程修改，已为你载入最新内容；请检查后重试本次操作',
    snapshot: snapshot(),
  })

  /**
   * Refusal while the store on disk declares an unsupported format version:
   * a save here would rewrite it in this build's format and destroy whatever
   * the newer format meant. The file stays untouched until the user upgrades
   * the plugin or restores a supported-version file and hits 重新载入.
   */
  const versionRefusal = () => ({
    ok: false,
    saved: false,
    message: '存储文件为不支持的格式版本 ' + state.rejectedVersion + '，修改已暂停：现在保存会用版本 ' + FORMAT_VERSION
      + ' 覆盖它，可能损坏数据。请先升级插件，或手动将文件改回受支持的版本（' + SUPPORTED_VERSIONS.join(' / ') + '）后点「重新载入」',
    snapshot: snapshot(),
  })

  /**
   * The server half of the import/restore confirmation (1.6.3).
   *
   * v1.6.1 added the confirmation in the CLIENT only: the panel asked, then
   * posted the payload. Anything that could reach the route and satisfy the
   * write gate could post the same payload without ever asking — and an
   * imported entry keeps its `triggers`, so under the v1.6.0 promotion rules a
   * single imported line could become "必须执行，不得跳过" on every turn that
   * contains one ordinary word. The confirmation is therefore a field of the
   * request, not a dialog in one client: the host requires
   * `args.confirm === true`, and the panel simply sends it after the user has
   * agreed.
   */
  const confirmationRequired = (what) => ({
    ok: false,
    saved: false,
    message: what + ' 会改写当前记忆，必须显式确认：请带 confirm: true 重试（设置页的确认对话框就是这一步）',
    snapshot: snapshot(),
  })

  /**
   * Refusal while memory.json parses as JSON but is not a store at all (an
   * array, a scalar, another tool's object). Same reason as versionRefusal:
   * a save would rewrite the file in this build's format over content this
   * build never understood. The repair doors stay open — that is what
   * `shapeRejected` is for, and why they deliberately skip this check.
   */
  const shapeRefusal = () => ({
    ok: false,
    saved: false,
    message: 'memory.json 的内容不是本插件的记忆存储，修改已暂停以免覆盖原文件。请用「历史回滚」或「用备份整体替换」恢复，或修正该文件后点「重新载入」',
    snapshot: snapshot(),
  })

  /**
   * Adopt a whole parsed store — the shared core of 源码模式 (F16) and the
   * 整体替换 restore (F14). Both hand the user the SAME safety story as every
   * other entry point: only a v1/v2 store object is accepted (a stray `{}` or
   * an unrelated JSON file must never be able to wipe the store), the format
   * version gate applies, and every correction normalizeData makes is
   * reported.
   *
   * `backupDir` is deliberately NOT adopted: the backup location is
   * machine-local state, so restoring a file — from another machine, or from
   * before the path existed — must not silently redirect where backups go.
   */
  const adoptParsedStore = (parsed) => {
    // Version first. `{"version":3}` is a FUTURE store, and the honest answer
    // is "unsupported version", not "not a store" — an unsupported version is
    // by definition not a shape this build recognises, so the shape test below
    // would mislabel it.
    const loaded = normalizeData(parsed)
    if (loaded.rejectedVersion !== undefined) return { rejectedVersion: loaded.rejectedVersion }
    // Then shape, with the loader's own verdict rather than a looser one. A
    // file carrying a single stray option key (`{"version":2}`,
    // `{"enabled":false}`) is NOT a store to adopt wholesale: on the
    // import/restore path that would replace real memory with near-nothing and
    // report saved:true.
    if (storeShapeVerdict(parsed) !== 'store') {
      return {
        error: '内容不像本插件的存储文件：顶层需要是对象，且必须包含 entries / sets 数组（或受支持的 version）。'
          + '若要清空记忆，请使用界面上的删除操作，而不是保存一个空对象',
      }
    }
    loaded.data.backupDir = backupDirOf()
    return { loaded }
  }

  /** Per-field truncation disclosure for an adopted raw store (mirrors import). */
  const truncationNotes = (parsed) => {
    const lists = [
      [parsed.entries, truncatedFields],
      [parsed.profiles, truncatedProfileFields],
      [parsed.sets, truncatedSetFields],
    ]
    let items = 0
    const fields = new Set()
    for (const [list, fieldsOf] of lists) {
      for (const raw of (Array.isArray(list) ? list : [])) {
        const cut = fieldsOf(raw)
        if (cut.length > 0) {
          items += 1
          for (const name of cut) fields.add(name)
        }
      }
    }
    return items > 0 ? '有 ' + items + ' 项超过长度上限，' + [...fields].join('、') + '已被截断' : null
  }

  const describeStoreShape = (data) =>
    data.entries.length + ' 条指令 / ' + data.profiles.length + ' 个用户形象 / ' + data.sets.length + ' 个配置集'

  /**
   * Apply an in-memory mutation, persist it, and UNDO it when the write fails.
   *
   * Every mutating command used to edit `state.data`, re-register the prompt
   * section, and only then find out that the disk write had failed. The panel
   * said 保存失败 and memory.json was correctly left alone — but the injected
   * system prompt kept carrying the unsaved edit for the rest of the process
   * lifetime, so the model went on obeying an instruction the user had just
   * been told was not saved. The successful write is the commit point: fail it
   * and the in-memory state, the prompt section and the panel roll back
   * together.
   *
   * @returns whether the store was persisted.
   */
  const commit = async (mutate) => {
    const previousData = cloneData(state.data)
    const previousWarning = state.storageWarning
    mutate()
    syncSection()
    if (await writeToDisk()) {
      // A successful save has rewritten the file to match memory, so a
      // dropped-entries warning from load time ("they will be removed on the
      // next save") has played out and must not keep showing.
      state.storageWarning = null
      // The write is real, so every OTHER open panel must hear about it. The
      // file watcher stays silent for this plugin's own writes (disk now
      // equals memory, see onStoreFileEvent), which is correct for recovery —
      // but a second window on the same host would otherwise sit on its stale
      // view until someone clicks 重新载入. The initiating window receives the
      // same frame and drops it client-side (identical content), so pushing to
      // everyone is safe and closing the loop needs no per-client bookkeeping.
      pushSnapshot()
      return true
    }
    logDebug('commit rolled back: the disk write failed, in-memory state restored')
    state.data = previousData
    state.storageWarning = previousWarning
    syncSection()
    return false
  }

  const saveEntry = (raw, baseRev) => enqueue(async () => {
    if (state.versionRejected) return versionRefusal()
    if (state.shapeRejected) return shapeRefusal()
    if (isStaleBaseRev(baseRev)) return conflictResponse()
    const entry = sanitizeEntry(raw)
    if (entry === null) return { ok: false, saved: false, message: '标题与指令内容不能同时为空', snapshot: snapshot() }
    entry.updatedAt = Date.now()
    /**
     * The active set is authoritative for the interactive save path: the panel
     * edits what is being injected, and an edit must never be able to move an
     * item into another set (or drag one in). Moving content between sets is a
     * deliberate act — create the entry where it belongs, or use 复制配置集.
     */
    entry.setId = state.data.activeSetId
    /**
     * An id that already belongs to ANOTHER set is not this command's to
     * replace (entries are addressed by id alone): honouring it would move the
     * other set's entry into this one and overwrite its text — a cross-set
     * leak in the one direction the whole feature exists to prevent. Mint a
     * fresh id instead, and say so, because the caller's id silently changed.
     */
    const foreignId = state.data.entries.some((candidate) => candidate.id === entry.id
      && candidate.setId !== state.data.activeSetId)
    if (foreignId) entry.id = makeId()
    // Resolved before the mutation so a refusal can return a response instead
    // of being swallowed as an early exit inside it.
    const replacesExisting = state.data.entries.some((candidate) => candidate.id === entry.id)
    if (!replacesExisting && state.data.entries.length >= MAX_ENTRIES) {
      return {
        ok: false,
        saved: false,
        message: '最多保存 ' + MAX_ENTRIES + ' 条指令（全部配置集合计，当前 ' + state.data.entries.length + ' 条）',
        snapshot: snapshot(),
      }
    }
    const cut = truncatedFields(raw)
    const saved = await commit(() => {
      const list = state.data.entries
      const index = list.findIndex((candidate) => candidate.id === entry.id)
      if (index >= 0) list[index] = entry
      else list.push(entry)
    })
    const notes = []
    if (cut.length > 0) {
      notes.push(cut.join('、') + '超过长度上限（标题 ' + MAX_TITLE + ' / 内容 ' + MAX_CONTENT + ' / 适用场景 ' + MAX_WHEN + ' 字符），超出部分已被截断')
    }
    if (foreignId) {
      notes.push('提交的 id 属于其他配置集，已改用新 id 在当前配置集新建（其他配置集的内容未被改动）')
    }
    return settle(notes.length > 0 ? '已保存；' + notes.join('；') : null, saved)
  })

  const deleteEntry = (id, baseRev) => enqueue(async () => {
    if (state.versionRejected) return versionRefusal()
    if (state.shapeRejected) return shapeRefusal()
    if (isStaleBaseRev(baseRev)) return conflictResponse()
    // Deleting an id that is not there changes nothing, so it must not touch
    // disk, bump rev, or push an echo frame — otherwise two panels deleting
    // the same entry one after another would manufacture a pointless write
    // (and an external process watching the file would wake for nothing).
    //
    // Scoped to the ACTIVE set: the panel only ever lists those ids, so an id
    // from another set is not "an entry that is not there" by accident — it is
    // a request this command must not honour (deleting across sets from a
    // settings page that claims to show one set would be a data-loss bug).
    const scope = activeScope(state.data)
    if (!state.data.entries.some((entry) => entry.id === id && inScope(entry, scope))) {
      return { ok: true, saved: false, message: null, snapshot: snapshot() }
    }
    const saved = await commit(() => {
      state.data.entries = state.data.entries.filter((entry) => entry.id !== id)
    })
    return settle(null, saved)
  })

  const setOptions = (patch, baseRev) => enqueue(async () => {
    if (state.versionRejected) return versionRefusal()
    if (state.shapeRejected) return shapeRefusal()
    if (isStaleBaseRev(baseRev)) return conflictResponse()
    // The custom backup location (F18) is validated BEFORE anything is queued
    // into the store: an unusable path must be refused with a reason, not
    // accepted and then discovered as a failed copy on the next save.
    if (patch !== null && typeof patch === 'object' && typeof patch.backupDir === 'string') {
      const wanted = patch.backupDir.trim()
      if (wanted !== '') {
        if (wanted.length > MAX_BACKUP_DIR) {
          return { ok: false, saved: false, message: '备份位置路径过长（上限 ' + MAX_BACKUP_DIR + ' 字符）', snapshot: snapshot() }
        }
        if (!isAbsolute(wanted)) {
          return {
            ok: false,
            saved: false,
            message: '备份位置需要绝对路径（例如 D:\\云盘\\dsh-memory 或 /home/me/cloud/dsh-memory）；留空表示与存储文件同目录',
            snapshot: snapshot(),
          }
        }
        // F19: an unauthenticated caller must not be able to create
        // directories outside the harness home. Checked BEFORE the probe, so a
        // refused path is never touched at all.
        if (!allowExternalBackup() && !isInsideDshRoot(wanted)) {
          return {
            ok: false,
            saved: false,
            message: '备份位置必须位于 DSH 主目录内（' + displayPath(dshRootPath()) + '）；' + externalBackupHint(),
            snapshot: snapshot(),
          }
        }
        const problem = await probeBackupDir(wanted)
        if (problem !== null) {
          return { ok: false, saved: false, message: '备份位置不可用（' + problem + '）：' + wanted, snapshot: snapshot() }
        }
      }
    }
    // F7 temporary mute: validated BEFORE the transaction so a bad value is
    // refused with a reason instead of being silently normalized. 0 means
    // "resume now"; a past instant means the same thing; anything beyond the
    // 7-day ceiling is clamped (and disclosed) rather than refused — a pause
    // is a de-escalation, refusing it would be user-hostile.
    let muteTarget = null
    let muteClamped = false
    // `disabledUntil: 0` (or any past instant) is "not paused", not a pause
    // request. Treating it as one made `{ enabled: true, disabledUntil: 0 }` —
    // the exact shape a caller sends to say "on, and make sure nothing is
    // paused" — hit the ambiguity guard below and be refused, even though both
    // halves agree.
    let muteClear = false
    // Whether the caller mentioned a pause at all, for the reply wording: a
    // past instant and an explicit 0 both mean "resume", which is reported only
    // when there was something to resume.
    let muteRequested = false
    if (patch !== null && typeof patch === 'object' && 'disabledUntil' in patch) {
      const rawMute = patch.disabledUntil
      if (typeof rawMute !== 'number' || !Number.isFinite(rawMute) || rawMute < 0) {
        return {
          ok: false,
          saved: false,
          message: 'disabledUntil 需要 0（立即恢复）或未来的 epoch 毫秒数',
          snapshot: snapshot(),
        }
      }
      muteRequested = true
      let wanted = Math.round(rawMute)
      if (wanted <= Date.now()) {
        wanted = 0
      } else if (wanted > Date.now() + MAX_MUTE_MS) {
        wanted = Date.now() + MAX_MUTE_MS
        muteClamped = true
      }
      if (wanted > 0) muteTarget = wanted
      else muteClear = true
    }
    // A patch carrying BOTH the master switch and a mute instant is ambiguous:
    // the switch is documented to clear any pause, so the commit below silently
    // dropped the pause the caller had just asked for and answered "saved".
    // Refuse the combination instead of guessing which half to honour.
    if (muteTarget !== null && patch !== null && typeof patch === 'object'
      && typeof patch.enabled === 'boolean') {
      return {
        ok: false,
        saved: false,
        message: '同一请求里不能同时设置总开关与暂停时间：请分开提交（切换总开关会自动清除暂停状态）',
        snapshot: snapshot(),
      }
    }
    const muteWasActive = isMuted(state.data)
    const saved = await commit(() => {
      if (patch !== null && typeof patch === 'object') {
        if (typeof patch.enabled === 'boolean') {
          state.data.enabled = patch.enabled
          // An explicit switch outranks the timer: flipping the master switch
          // ends any pause immediately.
          state.data.disabledUntil = 0
        }
        if (typeof patch.budgetChars === 'number' && Number.isFinite(patch.budgetChars)) {
          state.data.budgetChars = clampBudget(patch.budgetChars)
        }
        if (typeof patch.backupDir === 'string') state.data.backupDir = patch.backupDir.trim()
        if (muteClear) state.data.disabledUntil = 0
        if (muteTarget !== null && typeof patch.enabled !== 'boolean') {
          state.data.disabledUntil = muteTarget
        }
      }
    })
    // A changed backup location moves where history snapshots and manual
    // exports go, so it is reported rather than left to be discovered.
    const notes = []
    if (patch !== null && typeof patch === 'object' && typeof patch.backupDir === 'string') {
      const wanted = patch.backupDir.trim()
      notes.push(wanted === ''
        ? '已恢复默认备份位置（版本历史与导出与存储文件同目录）'
        : '备份位置已更新：' + wanted + '（版本历史与「导出到备份目录」随之改变；存储文件本身不移动）')
    }
    if (muteRequested && !(patch !== null && typeof patch === 'object' && typeof patch.enabled === 'boolean')) {
      if (muteTarget === null) {
        if (muteWasActive) notes.push('已恢复注入。')
      } else {
        notes.push('已暂停注入至 ' + new Date(muteTarget).toLocaleString()
          + '（到期自动恢复；暂停期间不注入任何指令或用户形象）'
          + (muteClamped ? '；暂停时长上限为 7 天，已按上限记录' : ''))
      }
    }
    if (patch !== null && typeof patch === 'object' && typeof patch.enabled === 'boolean' && muteWasActive) {
      notes.push('总开关已切换，暂停注入状态已一并清除')
    }
    return settle(notes.length > 0 ? notes.join('；') : null, saved)
  })

  /**
   * Apply ONE operation to many entries in a single transaction.
   *
   * The settings page's multi-select must not loop save-entry/delete-entry:
   * that would bump `rev`, write the file and broadcast an SSE frame once per
   * id. Instead the whole batch is planned first (only entries that actually
   * change are touched — an all-no-op batch, like deleting ids that are not
   * there, writes nothing and keeps `rev` still), then committed through the
   * same commit()/writeToDisk() path as every other mutation, so the lock, rev
   * guard, rollback-on-failed-write and broadcast all apply once.
   *
   * `value` semantics per op: set-enabled -> boolean; set-priority -> 0|1|2;
   * add-tags/remove-tags -> string[] (run through sanitizeTags); delete ->
   * unused. Batch edits deliberately do NOT re-stamp updatedAt: enabling a
   * group or tagging it must not reshuffle the within-priority injection
   * order, which is tied to updatedAt.
   */
  const batchEntries = (op, ids, value, baseRev) => enqueue(async () => {
    if (state.versionRejected) return versionRefusal()
    if (state.shapeRejected) return shapeRefusal()
    if (isStaleBaseRev(baseRev)) return conflictResponse()
    if (typeof op !== 'string' || !BATCH_OPS.includes(op)) {
      return { ok: false, saved: false, message: '未知的批量操作：' + String(op), snapshot: snapshot() }
    }
    const uniqueIds = Array.isArray(ids)
      ? [...new Set(ids.filter((id) => typeof id === 'string' && id !== ''))]
      : []
    if (uniqueIds.length === 0) {
      return { ok: false, saved: false, message: '没有选择任何条目', snapshot: snapshot() }
    }

    const list = state.data.entries
    // Scoped to the active set, exactly like the single-entry commands: the
    // panel's selection can only ever contain active-set ids, so an id from
    // another set is reported as "not found" rather than acted on.
    const scope = activeScope(state.data)
    const targets = list.filter((entry) => uniqueIds.includes(entry.id) && inScope(entry, scope))
    const missing = uniqueIds.length - targets.length
    const missingNote = missing > 0
      ? '（另有 ' + missing + ' 条未找到，可能已被其他窗口或进程修改）'
      : ''

    if (op === 'delete') {
      // Deleting ids that are all absent changes nothing — mirror single
      // deleteEntry's no-write behaviour rather than manufacturing a save.
      if (targets.length === 0) {
        return { ok: true, saved: false, message: null, snapshot: snapshot() }
      }
      const gone = new Set(targets.map((entry) => entry.id))
      const affected = targets.length
      const saved = await commit(() => {
        state.data.entries = state.data.entries.filter((entry) => !gone.has(entry.id))
      })
      return settle('已删除 ' + affected + ' 条指令' + missingNote, saved)
    }

    // Pure planners: return the patch to apply, or null when this entry is
    // already at the target state. Nothing is mutated here.
    let planner
    if (op === 'set-enabled') {
      if (typeof value !== 'boolean') {
        return { ok: false, saved: false, message: '批量启停需要一个布尔值', snapshot: snapshot() }
      }
      planner = (entry) => (entry.enabled === value ? null : { enabled: value })
    } else if (op === 'set-priority') {
      if (value !== 0 && value !== 1 && value !== 2) {
        return { ok: false, saved: false, message: '批量优先级只能是 0、1 或 2', snapshot: snapshot() }
      }
      planner = (entry) => (entry.priority === value ? null : { priority: value })
    } else if (op === 'add-tags') {
      if (!Array.isArray(value)) {
        return { ok: false, saved: false, message: '批量添加标签需要一个标签数组', snapshot: snapshot() }
      }
      const add = sanitizeTags(value)
      if (add.length === 0) {
        return { ok: false, saved: false, message: '没有可添加的有效标签（单个标签不超过 ' + MAX_TAG_LENGTH + ' 字符）', snapshot: snapshot() }
      }
      planner = (entry) => {
        const cur = Array.isArray(entry.tags) ? entry.tags : []
        const merged = sanitizeTags([...cur, ...add])
        if (merged.length === cur.length && merged.every((tag) => cur.includes(tag))) return null
        return { tags: merged }
      }
    } else {
      // remove-tags
      if (!Array.isArray(value)) {
        return { ok: false, saved: false, message: '批量移除标签需要一个标签数组', snapshot: snapshot() }
      }
      const remove = new Set(sanitizeTags(value))
      if (remove.size === 0) {
        return { ok: false, saved: false, message: '没有可移除的有效标签', snapshot: snapshot() }
      }
      planner = (entry) => {
        const cur = Array.isArray(entry.tags) ? entry.tags : []
        const kept = cur.filter((tag) => !remove.has(tag))
        return kept.length === cur.length ? null : { tags: kept }
      }
    }

    const changes = []
    for (const entry of targets) {
      const patch = planner(entry)
      if (patch !== null) changes.push({ entry, patch })
    }
    if (changes.length === 0) {
      return { ok: true, saved: false, message: '所选条目均已是目标状态' + missingNote, snapshot: snapshot() }
    }
    const saved = await commit(() => {
      for (const change of changes) Object.assign(change.entry, change.patch)
    })
    const done = {
      'set-enabled': value ? '已启用 ' : '已停用 ',
      'set-priority': '已将 ',
      'add-tags': '已为 ',
      'remove-tags': '已从 ',
    }[op]
    const tail = {
      'set-enabled': changes.length + ' 条指令',
      'set-priority': changes.length + ' 条指令的优先级设为「' + priorityLabel(value) + '」',
      'add-tags': changes.length + ' 条指令添加标签',
      'remove-tags': changes.length + ' 条指令移除标签',
    }[op]
    return settle(done + tail + missingNote, saved)
  })

  const saveProfile = (raw, baseRev) => enqueue(async () => {
    if (state.versionRejected) return versionRefusal()
    if (state.shapeRejected) return shapeRefusal()
    if (isStaleBaseRev(baseRev)) return conflictResponse()
    const profile = sanitizeProfile(raw)
    if (profile === null) return { ok: false, saved: false, message: '形象名称与内容不能同时为空', snapshot: snapshot() }
    profile.updatedAt = Date.now()
    /** Same rule as entries: the interactive path files into the active set. */
    profile.setId = state.data.activeSetId
    // ...and an id owned by another set is re-minted rather than replaced (see
    // the note in saveEntry — same cross-set hazard, same guard).
    const foreignProfileId = state.data.profiles.some((candidate) => candidate.id === profile.id
      && candidate.setId !== state.data.activeSetId)
    if (foreignProfileId) profile.id = makeId()
    const replacesExisting = state.data.profiles.some((candidate) => candidate.id === profile.id)
    if (!replacesExisting && state.data.profiles.length >= MAX_PROFILES) {
      return { ok: false, saved: false, message: '最多保存 ' + MAX_PROFILES + ' 个用户形象', snapshot: snapshot() }
    }
    const cut = truncatedProfileFields(raw)
    const saved = await commit(() => {
      const list = state.data.profiles
      const index = list.findIndex((candidate) => candidate.id === profile.id)
      if (index >= 0) list[index] = profile
      else list.push(profile)
    })
    const note = cut.length > 0
      ? '已保存；' + cut.join('、') + '超过长度上限（名称 ' + MAX_PROFILE_NAME + ' / 内容 ' + MAX_PROFILE_CONTENT + ' 字符），超出部分已被截断'
      : null
    return settle(note, saved)
  })

  const deleteProfile = (id, baseRev) => enqueue(async () => {
    if (state.versionRejected) return versionRefusal()
    if (state.shapeRejected) return shapeRefusal()
    if (isStaleBaseRev(baseRev)) return conflictResponse()
    // Mirror deleteEntry: an absent id changes nothing and must not touch disk,
    // and an id belonging to a different set is not this panel's to delete.
    const scope = activeScope(state.data)
    if (!state.data.profiles.some((profile) => profile.id === id && inScope(profile, scope))) {
      return { ok: true, saved: false, message: null, snapshot: snapshot() }
    }
    const saved = await commit(() => {
      state.data.profiles = state.data.profiles.filter((profile) => profile.id !== id)
    })
    return settle(null, saved)
  })

  /* ---------------- instruction sets (F13) ---------------- */

  /**
   * Create or rename an instruction set.
   *
   * A blank `set.id` is a CREATE (the Host mints the id), the same convention
   * entry edits use, and a supplied id is a RENAME. Creating does NOT switch:
   * switching is what changes what gets injected, and it stays a separate,
   * explicit click (the response says so). Nothing in this file ever derives a
   * set from the process cwd or from an open folder — see the README note on
   * the incident that rule comes from.
   */
  const saveSet = (raw, baseRev) => enqueue(async () => {
    if (state.versionRejected) return versionRefusal()
    if (state.shapeRejected) return shapeRefusal()
    if (isStaleBaseRev(baseRev)) return conflictResponse()
    const wanted = sanitizeSet(raw)
    if (wanted === null) {
      return { ok: false, saved: false, message: '配置集名称不能为空（单行，最多 ' + MAX_SET_NAME + ' 字符）', snapshot: snapshot() }
    }
    const index = state.data.sets.findIndex((set) => set.id === wanted.id)
    if (state.data.sets.some((set, at) => at !== index && set.name === wanted.name)) {
      return { ok: false, saved: false, message: '已存在同名配置集「' + wanted.name + '」', snapshot: snapshot() }
    }
    if (index < 0) {
      if (state.data.sets.length >= MAX_SETS) {
        return { ok: false, saved: false, message: '最多创建 ' + MAX_SETS + ' 个配置集', snapshot: snapshot() }
      }
      const cut = truncatedSetFields(raw)
      const saved = await commit(() => {
        state.data.sets.push({ id: wanted.id, name: wanted.name })
      })
      const note = '已创建配置集「' + wanted.name + '」'
        + (cut.length > 0 ? '；名称超过 ' + MAX_SET_NAME + ' 字符上限，超出部分已被截断' : '')
        + '；它是空的，点击「切换」后才会注入它'
      return settle(note, saved)
    }
    if (state.data.sets[index].name === wanted.name) {
      return { ok: true, saved: false, message: '名称未变化', snapshot: snapshot() }
    }
    const cut = truncatedSetFields(raw)
    const saved = await commit(() => {
      state.data.sets[index].name = wanted.name
    })
    return settle('已重命名为「' + wanted.name + '」' + (cut.length > 0 ? '（名称已按长度上限截断）' : ''), saved)
  })

  /**
   * Delete a set together with everything filed under it. Refused for the
   * ACTIVE set: deleting what is currently injected would change the prompt as
   * a side effect of a management action, so the user switches first and the
   * deletion becomes a separate, visible step.
   */
  const deleteSet = (id, baseRev) => enqueue(async () => {
    if (state.versionRejected) return versionRefusal()
    if (state.shapeRejected) return shapeRefusal()
    if (isStaleBaseRev(baseRev)) return conflictResponse()
    const index = state.data.sets.findIndex((set) => set.id === id)
    if (index < 0) {
      return { ok: false, saved: false, message: '没有该配置集（可能已被其他窗口或进程删除）', snapshot: snapshot() }
    }
    if (state.data.sets.length <= 1) {
      return { ok: false, saved: false, message: '至少要保留一个配置集', snapshot: snapshot() }
    }
    if (id === state.data.activeSetId) {
      return { ok: false, saved: false, message: '不能删除当前激活的配置集；请先切换到其他配置集', snapshot: snapshot() }
    }
    const doomedEntries = state.data.entries.filter((entry) => entry.setId === id).length
    const doomedProfiles = state.data.profiles.filter((profile) => profile.setId === id).length
    const saved = await commit(() => {
      state.data.sets.splice(index, 1)
      state.data.entries = state.data.entries.filter((entry) => entry.setId !== id)
      state.data.profiles = state.data.profiles.filter((profile) => profile.setId !== id)
    })
    return settle('已删除配置集，并移除其中的 ' + doomedEntries + ' 条指令、' + doomedProfiles + ' 个用户形象', saved)
  })

  /**
   * Make one set the active one — the single command that changes what is
   * injected. It writes (the choice survives a restart) and therefore bumps
   * `rev`, so every other open panel follows along.
   */
  const setActiveSet = (id, baseRev) => enqueue(async () => {
    if (state.versionRejected) return versionRefusal()
    if (state.shapeRejected) return shapeRefusal()
    if (isStaleBaseRev(baseRev)) return conflictResponse()
    const target = state.data.sets.find((set) => set.id === id)
    if (target === undefined) {
      return { ok: false, saved: false, message: '没有该配置集（可能已被其他窗口或进程删除）', snapshot: snapshot() }
    }
    if (id === state.data.activeSetId) {
      return { ok: true, saved: false, message: null, snapshot: snapshot() }
    }
    const saved = await commit(() => {
      state.data.activeSetId = id
    })
    return settle('已切换到配置集「' + target.name + '」，注入内容已随之更新', saved)
  })

  /**
   * Copy a set (its entries and profiles, with fresh ids) into a new one — the
   * "start from a template" flow for per-client isolation. The copy is NOT
   * activated: it is a new, untested configuration until the user switches.
   */
  const duplicateSet = (id, name, baseRev) => enqueue(async () => {
    if (state.versionRejected) return versionRefusal()
    if (state.shapeRejected) return shapeRefusal()
    if (isStaleBaseRev(baseRev)) return conflictResponse()
    const source = state.data.sets.find((set) => set.id === id)
    if (source === undefined) {
      return { ok: false, saved: false, message: '没有该配置集（可能已被其他窗口或进程删除）', snapshot: snapshot() }
    }
    if (state.data.sets.length >= MAX_SETS) {
      return { ok: false, saved: false, message: '最多 ' + MAX_SETS + ' 个配置集', snapshot: snapshot() }
    }
    // The derived name must not lose its " 副本" suffix to truncation: a
    // MAX_SET_NAME-long source name used to be cut AFTER the suffix was
    // appended, so the copy came back with the source's own name and the
    // same-name check below refused it with "已存在同名配置集" — a copy that
    // cannot be made and a message that does not explain why. Reserve the
    // suffix's room first, then number the copies when that name is taken.
    const derivedName = () => {
      const plain = ' 副本'
      const first = singleLine(source.name, MAX_SET_NAME - plain.length) + plain
      if (!state.data.sets.some((set) => set.name === first)) return first
      for (let index = 2; index <= 99; index += 1) {
        const tag = ' 副本' + index
        const candidate = singleLine(source.name, MAX_SET_NAME - tag.length) + tag
        if (!state.data.sets.some((set) => set.name === candidate)) return candidate
      }
      return null
    }
    const wanted = singleLine(typeof name === 'string' ? name : '', MAX_SET_NAME) || derivedName()
    if (wanted === null) {
      return {
        ok: false,
        saved: false,
        message: '无法为新配置集生成不重复的名称（同名「副本」已达 99 个）：请手动指定名称',
        snapshot: snapshot(),
      }
    }
    if (state.data.sets.some((set) => set.name === wanted)) {
      return { ok: false, saved: false, message: '已存在同名配置集「' + wanted + '」', snapshot: snapshot() }
    }
    const sourceEntries = state.data.entries.filter((entry) => entry.setId === id)
    if (state.data.entries.length + sourceEntries.length > MAX_ENTRIES) {
      return {
        ok: false,
        saved: false,
        message: '复制后条目总数会超过 ' + MAX_ENTRIES + ' 条上限（当前 ' + state.data.entries.length
          + ' 条，需复制 ' + sourceEntries.length + ' 条）',
        snapshot: snapshot(),
      }
    }
    const sourceProfiles = state.data.profiles.filter((profile) => profile.setId === id)
    if (state.data.profiles.length + sourceProfiles.length > MAX_PROFILES) {
      return { ok: false, saved: false, message: '复制后用户形象总数会超过 ' + MAX_PROFILES + ' 个上限', snapshot: snapshot() }
    }
    const newId = makeSetId()
    const stamp = Date.now()
    const entries = sourceEntries.map((entry) => ({ ...entry, id: makeId(), setId: newId, updatedAt: stamp }))
    const profiles = sourceProfiles.map((profile) => ({ ...profile, id: makeId(), setId: newId, updatedAt: stamp }))
    const saved = await commit(() => {
      state.data.sets.push({ id: newId, name: wanted })
      state.data.entries.push(...entries)
      state.data.profiles.push(...profiles)
    })
    return settle('已复制为「' + wanted + '」（' + entries.length + ' 条指令、' + profiles.length + ' 个用户形象）'
      + '；点击「切换」后才会注入它', saved)
  })

  /* ---------------- version history (F14) ---------------- */

  /**
   * The snapshot index, newest first. Names carry the timestamp, revision and
   * device, so nothing here needs to read a file to sort; counts are read from
   * the small ones only, so a maximal store cannot make listing expensive.
   */
  const HISTORY_INDEX_MAX_BYTES = 1048576
  const historyList = () => enqueue(async () => {
    const dir = historyDirPath()
    let names = []
    try {
      names = (await readdir(dir)).filter((name) => HISTORY_FILE_PATTERN.test(name))
    } catch (err) {
      // A missing directory is not an error: nothing has been written yet.
      if (err === null || err === undefined || err.code !== 'ENOENT') {
        return { ok: false, saved: false, message: '无法读取版本历史目录：' + describeErrorSafe(err), snapshot: snapshot(), history: { dir, items: [] } }
      }
    }
    const items = []
    for (const name of names) {
      const full = join(dir, name)
      let info = null
      try {
        info = await stat(full)
      } catch {
        continue
      }
      const item = {
        name,
        epoch: historyEpochOf(name),
        rev: historyRevOf(name),
        device: historyDeviceOf(name),
        foreign: historyDeviceOf(name) !== DEVICE,
        bytes: info.size,
        entries: null,
        profiles: null,
        sets: null,
      }
      if (info.size <= HISTORY_INDEX_MAX_BYTES) {
        try {
          const parsed = JSON.parse(await readFile(full, 'utf8'))
          item.entries = Array.isArray(parsed.entries) ? parsed.entries.length : 0
          item.profiles = Array.isArray(parsed.profiles) ? parsed.profiles.length : 0
          item.sets = Array.isArray(parsed.sets) ? parsed.sets.length : 1
        } catch {
          // An unreadable snapshot still lists; restore will report the detail.
        }
      }
      items.push(item)
    }
    items.sort((a, b) => (a.name < b.name ? 1 : a.name > b.name ? -1 : 0))
    state.historyCount = items.length
    return { ok: true, saved: false, message: null, snapshot: snapshot(), history: { dir, items } }
  })

  /**
   * Roll the store back to one snapshot. The snapshot becomes the new CURRENT
   * state and is written as a new revision (rev only ever moves forward, so a
   * client holding an older rev is refused rather than silently reverted) —
   * and, like every other write, it leaves its own snapshot behind, so the
   * rollback itself can be undone from the history list.
   */
  const historyRestore = (name, baseRev) => enqueue(async () => {
    if (state.versionRejected) return versionRefusal()
    // Deliberately NOT gated on shapeRejected: restoring a snapshot is the
    // repair door for a primary that is not a store.
    if (isStaleBaseRev(baseRev)) return conflictResponse()
    if (typeof name !== 'string' || !HISTORY_FILE_PATTERN.test(name)) {
      return { ok: false, saved: false, message: '历史快照名称无效', snapshot: snapshot() }
    }
    let parsed = null
    const snapshotPath = join(historyDirPath(), name)
    try {
      // Bounded read: stat first, so an absurd file in a shared backup folder
      // (or a corrupted one) is refused instead of pulled into memory whole.
      const info = await stat(snapshotPath)
      if (!info.isFile()) throw new Error('不是普通文件')
      if (info.size > MAX_HISTORY_FILE_BYTES) {
        return {
          ok: false,
          saved: false,
          message: '该历史快照过大（' + info.size + ' 字节，上限 ' + MAX_HISTORY_FILE_BYTES + ' 字节），已拒绝读取',
          snapshot: snapshot(),
        }
      }
      parsed = JSON.parse(await readFile(snapshotPath, 'utf8'))
    } catch (err) {
      return { ok: false, saved: false, message: '无法读取该历史快照：' + describeErrorSafe(err), snapshot: snapshot() }
    }
    const adopted = adoptParsedStore(parsed)
    if (adopted.error !== undefined) {
      return { ok: false, saved: false, message: '该历史快照不是有效的存储文件：' + adopted.error, snapshot: snapshot() }
    }
    if (adopted.rejectedVersion !== undefined) {
      return {
        ok: false,
        saved: false,
        message: '该历史快照为格式版本 ' + adopted.rejectedVersion + '，本插件支持的格式版本为 ' + SUPPORTED_VERSIONS.join(' / ')
          + '；已拒绝回滚，当前内容未被修改',
        snapshot: snapshot(),
      }
    }
    const { loaded } = adopted
    const notes = []
    const warnings = loadWarnings(loaded)
    if (warnings !== null) notes.push(warnings)
    const saved = await commit(() => {
      loaded.data.rev = state.data.rev || 0
      loaded.data.backupDir = backupDirOf()
      state.data = loaded.data
    })
    const when = new Date(historyEpochOf(name)).toLocaleString()
    const head = '已回滚到 ' + when + ' 的快照（快照 rev ' + historyRevOf(name) + '，本次写为新 rev ' + (state.data.rev || 0) + '）：'
      + describeStoreShape(state.data)
    return settle([head, ...notes].join('；'), saved)
  })

  /**
   * Delete one snapshot. `saved` stays false: the STORE was not written, which
   * is exactly what the field means everywhere else.
   */
  const historyDelete = (name) => enqueue(async () => {
    if (typeof name !== 'string' || !HISTORY_FILE_PATTERN.test(name)) {
      return { ok: false, saved: false, message: '历史快照名称无效', snapshot: snapshot() }
    }
    try {
      await unlink(join(historyDirPath(), name))
    } catch (err) {
      return { ok: false, saved: false, message: '删除历史快照失败：' + describeErrorSafe(err), snapshot: snapshot() }
    }
    await refreshHistoryCount()
    return { ok: true, saved: false, message: '已删除该历史快照', snapshot: snapshot() }
  })

  /**
   * `reload` re-reads the store and NOTHING else (1.6.3). It is listed as a
   * read-only route method, and a method classified as read must not be able to
   * write: the `.bak` promotion is skipped here (`write: false`) and left to
   * the next real save, so a caller with no write gate cannot use this method
   * to land a file. `saved` is therefore always false — the field keeps its
   * meaning ("this operation persisted the store"), and the recovered store
   * still reaches memory and the panel.
   */
  const reload = () => enqueue(async () => {
    await readFromDisk({ write: false })
    syncSection()
    return { ok: state.storageError === null, saved: false, message: state.storageError, snapshot: snapshot() }
  })
  /**
   * An export is a BACKUP, so it carries the whole store — every set, with
   * each item's `setId` — not just the active one (F13). `version` is the
   * envelope's own version; `data.version` is the store format inside it.
   */
  const exportEnvelope = () => ({
    app: 'dsh-instruction-memory',
    version: FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    data: persistableData(),
  })

  const exportData = () => enqueue(async () => ({
    ok: true,
    // An export reads the store and never writes it; a truthful `saved:false`
    // keeps the field's meaning ("this operation persisted the store") intact.
    saved: false,
    message: null,
    // A self-describing envelope: re-importable by this plugin, and readable
    // as plain JSON by anything else.
    export: exportEnvelope(),
    snapshot: snapshot(),
  }))

  /** F19: timestamp of the last export-to-dir, for the frequency guard. */
  let lastExportAt = 0
  /** F19: minimum spacing between export-to-dir writes. */
  const EXPORT_COOLDOWN_MS = 2000

  /**
   * Write an export straight into the backup directory (F18) — the "land the
   * backup in my cloud-synced folder" button. The default directory is the
   * store directory, so this works before a custom location is configured too.
   */
  const exportToDir = () => enqueue(async () => {
    const dir = backupDirOf() !== '' ? backupDirOf() : dirname(storePath)
    // F19: the same subtree rule the setting enforces, re-checked at write
    // time — a store hand-edited to point elsewhere must not become a way to
    // create arbitrary directories through this route either.
    if (!allowExternalBackup() && !isInsideDshRoot(dir)) {
      return {
        ok: false,
        saved: false,
        message: '导出目录必须位于 DSH 主目录内（' + displayPath(dshRootPath()) + '）；' + externalBackupHint(),
        snapshot: snapshot(),
      }
    }
    // Each export writes a fixed-name JSON file of the whole store. Refusing a
    // second export inside the cooldown keeps a script from using the button
    // as a disk-fill loop.
    const now = Date.now()
    if (now - lastExportAt < EXPORT_COOLDOWN_MS) {
      return {
        ok: false,
        saved: false,
        message: '导出过于频繁，请 ' + Math.ceil((EXPORT_COOLDOWN_MS - (now - lastExportAt)) / 1000) + ' 秒后重试',
        snapshot: snapshot(),
      }
    }
    lastExportAt = now
    const target = join(dir, exportFileName(now))
    try {
      await hardenDir(dir)
      await writeFile(target, JSON.stringify(exportEnvelope(), null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
    } catch (err) {
      return { ok: false, saved: false, message: '写入备份目录失败：' + describeErrorSafe(err), snapshot: snapshot() }
    }
    return { ok: true, saved: false, message: '已写入 ' + displayPath(target), snapshot: snapshot() }
  })

  /**
   * The raw store text for 源码模式 (F16): exactly the bytes a save would write.
   * Editing it is therefore equivalent to editing memory.json — but it goes
   * through the same loader, version gate, disclosures and rev check as every
   * other write instead of being trusted because it came from the UI.
   */
  const readSource = () => enqueue(async () => {
    /**
     * While the file on disk declares an unsupported version, the in-memory
     * state is a placeholder (nothing was adopted), so handing it out as "the
     * source" would show an EMPTY store and invite the user to save it over
     * their real file. The documented way out of that state is to fix the file
     * (or upgrade the plugin) and hit 重新载入 — so say that instead.
     */
    if (state.versionRejected) {
      return {
        ok: false,
        saved: false,
        message: '存储文件为不支持的格式版本 ' + state.rejectedVersion + '，源码模式已暂停：请先用编辑器修改 '
          + storePath + '（或升级插件）后点「重新载入」',
        snapshot: snapshot(),
      }
    }
    // Opening source mode is a deliberate user action, so it is also allowed to
    // materialise a first-run store (same rule as the `state` method).
    const materialized = await ensureStoreMaterialized()
    return { ok: true, saved: materialized === true, message: null, source: serialize(), snapshot: snapshot() }
  })

  /**
   * The shared core of 源码保存 (F16) and 整体替换恢复 (F14): adopt a whole
   * parsed store and commit it in one transaction, reporting every correction
   * the loader had to make. Callers add their own opening line.
   */
  const commitAdoptedStore = async (parsed, head) => {
    const adopted = adoptParsedStore(parsed)
    if (adopted.error !== undefined) {
      return { ok: false, saved: false, message: adopted.error, snapshot: snapshot() }
    }
    if (adopted.rejectedVersion !== undefined) {
      return {
        ok: false,
        saved: false,
        message: '内容声明为格式版本 ' + adopted.rejectedVersion + '，本插件支持的格式版本为 ' + SUPPORTED_VERSIONS.join(' / ')
          + '；已拒绝保存，当前内容未被修改',
        snapshot: snapshot(),
      }
    }
    const { loaded } = adopted
    const notes = []
    const warnings = loadWarnings(loaded)
    if (warnings !== null) notes.push(warnings)
    const truncation = truncationNotes(parsed)
    if (truncation !== null) notes.push(truncation)
    const saved = await commit(() => {
      // rev only ever moves forward: a restore is a NEW revision of the store,
      // so a client holding an older one is refused rather than silently
      // reverted (and `baseRev` conflict handling stays meaningful).
      loaded.data.rev = state.data.rev || 0
      loaded.data.backupDir = backupDirOf()
      state.data = loaded.data
    })
    return settle([head + describeStoreShape(state.data), ...notes].join('；'), saved)
  }

  /**
   * A4: adopt the store-shaped file the boot load found at the legacy
   * (process cwd) location.
   *
   * Reachable only from the settings page, and only when the load actually
   * found such a file: it re-reads THAT path (never one supplied by the
   * request), and refuses anything that stopped looking like a store since —
   * so a file swapped in between detection and confirmation is caught rather
   * than imported. Adoption is a deliberate user action behind the same route
   * fence every other mutation uses, which is the whole point of the change.
   */
  const adoptLegacy = (baseRev, confirmed) => enqueue(async () => {
    if (state.versionRejected) return versionRefusal()
    if (confirmed !== true) return confirmationRequired('把旧位置的记忆并入当前记忆')
    if (isStaleBaseRev(baseRev)) return conflictResponse()
    const pending = state.legacyPending
    if (pending === null) {
      return { ok: false, saved: false, message: '没有待导入的旧位置数据', snapshot: snapshot() }
    }
    let parsed = null
    try {
      parsed = await readStoreFile(pending.path)
    } catch (err) {
      return {
        ok: false,
        saved: false,
        message: '读取旧位置文件失败：' + describeErrorSafe(err),
        snapshot: snapshot(),
      }
    }
    if (parsed === null) {
      state.legacyPending = null
      state.storageWarning = '旧位置文件已不存在，待导入状态已清除：' + pending.path
      return { ok: false, saved: false, message: '旧位置文件已不存在，待导入状态已清除', snapshot: snapshot() }
    }
    if (storeShapeVerdict(parsed) !== 'store') {
      state.legacyPending = null
      state.storageWarning = '旧位置文件的内容已不是本插件的记忆存储，待导入状态已清除'
      return { ok: false, saved: false, message: '旧位置文件已不是本插件的记忆存储，未导入', snapshot: snapshot() }
    }
    const result = await commitAdoptedStore(parsed, '已导入旧位置数据：')
    if (result !== null && result.ok === true) {
      state.legacyPending = null
      state.storageWarning = null
      state.storageError = null
      state.migratedFrom = pending.path
      state.loadedFrom = 'legacy cwd file (adopted after confirmation)'
      // Keep the original as evidence instead of deleting user data.
      await rename(pending.path, pending.path + '.migrated').catch(() => {})
      return { ...result, snapshot: snapshot() }
    }
    return result
  })

  /**
   * A4: "not now" for a detected legacy file. Clears the pending flag and the
   * announcement, and deliberately leaves the file alone — nothing was read
   * into the store, so there is nothing to undo.
   */
  const dismissLegacy = () => {
    const had = state.legacyPending !== null
    state.legacyPending = null
    state.storageWarning = null
    return {
      ok: true,
      saved: false,
      message: had ? '已忽略旧位置数据（原文件未改动）' : '没有待导入的旧位置数据',
      snapshot: snapshot(),
    }
  }

  const writeSource = (text, baseRev) => enqueue(async () => {
    if (state.versionRejected) return versionRefusal()
    // Deliberately NOT gated on shapeRejected: hand-editing the source is how
    // a user repairs a primary that is not a store.
    if (isStaleBaseRev(baseRev)) return conflictResponse()
    if (typeof text !== 'string') {
      return { ok: false, saved: false, message: '源码必须是 JSON 文本', snapshot: snapshot() }
    }
    if (text.length > MAX_BODY_CHARS) {
      return {
        ok: false,
        saved: false,
        message: '源码过长：' + text.length + ' 字符，上限 ' + MAX_BODY_CHARS + ' 字符',
        snapshot: snapshot(),
      }
    }
    let parsed = null
    try {
      parsed = JSON.parse(text)
    } catch (err) {
      return { ok: false, saved: false, message: '源码不是有效的 JSON：' + describeErrorSafe(err), snapshot: snapshot() }
    }
    return commitAdoptedStore(parsed, '已按源码保存：')
  })

  /**
   * Replace the whole store from a backup file — the "用备份整体替换" door
   * (F14). Import merges by design and can never restore an older whole-store
   * state; this is that missing path, and it is explicit: the panel confirms
   * first, and nothing is unrecoverable (the replaced content stays in
   * memory.json.bak and, whenever history is writable, in the version list).
   */
  const restoreData = (payload, baseRev, confirmed) => enqueue(async () => {
    if (state.versionRejected) return versionRefusal()
    if (confirmed !== true) return confirmationRequired('用备份整体替换当前记忆')
    // Deliberately NOT gated on shapeRejected: wholesale replacement from a
    // backup is the repair door for a primary that is not a store.
    if (isStaleBaseRev(baseRev)) return conflictResponse()
    if (payload === null || typeof payload !== 'object') {
      return { ok: false, saved: false, message: '恢复内容不是有效的 JSON 对象', snapshot: snapshot() }
    }
    // Accept our own export envelope as well as a bare store object.
    const inner = payload.data !== null && typeof payload.data === 'object' && !Array.isArray(payload.data)
      ? payload.data
      : payload
    return commitAdoptedStore(inner, '已用备份整体替换当前记忆：')
  })

  const importData = (payload, baseRev, confirmed) => enqueue(async () => {
    if (state.versionRejected) return versionRefusal()
    if (confirmed !== true) return confirmationRequired('导入文件中的配置集、条目与用户形象')
    // Deliberately NOT gated on shapeRejected: importing a real store is a
    // repair path for a primary that is not one.
    if (isStaleBaseRev(baseRev)) return conflictResponse()
    if (payload === null || typeof payload !== 'object') {
      return { ok: false, saved: false, message: '导入内容不是有效的 JSON 对象', snapshot: snapshot() }
    }
    // Accept both the plugin's own export envelope ({app, data:{entries,…}})
    // and a bare {entries}/{profiles} object (e.g. a hand-assembled file).
    const inner = payload.data !== null && typeof payload.data === 'object' ? payload.data : payload
    const rawEntries = Array.isArray(payload.entries) ? payload.entries
      : (Array.isArray(inner.entries) ? inner.entries : null)
    const rawProfiles = Array.isArray(payload.profiles) ? payload.profiles
      : (Array.isArray(inner.profiles) ? inner.profiles : null)
    // Our own export also carries the set list, which is what lets an import
    // recreate the sets its items belong to instead of dumping everything into
    // the active one.
    const rawSets = Array.isArray(payload.sets) ? payload.sets
      : (Array.isArray(inner.sets) ? inner.sets : null)
    if ((rawEntries === null || rawEntries.length === 0)
      && (rawProfiles === null || rawProfiles.length === 0)) {
      return { ok: false, saved: false, message: '导入文件中没有找到条目或用户形象', snapshot: snapshot() }
    }
    /**
     * Set mapping (F13). An imported item is filed under the set it names when
     * that set already exists here, or when the payload DECLARES it (our own
     * export carries the sets array) and there is room to create it. Anything
     * else lands in the active set, and how many did so is disclosed — the
     * alternative, dropping items whose set is unknown, would be data loss.
     */
    const localSetIds = new Set(state.data.sets.map((set) => set.id))
    const declaredSets = []
    const declaredIds = new Set()
    for (const candidate of (Array.isArray(rawSets) ? rawSets : [])) {
      const set = sanitizeSet(candidate)
      if (set === null || localSetIds.has(set.id) || declaredIds.has(set.id)) continue
      declaredIds.add(set.id)
      declaredSets.push(set)
    }
    const activeId = state.data.activeSetId
    // Merge, never replace: importing must not be able to wipe what is here.
    // Duplicates (same id within the same set, or same title+content within the
    // same set) and invalid items are skipped and counted, not silently
    // dropped. De-duplicating per set is what makes re-importing idempotent
    // while still allowing the same instruction to exist in two sets.
    //
    // The whole plan is computed BEFORE the store is touched, so the merge and
    // its counters cannot disagree with what actually gets appended.
    const existing = state.data.entries
    const bodyKey = (setId, title, content) => setId + '\u0000' + title + '\u0000' + content
    const seenIds = new Set(existing.map((entry) => entry.setId + '\u0000' + entry.id))
    const seenBodies = new Set(existing.map((entry) => bodyKey(entry.setId, entry.title, entry.content)))
    const accepted = []
    let skipped = 0
    for (const candidate of (rawEntries || [])) {
      const entry = sanitizeEntry(candidate)
      if (entry === null) {
        skipped += 1
        continue
      }
      const wanted = entry.setId !== '' ? entry.setId : activeId
      if (seenIds.has(wanted + '\u0000' + entry.id) || seenBodies.has(bodyKey(wanted, entry.title, entry.content))) {
        skipped += 1
        continue
      }
      if (existing.length + accepted.length >= MAX_ENTRIES) {
        skipped += 1
        continue
      }
      // Truncation travels per item and is only REPORTED for items that are
      // actually staged: an item later skipped as a fallback duplicate must
      // not inflate the truncation disclosure (or the inserted-count).
      const cut = truncatedFields(candidate)
      entry.updatedAt = Date.now()
      accepted.push({ entry, wanted, cut })
      seenIds.add(wanted + '\u0000' + entry.id)
      seenBodies.add(bodyKey(wanted, entry.title, entry.content))
    }
    // Persona profiles merge under the same rules (same id, or same
    // name+content) in the SAME transaction, so a mixed import never lands
    // half-way.
    const existingProfiles = state.data.profiles
    const seenProfileIds = new Set(existingProfiles.map((profile) => profile.setId + '\u0000' + profile.id))
    const seenProfileBodies = new Set(existingProfiles.map((profile) => profile.setId + '\u0000' + profile.name + '\u0000' + profile.content))
    const acceptedProfiles = []
    let skippedProfiles = 0
    for (const candidate of (rawProfiles || [])) {
      const profile = sanitizeProfile(candidate)
      if (profile === null) {
        skippedProfiles += 1
        continue
      }
      const wanted = profile.setId !== '' ? profile.setId : activeId
      if (seenProfileIds.has(wanted + '\u0000' + profile.id)
        || seenProfileBodies.has(wanted + '\u0000' + profile.name + '\u0000' + profile.content)) {
        skippedProfiles += 1
        continue
      }
      if (existingProfiles.length + acceptedProfiles.length >= MAX_PROFILES) {
        skippedProfiles += 1
        continue
      }
      const cut = truncatedProfileFields(candidate)
      profile.updatedAt = Date.now()
      acceptedProfiles.push({ profile, wanted, cut })
      seenProfileIds.add(wanted + '\u0000' + profile.id)
      seenProfileBodies.add(wanted + '\u0000' + profile.name + '\u0000' + profile.content)
    }
    // Create only the declared sets that the accepted items actually reference,
    // in declaration order, while there is room.
    const wantedIds = []
    for (const item of [...accepted, ...acceptedProfiles]) {
      if (!localSetIds.has(item.wanted) && !wantedIds.includes(item.wanted)) wantedIds.push(item.wanted)
    }
    const createdSets = []
    const createdIds = new Set()
    for (const id of wantedIds) {
      if (state.data.sets.length + createdSets.length >= MAX_SETS) break
      const declared = declaredSets.find((set) => set.id === id)
      if (declared === undefined) continue
      createdSets.push({ id: declared.id, name: declared.name })
      createdIds.add(declared.id)
    }
    let fellBack = 0
    const finalIdOf = (wanted) => (localSetIds.has(wanted) || createdIds.has(wanted) ? wanted : activeId)
    /**
     * Fallback de-duplication (review fix). The plan phase de-duplicated
     * against the set each item DECLARED, but finalIdOf() may retarget an item
     * into the active set (its set is unknown here, or the MAX_SETS cap blocked
     * creating it). Every retargeted item is therefore re-checked against the
     * set it REALLY lands in — pre-existing content, same-batch items already
     * staged there, and same-batch items that reached it through the normal
     * path — before anything is appended. The normal path (set exists or was
     * created) keeps the plan-phase decision untouched, which is what keeps
     * re-importing the same export file a no-op.
     */
    const stagedEntries = []
    const stagedProfiles = []
    let dedupedOnFallback = 0
    {
      const finalSeenIds = new Set(existing.map((entry) => entry.setId + '\u0000' + entry.id))
      const finalSeenBodies = new Set(existing.map((entry) => bodyKey(entry.setId, entry.title, entry.content)))
      // Items the plan phase accepted under their declared set occupy that
      // set's id/body space even when the item itself later falls back (a
      // fallback item's declared set is neither local nor created, so the keys
      // never collide with these — they only guard the normal path).
      for (const item of accepted) {
        finalSeenIds.add(item.wanted + '\u0000' + item.entry.id)
        finalSeenBodies.add(bodyKey(item.wanted, item.entry.title, item.entry.content))
      }
      for (const item of accepted) {
        const finalId = finalIdOf(item.wanted)
        if (finalId !== item.wanted) {
          if (finalSeenBodies.has(bodyKey(finalId, item.entry.title, item.entry.content))) {
            dedupedOnFallback += 1
            continue
          }
          if (finalSeenIds.has(finalId + '\u0000' + item.entry.id)) {
            // The body is new to the fallback target but the id is taken
            // there: re-mint instead of writing a duplicate id into one set.
            item.entry.id = makeId()
          }
          fellBack += 1
          finalSeenIds.add(finalId + '\u0000' + item.entry.id)
          finalSeenBodies.add(bodyKey(finalId, item.entry.title, item.entry.content))
        }
        item.entry.setId = finalId
        stagedEntries.push(item)
      }
      const finalSeenProfileIds = new Set(existingProfiles.map((profile) => profile.setId + '\u0000' + profile.id))
      const finalSeenProfileBodies = new Set(existingProfiles.map((profile) => profile.setId + '\u0000' + profile.name + '\u0000' + profile.content))
      for (const item of acceptedProfiles) {
        finalSeenProfileIds.add(item.wanted + '\u0000' + item.profile.id)
        finalSeenProfileBodies.add(item.wanted + '\u0000' + item.profile.name + '\u0000' + item.profile.content)
      }
      for (const item of acceptedProfiles) {
        const finalId = finalIdOf(item.wanted)
        if (finalId !== item.wanted) {
          if (finalSeenProfileBodies.has(finalId + '\u0000' + item.profile.name + '\u0000' + item.profile.content)) {
            dedupedOnFallback += 1
            continue
          }
          if (finalSeenProfileIds.has(finalId + '\u0000' + item.profile.id)) {
            item.profile.id = makeId()
          }
          fellBack += 1
          finalSeenProfileIds.add(finalId + '\u0000' + item.profile.id)
          finalSeenProfileBodies.add(finalId + '\u0000' + item.profile.name + '\u0000' + item.profile.content)
        }
        item.profile.setId = finalId
        stagedProfiles.push(item)
      }
    }
    if (stagedEntries.length === 0 && stagedProfiles.length === 0) {
      // Nothing was written to disk, so claiming saved:true would be a lie the
      // panel cannot distinguish from a real save.
      return {
        ok: true,
        saved: false,
        message: '没有新增内容：' + skipped + ' 条条目、' + skippedProfiles + ' 个用户形象已存在或无效'
          + (dedupedOnFallback > 0 ? '；另有 ' + dedupedOnFallback + ' 项因回退到当前配置集后与已有内容重复被跳过' : ''),
        snapshot: snapshot(),
      }
    }
    const saved = await commit(() => {
      state.data.sets.push(...createdSets)
      for (const item of stagedEntries) state.data.entries.push(item.entry)
      for (const item of stagedProfiles) state.data.profiles.push(item.profile)
    })
    const parts = []
    if (createdSets.length > 0) {
      parts.push('新建配置集 ' + createdSets.length + ' 个（' + createdSets.map((set) => '「' + set.name + '」').join('、') + '）')
    }
    if (fellBack > 0) {
      parts.push('有 ' + fellBack + ' 项因原配置集不存在或已达 ' + MAX_SETS + ' 个上限，已归入当前配置集')
    }
    if (dedupedOnFallback > 0) {
      parts.push('另有 ' + dedupedOnFallback + ' 项因回退到当前配置集后与已有内容重复被跳过')
    }
    if (stagedEntries.length > 0) {
      // Counts quote what actually LANDED: staged ⊆ accepted, and the gap is
      // the fallback duplicates already disclosed on their own line — an
      // accepted-based count would claim inserts that were skipped.
      const stagedCut = new Set()
      let stagedTruncated = 0
      for (const item of stagedEntries) {
        if (item.cut.length > 0) {
          stagedTruncated += 1
          for (const field of item.cut) stagedCut.add(field)
        }
      }
      const truncated = stagedTruncated > 0
        ? '；其中 ' + stagedTruncated + ' 条超过长度上限，' + [...stagedCut].join('、') + '已被截断'
        : ''
      parts.push('新增指令 ' + stagedEntries.length + ' 条，跳过 ' + skipped + ' 条' + truncated)
    } else if (skipped > 0) {
      parts.push('指令跳过 ' + skipped + ' 条（已存在或无效）')
    }
    if (stagedProfiles.length > 0) {
      const stagedCut = new Set()
      let stagedTruncated = 0
      for (const item of stagedProfiles) {
        if (item.cut.length > 0) {
          stagedTruncated += 1
          for (const field of item.cut) stagedCut.add(field)
        }
      }
      const truncated = stagedTruncated > 0
        ? '；其中 ' + stagedTruncated + ' 个超过长度上限，' + [...stagedCut].join('、') + '已被截断'
        : ''
      parts.push('新增用户形象 ' + stagedProfiles.length + ' 个，跳过 ' + skippedProfiles + ' 个' + truncated)
    } else if (skippedProfiles > 0) {
      parts.push('用户形象跳过 ' + skippedProfiles + ' 个（已存在或无效）')
    }
    return settle('导入完成：' + parts.join('；'), saved)
  })

  /* ---------------- feedback mail ---------------- */

  /**
   * Wall-clock of the last accepted send. Anti-spam, not a security boundary:
   * the route is reachable from every same-origin page of the host, and on a
   * non-loopback bind from the whole LAN. One message per cooldown is enough
   * for a human reporting a problem and stops a double submit from sending two
   * mails. The recipient is fixed by configuration, so the route can never be
   * used to mail a third party.
   */
  let feedbackLastSentAt = 0

  /**
   * Where the optional config file lives. `DSH_INSTRUCTION_MEMORY_FEEDBACK_CONFIG`
   * wins; otherwise the file sits next to the store (`<DSH_HOME>/instruction-memory/
   * feedback.json`), outside the repository and outside the published package.
   */
  const feedbackConfigPath = () => {
    const configured = typeof process.env[FEEDBACK_ENV.config] === 'string'
      ? process.env[FEEDBACK_ENV.config].trim()
      : ''
    return configured !== '' ? configured : join(dirname(resolveStorePath()), FEEDBACK_CONFIG_FILE_NAME)
  }

  /**
   * Read the optional config file. A missing file is normal (environment-only
   * setups); an unreadable or malformed one is reported instead of being
   * silently ignored, because silently falling back to the environment is how a
   * typo sends mail from the wrong account.
   */
  const readFeedbackConfigFile = async (path) => {
    let text
    try {
      // Bounded read: this file is operator-authored, but a wrong path (a log,
      // a database) must not be dragged into memory just because the send
      // button was pressed.
      const info = await stat(path)
      if (!info.isFile()) throw new Error('不是普通文件')
      if (info.size > MAX_FEEDBACK_CONFIG_BYTES) {
        throw new Error('文件过大（' + info.size + ' 字节，上限 ' + MAX_FEEDBACK_CONFIG_BYTES + ' 字节）')
      }
      text = await readFile(path, 'utf8')
    } catch (err) {
      if (err !== null && typeof err === 'object' && err.code === 'ENOENT') return null
      throw new Error('无法读取反馈配置文件 ' + path + '：' + describeErrorSafe(err))
    }
    // This file can hold SMTP credentials. The plugin does not create it (the
    // operator does), so it cannot set its mode — it can only say something
    // when the mode is wrong, which is the part that used to be silent.
    if (process.platform !== 'win32') {
      const info = await stat(path).catch(() => null)
      if (info !== null && (info.mode & 0o077) !== 0) {
        logInfo('feedback config ' + displayPath(path) + ' is readable by group/others (mode '
          + (info.mode & 0o777).toString(8) + '); it may hold SMTP credentials')
      }
    }
    try {
      return JSON.parse(text)
    } catch (err) {
      throw new Error('反馈配置文件不是有效的 JSON（' + path + '）：' + describeErrorSafe(err))
    }
  }

  /**
   * The environment block of a report. Versions and platform come from the Host
   * (authoritative); locale / time zone / user agent are presentation facts the
   * panel reports, sanitised again inside the mailer before they reach a header
   * or the body. Instruction content is deliberately absent.
   */
  const feedbackEnvironment = (args) => {
    const field = (value) => (typeof value === 'string' ? value : '')
    return {
      pluginVersion: PLUGIN_VERSION,
      dshVersion: field(process.env.DSH_VERSION) || field(process.env.DSH_RUNTIME_VERSION),
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      locale: field(args.locale),
      timezone: field(args.timezone),
      userAgent: field(args.userAgent),
    }
  }

  /**
   * `send-feedback` handler. Deliberately returns a small `{ ok, message }`
   * envelope instead of the usual snapshot one: a send changes no persisted
   * state, and handing the panel back its own snapshot would make the form
   * absorb (and re-sync) the whole panel for nothing.
   */
  const sendFeedback = async (args) => {
    const normalized = normalizeFeedback(args)
    if (!normalized.ok) return { ok: false, message: normalized.message }

    const cooldown = feedbackCooldownMs(process.env)
    const now = Date.now()
    if (cooldown > 0 && feedbackLastSentAt > 0 && now - feedbackLastSentAt < cooldown) {
      const waitSeconds = Math.max(1, Math.ceil((cooldown - (now - feedbackLastSentAt)) / 1000))
      return { ok: false, message: '反馈发送过于频繁，请 ' + waitSeconds + ' 秒后再试' }
    }

    // Reserve the window BEFORE the awaits below. Checking the timestamp here and
    // writing it only after a successful send straddled them: two concurrent
    // requests both passed the check and both delivered. A send that never
    // happens releases the reservation, so a genuine failure can be retried at
    // once.
    const previousSentAt = feedbackLastSentAt
    feedbackLastSentAt = now
    const releaseReservation = () => {
      if (feedbackLastSentAt === now) feedbackLastSentAt = previousSentAt
    }

    const configPath = feedbackConfigPath()
    let file = null
    try {
      file = await readFeedbackConfigFile(configPath)
    } catch (err) {
      releaseReservation()
      logInfo('feedback config unusable: ' + describeErrorSafe(err))
      return { ok: false, message: describeErrorSafe(err) }
    }
    const readiness = feedbackConfigFrom({ env: process.env, file, configPath })
    if (!readiness.ok) {
      releaseReservation()
      logDebug('feedback not configured: ' + readiness.message)
      return { ok: false, message: readiness.message }
    }

    const feedback = normalized.value
    const message = buildFeedbackMessage({
      feedback,
      environment: feedbackEnvironment(args),
      from: readiness.config.from,
      to: readiness.config.to,
      now: new Date(),
    })

    // SMTP servers sometimes echo the mailbox inside a rejection ("550 no such
    // user <addr>"). The panel never needs to show the maintainer's address
    // back, so both UI text and the log keep it masked.
    const maskAddresses = (text) => {
      let out = String(text)
      // The SMTP account is masked too: a relay that differs from From/To is
      // echoed by some servers inside their rejection text.
      for (const address of [readiness.config.to, readiness.config.from, readiness.config.smtp.user]) {
        if (typeof address === 'string' && address !== '') out = out.split(address).join('[邮箱已隐藏]')
      }
      return out
    }

    try {
      const sent = await sendSmtpMail({
        smtp: readiness.config.smtp,
        from: readiness.config.from,
        to: readiness.config.to,
        subject: message.subject,
        text: message.text,
        messageId: message.messageId,
        replyTo: message.replyTo,
      })
      feedbackLastSentAt = Date.now()
      logInfo('feedback sent: type=' + feedback.type + ' id=' + sent.messageId)
      return { ok: true, message: '反馈邮件已发送，感谢你的反馈！', messageId: sent.messageId }
    } catch (err) {
      // The failure reason is the only actionable thing a maintainer can act
      // on; it never contains the password (see mailer.js), and the configured
      // mailboxes are masked, so logging it is safe and makes reports debuggable.
      releaseReservation()
      const reason = maskAddresses(describeErrorSafe(err))
      logInfo('feedback send failed: ' + reason)
      return { ok: false, message: '反馈发送失败：' + reason + '（详细原因已写入宿主日志）' }
    }
  }

  const dispatch = async (method, args) => {
    await boot
    // Unknown names are answered from the table, so a typo and a removed
    // method are the same answer, and the gate above already read the kind.
    if (typeof method !== 'string' || METHOD_KINDS[method] === undefined) {
      return { ok: false, saved: false, message: '未知方法：' + String(method), snapshot: snapshot() }
    }
    switch (method) {
      case 'state': {
        // The settings page is the first thing that needs a real file on disk —
        // it displays the absolute path, and the user may then hand-edit it.
        // A first run writes nothing at boot (readFromDisk step 3), so the
        // materialisation happens here, on a deliberate user action, instead of
        // as a side effect of the host merely starting up. It goes through the
        // same disk queue as every other disk access, so it can never
        // interleave with an in-flight write (readSource already did this).
        const materialized = await enqueue(() => ensureStoreMaterialized())
        // Same envelope as every other method. One response shape means the
        // Client can never again be handed a payload it silently ignores.
        // `saved` is true only on the first run, when materialisation actually
        // wrote the file; every later read wrote nothing and says so.
        return { ok: true, saved: materialized === true, message: null, snapshot: snapshot() }
      }
      case 'save-entry':
        return saveEntry(
          args !== null && typeof args === 'object' ? args.entry : null,
          args !== null && typeof args === 'object' ? args.baseRev : undefined)
      case 'delete-entry':
        return deleteEntry(
          args !== null && typeof args === 'object' && typeof args.id === 'string' ? args.id : '',
          args !== null && typeof args === 'object' ? args.baseRev : undefined)
      case 'set-options':
        return setOptions(args, args !== null && typeof args === 'object' ? args.baseRev : undefined)
      case 'save-set':
        return saveSet(
          args !== null && typeof args === 'object' ? args.set : null,
          args !== null && typeof args === 'object' ? args.baseRev : undefined)
      case 'delete-set':
        return deleteSet(
          args !== null && typeof args === 'object' && typeof args.id === 'string' ? args.id : '',
          args !== null && typeof args === 'object' ? args.baseRev : undefined)
      case 'set-active-set':
        return setActiveSet(
          args !== null && typeof args === 'object' && typeof args.id === 'string' ? args.id : '',
          args !== null && typeof args === 'object' ? args.baseRev : undefined)
      case 'duplicate-set':
        return duplicateSet(
          args !== null && typeof args === 'object' && typeof args.id === 'string' ? args.id : '',
          args !== null && typeof args === 'object' ? args.name : undefined,
          args !== null && typeof args === 'object' ? args.baseRev : undefined)
      case 'history-list':
        return historyList()
      case 'history-restore':
        return historyRestore(
          args !== null && typeof args === 'object' && typeof args.name === 'string' ? args.name : '',
          args !== null && typeof args === 'object' ? args.baseRev : undefined)
      case 'history-delete':
        return historyDelete(args !== null && typeof args === 'object' && typeof args.name === 'string' ? args.name : '')
      case 'read-source':
        return readSource()
      case 'write-source':
        return writeSource(
          args !== null && typeof args === 'object' ? args.text : null,
          args !== null && typeof args === 'object' ? args.baseRev : undefined)
      case 'restore-data':
        return restoreData(
          args !== null && typeof args === 'object' ? args.payload : null,
          args !== null && typeof args === 'object' ? args.baseRev : undefined,
          args !== null && typeof args === 'object' && args.confirm === true)
      case 'export-to-dir':
        return exportToDir()
      case 'reload':
        return reload()
      case 'export-data':
        return exportData()
      case 'import-data':
        return importData(
          args !== null && typeof args === 'object' ? args.payload : null,
          args !== null && typeof args === 'object' ? args.baseRev : undefined,
          args !== null && typeof args === 'object' && args.confirm === true)
      case 'adopt-legacy':
        return adoptLegacy(
          args !== null && typeof args === 'object' ? args.baseRev : undefined,
          args !== null && typeof args === 'object' && args.confirm === true)
      case 'dismiss-legacy':
        return dismissLegacy()
      case 'send-feedback':
        return sendFeedback(args)
      case 'batch':
        return batchEntries(
          args !== null && typeof args === 'object' ? args.op : null,
          args !== null && typeof args === 'object' ? args.ids : null,
          args !== null && typeof args === 'object' ? args.value : undefined,
          args !== null && typeof args === 'object' ? args.baseRev : undefined)
      case 'save-profile':
        return saveProfile(
          args !== null && typeof args === 'object' ? args.profile : null,
          args !== null && typeof args === 'object' ? args.baseRev : undefined)
      case 'delete-profile':
        return deleteProfile(
          args !== null && typeof args === 'object' && typeof args.id === 'string' ? args.id : '',
          args !== null && typeof args === 'object' ? args.baseRev : undefined)
      default:
        return { ok: false, saved: false, message: '未知方法：' + String(method), snapshot: snapshot() }
    }
  }

  /* ---------------- same-origin JSON route for the Client half ---------------- */

  // `guardHost` is declared next to `state` (F12 publishes it as
  // `security.hostGuarded`); only `routeDispose` lives here.

  let routeDispose = null
  /** Request bodies currently buffered (bounded by MAX_BODY_IN_FLIGHT). */
  let bodyInFlight = 0
  /**
   * F19: the composition's `connection` service, when the profile has one.
   *
   * It is the harness's single authentication fence: the host uses it to
   * apply the Host/Origin trust check AND require the browser login cookie
   * (the same gate that makes `/api` answer 401 to an anonymous caller). This
   * route used to rely on the Origin guesswork below alone, which left it as
   * the only unauthenticated read/write endpoint on the instance — a stored
   * prompt-injection primitive for any local process.
   *
   * The service's verb changed across host versions, so probe all three:
   *  - `requestRejection(req)` — through 0.2.2: a rejection status, or
   *    null/undefined when admitted;
   *  - `isTrustedRequest(req)` — the source/Host half without credentials;
   *    0.2.3-alpha.3 exposes it and its `admit()` cannot be called from a
   *    fiber that did not inject `connection.authentication`, so this is the
   *    verb actually used there (the host's `webserver/authorize` listener has
   *    already verified the cookie for this `auth: 'required'` route);
   *  - `admit(req)` — public contract: `{ peer }` or
   *    `{ rejection: 401|403|503 }`, used when the trust verb is absent.
   * 0.2.3-alpha.3 REMOVED `requestRejection`, so probing only that verb left
   * the gate null there and answered every write 503 even though the host had
   * already authenticated the request.
   *
   * Read through a NON-BLOCKING child fiber for the same reason `webServer` is
   * (headless/tui profiles must still inject the prompt), and kept nullable:
   * when the service is absent the loopback-only rule below still applies.
   */
  let connectionGate = null

  /** Does the published `connection` service expose a verb usable as a gate? */
  const hasConnectionGate = (service) => service !== null && service !== undefined
    && (typeof service.requestRejection === 'function'
      || typeof service.admit === 'function'
      || typeof service.isTrustedRequest === 'function')

  /**
   * Ask the host fence about one request and normalize its answer to the
   * rejection code the caller already understands (`undefined` = admitted).
   *
   * An admission shape the host did not document is a refusal, never an
   * admit: a gate that silently opens on an unexpected object is not a gate.
   */
  const connectionGateVerdict = (service, req) => {
    /**
     * 1.6.7 (A1/A2): probe EVERY verb, in strength order, and keep going when
     * one throws.
     *
     * 1.6.6 picked the first verb that EXISTED and let it decide the whole
     * request. Two failure modes came out of that:
     *
     *  - A verb that throws was normalised to 401 by the caller, so a host
     *    that still exposed `requestRejection` (which may internally call
     *    `admit()`, and `admit()` throws on a fiber that did not inject
     *    `connection.authentication`) answered **401 to reads as well** — the
     *    settings page never mounted, and the message pointed at "log in"
     *    instead of at the real cause. Now a throwing verb is logged and the
     *    next one is tried; only when nothing usable answers do we refuse.
     *
     *  - `admit()` used to be the LAST resort. It is the only verb that
     *    establishes identity (it checks the browser cookie), so a host that
     *    exposes both it and `isTrustedRequest` fell through to the weaker
     *    one. `admit` now comes second, ahead of the trust-only verb.
     *
     * `trustOnly` is carried out of here on purpose: `isTrustedRequest` checks
     * the source half only (`dsh-client-connection` documents that it "never
     * establishes identity"), so a fence that answered with it is not a
     * credential check. Reads stay open — the panel has to load — and
     * mutations fail closed in `writeGateRefusal`.
     *
     * @returns {{ rejection: (number|undefined), trustOnly: boolean, verb: string }}
     */
    const thrown = []
    // 1) Full gate (Host/Origin + login cookie) — the contract through 0.2.2.
    if (typeof service.requestRejection === 'function') {
      try {
        return { rejection: service.requestRejection(req), trustOnly: false, verb: 'requestRejection' }
      } catch (err) {
        thrown.push('requestRejection: ' + describeError(err))
      }
    }
    // 2) The public admission contract: `{ peer }` or `{ rejection }`.
    if (typeof service.admit === 'function') {
      try {
        const admission = service.admit(req)
        if (admission === null || typeof admission !== 'object') {
          return { rejection: 401, trustOnly: false, verb: 'admit' }
        }
        if ('rejection' in admission) {
          return { rejection: admission.rejection, trustOnly: false, verb: 'admit' }
        }
        if (admission.peer !== undefined && admission.peer !== null) {
          return { rejection: undefined, trustOnly: false, verb: 'admit' }
        }
        return { rejection: 401, trustOnly: false, verb: 'admit' }
      } catch (err) {
        thrown.push('admit: ' + describeError(err))
      }
    }
    // 3) The source-only half. Never an identity check — see `trustOnly`.
    if (typeof service.isTrustedRequest === 'function') {
      try {
        const trusted = service.isTrustedRequest(req) === true
        return { rejection: trusted ? undefined : 403, trustOnly: true, verb: 'isTrustedRequest' }
      } catch (err) {
        thrown.push('isTrustedRequest: ' + describeError(err))
      }
    }
    // Nothing usable answered. Refuse, and say what actually happened instead
    // of reporting a bare 401 that reads like "log in".
    logInfo('connection fence exposed no usable verdict' + (thrown.length === 0 ? '' : ' (' + thrown.join('; ') + ')') + ', refusing')
    return { rejection: 401, trustOnly: false, verb: 'none' }
  }

  /**
   * Does this stream subscriber want lightweight frames?
   *
   * `?lite=1` is additive on purpose: a client that does not ask (every build
   * before this one) keeps receiving the bare snapshot exactly as documented,
   * so an old client against a new Host is unchanged. A lite subscriber gets
   * `{ rev, lite, seq }` and fetches the snapshot itself when either moved
   * — which is the difference between pushing ~3.4 MB per save (maximal store)
   * and pushing ~40 bytes.
   *
   * `req.url` is not part of the harness contract, so anything unparseable
   * degrades to the legacy full frame rather than throwing.
   */
  const isLiteStreamRequest = (req) => {
    const url = req !== null && typeof req === 'object' && typeof req.url === 'string' ? req.url : ''
    const mark = url.indexOf('?')
    if (mark === -1) return false
    try {
      return new URLSearchParams(url.slice(mark + 1)).get('lite') === '1'
    } catch {
      return false
    }
  }

  /**
   * The live-update stream for the settings page (GET + `Accept:
   * text/event-stream`, i.e. exactly what an EventSource sends).
   *
   * Why the method/accept pair instead of a sub-path: the route is registered
   * as a plain prefix and how the harness presents `req.url` to it is not part
   * of any contract, while `req.method` and the Accept header are. A plain GET
   * (someone navigating to the URL) keeps the old 405.
   *
   * Frames carry the bare snapshot — the same shape `state` answers with —
   * which the Client's normalizer already accepts. A subscriber that appends
   * `?lite=1` gets `{ rev, lite, seq }` frames instead (see pushSnapshot).
   */
  const handleEventStream = (req, res) => {
    // Same fence as the POST path: an EventSource carries the login cookie, so
    // an authenticated stream keeps working while an anonymous one is refused.
    const fence = rejectUntrustedCaller(req, res)
    if (fence === 'rejected') return
    if (originVerdictRefuses(req, res, fence)) return
    // Every subscriber holds a Map entry, a `req.on('close')` listener and a
    // live socket until it disconnects. A tab that is duplicated, a client that
    // never closes, or a script that opens streams in a loop would otherwise
    // grow that set without bound — the host process leaks memory and file
    // handles for as long as it runs. Refuse politely past the ceiling instead
    // of growing forever; the panel retries on its own schedule.
    if (sseStreams.size >= MAX_SSE_STREAMS) {
      logInfo('event stream refused: ' + sseStreams.size + ' streams already open')
      res.writeHead(503, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(JSON.stringify({ ok: false, message: '事件流连接数已达上限（' + MAX_SSE_STREAMS + '），请稍后重试' }))
      return
    }
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
    })
    // Mobile renderers are killed without a FIN (Android LMK) or lose their
    // network mid-stream (Wi-Fi → cellular). The heartbeat cannot notice a peer
    // that never errors — every write succeeds into the socket buffer — so at
    // least let the OS probe for a dead peer, and never sit on Nagle.
    try {
      if (res.socket && typeof res.socket.setKeepAlive === 'function') res.socket.setKeepAlive(true, 30_000)
      if (res.socket && typeof res.socket.setNoDelay === 'function') res.socket.setNoDelay(true)
    } catch {
      // A double without a socket (tests) or a closed one: nothing to tune.
    }
    // Ask the browser to retry politely if the stream drops (e.g. the host was
    // restarted) instead of hammering the route.
    res.write('retry: 5000\n\n')
    const lite = isLiteStreamRequest(req)
    const send = (payload) => { res.write(payload) }
    let closed = false
    const cleanup = () => {
      closed = true
      sseStreams.delete(send)
      try {
        res.end()
      } catch {
        // The response is already gone.
      }
    }
    sseStreams.set(send, { cleanup, lite })
    // Start the shared keep-alive lazily: a host with no open panel pays
    // nothing, and the timer stops itself when the last stream closes.
    ensureHeartbeat()
    req.on('close', cleanup)
    req.on('error', cleanup)
    res.on('error', cleanup)
    // A snapshot on connect, so a late subscriber synchronises immediately
    // instead of waiting for the next change. It must wait for boot: a stream
    // opened while the initial disk read is still in flight would otherwise be
    // handed the empty boot state as its first frame, flashing "no
    // instructions" before the loaded store arrives. A lite subscriber gets
    // only the current rev and pulls the snapshot itself when it is behind.
    const sendConnectFrame = () => {
      if (closed) return
      try {
        send(lite
          ? 'data: ' + JSON.stringify({ rev: state.data.rev || 0, lite: true, seq: stateSeq }) + '\n\n'
          : 'data: ' + JSON.stringify(snapshot()) + '\n\n')
      } catch {
        cleanup()
      }
    }
    if (bootSettled) {
      sendConnectFrame()
    } else {
      boot.then(sendConnectFrame, sendConnectFrame)
    }
  }

  /**
   * F19: refuse a caller the harness has not authenticated.
   *
   * Order matters. The harness fence runs FIRST when it exists: it is the only
   * check that knows about the browser login cookie, and it also owns the
   * Host/Origin trust rules for every other route on the instance. The
   * hand-rolled Origin verdict below stays as the second line of defence (it
   * covers profiles that publish a web server without a `connection` service).
   *
   * When there is no fence at all, a NON-loopback bind fails closed: publishing
   * an unauthenticated endpoint that can rewrite the instructions injected into
   * every later turn is not a trade-off worth defaulting to. The loopback bind
   * keeps working, which is the documented deployment (and what the Android
   * build's route-guard patch assumes).
   *
   * @returns 'rejected' when this handler already answered the request (401,
   *   403 or 503 and the response is complete), 'gate' when the harness fence
   *   accepted it (so the Host/Origin question is already settled and the
   *   plugin's own Origin verdict must NOT run again), 'open' when there is no
   *   fence and the caller still has to pass the local Origin rules.
   */
  const rejectUntrustedCaller = (req, res) => {
    if (connectionGate !== null) {
      let verdict
      try {
        verdict = connectionGateVerdict(connectionGate, req)
      } catch (err) {
        // A throwing fence must not become an open door: treat it as 401.
        logInfo('connection fence threw, refusing the request: ' + describeError(err))
        verdict = { rejection: 401, trustOnly: false, verb: 'threw' }
      }
      const rejection = verdict.rejection
      // Only the documented "admit" values pass. Anything else — a future
      // `{status:401}`, an Error, a string — is treated as a refusal, because
      // an authentication gate that silently opens on an unexpected shape is
      // not a gate. The numeric status is preserved when it is plausible.
      const admitted = rejection === undefined || rejection === null || rejection === false
      if (!admitted) {
        const status = typeof rejection === 'number' && rejection >= 400 && rejection <= 599 ? rejection : 401
        logInfo('route refused a request (' + status + ', fence verb ' + verdict.verb + ' returned '
          + (typeof rejection === 'number' ? rejection : typeof rejection) + ')')
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify({
          ok: false,
          message: rejection === 403
            ? '请求未被宿主信任（Host/Origin 校验失败）'
            : (verdict.verb === 'none'
              ? '宿主的 connection 服务没有给出可用的鉴权结论（三个 verb 全部缺失或抛错），已按失败关闭处理；这是宿主版本不匹配，不是登录问题。'
              : '需要登录 DSH 后的浏览器会话才能访问该路由'),
        }))
        return 'rejected'
      }
      // 1.6.7 (A2): report WHICH half answered. A trust-only fence settled the
      // Host/Origin question, so `originVerdictRefuses` must still skip itself,
      // but it proved nothing about identity — `writeGateRefusal` refuses every
      // mutation on this tier.
      return verdict.trustOnly ? 'gate-trust-only' : 'gate'
    }
    /**
     * Deeper defence for deployments where loopback is not a boundary: on
     * Android every app shares the loopback namespace, so "reachable only from
     * this machine" stops meaning "reachable only from this user". With the
     * switch set, a profile without a fence gets NO route at all — a settings
     * page that fails to load is a far better outcome than one that can be
     * rewritten by any installed app.
     */
    if (requireAuthFence()) {
      logInfo('route refused a request: no connection fence and ' + REQUIRE_AUTH_FENCE_ENV + '=1')
      res.writeHead(503, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(JSON.stringify({
        ok: false,
        message: '该 profile 没有宿主的 connection 服务，已按 ' + REQUIRE_AUTH_FENCE_ENV
          + '=1 拒绝请求（fail-closed）；如需在无鉴权宿主上使用，请移除该环境变量。',
      }))
      return 'rejected'
    }
    if (!guardHost) {
      logInfo('route refused a request: non-loopback bind without an authentication fence')
      res.writeHead(503, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(JSON.stringify({
        ok: false,
        message: '该路由在非回环绑定下需要宿主的 connection 服务提供鉴权；当前 profile 没有该服务，已拒绝请求',
      }))
      return 'rejected'
    }
    return 'open'
  }

  /**
   * Run the plugin's OWN Origin/Host verdict, but only when the harness fence
   * did not already answer the same question (F19 follow-up).
   *
   * Order: the fence runs first. When it accepts a request it has already
   * applied the host's Host / `Origin` / `Sec-Fetch-Site` rules AND verified
   * the browser login cookie (`dsh-client-connection`: `isTrustedApiRequest`
   * then `browserAuth`). It also knows the deployment's public name. This
   * plugin knows only its bind address, so re-judging `Origin` here produced a
   * false 403 for every legitimate reverse-proxy client: the proxy forwards
   * `Host: dsh.example.com`, the listener binds `192.168.1.5`, and the Origin
   * host could never equal the bind IP. The local verdict stays as the second
   * line of defence for profiles that publish a web server WITHOUT a
   * `connection` service — there it is the only fence there is.
   *
   * @returns true when the request was answered with 403 and must not continue.
   */
  const originVerdictRefuses = (req, res, fence) => {
    // 1.6.7: BOTH gate tiers already answered the Host/Origin question through
    // the host's own listener. 'gate-trust-only' differs in what it proves
    // about identity (nothing), not in which question it settled — so the
    // local verdict must still skip itself, or a reverse-proxy client would
    // get the false 403 this function exists to prevent.
    if (fence === 'gate' || fence === 'gate-trust-only') return false
    const verdict = requestOriginVerdict(req.headers, guardHost, expectedOriginHostname, trustedHosts)
    if (verdict.ok) return false
    logInfo('route rejected a request: ' + verdict.reason)
    res.writeHead(403, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify({ ok: false, message: '请求来源被拒绝：' + verdict.reason }))
    return true
  }

  /**
   * A9/A12: the last line of defence for MUTATIONS on a fence-less route.
   *
   * `originVerdictRefuses` above only judges what a browser volunteers. A local
   * process (curl, a script, another app) sends no `Origin` at all, and every
   * branch of requestOriginVerdict is conditioned on an Origin being present —
   * so on a profile that publishes a web server WITHOUT a `connection` service
   * the settings route accepted unauthenticated writes from anything running as
   * the same user. Loopback used to be a boundary; it stopped being one the
   * moment any program on the machine runs as that user.
   *
   * Two rules, both limited to mutating methods so a read-only panel keeps
   * working in those deployments:
   *
   *  1. A widened DSH_INSTRUCTION_MEMORY_TRUSTED_HOSTS list is a HOSTNAME rule,
   *     not an identity check. Combined with a non-loopback bind
   *     (`hostGuarded === false`) and no fence, the only thing in front of the
   *     route is a name an attacker picks, so writes are refused outright (503)
   *     instead of relying on an orange warning in the panel.
   *  2. Without a fence, a mutation must carry a browser origin marker: either
   *     `Origin` or `Sec-Fetch-Site: same-origin`. A page always sends one of
   *     the two, so the settings page is unaffected, and a process that sends
   *     neither is refused (403).
   *
   *     Read rule 2 as a CROSS-SITE guard, not as authentication. Both are
   *     ordinary request headers, so a process on this machine can set either
   *     one and walk straight through — verified: adding
   *     `Sec-Fetch-Site: same-origin` alone turns a 403 into a 200. Nothing
   *     here can distinguish that from a browser. The only real boundaries for
   *     a fence-less profile are the host's `connection` service (below) or
   *     DSH_INSTRUCTION_MEMORY_REQUIRE_AUTH_FENCE=1.
   *
   * Set DSH_INSTRUCTION_MEMORY_REQUIRE_AUTH_FENCE=1 to make the whole route fail
   * closed instead of falling back to these two rules.
   */
  /**
   * Methods that are safe to serve with no gate in front of them: they answer
   * from what is already in memory. `state` and `read-source` can materialise
   * the default empty store on first use, but its content is this plugin's own
   * default and never the caller's, so nothing an attacker sends reaches disk.
   *
   * 1.6.1 removed two entries that were never read-only: `export-to-dir` writes
   * a file into the backup directory, and `send-feedback` sends mail through the
   * operator's own SMTP account (a cool-down is a rate limit, not an
   * authorisation).
   *
   * `reload` stays, and since 1.6.3 it is genuinely read-only: the `.bak`
   * promotion inside `readFromDisk` is a disk write, so `reload` passes
   * `write: false` and the promotion is left to the next save. It has to stay
   * here because it is the one call the panel makes on its own, and a desktop
   * shell deletes `Origin` and `Sec-Fetch-Site` when it forwards (see
   * TRUSTED_HOSTS above) — gating it turned "重新载入" into a permanent 403 on
   * any profile without a `connection` service.
   *
   * The set is DERIVED from METHOD_KINDS (1.6.3): one table, two consumers, so
   * a method can never be read-only here and mutating in dispatch.
   */
  const READ_ONLY_METHODS = new Set(READ_ONLY_METHOD_NAMES)

  const writeGateRefusal = (method, headers, fence) => {
    const name = typeof method === 'string' ? method : ''
    // One table decides kind (see METHOD_KINDS). An unknown name is not a write
    // — dispatch answers it — but it is also not a read, so it falls through to
    // the same rules a write meets only when a fence is present.
    if (METHOD_KINDS[name] === 'read') return null
    /**
     * 1.6.7 (A2): a TRUST-ONLY fence is not an authentication fence.
     *
     * `isTrustedRequest` checks Host/Origin and nothing else; the host's own
     * source says it "never establishes identity". On a host that exposes only
     * that verb (0.2.3-alpha.3 shape), a same-user process that sends
     * `Host: 127.0.0.1:PORT` walks through it. Every mutation here rewrites the
     * text injected into all later turns, so a source check alone is not a
     * gate for writes: refuse them (503) while keeping reads open so the panel
     * can still load and say why.
     *
     * This is deliberately NOT a hard failure of the whole route: a read-only
     * panel that explains the problem beats a settings page that does not
     * load, and it keeps `state`/`reload` working for an operator who only
     * wants to inspect what is already stored.
     */
    if (fence === 'gate-trust-only') {
      return {
        status: 503,
        message: '拒绝修改请求：当前宿主的 connection 服务只提供了来源校验（isTrustedRequest），'
          + '没有提供能确认登录会话的凭据校验（admit / requestRejection）。来源校验只说明"请求来自本机"，'
          + '不说明"请求来自设置页"——本机任何进程都能自带该头，因此写操作已停用（读操作不受影响）。'
          + '请升级宿主到同时提供 admit() 与 requestRejection() 的版本，或改用 ' + REQUIRE_AUTH_FENCE_ENV
          + '=1 关闭整条路由。',
      }
    }
    if (connectionGate !== null) return null
    const head = headers !== null && typeof headers === 'object' ? headers : {}
    if (guardHost !== true && trustedHosts.length > 0) {
      return {
        status: 503,
        message: '拒绝修改请求：当前部署绑定在非回环地址、没有宿主的会话鉴权门，且仅靠一份主机名白名单（'
          + trustedHosts.length + ' 条）。白名单是主机名规则而非身份校验，因此写操作已停用；'
          + '请改为回环绑定，或让宿主提供 connection 服务。',
      }
    }
    // Fence-less profiles fail CLOSED by default (1.6.3).
    //
    // The rule below asked whether the request "looked like a browser" (`Origin`
    // present, or `Sec-Fetch-Site: same-origin`). Without a host fence that
    // question has no answer: every one of those headers is supplied by the
    // caller, so a same-user process turns a 403 into a 200 by adding a single
    // header — the code's own note said so ("已验证：只加 Sec-Fetch-Site:
    // same-origin 即从 403 变 200"). A stored prompt-injection primitive behind
    // a self-asserted header is not a gate, so a profile with no `connection`
    // service now refuses mutating methods unless the operator opts in.
    if (!allowUnguardedWrites()) {
      return {
        status: 503,
        message: '拒绝修改请求：当前 profile 没有宿主的 connection 会话鉴权门。没有该门时，插件无法区分'
          + '"设置页发出的请求"与"本机任意进程伪造的请求"——Origin、Sec-Fetch-Site、Cookie 都由请求方自带，'
          + '因此写操作默认停用（读操作不受影响，设置页仍可打开查看）。'
          + '若这是单用户设备且你接受该风险，设置 ' + ALLOW_UNGUARDED_WRITES_ENV + '=1 后重启；'
          + '更稳妥的做法是让宿主提供 connection 服务，或用 ' + REQUIRE_AUTH_FENCE_ENV + '=1 关闭整条路由。'
          + '（若是 DSH Go 手机版：App 内的宿主进程不继承外部环境变量，这个开关在手机上设不了——请在 App 内重启或升级 App，'
          + '或让 App 提供一个带该开关的构建。）',
      }
    }
    const origin = typeof head.origin === 'string' ? head.origin.trim() : ''
    const fetchSite = typeof head['sec-fetch-site'] === 'string'
      ? head['sec-fetch-site'].trim().toLowerCase() : ''
    if (origin === '' && fetchSite !== 'same-origin') {
      return {
        status: 403,
        message: '拒绝无来源标记的修改请求：已通过 ' + ALLOW_UNGUARDED_WRITES_ENV + '=1 允许无鉴权写，'
          + '因此修改仍需带浏览器来源标记（Origin 或 Sec-Fetch-Site: same-origin）。这不是身份校验——'
          + '两个头本机进程也能自带；要真正关闭该路由，请设置 ' + REQUIRE_AUTH_FENCE_ENV + '=1，或让宿主提供 connection 服务。'
          // 1.6.7 (B1): say out loud that this switch cannot work on one of the
          // two first-party surfaces. The DSH desktop shell DELETES `Origin` and
          // `Sec-Fetch-Site` when it forwards (see TRUSTED_HOSTS above), so a
          // desktop user who follows the 503 above and sets the switch gets a
          // permanent 403 here while the browser surface works — the message
          // used to promise "set the switch and you can write" on both.
          + '【DSH 桌面端注意：桌面壳转发时会删除 Origin 与 Sec-Fetch-Site，本开关在桌面端无效——'
          + '桌面端要恢复写入，只能让宿主提供 connection 服务。网页端从 127.0.0.1 直连时本开关有效。】',
      }
    }
    return null
  }

  const handler = (req, res) => {
    // Authentication before anything else: not the method, not the body, not
    // the size. A rejection must not leak which methods exist.
    const fence = rejectUntrustedCaller(req, res)
    if (fence === 'rejected') return
    if (req.method === 'GET') {
      const accept = String(
        (req.headers !== null && typeof req.headers === 'object') ? (req.headers.accept || '') : '',
      )
      if (accept.indexOf('text/event-stream') !== -1) {
        // A call aborted mid-flight makes these streams emit 'error'; a server
        // stream with no error listener would take the host process down over
        // one dead HTTP request.
        req.on('error', () => {})
        res.on('error', () => {})
        handleEventStream(req, res)
        return
      }
      res.writeHead(405, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, message: 'only POST is supported' }))
      return
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, message: 'only POST is supported' }))
      return
    }
    // A request carrying TWO Host headers has no unambiguous origin: Node
    // exposes only the first in req.headers, while the proxy in front (or the
    // attacker's own client) may consider a different one authoritative. There
    // is no legitimate client of this route that sends two, so refuse rather
    // than guess which one the guard should believe.
    if (Array.isArray(req.rawHeaders)) {
      let hostCount = 0
      for (let index = 0; index < req.rawHeaders.length; index += 2) {
        if (String(req.rawHeaders[index]).toLowerCase() === 'host') hostCount += 1
      }
      if (hostCount > 1) {
        logInfo('route rejected a request with ' + hostCount + ' Host headers')
        res.writeHead(400, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ ok: false, message: '请求带有多个 Host 头，已拒绝' }))
        return
      }
    }
    // Origin/Host guard, before anything else is read. Skipped when the host
    // fence already accepted this request — see originVerdictRefuses().
    if (originVerdictRefuses(req, res, fence)) return
    // The settings page always posts application/json. Enforcing it turns
    // the anti-CSRF coincidence (a plain HTML form cannot fabricate a JSON
    // body) into a hard rule: a cross-site or malformed post now gets a
    // readable 415 instead of a confusing parse failure.
    //
    // The match is on the MEDIA TYPE alone, exactly. A substring test let
    // `text/plain; note=application/json` through — and `text/plain` is a CORS
    // "simple" content type, so that one spelling bypasses the preflight that
    // the whole rule exists to rely on.
    const contentType = String(
      (req.headers !== null && typeof req.headers === 'object') ? (req.headers['content-type'] || '') : '',
    )
    if (mediaTypeOf(contentType) !== 'application/json') {
      res.writeHead(415, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, message: 'content-type 必须是 application/json' }))
      return
    }
    // A call aborted mid-flight (settings page closed, tab navigated away)
    // makes these streams emit 'error'. A server stream with no error
    // listener turns that into an uncaught exception — i.e. it would take
    // the whole host process down over one dead HTTP request.
    req.on('error', () => {})
    res.on('error', () => {})
    // A declared length far over the ceiling is refused before a single chunk
    // is buffered. The ceiling is counted in CHARACTERS, so a UTF-8 byte length
    // above 4× it cannot fit; buffering first and checking later is exactly the
    // memory cost this guard exists to avoid (~6 MB per concurrent request).
    const declaredLength = Number.parseInt(String(
      (req.headers !== null && typeof req.headers === 'object' ? req.headers['content-length'] : '') || '',
    ), 10)
    if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_CHARS * 4) {
      res.writeHead(413, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', connection: 'close' })
      res.end(JSON.stringify({ ok: false, message: '请求体超过 ' + MAX_BODY_CHARS + ' 字符上限' }))
      // Drain the rest so the client sees the 413 rather than a reset socket.
      req.resume()
      return
    }
    // Bound how many requests may buffer a body AT ONCE. The per-request
    // ceiling below caps one body, but nothing capped the number of bodies in
    // flight: a same-user process could open as many posts as the host accepts
    // and each may hold up to MAX_BODY_CHARS characters (~6 MB once UTF-16), a
    // memory DoS against the whole host. SSE already had this bound; the POST
    // path did not.
    if (bodyInFlight >= MAX_BODY_IN_FLIGHT) {
      logInfo('route refused a request: ' + bodyInFlight + ' bodies already in flight')
      res.writeHead(503, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'retry-after': '1',
      })
      res.end(JSON.stringify({ ok: false, message: '并发请求过多，请稍后重试' }))
      if (typeof req.resume === 'function') req.resume()
      return
    }
    bodyInFlight += 1
    let bodyReleased = false
    const releaseBody = () => {
      if (bodyReleased) return
      bodyReleased = true
      bodyInFlight -= 1
    }
    res.on('close', releaseBody)
    res.on('finish', releaseBody)
    // The budget is about requests still ACCUMULATING bytes, so it is released
    // as soon as the body is in hand — not when the response goes out. Holding
    // a slot for the whole write (lock, backups, rename) would let eight slow
    // saves starve the panel's own `state` polling, which is a read.
    req.on('error', releaseBody)
    req.on('aborted', releaseBody)
    // Over the ceiling we stop accumulating but keep draining, so the
    // response can go out as a clean 413 instead of a destroyed socket the
    // Client can only report as a generic network failure.
    let body = ''
    let overflow = false
    req.setEncoding('utf8')
    req.on('data', (chunk) => {
      if (overflow) return
      body += chunk
      if (body.length > MAX_BODY_CHARS) {
        overflow = true
        body = ''
      }
    })
    req.on('end', () => {
      releaseBody()
      void (async () => {
        if (overflow) {
          res.writeHead(413, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
          res.end(JSON.stringify({ ok: false, message: '请求体超过 ' + MAX_BODY_CHARS + ' 字符上限' }))
          return
        }
        let result
        try {
          const payload = body === '' ? {} : JSON.parse(body)
          // A9/A12: mutations on a fence-less route need a browser origin
          // marker. Checked after parsing (the method is only known now) and
          // before dispatch, so a refused write never touches the store.
          const gateRefusal = writeGateRefusal(payload.method, req.headers, fence)
          if (gateRefusal !== null) {
            logInfo('route refused a mutation: ' + gateRefusal.message)
            res.writeHead(gateRefusal.status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
            res.end(JSON.stringify({ ok: false, saved: false, message: gateRefusal.message, snapshot: snapshot() }))
            return
          }
          result = await dispatch(payload.method, payload.args === undefined ? null : payload.args)
        } catch (err) {
          result = { ok: false, saved: false, message: describeErrorSafe(err), snapshot: snapshot() }
        }
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify(result))
      })()
    })
  }

  // Register the settings-page route from a NON-BLOCKING child fiber. A web
  // server must not be a precondition for this plugin: in a profile without one
  // (headless, tui) a blocking dependency would keep the whole row pending,
  // losing the prompt injection along with the settings page. The callback also
  // fixes the original race properly — it runs whenever the service is
  // published, not only if it happened to beat this row to the mount.
  /**
   * A1: keep the prompt service subscription live for as long as this row is.
   *
   * `systemPrompt` is a declared dependency (`export const inject`), so the
   * initial capture in apply() is normally valid. It is NOT valid after the host
   * republishes the service: the old instance keeps accepting `section()` calls
   * and keeps returning a disposer, which is why the failure is silent. Wiring
   * a non-blocking child fiber here is the same shape the webServer route below
   * uses, for the same reason.
   *
   * The callback is a no-op when the published service is the one already held,
   * so a host that publishes once behaves exactly as before.
   */
  ctx.inject(['systemPrompt'], (scope) => {
    const service = scope === null || scope === undefined ? null : scope.systemPrompt
    if (service === null || service === undefined || typeof service.section !== 'function') return
    if (service === systemPromptRef) return

    const previous = systemPromptRef
    systemPromptRef = service
    // Drop the registration made against the previous instance BEFORE creating
    // one on the new: two live registrations would both be pulled into every
    // prompt (the block appears twice) and would keep the dead service wired.
    if (sectionDispose !== null) {
      const dispose = sectionDispose
      sectionDispose = null
      try {
        dispose()
      } catch (err) {
        console.error('[instruction-memory] stale prompt section dispose failed:', err)
      }
    }
    state.sectionRegistered = false
    if (typeof scope.effect === 'function') {
      scope.effect(() => () => {
        if (systemPromptRef !== service) return
        // The service went away. Stop pointing at it so the next publish can
        // re-register, and record it instead of pretending nothing happened:
        // an injected memory that quietly stops being injected is the one
        // symptom a user cannot diagnose from the panel.
        systemPromptRef = null
        state.sectionRegistered = false
        state.sectionError = '注入服务已重新发布/下线，发布后会自动恢复注入'
        logInfo('systemPrompt disposed or republished while mounted; the section will re-register when it returns')
      })
    }
    logInfo('systemPrompt republished; re-registering the instruction section against the new service')
    syncSection()
  })

  // F19: take the harness authentication fence when the profile has one.
  // Same non-blocking shape as the web server below — a profile without a
  // browser never publishes `connection`, and the prompt injection must not
  // wait for one.
  ctx.inject(['connection'], (scope) => {
    const service = scope.connection
    if (!hasConnectionGate(service)) {
      logDebug('no usable connection service; the route falls back to the loopback-only rule')
      return
    }
    connectionGate = service
    logDebug('connection fence attached; the route now requires an authenticated browser session')
    // A8 (1.6.4): the panel renders `security.writeGate` from the snapshot, and
    // a subscriber that already took one frame would keep showing "writes are
    // disabled" long after the fence arrived. The route registers before the
    // service on some profiles, so this edge has to push.
    try {
      pushSnapshot()
    } catch (err) {
      logDebug('snapshot push after fence attach failed: ' + describeErrorSafe(err))
    }
    scope.effect(() => () => {
      if (connectionGate !== service) return
      connectionGate = null
      // A host that republishes (or disposes) the service would otherwise let
      // the route fall back to the loopback-only rule with nothing said about
      // it. That is not an open door on a loopback bind, but it IS a silent
      // authentication downgrade, and `snapshot.security.authFence` now shows
      // it for as long as it lasts.
      logInfo('connection fence detached while the plugin stayed mounted; the route falls back to the loopback-only rule until the service is published again')
      try {
        pushSnapshot()
      } catch (err) {
        logDebug('snapshot push after fence detach failed: ' + describeErrorSafe(err))
      }
    })
  })

  ctx.inject(['webServer'], (scope) => {
    const webServer = scope.webServer
    if (webServer === undefined || typeof webServer.register !== 'function') {
      console.error('[instruction-memory] webServer published without a register(); the settings page cannot reach the host')
      return
    }
    // The Host allowlist only makes sense when the operator bound the server to
    // loopback. Anything else — `0.0.0.0`/`::` (every interface) or a concrete
    // address such as `192.168.1.5` — is a deliberate publication beyond this
    // machine, where no Host value can be known in advance; enforcing a
    // loopback allowlist there would 403 every legitimate client of that
    // published deployment. (The previous check compared against `0.0.0.0`
    // only, which silently broke `::` and concrete-address binds.) The check is
    // disabled for all non-loopback binds and the trade-off is documented in
    // the README.
    const boundHost = typeof webServer.host === 'string' ? webServer.host.trim().toLowerCase() : ''
    guardHost = boundHost === '' || isLoopbackName(boundHost)
    // A concrete address names the authority a legitimate client had to use, so
    // the Origin check can hold it to that instead of to a spoofable Host.
    expectedOriginHostname = isWildcardBindHost(boundHost) ? '' : normalizeHostname(boundHost)
    // F12: the settings page can only warn about a non-loopback bind if the
    // snapshot carries what the route actually saw at registration time.
    state.boundHost = boundHost
    // This callback runs again whenever the service is published anew (host
    // restart, fiber remount). Registering on top of the previous registration
    // would LEAK it: the old handler stays mounted and keeps answering from the
    // state it closed over, while `routeDispose` only remembers the newest one.
    // Drop the previous registration first — newest wins.
    if (routeDispose !== null) {
      const previous = routeDispose
      routeDispose = null
      try {
        previous()
      } catch (err) {
        console.error('[instruction-memory] previous route dispose failed:', err)
      }
    }
    try {
      routeDispose = webServer.register({ kind: 'prefix', path: API_PREFIX, handler })
      state.routeRegistered = true
      logDebug('settings route registered at ' + API_PREFIX + ' (boundHost=' + boundHost + ', hostGuard=' + guardHost + ')')
    } catch (err) {
      console.error('[instruction-memory] route registration failed:', err)
      routeDispose = null
      state.routeRegistered = false
    }
    // The child fiber is owned by this one, so unmounting the plugin still
    // disposes the route even though it was registered here.
    scope.effect(() => () => {
      state.routeRegistered = false
      if (routeDispose !== null) {
        const dispose = routeDispose
        routeDispose = null
        try {
          dispose()
        } catch (err) {
          console.error('[instruction-memory] route dispose failed:', err)
        }
      }
    })
  })
}
