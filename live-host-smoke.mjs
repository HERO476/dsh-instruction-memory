/**
 * live-host-smoke.mjs — dual-host smoke test against RUNNING DSH hosts.
 *
 * Deliberately NOT part of `npm test`: it needs a live web host and/or a live
 * desktop host, and CI has neither. Run it by hand after a DSH upgrade, before
 * a release, or whenever a "does it still work on both shells?" question comes
 * up. It measures the four numbers that actually moved in the 2026-10-22 audit
 * and refuses to guess about anything else:
 *
 *   1. `state` latency      p50 / p95 over N round trips (node http, direct —
 *                           NOT through http_proxy, which `curl` would use and
 *                           which silently adds ~5 ms to every reading)
 *   2. SSE first event      time to the first `data:` frame on the live channel
 *   3. injection            registered / chars / activeCount / pulls
 *   4. cross-host identity  both snapshots must be byte-identical except for
 *                           the runtime counter `injection.pulls`
 *
 * Usage:
 *   node live-host-smoke.mjs                    # both, ports 8080 / 19387
 *   node live-host-smoke.mjs --web 8080         # only the web host
 *   node live-host-smoke.mjs --desktop 19387    # only the desktop host
 *   node live-host-smoke.mjs --both             # both defaults, explicitly
 *   node live-host-smoke.mjs --base http://127.0.0.1:11685
 *                                               # one host serving both shells
 *                                               # (parity is skipped, and said)
 *   node live-host-smoke.mjs --rounds 30        # latency sample count
 *   node live-host-smoke.mjs --json             # machine-readable output
 *   node live-host-smoke.mjs --require-pulls    # exit 1 if pulls === 0
 *   node live-host-smoke.mjs --token <t>        # exchange the launch token for
 *                                               # a session cookie (needed on
 *                                               # every host with an auth fence)
 *   node live-host-smoke.mjs --diagnose --base http://127.0.0.1:11685
 *                                               # one request per host, then
 *                                               # classify the answer (404 /
 *                                               401 / 403 / 503 / 200) instead
 *                                               # of measuring. Works for the
 *                                               # web shell and for a desktop
 *                                               # app that serves localhost.
 *
 * Exit code: 0 all green, 1 a check failed, 2 no host reachable.
 */
import http from 'node:http'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const API = '/instruction-memory/api'
/** port -> session cookie, when that host requires one (see --token below). */
const COOKIES = new Map()
const args = process.argv.slice(2)
const flag = (name) => args.includes('--' + name)
const opt = (name, fallback) => {
  const at = args.indexOf('--' + name)
  return at === -1 ? fallback : Number(args[at + 1])
}
/** Same shape for values that must stay strings (the launch token). */
const strOpt = (name) => {
  const at = args.indexOf('--' + name)
  return at === -1 || args[at + 1] === undefined ? null : args[at + 1]
}

const TOKEN = strOpt('token')
const ROUNDS = opt('rounds', 20)
const AS_JSON = flag('json')
const REQUIRE_PULLS = flag('require-pulls')
const DIAGNOSE = flag('diagnose')
const WANTS_WEB = args.includes('--web')
const WANTS_DESKTOP = args.includes('--desktop')
const BASE = strOpt('base')
/**
 * `--web` / `--desktop` each select ONE side (optionally with its port). Giving
 * both used to cancel both out — `PORTS` stayed empty, no request was sent, and
 * the script still printed `ALL CHECKS PASSED`. A conflict is an error now, and
 * `--both` is the honest way to say "the two default ports".
 *
 * `--base <origin>` is the single-host topology that actually ships: the desktop
 * app serves its own GUI (and this route) over `http://127.0.0.1:<port>`, so
 * "both shells" is one process, not two. Parity is meaningless there and the
 * script says so instead of implying it compared something.
 */
const BOTH = flag('both')
if (WANTS_WEB && WANTS_DESKTOP && !BOTH) {
  console.error('--web and --desktop each select a single host; give one, or --both for the two defaults.')
  process.exit(2)
}
const PORTS = []
if (BASE !== null) {
  let basePort = 0
  try {
    basePort = Number(new URL(BASE).port)
  } catch {
    basePort = 0
  }
  if (!Number.isFinite(basePort) || basePort <= 0) {
    console.error('--base needs a full origin with an explicit port, e.g. --base http://127.0.0.1:11685')
    process.exit(2)
  }
  PORTS.push({ name: 'host', port: basePort })
} else if (!BOTH && (WANTS_WEB || WANTS_DESKTOP)) {
  if (WANTS_WEB) PORTS.push({ name: 'web', port: opt('web', 8080) })
  else PORTS.push({ name: 'desktop', port: opt('desktop', 19387) })
} else {
  PORTS.push({ name: 'web', port: opt('web', 8080) })
  PORTS.push({ name: 'desktop', port: opt('desktop', 19387) })
}
/**
 * Never let an empty target list reach the reporting stage: that is exactly how
 * this script used to print a green line for a run that probed nothing.
 */
if (PORTS.length === 0) {
  console.log('NO HOST PROBED — no --base / --web / --desktop resolved to a port')
  process.exit(2)
}

// Threshold for "the route is unusably slow". The audit measured sub-millisecond
// p50 on both shells; 50 ms leaves two orders of magnitude of headroom so this
// does not fire on a loaded machine, but still catches a real regression.
const SLOW_P50_MS = 50

const CLIENT_BYTES = (() => {
  try {
    return readFileSync(fileURLToPath(new URL('./lib/client.js', import.meta.url)))
  } catch {
    return null
  }
})()?.length ?? null

function post (port, payload, timeoutMs = 8000) {
  return new Promise((resolve) => {
    const body = JSON.stringify(payload)
    const t0 = process.hrtime.bigint()
    const req = http.request({
      host: '127.0.0.1',
      port,
      path: API,
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(body),
        origin: 'http://127.0.0.1:' + port,
        ...(COOKIES.has(port) ? { cookie: COOKIES.get(port) } : {}),
      },
    }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        const ms = Number(process.hrtime.bigint() - t0) / 1e6
        const raw = Buffer.concat(chunks)
        let json = null
        try { json = JSON.parse(raw.toString('utf8')) } catch { /* non-JSON is a finding, not a crash */ }
        resolve({ status: res.statusCode, ms, bytes: raw.length, json })
      })
    })
    req.on('error', (err) => resolve({ status: 0, ms: 0, error: err.message }))
    req.setTimeout(timeoutMs, () => { req.destroy(new Error('timeout after ' + timeoutMs + 'ms')) })
    req.end(body)
  })
}

function sseFirstEvent (port, timeoutMs = 5000) {
  return new Promise((resolve) => {
    const t0 = process.hrtime.bigint()
    const req = http.request({
      host: '127.0.0.1',
      port,
      path: API,
      method: 'GET',
      headers: {
        accept: 'text/event-stream',
        origin: 'http://127.0.0.1:' + port,
        ...(COOKIES.has(port) ? { cookie: COOKIES.get(port) } : {}),
      },
    }, (res) => {
      let buf = ''
      let first = null
      res.on('data', (c) => {
        buf += c.toString('utf8')
        if (first === null && buf.includes('\n\n')) {
          first = Number(process.hrtime.bigint() - t0) / 1e6
          req.destroy()
          resolve({ status: res.statusCode, firstEventMs: first, head: buf.slice(0, 60).replace(/\n/g, '\\n') })
        }
      })
      res.on('end', () => resolve({ status: res.statusCode, firstEventMs: null, head: buf.slice(0, 60) }))
    })
    req.on('error', (err) => resolve({ status: 0, error: err.message }))
    req.setTimeout(timeoutMs, () => { req.destroy(new Error('timeout')) })
    req.end()
  })
}

const quantile = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1)))]

async function probe (host) {
  const first = await post(host.port, { method: 'state' })
  if (first.status !== 200) {
    return { ...host, reachable: false, status: first.status, error: first.error || ('HTTP ' + first.status) }
  }
  const samples = []
  let last = first
  for (let i = 0; i < ROUNDS; i += 1) {
    const r = await post(host.port, { method: 'state' })
    if (r.status !== 200) return { ...host, reachable: false, error: 'HTTP ' + r.status + ' on round ' + (i + 1) }
    samples.push(r.ms)
    last = r
  }
  samples.sort((a, b) => a - b)
  const sse = await sseFirstEvent(host.port)
  const snap = last.json?.snapshot ?? {}
  return {
    ...host,
    reachable: true,
    bytes: last.bytes,
    latency: {
      n: samples.length,
      p50: Number(quantile(samples, 0.5).toFixed(2)),
      p95: Number(quantile(samples, 0.95).toFixed(2)),
      max: Number(samples[samples.length - 1].toFixed(2)),
    },
    sse,
    injection: {
      registered: snap.injection?.registered === true,
      chars: snap.injection?.chars ?? null,
      activeCount: snap.injection?.activeCount ?? null,
      pulls: snap.injection?.pulls ?? null,
      error: snap.injection?.error ?? null,
    },
    snapshot: snap,
  }
}

// Everything except the runtime counter must match byte-for-byte. `pulls` is a
// per-process counter of real agent turns, so it legitimately differs between
// two processes reading the same store.
function diffSnapshots (a, b) {
  const out = []
  const walk = (x, y, path) => {
    if (x === y) return
    const tx = x === null ? 'null' : Array.isArray(x) ? 'array' : typeof x
    const ty = y === null ? 'null' : Array.isArray(y) ? 'array' : typeof y
    if (tx !== ty) { out.push(path + ' (' + tx + ' vs ' + ty + ')'); return }
    if (tx === 'object' || tx === 'array') {
      for (const k of new Set([...Object.keys(x ?? {}), ...Object.keys(y ?? {})])) {
        walk(x?.[k], y?.[k], path === '' ? k : path + '.' + k)
      }
      return
    }
    out.push(path + ' (' + JSON.stringify(x) + ' vs ' + JSON.stringify(y) + ')')
  }
  walk(a, b, '')
  return out
}

/**
 * Exchange a launch token for that host's session cookie.
 *
 * Since 1.4.8 the route sits behind the harness `connection` fence, so an
 * unauthenticated probe gets 401 on a healthy host and this tool used to
 * report "unreachable" instead of a number. `GET /?token=…` is what the GUI
 * itself does; the Set-Cookie it returns is kept per port.
 */
function bootstrap (port, token) {
  return new Promise((resolve) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      path: '/?token=' + encodeURIComponent(token),
      method: 'GET',
      headers: { origin: 'http://127.0.0.1:' + port },
    }, (res) => {
      const raw = res.headers['set-cookie']
      res.resume()
      const first = Array.isArray(raw) ? raw[0] : raw
      if (typeof first === 'string') COOKIES.set(port, first.split(';')[0])
      resolve()
    })
    req.on('error', () => resolve())
    req.end()
  })
}

if (TOKEN !== null) for (const host of PORTS) await bootstrap(host.port, TOKEN)

/* ---------------- --diagnose: classify instead of measure ---------------- */

/**
 * A status code alone does not say who refused. On DSH >= 0.3.0-rc.1 the same
 * 503 can come from the host's "no connection service" default or from the
 * connection gate, and a 404 means this plugin's route was never registered.
 * This mode prints the decisive pair — status + content type — plus the owner,
 * so "设置页打不开" stops being a guessing game. It never reports a number as
 * if the route were healthy when it was not.
 */
function rawProbe (port, payload, timeoutMs = 8000) {
  return new Promise((resolve) => {
    const body = JSON.stringify(payload)
    const req = http.request({
      host: '127.0.0.1',
      port,
      path: API,
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(body),
        origin: 'http://127.0.0.1:' + port,
        ...(COOKIES.has(port) ? { cookie: COOKIES.get(port) } : {}),
      },
    }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => resolve({
        status: res.statusCode,
        contentType: String(res.headers['content-type'] ?? ''),
        text: Buffer.concat(chunks).toString('utf8'),
      }))
    })
    req.on('error', (err) => resolve({ status: 0, contentType: '', text: '', error: err.message }))
    req.setTimeout(timeoutMs, () => { req.destroy(new Error('timeout after ' + timeoutMs + 'ms')) })
    req.end(body)
  })
}

function classifyProbe (result) {
  if (result.status === 0) {
    return {
      verdict: 'unreachable',
      exit: 2,
      hints: ['没有进程在监听：确认宿主已启动，端口用 `--base http://127.0.0.1:<实际端口>` 指定'],
    }
  }
  if (result.status === 200) {
    let json = null
    try { json = JSON.parse(result.text) } catch { /* 200 with non-JSON is a finding */ }
    if (json !== null && json.ok === true) {
      return { verdict: 'ok', exit: 0, hints: ['插件路由与宿主鉴权都正常；若设置页仍空白，客户端渲染报错见 README「设置页排障」'] }
    }
    return { verdict: 'route-answered-not-ok', exit: 1, hints: ['路由可达但返回的不是成功快照：看 body 里的 message'] }
  }
  if (result.status === 401 || result.status === 403) {
    return {
      verdict: 'auth-fence-refused',
      exit: 1,
      hints: [
        '请求已到宿主的鉴权门，被拒；这是宿主侧行为，不是插件 bug',
        '带启动令牌重试：`--token <启动令牌>`（走 `GET /?token=…` 换会话 cookie）',
      ],
    }
  }
  if (result.status === 404) {
    return {
      verdict: 'route-not-registered',
      exit: 1,
      hints: [
        '插件没挂载或路由没注册：先看宿主日志有没有 `[instruction-memory]` 的 mounted 行',
        '若日志里有版本门禁拒绝，按提示把插件升到覆盖当前宿主版本的 release',
      ],
    }
  }
  if (result.status === 503 && /authentication unavailable/i.test(result.text)) {
    return {
      verdict: 'host-no-authorize-listener',
      exit: 1,
      hints: [
        '这是宿主默认值：DSH >= 0.3.0-rc.1 的每条路由默认 auth: required，而没有任何',
        '`connection` 服务注册 `webserver/authorize` 监听时，宿主在插件 handler 之前就回',
        '503 text/plain "authentication unavailable" —— 插件自己的 JSON 兜底在这条路径上不可达',
        '定位：确认该 profile 是否安装了提供 `connection` 的包（web/桌面 profile 都带），',
        '或改用带 `connection` 的 profile 启动；插件启动日志会打印是否有 connection fence',
      ],
    }
  }
  if (result.status === 503) {
    return {
      verdict: 'connection-refused',
      exit: 1,
      hints: ['存在鉴权门但连接被拒（会话/身份问题）；先带 `--token` 再试，仍 503 看宿主日志'],
    }
  }
  return {
    verdict: 'plugin-answered-http-' + result.status,
    exit: 1,
    hints: ['请求已越过宿主鉴权并到达插件：body 里是插件给出的拒绝原因（体积/类型/方法等）'],
  }
}

if (DIAGNOSE) {
  let worst = 0
  for (const host of PORTS) {
    const result = await rawProbe(host.port, { method: 'state' })
    const verdict = classifyProbe(result)
    worst = Math.max(worst, verdict.exit)
    console.log('\nDIAGNOSE ' + host.name + '  127.0.0.1:' + host.port)
    console.log('  status=' + (result.status === 0 ? 'unreachable' : result.status)
      + (result.status === 0 ? '  error=' + result.error : '')
      + (result.contentType === '' ? '' : '  content-type=' + result.contentType))
    if (result.text !== '') console.log('  body=' + JSON.stringify(result.text.slice(0, 160)))
    console.log('  verdict=' + verdict.verdict)
    for (const hint of verdict.hints) console.log('  - ' + hint)
  }
  process.exit(worst)
}

const results = []
for (const host of PORTS) results.push(await probe(host))
const live = results.filter((r) => r.reachable)

const problems = []
for (const r of results) {
  if (!r.reachable) {
    // A 401/403 is not an unreachable host: the route answered and the fence
    // refused. Saying "无法连接" sent people looking for a dead server instead
    // of a missing session cookie.
    problems.push(r.status === 401 || r.status === 403
      ? r.name + ': 被鉴权门拒绝（HTTP ' + r.status + '）——加 --token <启动令牌> 再跑'
      : r.name + ': 无法连接 127.0.0.1:' + r.port + '（' + r.error + '）')
    continue
  }
  if (!r.injection.registered) problems.push(r.name + ': injection.registered=false（section 未注册）')
  if (r.injection.chars === 0 && r.injection.activeCount > 0) problems.push(r.name + ': 有启用的指令但注入字符为 0')
  if (r.latency.p50 > SLOW_P50_MS) problems.push(r.name + ': state p50 ' + r.latency.p50 + 'ms 超过阈值 ' + SLOW_P50_MS + 'ms')
  if (r.sse.firstEventMs === null) problems.push(r.name + ': SSE 通道没有发出首个事件')
  if (REQUIRE_PULLS && r.injection.pulls === 0) {
    problems.push(r.name + ': injection.pulls=0（该宿主尚未经历过真实的 Agent 回合，注入链路未被证实）')
  }
}

let diff = []
if (live.length === 2) {
  diff = diffSnapshots(live[0].snapshot, live[1].snapshot)
  const unexpected = diff.filter((line) => !line.startsWith('injection.pulls'))
  if (unexpected.length > 0) {
    problems.push('两端快照不一致（除 injection.pulls 外）：' + unexpected.join('; '))
  }
}

if (AS_JSON) {
  console.log(JSON.stringify({
    rounds: ROUNDS,
    clientBytes: CLIENT_BYTES,
    topology: PORTS.length === 1 ? 'single-host' : 'dual-host',
    hosts: results.map((r) => ({
      name: r.name, port: r.port, reachable: r.reachable, error: r.error,
      latency: r.latency, sse: r.sse, injection: r.injection, bytes: r.bytes,
    })),
    snapshotDiff: diff,
    problems,
  }, null, 1))
} else {
  console.log('live ' + (PORTS.length === 1 ? 'single-host' : 'dual-host') + ' smoke — ' + ROUNDS + ' rounds per host, direct HTTP (no proxy fallback)')
  if (CLIENT_BYTES !== null) console.log('client bundle: ' + CLIENT_BYTES + ' bytes on disk (both shells serve the same file)')
  console.log('')
  for (const r of results) {
    if (!r.reachable) {
      console.log('✗ ' + r.name + ' :' + r.port + '  unreachable — ' + r.error)
      continue
    }
    console.log('✓ ' + r.name + ' :' + r.port)
    console.log('    state      p50 ' + r.latency.p50 + 'ms   p95 ' + r.latency.p95 + 'ms   max ' + r.latency.max + 'ms   (' + r.bytes + ' B)')
    console.log('    SSE        first event ' + (r.sse.firstEventMs === null ? 'none' : r.sse.firstEventMs.toFixed(2) + 'ms'))
    console.log('    injection  registered=' + r.injection.registered + '  chars=' + r.injection.chars
      + '  active=' + r.injection.activeCount + '  pulls=' + r.injection.pulls)
    console.log('')
  }
  if (live.length === 2) {
    const extra = diff.filter((line) => !line.startsWith('injection.pulls'))
    console.log(extra.length === 0
      ? 'snapshot parity: identical except injection.pulls (' + live[0].injection.pulls + ' vs ' + live[1].injection.pulls + ')'
      : 'snapshot parity: ' + extra.length + ' unexpected difference(s)')
    console.log('')
  } else if (live.length === 1) {
    // One process serving both shells cannot be compared with itself. Say it
    // out loud: a silent skip reads as "parity passed".
    console.log('single-host topology: parity skipped (one host serves both shells)')
    console.log('')
  }
  if (problems.length === 0) {
    console.log('ALL CHECKS PASSED')
  } else {
    for (const p of problems) console.log('PROBLEM  ' + p)
  }
}

process.exitCode = live.length === 0 ? 2 : (problems.length === 0 ? 0 : 1)
