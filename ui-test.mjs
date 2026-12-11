/**
 * UI test: drive the settings panel the way a user does.
 *   node ui-test.mjs
 *
 * verify.mjs only proves the panel REGISTERS; contract-test.mjs only feeds its
 * normalizer. Neither ever executes the render body, so every branch added by
 * a feature (a card, a button, an interaction) could throw a ReferenceError in
 * the real webview and still pass the suite. This file closes that hole with a
 * ~60-line React shim: hooks keep their state between passes, effects run when
 * their deps change, and the tree is searched for the button a person would
 * click. The element handlers are then invoked directly.
 *
 * The Host half is the REAL one, reached through the REAL route handler, so
 * what these tests drive is the actual seam (fetch -> route -> store -> SSE
 * snapshot shape) rather than a mock of it.
 */
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

// Scratch home under the OS temp dir: mkdtemp() isolates concurrent runs, and a
// crashed run cannot leave untracked noise inside the checkout (see the same
// note in contract-test.mjs).
const PLUGIN_VERSION = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version
const SCRATCH_HOME = mkdtempSync(join(tmpdir(), 'dsh-im-ui-'))
const STORE_FILE = join(SCRATCH_HOME, 'instruction-memory', 'memory.json')
process.env.DSH_HOME = SCRATCH_HOME
// 1.6.3: a fence-less profile refuses mutating methods unless the operator
// opted in with DSH_INSTRUCTION_MEMORY_ALLOW_UNGUARDED_WRITES=1. This suite
// drives the panel against such a mount to test UI behaviour, so it takes the
// opt-in shape; contract-test asserts the default refusal.
process.env.DSH_INSTRUCTION_MEMORY_ALLOW_UNGUARDED_WRITES = '1'
// Own-pid scratch cleanup on every exit path (crash, throw, failed check);
// the green-path rm at the end covers the normal case.
process.on('exit', () => {
  try { rmSync(SCRATCH_HOME, { recursive: true, force: true }) } catch { /* best effort */ }
})
await rm(SCRATCH_HOME, { recursive: true, force: true })
await mkdir(join(SCRATCH_HOME, 'instruction-memory'), { recursive: true })

// Seed the v1 store BEFORE the host is applied. `apply()` starts an async read
// of memory.json, and writeFile() truncates before it writes: on a slow Windows
// runner the read landed inside that window, adopted "配置文件为空（0 字节）",
// and every migration assertion after it failed. Seeding first removes the
// overlap; a longer timeout would only shrink the race.
await writeFile(STORE_FILE, JSON.stringify({
  version: 1,
  rev: 3,
  enabled: true,
  budgetChars: 4000,
  entries: [
    { id: 'e1', title: '回答语言', content: '所有回答使用简体中文。', mode: 'always', when: '', priority: 1, enabled: true, updatedAt: 10 },
    { id: 'e2', title: '代码规范', content: '缩进用两个空格。', mode: 'auto', when: '编写或修改配置文件时', priority: 2, enabled: true, updatedAt: 20 },
  ],
  profiles: [{ id: 'p1', name: '职业背景', content: '后端工程师。', enabled: true, updatedAt: 30 }],
}), 'utf8')

let failures = 0
const check = (label, ok, detail) => {
  if (!ok) failures += 1
  console.log((ok ? 'PASS  ' : 'FAIL  ') + label + (ok || detail === undefined ? '' : '  -> ' + detail))
  // GitHub Actions annotation: surfaces the failing assertion on the public
  // check-run without needing log access.
  if (!ok) console.log('::error::' + label + (detail === undefined ? '' : ' | ' + String(detail).slice(0, 200)))
}

// A thrown error (e.g. click() finding no button) kills the suite without
// reaching any check(); surface it the same way so the CI annotation carries
// the actual reason, and keep exit code 1 without cutting buffered output.
process.on('uncaughtException', (err) => {
  process.exitCode = 1
  console.log('::error::uncaught: ' + String(err && err.stack ? err.stack : err).slice(0, 400))
})
process.on('unhandledRejection', (err) => {
  process.exitCode = 1
  console.log('::error::unhandledRejection: ' + String(err && err.stack ? err.stack : err).slice(0, 400))
})

/* ---------------- the real Host, behind the real route ---------------- */

const host = await import(new URL('./lib/index.js', import.meta.url).href)

let handler = null
const sections = []
{
  const ctx = {
    systemPrompt: { section: (spec) => { sections.push(spec); return () => {} } },
    inject: (deps, callback) => {
      callback({
        webServer: { register: (route) => { handler = route.handler; return () => {} } },
        effect: (fn) => { fn(); return () => {} },
      })
      return null
    },
    get: () => undefined,
    effect: (fn) => { fn(); return () => {} },
  }
  host.apply(ctx)
}

const injected = () => sections
  .map((section) => (typeof section.text === 'function' ? section.text({}) : section.text))
  .filter((text) => text.length > 0)
  .join('\n\n')

/** One request through the real handler, exactly as the route shapes it. */
async function rawRoute(body) {
  const listeners = {}
  const req = {
    method: 'POST',
    // `origin` mirrors what the real settings page sends: since A9 a mutation
    // without a browser origin marker is refused on a fence-less route, and this
    // double stands in for the panel, not for a bare script.
    headers: {
      'content-type': 'application/json',
      host: '127.0.0.1:8080',
      origin: 'http://127.0.0.1:8080',
    },
    setEncoding() {},
    destroy() {},
    on(event, callback) { (listeners[event] = listeners[event] || []).push(callback); return this },
    fire() {
      for (const cb of listeners.data || []) cb(body)
      for (const cb of listeners.end || []) cb()
    },
  }
  const out = { status: 0, body: '' }
  const res = {
    writeHead(status) { out.status = status },
    end(chunk) { out.body = chunk || '' },
    on() {},
    read: () => out,
  }
  handler(req, res)
  req.fire()
  // Poll for up to 15s of WALL TIME: a loaded runner can stall a route that
  // does a real disk write past any iteration count.
  const deadline = Date.now() + 15000
  for (;;) {
    if (out.body !== '') return out
    if (Date.now() > deadline) throw new Error('route never responded')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

// The panel talks to the Host through fetch; route that straight into the
// handler above so nothing is stubbed but the transport.
//
// `inFlight` is what makes this suite deterministic: a fixed number of "quiet"
// render passes is a RACE (a write that takes longer than the window — a cold
// page cache, an antivirus scanning freshly written files — left an assertion
// sampling the tree before the response was absorbed). The counter stays up
// until the response BODY has been consumed, because the client parses it and
// then updates state in the same microtask chain.
let inFlight = 0
// Every request the panel makes, so the SSE tests can assert that a lite frame
// actually triggers a `state` refetch (and that a full frame is absorbed without
// one). Kept alongside inFlight rather than inside it: a call is recorded even
// when its response is never parsed.
const fetchCalls = []
globalThis.fetch = async (url, options) => {
  inFlight += 1
  fetchCalls.push({ url: String(url), body: options === undefined ? '' : String(options.body) })
  try {
    const out = await rawRoute(options.body)
    return {
      ok: out.status >= 200 && out.status < 300,
      status: out.status,
      json: async () => {
        try {
          return JSON.parse(out.body)
        } finally {
          inFlight -= 1
        }
      },
    }
  } catch (err) {
    // A timed-out route must not leak the counter: a leaked inFlight would
    // silently burn every later settle's wait window.
    inFlight -= 1
    throw err
  }
}

/* ---------------- the React shim ---------------- */

const shim = {
  index: 0,
  states: [],
  fx: {},
  refs: [],
  order: [],
  dirty: false,
  pending: [],

  createElement(type, props, ...children) {
    return { type, props: props === null || props === undefined ? {} : props, children: children.flat() }
  },
  useState(initial) {
    const at = this.index
    this.index += 1
    this.order[at] = 's'
    if (this.states[at] === undefined) {
      this.states[at] = { value: typeof initial === 'function' ? initial() : initial, set: null }
    }
    const cell = this.states[at]
    if (cell.set === null) {
      cell.set = (next) => {
        cell.value = typeof next === 'function' ? next(cell.value) : next
        this.dirty = true
      }
    }
    return [cell.value, cell.set]
  },
  useEffect(fn, deps) {
    const at = this.index
    this.index += 1
    this.order[at] = 'e'
    const declared = Array.isArray(deps) ? deps : null
    const previous = this.fx[at]
    const changed = previous === undefined || declared === null
      || previous.deps === null
      || previous.deps.length !== declared.length
      || previous.deps.some((value, i) => !Object.is(value, declared[i]))
    // React semantics the old shim lacked: a re-run (deps changed, or a
    // no-deps effect) runs the previous cleanup FIRST. Without this, the F7
    // countdown interval leaked past the resume and kept every later settle()
    // permanently noisy. Deps-less effects never report changed here, so the
    // SSE close() still only runs on unmount — exactly like React.
    if (changed && previous !== undefined && typeof previous.cleanup === 'function') previous.cleanup()
    const slot = { deps: declared, cleanup: null }
    this.fx[at] = slot
    if (changed) {
      this.pending.push(() => {
        const cleanup = fn()
        if (typeof cleanup === 'function') slot.cleanup = cleanup
      })
    }
  },
  useRef(initial) {
    const at = this.index
    this.index += 1
    this.order[at] = 'r'
    if (this.refs[at] === undefined) this.refs[at] = { current: initial }
    return this.refs[at]
  },
}

globalThis.window = {
  __ModuleLoader__: { load: (spec) => { globalThis.__spec = spec } },
  confirm: () => true,
}
globalThis.document = {
  createElement: () => ({ setAttribute() {}, textContent: '', parentNode: null }),
  head: { appendChild() {} },
}
/**
 * EventSource double. The panel subscribes with `?lite=1`; the Host then sends
 * `{ rev, lite: true }` markers instead of whole snapshots, and the client
 * refetches `state` only when the rev it sees differs from the one on screen.
 * Without this stub the effect returns early and that branch never runs here.
 */
class FakeEventSource {
  static instances = []
  constructor(url) {
    this.url = String(url)
    this.closed = false
    FakeEventSource.instances.push(this)
  }
  close() { this.closed = true }
}
globalThis.EventSource = FakeEventSource
/**
 * Pin the panel's language. Node >= 21 ships a global `navigator` reporting the
 * MACHINE's language, so the same assertions passed on a zh dev box and failed
 * on the English CI runners (where the panel renders "Instruction sets" and the
 * Chinese labels this file looks for do not exist). defineProperty, because
 * Node's navigator is getter-only and a plain assignment throws.
 */
Object.defineProperty(globalThis, 'navigator', {
  value: { language: 'zh-CN', languages: ['zh-CN', 'zh', 'en'] },
  configurable: true,
})

const clientModule = await import(new URL('./lib/client.js', import.meta.url).href)
const plugin = globalThis.__spec.factory((id) => {
  if (id === 'react') return shim
  throw new Error('unexpected require: ' + id)
})

let renderPanel = null
plugin.apply({
  get: (name) => (name === 'slots'
    ? {
      inject: (key, callback) => { callback(); return () => {} },
      register: (options, render) => { renderPanel = render; return () => {} },
    }
    : undefined),
  effect: (fn) => { fn(); return () => {} },
})

/**
 * Expand function components the way React would, sharing ONE hook index for
 * the whole tree walk — the same order React uses (a parent's body runs before
 * its children's), so every component the panel ships (editors, tag input,
 * expandable body) executes for real.
 */
function expand(node) {
  if (node === null || node === undefined || typeof node !== 'object') return node
  if (Array.isArray(node)) return node.flatMap((child) => expand(child))
  if (typeof node.type === 'function') return expand(node.type(node.props))
  return { ...node, children: (node.children || []).flatMap((child) => expand(child)) }
}

/** Render the panel until it stops changing state, and return the tree. */
async function settle(rounds = 30, wait = 25) {
  let tree = null
  const orders = []
  let quiet = 0
  for (let pass = 0; pass < rounds; pass += 1) {
    shim.index = 0
    shim.pending = []
    shim.dirty = false
    tree = expand(renderPanel())
    orders.push(shim.order.slice(0, shim.index).join(''))
    const effects = shim.pending.slice()
    shim.pending = []
    for (const effect of effects) {
      try {
        effect()
      } catch (err) {
        check('effect runs without throwing', false, String(err && err.message ? err.message : err))
      }
    }
    // A host round trip started by this pass must LAND before the pass can
    // count as quiet: the panel's state changes only when the response is
    // absorbed, so breaking early is how a stale tree used to be returned.
    // Wall-clock bound (15s): a loaded runner can stall a disk-writing route
    // past any iteration count.
    {
      const inFlightDeadline = Date.now() + 15000
      while (inFlight > 0 && Date.now() < inFlightDeadline) {
        await new Promise((resolve) => setTimeout(resolve, 5))
      }
    }
    await new Promise((resolve) => setTimeout(resolve, wait))
    // A round trip has to be allowed to LAND before the tree is treated as
    // final; requiring several quiet passes is what keeps an assertion from
    // sampling the panel mid-flight.
    quiet = shim.dirty ? 0 : quiet + 1
    if (quiet >= 3 && pass > 0) break
  }
  // Only the QUIET passes may be compared: a pass that still renders the
  // pre-action branch (loading, an open editor) legitimately walks a different
  // set of components. A mismatch among the last three would mean a hook is
  // called conditionally — the one mistake this shim can actually catch.
  const tail = [...new Set(orders.slice(-3))]
  check('panel: hook order is stable across the settling passes',
    tail.length === 1, tail.join(' vs ').slice(0, 160))
  return tree
}

/* ---------------- tree helpers ---------------- */

function walk(node, out = []) {
  if (node === null || node === undefined || node === false) return out
  if (Array.isArray(node)) {
    for (const child of node) walk(child, out)
    return out
  }
  if (typeof node === 'object' && node.type !== undefined) {
    out.push(node)
    for (const child of node.children || []) walk(child, out)
  }
  return out
}

function texts(node) {
  const out = []
  for (const element of walk(node)) {
    for (const child of element.children || []) {
      if (typeof child === 'string' || typeof child === 'number') out.push(String(child))
    }
  }
  return out
}

const hasText = (node, text) => texts(node).some((line) => line === text)
const hasTextContaining = (node, fragment) => texts(node).some((line) => line.includes(fragment))

/** Every button whose label is exactly `text` (a string child). */
function buttons(node, text) {
  return walk(node).filter((element) =>
    element.type === 'button'
    && (element.children || []).some((child) => typeof child === 'string' && child === text))
}

function anyElement(node, predicate) {
  return walk(node).find(predicate)
}

async function click(node, text) {
  const targets = buttons(node, text)
  if (targets.length === 0) throw new Error('no button labelled ' + JSON.stringify(text))
  if (typeof targets[0].props.disabled === 'boolean' && targets[0].props.disabled === true) {
    throw new Error('button is disabled: ' + JSON.stringify(text))
  }
  targets[0].props.onClick({ target: {}, preventDefault() {} })
  return settle()
}

async function type(node, predicate, value) {
  const field = anyElement(node, predicate)
  if (field === undefined) throw new Error('no matching input')
  if (typeof field.props.onFocus === 'function') field.props.onFocus({ target: {} })
  field.props.onChange({ target: { value } })
  return settle()
}

/**
 * One interaction plus the debounce window: the source editor validates 250 ms
 * after the last keystroke (the effect that arms the timer only runs during a
 * render pass), so a plain settle() would sample the verdict from BEFORE the
 * edit.
 */
async function settleAfterDebounce() {
  await settle()
  // The source editor validates 250 ms after the last keystroke; a loaded
  // runner can push that timer past any small constant, so wait generously
  // before the post-debounce settle.
  await new Promise((resolve) => setTimeout(resolve, 800))
  return settle()
}

/** Change a field and let its debounced effects land. */
async function retype(node, predicate, value) {
  const field = anyElement(node, predicate)
  if (field === undefined) throw new Error('no matching input')
  field.props.onChange({ target: { value } })
  return settleAfterDebounce()
}

/* ---------------- drive the panel over the seeded v1 store ---------------- */

let tree = await settle()
check('panel: renders with the loaded store', hasText(tree, '指令记忆') || hasTextContaining(tree, '指令记忆'), JSON.stringify(texts(tree).slice(0, 6)))
check('sse client: subscribes to the lite stream',
  FakeEventSource.instances.length === 1 && /\?lite=1$/.test(FakeEventSource.instances[0].url),
  JSON.stringify(FakeEventSource.instances.map((source) => source.url)))
// A lite frame only carries a rev. When it is ahead of the snapshot on screen,
// the panel must pull the snapshot itself — this is the whole point of the
// optimization (the Host no longer pushes ~3.4 MB per save).
{
  const before = fetchCalls.length
  FakeEventSource.instances[0].onmessage({ data: JSON.stringify({ rev: 999999, lite: true }) })
  await settle()
  const refetched = fetchCalls.slice(before).filter((call) => {
    try { return JSON.parse(call.body).method === 'state' } catch { return false }
  })
  check('sse client: a lite frame with a newer rev refetches the snapshot',
    refetched.length >= 1, JSON.stringify(fetchCalls.slice(before).map((call) => call.body).slice(0, 3)))
}
check('panel: F13 set switcher shows the migrated 默认 set',
  hasTextContaining(tree, '默认') && hasTextContaining(tree, '使用中'), JSON.stringify(texts(tree).slice(0, 30)))
check('panel: v1 migration warning is on screen',
  texts(tree).some((line) => line.includes('默认') && line.includes('版本')), JSON.stringify(texts(tree).filter((l) => l.includes('版本')).slice(0, 3)))
check('panel: entries of the active set are listed', hasText(tree, '回答语言') && hasText(tree, '代码规范'))
check('panel: F14 history card is present', hasText(tree, '版本历史'))
check('panel: F18 backup card is present', hasTextContaining(tree, '自定义备份位置'))
check('panel: F17 preview card is present', hasText(tree, '按需指令本地预演'))
check('panel: F16 source-mode button is present', buttons(tree, '源码模式').length === 1)

// ---- F13: create a set through the form, then switch to it ----
tree = await click(tree, '＋ 新建')
check('panel: the set form opens', anyElement(tree, (el) => el.type === 'input' && el.props.maxLength === 30) !== undefined)
tree = await type(tree, (el) => el.type === 'input' && el.props.maxLength === 30, '工作')
tree = await click(tree, '确定')
check('panel: the new set appears and stays inactive',
  hasText(tree, '工作') && texts(tree).filter((line) => line === '使用中').length === 1,
  JSON.stringify(texts(tree).filter((l) => l === '使用中' || l === '工作')))
check('panel: creating a set does not change what is injected', injected().includes('回答语言'), injected().slice(0, 80))

// ---- Review-fix regression (defect 1): a draft left open across a set ----
// switch used to survive it, so the form on screen belonged to the OLD set
// while 保存 filed into the NEW one (the server-side cross-set guard kept the
// data safe; the UX was still wrong). Two structural facts shape this block:
// the entry editor is a FULL TAKEOVER (the set switcher is not reachable while
// it is open — pinned here so a future layout change cannot hide that), and
// the persona editor renders INLINE inside the header, so the switcher stays
// reachable — that is the path the bug ships through, and the block below
// drives the real fix through it.
tree = await click(tree, '＋ 新增指令')
check('panel: the entry editor is open and takes over the panel (no switcher reachable)',
  anyElement(tree, (el) => el.type === 'textarea' && el.props.maxLength === 6000) !== undefined
  && buttons(tree, '切换').length === 0,
  JSON.stringify({ switchButtons: buttons(tree, '切换').length }))
tree = await click(tree, '取消')
check('panel: cancelling the blank entry editor returns to the list',
  buttons(tree, '切换').length === 1)

tree = await click(tree, '＋ 新增形象')
check('panel: the persona editor is open before the set switch',
  anyElement(tree, (el) => el.type === 'textarea' && el.props.maxLength === 4000) !== undefined)

tree = await click(tree, '切换')
check('panel: switching reports back and empties the list',
  texts(tree).some((line) => line.includes('已切换到配置集')) && !hasText(tree, '回答语言'),
  JSON.stringify(texts(tree).filter((l) => l.includes('切换')).slice(0, 3)))
check('panel: the set switch closed the persona editor that was open',
  anyElement(tree, (el) => el.type === 'textarea' && el.props.maxLength === 4000) === undefined)
check('panel: the closed draft is disclosed in the notice',
  texts(tree).some((line) => line.includes('已关闭切换前打开的编辑草稿')),
  JSON.stringify(texts(tree).filter((l) => l.includes('草稿') || l.includes('切换')).slice(0, 3)))
check('ISOLATION through the UI: the old set is no longer injected', !injected().includes('回答语言'), injected().slice(0, 120))
check('ISOLATION through the UI: personas follow the set too', !injected().includes('后端工程师'))

// ---- F13: an entry saved while the new set is active lands in it ----
tree = await click(tree, '＋ 新增指令')
// Accessibility: a <label> that is only a visual sibling is announced by
// nothing and does not focus its control on click. Every label that names a
// field must carry htmlFor, and the target id must exist in the same tree.
{
  const labels = walk(tree).filter((node) => node.type === 'label' && typeof node.props.htmlFor === 'string')
  const ids = new Set(walk(tree).filter((node) => typeof node.props.id === 'string').map((node) => node.props.id))
  check('a11y: every field label is associated with an existing control',
    labels.length >= 5 && labels.every((node) => ids.has(node.props.htmlFor)),
    JSON.stringify(labels.map((node) => node.props.htmlFor)))
}
// Saving a blank entry is refused in the panel; that refusal must be an alert,
// not a silent red line only sighted users can notice.
tree = await click(tree, '保存')
check('a11y: the validation error is exposed as an alert',
  anyElement(tree, (el) => el.props && el.props.role === 'alert') !== undefined)
tree = await type(tree, (el) => el.type === 'input' && el.props.maxLength === 120, '只在工作集')
tree = await type(tree, (el) => el.type === 'textarea' && el.props.maxLength === 6000, '工作集专用指令')
// Switch the editor to 按需 and give it a scenario, so the F17 preview below
// has something to match on in the ACTIVE set.
{
  const modeSelect = anyElement(tree, (el) => el.type === 'select'
    && (el.children || []).some((child) => child && child.props && child.props.value === 'auto'))
  if (modeSelect === undefined) throw new Error('mode select not found')
  modeSelect.props.onChange({ target: { value: 'auto' } })
  tree = await settle()
}
tree = await type(tree, (el) => el.type === 'input' && el.props.maxLength === 200, '编写或修改配置文件时')
tree = await click(tree, '保存')
check('panel: the entry was saved into the active set', hasText(tree, '只在工作集'))
check('panel: injection now carries only the active set',
  injected().includes('只在工作集') && !injected().includes('回答语言'), injected().slice(0, 200))
check('panel: the saved entry kept its 条件必做 mode and scenario',
  injected().includes('出现以下情形时必须执行，不得跳过：编写或修改配置文件时'), injected().slice(0, 240))

// ---- F17: the local preview highlights a matching on-demand entry ----
tree = await click(tree, '本地预演')
check('panel: the preview shows its disclaimer',
  texts(tree).some((line) => line.includes('模型的真实判断')), JSON.stringify(texts(tree).filter((l) => l.includes('预演')).slice(0, 4)))
tree = await type(tree, (el) => el.type === 'input' && String(el.props.placeholder || '').includes('任务描述'), '帮我修改配置文件')
check('panel: a matching on-demand entry is listed as a preview hit',
  hasTextContaining(tree, '字面命中') || texts(tree).some((line) => line.includes('按需指令') && line.includes('命中')),
  JSON.stringify(texts(tree).filter((l) => l.includes('命中') || l.includes('没有「')).slice(0, 4)))

// ---- F14: history list + rollback ----
tree = await click(tree, '查看版本历史')
check('panel: history rows render with revision + counts',
  texts(tree).some((line) => /^rev \d+$/.test(line)) && texts(tree).some((line) => line.includes('条指令')),
  JSON.stringify(texts(tree).filter((l) => l.startsWith('rev')).slice(0, 4)))
const revBefore = texts(tree).filter((line) => /^rev \d+$/.test(line)).map((line) => Number(line.slice(4)))
tree = await click(tree, '回滚到此版本')
check('panel: rollback produced a new revision',
  texts(tree).some((line) => line.includes('已回滚到')),
  JSON.stringify(texts(tree).filter((l) => l.includes('回滚')).slice(0, 3)))
check('panel: rollback did not lose the store',
  texts(tree).some((line) => /^rev \d+$/.test(line)) && revBefore.length > 0,
  JSON.stringify(revBefore))

// ---- F16: source mode ----
tree = await click(tree, '源码模式')
check('panel: source mode renders the raw store text',
  anyElement(tree, (el) => el.type === 'textarea' && typeof el.props.value === 'string' && el.props.value.includes('"$schema"')) !== undefined,
  JSON.stringify(texts(tree).slice(0, 8)))
tree = await settleAfterDebounce()
check('panel: live validation reports a valid document',
  texts(tree).some((line) => line.includes('JSON 语法正确')), JSON.stringify(texts(tree).filter((l) => l.includes('JSON')).slice(0, 3)))

// Break the JSON on purpose: the verdict must follow, and Save must be off.
const sourceField = anyElement(tree, (el) => el.type === 'textarea' && typeof el.props.value === 'string' && el.props.value.includes('"$schema"'))
tree = await retype(tree, (el) => el.type === 'textarea' && typeof el.props.value === 'string', sourceField.props.value + ',,')
check('panel: broken JSON is reported live',
  texts(tree).some((line) => line.includes('JSON 语法错误')), JSON.stringify(texts(tree).filter((l) => l.includes('JSON')).slice(0, 3)))
check('panel: saving is disabled while the source does not parse',
  buttons(tree, '保存源码').length === 1 && buttons(tree, '保存源码')[0].props.disabled === true)

// Fix it back and save: the entry title must reach the store.
const fixed = JSON.parse(sourceField.props.value)
fixed.entries = fixed.entries.map((entry) => (entry.title === '只在工作集' ? { ...entry, title: '源码改过的标题' } : entry))
tree = await retype(tree, (el) => el.type === 'textarea' && typeof el.props.value === 'string', JSON.stringify(fixed, null, 2))
check('panel: the repaired source validates again',
  texts(tree).some((line) => line.includes('JSON 语法正确')), JSON.stringify(texts(tree).filter((l) => l.includes('JSON')).slice(0, 3)))
tree = await click(tree, '保存源码')
check('panel: the source save is reported and applied',
  texts(tree).some((line) => line.includes('已按源码保存')), JSON.stringify(texts(tree).filter((l) => l.includes('源码')).slice(0, 3)))
check('panel: the edited title is in the store now', injected().includes('源码改过的标题'), injected().slice(0, 200))
tree = await click(tree, '退出源码模式')
check('panel: leaving source mode returns to the list', hasText(tree, '源码改过的标题'))

// ---- F18: the backup location field ----
const BACKUP_DIR = join(SCRATCH_HOME, 'cloud')
await mkdir(BACKUP_DIR, { recursive: true })
tree = await type(tree, (el) => el.type === 'input' && String(el.props.placeholder || '').includes('cloud'), BACKUP_DIR)
tree = await click(tree, '应用')
check('panel: the backup location is reported back as applied',
  texts(tree).some((line) => line.includes('备份位置已更新') && line.includes(BACKUP_DIR)),
  JSON.stringify(texts(tree).filter((l) => l.includes('备份')).slice(0, 3)))
check('panel: the field shows the committed path',
  anyElement(tree, (el) => el.type === 'input' && el.props.value === BACKUP_DIR) !== undefined,
  JSON.stringify(texts(tree).filter((l) => l.includes('cloud')).slice(0, 3)))
tree = await click(tree, '导出到备份目录')
check('panel: export-to-dir reports the written path',
  texts(tree).some((line) => line.includes('已写入')), JSON.stringify(texts(tree).filter((l) => l.includes('已写入')).slice(0, 2)))

// ---- F12: the diagnostics card (default collapsed; display-only) ----
tree = await click(tree, '展开诊断')
check('panel: the diagnostics card lists the operational fields',
  hasTextContaining(tree, '自本次插件启动') && hasTextContaining(tree, '修订号（rev）')
  && texts(tree).some((line) => line.includes('memory.json')),
  JSON.stringify(texts(tree).filter((l) => l.includes('rev') || l.includes('存储文件')).slice(0, 4)))
tree = await click(tree, '复制诊断信息')
{
  const dumpArea = anyElement(tree, (el) => el.type === 'textarea'
    && typeof el.props.value === 'string' && el.props.value.includes('dsh-instruction-memory diagnostics'))
  check('panel: copy degrades to a selectable dump when no clipboard exists', dumpArea !== undefined)
  check('panel: the dump carries security/environment and never user text',
    dumpArea !== undefined
    && dumpArea.props.value.includes('hostGuarded: true')
    && dumpArea.props.value.includes('boundHost:')
    && dumpArea.props.value.includes('userAgent:')
    && dumpArea.props.value.includes('源码改过的标题') === false,
    dumpArea === undefined ? 'no dump' : dumpArea.props.value.slice(0, 160))
}
tree = await click(tree, '收起诊断')
check('panel: the diagnostics card collapses again', !hasTextContaining(tree, '自本次插件启动'))

// ---- feedback: button → form → local validation → host refusal → clear ----
{
  const savedEnv = {}
  const feedbackEnvNames = [
    'DSH_INSTRUCTION_MEMORY_FEEDBACK_TO',
    'DSH_INSTRUCTION_MEMORY_FEEDBACK_FROM',
    'DSH_INSTRUCTION_MEMORY_FEEDBACK_SMTP_HOST',
    'DSH_INSTRUCTION_MEMORY_FEEDBACK_SMTP_PORT',
    'DSH_INSTRUCTION_MEMORY_FEEDBACK_SMTP_SECURE',
    'DSH_INSTRUCTION_MEMORY_FEEDBACK_SMTP_USER',
    'DSH_INSTRUCTION_MEMORY_FEEDBACK_SMTP_PASS',
    'DSH_INSTRUCTION_MEMORY_FEEDBACK_CONFIG',
    'DSH_INSTRUCTION_MEMORY_FEEDBACK_COOLDOWN_MS',
    'DSH_INSTRUCTION_MEMORY_FEEDBACK_SECRET',
  ]
  for (const name of feedbackEnvNames) {
    savedEnv[name] = process.env[name]
    delete process.env[name]
  }
  try {
    check('panel: the feedback button is present and the form starts closed',
      buttons(tree, '反馈').length === 1 && !hasTextContaining(tree, '问题类型'),
      JSON.stringify(texts(tree).filter((l) => l.includes('反馈')).slice(0, 4)))
    const order = walk(tree)
    const feedbackIndex = order.findIndex((el) => el.props !== undefined && el.props.className === 'im-feedback')
    const titleIndex = order.findIndex((el) => el.type === 'h3')
    check('panel: feedback is the first block of the settings card, above the title',
      feedbackIndex !== -1 && titleIndex !== -1 && feedbackIndex < titleIndex,
      'feedback=' + feedbackIndex + ' title=' + titleIndex)
    tree = await click(tree, '反馈')
    check('panel: opening feedback renders the form fields',
      anyElement(tree, (el) => el.type === 'select') !== undefined
      && anyElement(tree, (el) => el.type === 'input' && el.props.placeholder === '一句话概括问题或建议') !== undefined
      && anyElement(tree, (el) => el.type === 'textarea' && String(el.props.placeholder).includes('复现步骤')) !== undefined
      && anyElement(tree, (el) => el.type === 'input' && String(el.props.placeholder).includes('便于回复')),
      JSON.stringify(texts(tree).filter((l) => l.includes('联系方式')).slice(0, 3)))
    check('panel: the form states what is attached automatically and what is not',
      hasTextContaining(tree, '不包含你的指令内容'))
    tree = await click(tree, '发送反馈')
    check('panel: submitting an empty form reports the missing title locally',
      hasTextContaining(tree, '请填写标题'), JSON.stringify(texts(tree).filter((l) => l.includes('标题')).slice(0, 3)))

    tree = await type(tree, (el) => el.type === 'input' && el.props.placeholder === '一句话概括问题或建议', '反馈按钮没反应')
    tree = await type(tree, (el) => el.type === 'textarea' && String(el.props.placeholder).includes('复现步骤'), '点了发送以后没有任何提示。')
    tree = await click(tree, '发送反馈')
    check('panel: an unconfigured host surfaces the configuration hint, not a generic failure',
      hasTextContaining(tree, '尚未配置反馈收件邮箱')
      && hasTextContaining(tree, 'DSH_INSTRUCTION_MEMORY_FEEDBACK_TO'),
      JSON.stringify(texts(tree).filter((l) => l.includes('反馈') || l.includes('配置')).slice(0, 5)))
    check('panel: a failed send keeps the draft so it can be retried',
      anyElement(tree, (el) => el.type === 'input' && el.props.value === '反馈按钮没反应') !== undefined)

    tree = await click(tree, '清空')
    check('panel: clear empties the draft and the message',
      anyElement(tree, (el) => el.type === 'input' && el.props.value === '反馈按钮没反应') === undefined
      && !hasTextContaining(tree, '尚未配置反馈收件邮箱'))
    tree = await click(tree, '收起反馈')
    check('panel: collapsing feedback removes the form from the card',
      !hasTextContaining(tree, '问题类型') && buttons(tree, '反馈').length === 1)
  } finally {
    for (const name of feedbackEnvNames) {
      if (savedEnv[name] === undefined) delete process.env[name]
      else process.env[name] = savedEnv[name]
    }
  }
}

// ---- F12: the non-loopback security warning ----
// A second host instance whose web server reports a non-loopback bind; its
// route replaces the handler for one reload, then the panel goes back.
//
// Two halves now, because the route fails closed: WITH the host's authentication
// fence the panel loads and warns about the published bind; WITHOUT one the
// request is refused outright and the panel has to say why instead of pretending
// the store is empty.
{
  const mountWarn = async (options = {}) => {
    const mod = await import(new URL('./lib/index.js', import.meta.url).href
      + '?diag-warn-' + (options.gate === true ? 'gate' : 'nogate') + '-' + Date.now()
      + Math.random().toString(36).slice(2))
    let registered = null
    const ctx = {
      systemPrompt: { section: () => () => {} },
      inject: (deps, callback) => {
        const names = Array.isArray(deps) ? deps : Object.keys(deps)
        if (names.includes('connection')) {
          if (options.gate === true) {
            callback({
              connection: { requestRejection: () => null },
              effect: (fn) => { fn(); return () => {} },
            })
          }
          return null
        }
        if (names.includes('webServer')) {
          callback({
            webServer: { host: '0.0.0.0', register: (route) => { registered = route.handler; return () => {} } },
            effect: (fn) => { fn(); return () => {} },
          })
        }
        return null
      },
      get: () => undefined,
      effect: (fn) => { fn(); return () => {} },
    }
    mod.apply(ctx)
    return registered
  }

  const realHandler = handler
  handler = await mountWarn({ gate: true })
  tree = await click(tree, '重新载入')
  check('panel: a non-loopback bind shows the security warning at the top',
    hasTextContaining(tree, '非回环地址') && hasTextContaining(tree, '0.0.0.0'),
    JSON.stringify(texts(tree).filter((l) => l.includes('回环')).slice(0, 2)))

  handler = await mountWarn({})
  tree = await click(tree, '重新载入')
  check('panel: without an authentication fence the route is refused and the panel says why',
    hasTextContaining(tree, 'connection') && hasTextContaining(tree, '503'),
    JSON.stringify(texts(tree).filter((l) => l.includes('503')).slice(0, 2)))

  handler = realHandler
  tree = await click(tree, '重新载入')
  check('panel: back on a loopback bind the warning is gone', !hasTextContaining(tree, '非回环地址'))
}

// ---- F7: pause injection (menu → countdown bar → resume; 50ms expiry smoke) ----
check('panel: pre-pause the section is injected', injected().length > 0, injected().slice(0, 80))
tree = await click(tree, '暂停注入…')
check('panel: the pause menu offers the three durations and the hint',
  buttons(tree, '30 分钟').length === 1 && buttons(tree, '1 小时').length === 1
  && buttons(tree, '到今天结束').length === 1 && hasTextContaining(tree, '暂停期间不注入'),
  JSON.stringify(texts(tree).filter((l) => l.includes('分钟') || l.includes('小时') || l.includes('今天')).slice(0, 4)))
tree = await click(tree, '30 分钟')
check('panel: pausing shows the countdown bar with resume',
  hasTextContaining(tree, '注入已暂停') && hasTextContaining(tree, '剩余') && buttons(tree, '立即恢复').length === 1,
  JSON.stringify(texts(tree).filter((l) => l.includes('暂停')).slice(0, 3)))
check('ISOLATION while muted: nothing reaches the prompt', injected() === '', injected().slice(0, 80))
tree = await click(tree, '立即恢复')
check('panel: resume clears the bar and the section returns',
  buttons(tree, '立即恢复').length === 0 && !hasTextContaining(tree, '注入已暂停') && injected().length > 0,
  injected().slice(0, 80))

// The host-side expiry timer: a 50ms pause ends on its own — no user action,
// and (pinned via the file bytes) no write. The one real-timer smoke allowed
// by the spec; everything else pins the clock through parameters.
{
  const pauseUntil = Date.now() + 50
  const resp = await globalThis.fetch('http://instruction-memory.local', {
    body: JSON.stringify({ method: 'set-options', args: { disabledUntil: pauseUntil } }),
  })
  await resp.json()
  // The pause itself is a real write (it records the instant); expiry must add
  // NOT ONE byte on top of that — the stale instant is simply ignored.
  const afterPause = readFileSync(STORE_FILE, 'utf8')
  // Whether the 50ms mute is still live at THIS line is a race against the
  // scheduler (a loaded CI runner can lapse it before we look), so the
  // deterministic evidence that the pause landed is the recorded instant in
  // the file — the expiry itself is what this smoke asserts, after a wait
  // generous enough for a loaded runner.
  check('F7: the 50ms pause landed (the instant is recorded in the store file)',
    JSON.parse(afterPause).disabledUntil > 0, JSON.parse(afterPause).disabledUntil)
  await new Promise((resolve) => setTimeout(resolve, 1000))
  check('F7: a 50ms pause expires by itself (section re-registered, no user action)',
    injected().length > 0, injected().slice(0, 80))
  check('F7: the expiry wrote nothing (file bytes unchanged, stale instant left in place)',
    readFileSync(STORE_FILE, 'utf8') === afterPause
    && JSON.parse(afterPause).disabledUntil > 0)
  tree = await settle()
  check('panel: after expiry the bar is gone and the pause control is back',
    !hasTextContaining(tree, '注入已暂停') && buttons(tree, '立即恢复').length === 0
    && buttons(tree, '暂停注入…').length === 1,
    JSON.stringify({ resume: buttons(tree, '立即恢复').length, menu: buttons(tree, '暂停注入…').length }))
}

// ---- master switch + budget still work through the UI ----
tree = await click(tree, '重新载入')
check('panel: reload keeps the panel alive', hasText(tree, '指令记忆') || hasTextContaining(tree, '指令记忆'))

// ---- a host that publishes `slots` late still gets the panel ----
// 1.4.5 resolved the service exactly once during activation and, on a miss,
// logged one console.error and gave up for good: the plugin looked installed
// while its settings page never appeared. The retry window is ~1s, so this
// case publishes the service after two failed lookups.
{
  let lateRender = null
  let lookups = 0
  const lateSlots = {
    inject: (key, callback) => { callback(); return () => {} },
    register: (options, render) => { lateRender = render; return () => {} },
  }
  const lateCtx = {
    get: (name) => {
      if (name !== 'slots') return undefined
      lookups += 1
      return lookups <= 2 ? undefined : lateSlots
    },
    effect: (fn) => { fn(); return () => {} },
  }
  const lateInstance = globalThis.__spec.factory((id) => {
    if (id === 'react') return shim
    throw new Error('unexpected require: ' + id)
  })
  lateInstance.apply(lateCtx)
  check('late slots: nothing is registered before the service exists',
    lateRender === null, String(lateRender))
  await new Promise((resolve) => setTimeout(resolve, 600))
  check('late slots: the panel mounts once the service appears',
    typeof lateRender === 'function', String(lateRender))
}
// ---- a host that NEVER publishes `slots`: the failure is VISIBLE, and names the version ----
// R8: one console.error used to be the whole story — the plugin looked
// installed while the settings page never appeared. The banner is deliberately
// plain DOM, so this block hands the client a real (minimal) DOM instead of the
// shim above, which is enough for the React tree but not for appended nodes.
{
  const savedDocument = globalThis.document
  const created = []
  const makeElement = (tag) => {
    const el = {
      tagName: String(tag).toUpperCase(),
      children: [],
      style: {},
      attrs: {},
      id: '',
      type: '',
      parentNode: null,
      _text: '',
      setAttribute(name, value) {
        el.attrs[name] = String(value)
        if (name === 'id') el.id = String(value)
      },
      appendChild(child) {
        child.parentNode = el
        el.children.push(child)
        return child
      },
      removeChild(child) {
        const index = el.children.indexOf(child)
        if (index >= 0) el.children.splice(index, 1)
        child.parentNode = null
      },
      remove() {
        if (el.parentNode !== null) el.parentNode.removeChild(el)
      },
      addEventListener() {},
      get isConnected() { return el.parentNode !== null },
      set textContent(value) { el._text = String(value) },
      get textContent() {
        const own = el._text
        const kids = el.children.map((child) => child.textContent).join(' ')
        return kids === '' ? own : own + ' ' + kids
      },
    }
    return el
  }
  const body = makeElement('body')
  globalThis.document = {
    baseURI: 'http://instruction-memory.local/',
    body,
    head: makeElement('head'),
    createElement: (tag) => { const el = makeElement(tag); created.push(el); return el },
    getElementById: (id) => created.find((el) => el.id === id) || null,
  }
  try {
    const noSlotsCtx = {
      get: () => undefined,
      effect: (fn) => { fn(); return () => {} },
    }
    const noSlotsInstance = globalThis.__spec.factory((id) => {
      if (id === 'react') return shim
      throw new Error('unexpected require: ' + id)
    })
    noSlotsInstance.apply(noSlotsCtx)
    check('no slots: nothing is shown while the retry window is still open',
      body.children.length === 0, String(body.children.length))
    await new Promise((resolve) => setTimeout(resolve, 1400))
    const banner = body.children.find((el) => el.id === 'dsh-instruction-memory-mount-failure')
    check('no slots: the failure reaches the page as a dismissible banner', banner !== undefined)
    await new Promise((resolve) => setTimeout(resolve, 300))
    check('no slots: the banner names the running plugin version',
      banner !== undefined && banner.textContent.includes('插件版本 ' + PLUGIN_VERSION),
      banner === undefined ? 'no banner' : banner.textContent.slice(0, 240))
  } finally {
    globalThis.document = savedDocument
  }
}

/* ---------------- 1.6.2: import asks before it merges ---------------- */

// Import used to merge a file with no confirmation at all, while the
// whole-store restore always asked. On a fence-less desktop profile that turns
// a file someone handed the user into instructions injected into every later
// turn, with no user in the loop. Both branches are cheap to exercise here: the
// ask must happen (and cancelling writes nothing), and a shell with no dialog
// must refuse instead of merging.
//
// Runs BEFORE the stream-failure block below on purpose: that block trips six
// consecutive EventSource errors, after which the panel arms a reconnect timer
// and `settle()` can never observe three quiet passes — the suite would spin.
{
  // `rawRoute` returns the raw response text in `.body`; the route half of this
  // suite parses it, so these helpers must too.
  const routeJson = async (request) => JSON.parse((await rawRoute(JSON.stringify(request))).body)
  const exported = await routeJson({ method: 'export-data' })
  // The probe file is the plugin's own export PLUS one entry that is not in the
  // store yet: importing a verbatim export de-duplicates to "nothing new" and
  // never bumps rev, which would make "the merge happened" unobservable.
  const payload = exported.export !== undefined && exported.export !== null ? exported.export : {}
  const withProbe = JSON.parse(JSON.stringify(payload))
  if (withProbe.data === undefined || withProbe.data === null) withProbe.data = {}
  if (!Array.isArray(withProbe.data.entries)) withProbe.data.entries = []
  withProbe.data.entries.push({
    id: '',
    title: 'IMPORT-CONFIRM-PROBE',
    content: 'probe body',
    mode: 'always',
    when: '',
    priority: 1,
    enabled: true,
    updatedAt: 0,
  })
  const payloadText = JSON.stringify(withProbe)
  const makeFile = () => ({ size: payloadText.length, text: async () => payloadText })
  const importInput = (node) => anyElement(node, (element) => element.props !== undefined && element.props.type === 'file')
  const revNow = async () => (await routeJson({ method: 'state' })).snapshot.data.rev
  const revBefore = await revNow()

  let asked = 0
  globalThis.window.confirm = () => { asked += 1; return false }
  let tree = await settle()
  const input = importInput(tree)
  check('import: the panel exposes a file input for merging', input !== undefined)
  if (input !== undefined) {
    input.props.onChange({ target: { files: [makeFile()], value: '' } })
    await new Promise((resolve) => setTimeout(resolve, 150))
    tree = await settle()
  }
  check('import: the merge asks for confirmation first', asked === 1, 'confirm called ' + asked + ' time(s)')
  check('import: cancelling the confirmation writes nothing', await revNow() === revBefore)

  // No dialog at all: askConfirm returns CONFIRM_UNAVAILABLE. Since 1.6.4 that
  // no longer means "refused and forgotten" — the question moves into the panel
  // (the DSH Go WebView cannot show window.confirm but must still be able to
  // import). What must NOT happen is a silent merge.
  const savedConfirm = globalThis.window.confirm
  delete globalThis.window.confirm
  tree = await settle()
  const inputWithoutDialog = importInput(tree)
  check('import: the file input is still rendered without a dialog', inputWithoutDialog !== undefined)
  if (inputWithoutDialog !== undefined) {
    inputWithoutDialog.props.onChange({ target: { files: [makeFile()], value: '' } })
    await new Promise((resolve) => setTimeout(resolve, 150))
    tree = await settle()
  }
  check('import: with no dialog the merge is not performed silently', await revNow() === revBefore)
  // The in-panel confirmation: the action is parked, visible, and needs a tap.
  check('import: the question is parked in the panel instead of dropped',
    buttons(tree, '确认').length === 1,
    JSON.stringify(texts(tree).filter((line) => line.includes('导入')).slice(0, 2)))
  check('import: the parked question carries the import wording',
    texts(tree).join(' ').includes('触发词'),
    texts(tree).join(' ').slice(0, 200))
  // Answering it runs the action through the same path (confirm:true reaches
  // the host), which is what a phone user could never reach before.
  tree = await click(tree, '确认')
  const afterConfirm = await routeJson({ method: 'state' })
  check('import: confirming in the panel performs the merge',
    afterConfirm.snapshot.data.rev !== revBefore,
    'rev=' + afterConfirm.snapshot.data.rev + ' before=' + revBefore
      + ' entries=' + afterConfirm.snapshot.data.entries.length
      + ' panel=' + texts(tree).filter((line) => line.includes('导入') || line.includes('失败') || line.includes('确认')).slice(0, 3).join(' | '))
  globalThis.window.confirm = savedConfirm
}

/* ---------------- 1.6.5: the delete button really deletes ---------------- */

// 1.6.4 shipped `if (confirmThen(msg, () => { …send… })) return` with nothing
// after the guard. `confirmThen` returns false when a REAL dialog said yes and
// does not call the closure, so on desktop and in the browser the button became
// a silent no-op — and 140 other assertions stayed green because not one of them
// clicked delete. These two cases are that guard: with a dialog (one delete) and
// without (parked question, one delete even when the button is hit twice).
{
  const routeJson = async (request) => JSON.parse((await rawRoute(JSON.stringify(request))).body)
  const entriesNow = async () => (await routeJson({ method: 'state' })).snapshot.data.entries
  const savedConfirm = globalThis.window.confirm

  // A working dialog: the action must run from inside confirmThen, not from a
  // closure the guard is supposed to call (1.6.4's silent no-op).
  globalThis.window.confirm = () => true
  const before = await entriesNow()
  check('delete: the store has an entry to remove', before.length > 0, String(before.length))
  let tree = await settle()
  // "删除" alone is ambiguous here (set delete, snapshot delete, batch delete):
  // the row button carries an aria-label naming its target. Match the label
  // PREFIX, not a title — earlier cases switch the active set, so the rows on
  // screen are the "工作" set's, not the first fixture's.
  const rowDelete = (node) => anyElement(node, (el) => el.type === 'button'
    && typeof el.props['aria-label'] === 'string'
    && el.props['aria-label'].startsWith('删除指令'))
  const rowDeletes = rowDelete(tree) === undefined ? [] : [rowDelete(tree)]
  check('delete: a row exposes the delete button', rowDeletes.length > 0, String(rowDeletes.length))
  if (rowDeletes.length > 0) {
    rowDeletes[0].props.onClick({ target: {}, preventDefault() {} })
    await new Promise((resolve) => setTimeout(resolve, 150))
    tree = await settle()
  }
  const afterConfirmed = await entriesNow()
  check('delete: a confirmed delete removes exactly one entry',
    afterConfirmed.length === before.length - 1,
    'before=' + before.length + ' after=' + afterConfirmed.length)

  // B) no dialog: the question parks, and ONE activation runs the action once —
  // even when the button is activated twice in the same tick.
  delete globalThis.window.confirm
  tree = await settle()
  const beforeNoDialog = await entriesNow()
  const noDialogDeletes = rowDelete(tree) === undefined ? [] : [rowDelete(tree)]
  if (noDialogDeletes.length > 0) {
    noDialogDeletes[0].props.onClick({ target: {}, preventDefault() {} })
    await new Promise((resolve) => setTimeout(resolve, 150))
    tree = await settle()
  }
  const parked = buttons(tree, '确认')
  check('delete: with no dialog the question is parked in the panel',
    parked.length === 1, String(parked.length))
  if (parked.length === 1) {
    const target = parked[0]
    target.props.onClick({ target: {}, preventDefault() {} })
    target.props.onClick({ target: {}, preventDefault() {} })
    await new Promise((resolve) => setTimeout(resolve, 200))
    tree = await settle()
  }
  const afterInPanel = await entriesNow()
  check('delete: a double activation still removes exactly one entry',
    afterInPanel.length === beforeNoDialog.length - 1,
    'before=' + beforeNoDialog.length + ' after=' + afterInPanel.length)

  // C) TWO questions parked in a row must QUEUE, not overwrite (1.6.7 A4), and
  // the second one must still be confirmable. The firing guard is per-question
  // id for exactly this reason: a boolean stayed `true` after the first
  // confirmation and left the next bar disabled forever.
  // Top the list up first: the cases above have been deleting from it, and the
  // queue needs two live rows to park two questions against. Created THROUGH
  // the panel (not the route) so they land in the set the list is showing.
  for (let index = 0; index < 2; index += 1) {
    tree = await click(tree, '＋ 新增指令')
    tree = await type(tree, (el) => el.type === 'input' && el.props.maxLength === 120, 'QUEUE-' + index)
    tree = await type(tree, (el) => el.type === 'textarea' && el.props.maxLength === 6000, 'queue probe ' + index)
    tree = await click(tree, '保存')
    await new Promise((resolve) => setTimeout(resolve, 250))
    tree = await settle()
  }
  const queuedBefore = await entriesNow()
  const deleteButtons = (node) => walk(node).filter((el) => el.type === 'button'
    && typeof el.props['aria-label'] === 'string'
    && el.props['aria-label'].startsWith('删除指令'))
  const pair = deleteButtons(tree)
  check('queue: at least two rows expose delete buttons', pair.length >= 2, String(pair.length))
  if (pair.length >= 2) {
    pair[0].props.onClick({ target: {}, preventDefault() {} })
    await new Promise((resolve) => setTimeout(resolve, 150))
    tree = await settle()
    const afterFirstPark = deleteButtons(tree)
    if (afterFirstPark.length >= 2) {
      afterFirstPark[1].props.onClick({ target: {}, preventDefault() {} })
    }
    await new Promise((resolve) => setTimeout(resolve, 150))
    tree = await settle()
    const oneBar = buttons(tree, '确认')
    check('queue: two parked questions still render exactly one bar', oneBar.length === 1, String(oneBar.length))
    if (oneBar.length === 1) {
      oneBar[0].props.onClick({ target: {}, preventDefault() {} })
      await new Promise((resolve) => setTimeout(resolve, 400))
      tree = await settle()
    }
    const afterFirstYes = await entriesNow()
    check('queue: the first confirmation runs exactly one delete',
      afterFirstYes.length === queuedBefore.length - 1,
      'before=' + queuedBefore.length + ' after=' + afterFirstYes.length)
    const secondBar = buttons(tree, '确认')
    check('queue: the second question survives the first confirmation', secondBar.length === 1,
      String(secondBar.length))
    if (secondBar.length === 1) {
      secondBar[0].props.onClick({ target: {}, preventDefault() {} })
      await new Promise((resolve) => setTimeout(resolve, 400))
      tree = await settle()
    }
    const afterSecondYes = await entriesNow()
    check('queue: the second confirmation runs the second delete (a boolean guard would lock it out)',
      afterSecondYes.length === queuedBefore.length - 2,
      'before=' + queuedBefore.length + ' after=' + afterSecondYes.length)
  }

  // D) The queue must be BOUNDED (1.6.9). 1.6.7 made it a queue so a second
  // question could not overwrite the first; it left it unbounded, so on a
  // surface with no trusted dialog every click appended another question while
  // the bar showed only the head. Past the ceiling the question is REFUSED with
  // a visible message — never silently dropped, which is the no-op this whole
  // guard exists to prevent.
  {
    // Start from an empty queue so the count is unambiguous.
    const drain = buttons(tree, '取消')
    for (const bar of drain) { bar.props.onClick({ target: {}, preventDefault() {} }) }
    await new Promise((resolve) => setTimeout(resolve, 200))
    tree = await settle()

    for (let index = 0; index < 5; index += 1) {
      tree = await click(tree, '＋ 新增指令')
      tree = await type(tree, (el) => el.type === 'input' && el.props.maxLength === 120, 'CAP-' + index)
      tree = await type(tree, (el) => el.type === 'textarea' && el.props.maxLength === 6000, 'cap probe ' + index)
      tree = await click(tree, '保存')
      await new Promise((resolve) => setTimeout(resolve, 200))
      tree = await settle()
    }
    const beforeCap = await entriesNow()
    const rows = deleteButtons(tree)
    check('queue cap: five rows are available to park questions against', rows.length >= 5, String(rows.length))
    if (rows.length >= 5) {
      // Park the first four (each click re-reads the tree, because parking a
      // bar re-renders the list).
      for (let index = 0; index < 4; index += 1) {
        const current = deleteButtons(tree)
        if (current.length === 0) break
        current[0].props.onClick({ target: {}, preventDefault() {} })
        await new Promise((resolve) => setTimeout(resolve, 120))
        tree = await settle()
      }
      const barNow = buttons(tree, '确认')
      check('queue cap: four parked questions still render one bar', barNow.length === 1, String(barNow.length))

      // The fifth click must be refused, and say so.
      const fifth = deleteButtons(tree)
      if (fifth.length > 0) {
        fifth[0].props.onClick({ target: {}, preventDefault() {} })
        await new Promise((resolve) => setTimeout(resolve, 200))
        tree = await settle()
      }
      const fullNotice = texts(tree).some((line) => line.includes('请先处理上一条'))
      check('queue cap: the fifth question is refused with a visible message', fullNotice,
        texts(tree).slice(0, 6).join(' | '))
      // Nothing was executed and nothing was lost: the store is untouched.
      const afterCap = await entriesNow()
      check('queue cap: refusing a question executes no action',
        afterCap.length === beforeCap.length,
        'before=' + beforeCap.length + ' after=' + afterCap.length)
    }
  }

  globalThis.window.confirm = savedConfirm
}

/* Android / Doze: a stream that never recovers must say so instead of showing
 * stale data as if it were live. Six consecutive failures ≈ 30 s. */
{
  await settle()
  const es = FakeEventSource.instances[FakeEventSource.instances.length - 1]
  check('live-updates: the panel subscribes to the lite stream',
    es !== undefined && es.url.includes('lite=1'), es === undefined ? 'none' : es.url)
  if (es !== undefined && typeof es.onerror === 'function') {
    for (let i = 0; i < 6; i += 1) es.onerror()
    const tree = await settle()
    check('live-updates: six consecutive stream errors surface the reload hint',
      texts(tree).join(' ').includes('实时更新已断开'),
      texts(tree).join(' ').slice(0, 160))
  } else {
    check('live-updates: the stream exposes an onerror handler', false, 'no onerror')
  }
}

// The scratch home goes before the exit code is captured: it is the one await
// (yield point) between here and process.exit, and a stray rejection during it
// must not be able to mask a crash-hook exitCode.
await rm(SCRATCH_HOME, { recursive: true, force: true }).catch(() => {})
// A late stray rejection could land after ALL PASS; the crash-hook exitCode
// must survive the final process.exit (which would otherwise force 0).
const exitCode = failures === 0 ? (process.exitCode || 0) : 1
console.log(failures === 0 ? '\nALL PASS' : '\n' + failures + ' FAILED')
process.exit(exitCode)
