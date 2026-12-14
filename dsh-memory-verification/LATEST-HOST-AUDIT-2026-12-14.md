# 最新版 DSH 双端排查（2026-12-14）

**检对象**：仓库 `dsh-instruction-memory@1.7.1`（npm `latest` 亦为 1.7.1）
**目标宿主**：npm `@deepseek-ai/dsh` 当前 `latest` = **0.3.0-rc.1**（2026-12-12 发布，`next` 与 `latest` 同值）
**本机**：Node v22.23.4 / npm 10.9.9（Linux），**没有安装、也没有运行任何 DSH 宿主**

**一句话结论**：在能静态与半运行时覆盖的范围内，**没有复现出插件在 0.3.0-rc.1 上的功能缺陷**；
10 段测试全绿（补齐 semver 后版本闸门也真实执行），真实挂载 `system-prompt` + `host-webserver`
的路由、注入、SSE、`{{…}}` 字面量均通过。真正的双端运行时（桌面 `dsh-app://`、网页端点保存）
**本机无法执行**，所需信息见 §6。

---

## 1. 先确认"最新版"是哪个版本（可复跑）

```bash
npm view @deepseek-ai/dsh version dist-tags --json
# => { "version": "0.3.0-rc.1",
#      "dist-tags": { "alpha": "0.3.0-alpha.1", "latest": "0.3.0-rc.1", "next": "0.3.0-rc.1" } }
npm view dsh-instruction-memory version
# => 1.7.1
```

各族子包的 `0.3.0-rc.1` 均存在（`dsh-system-prompt` / `dsh-host-webserver` /
`dsh-client-ui-settings` / `dsh-client-ui-renderer` / `dsh-client-ui-theme` / `dsh-web-app` /
`dsh-base` / `dsh-client-ui-slots` / `dsh-client-connection`）。

注意：`@deepseek-ai/dsh-system-prompt` 等子包的 **`latest` dist-tag 仍是 0.0.1-rc.1**，
真实版本在 `next`。用 `@latest` 安装子包会装到占位版本——这与插件无关，但会误导复核。

---

## 2. 测试套件：基线绿，但先看清"哪些绿是跳过的"

### 2.1 本仓库默认环境

```bash
npm test
# PASS lint/host-range/section-order/smoke/contract/verify/feedback/ui/mobile-shape/theme-token
# ALL SECTIONS PASS (10/10)
```

其中：

- `host-range` 打印 `SKIP  no semver implementation available on this machine`，随后
  `ALL PASS (skipped)`，**退出码 0**。
- `section-order` 打印 `SKIPPED (nothing to assert on this machine)`（没有宿主）。
- `theme-token` 打印 `SKIP  no installed dsh-client-ui-theme to cross-check the allowlist against`。

### 2.2 补齐 semver 后重跑（版本闸门真实执行）

```bash
# 用 npm 自带的 semver 7.7.4，放到一份 /tmp 副本里，避免污染仓库
cp -a <repo> /tmp/dsh-audit-repo
mkdir -p /tmp/dsh-audit-repo/node_modules
cp -a /usr/local/lib/node_modules/npm/node_modules/semver /tmp/dsh-audit-repo/node_modules/semver
cd /tmp/dsh-audit-repo && DSH_HOME=/tmp/empty-dsh-home node test-all.mjs
```

结果仍是 **10/10**，且这次真的断言了：

```
PASS  range admits 0.3.0-0 / 0.3.0-alpha.0 / 0.3.0-rc.1 / 0.3.0 (both evaluation modes)
PASS  range rejects 0.4.0 / 1.0.0 / 9.9.9 (outside the window, both modes)
PASS  the covered 0.1.3-0.2.1 lines have no gaps
ALL PASS
```

**F1（测试基础设施，归属：测试）** —— `host-range` 把"没有 semver"处理为整段 SKIP，
`test-all.mjs` 只按退出码汇总，于是**版本间门禁在最朴素的检出上一条都没跑，日志仍是绿色**。
这是我在本轮唯一确认的"假绿"入口；它不影响已安装用户的运行时，但会让"新 minor 是否放行"
在 CI/裸检出上失去证据。修法二选一（**已采用 ①，见 §9**）：
① 把 `semver` 作为 `devDependencies`（破坏"零依赖"叙事，但只影响开发）；
② 在 `test-all.mjs` 的 summary 里把"有 SKIP 的段"单独标出（至少不再与全跑混淆）。

---

## 3. 用真实 0.3.0-rc.1 包替换两个 SKIP

把真实子包放到测试会去找的位置（仅本机 `~/.dsh`，不入库）：

```bash
mkdir -p ~/.dsh/profiles/node_modules/@deepseek-ai/dsh-client-ui-theme/lib
mkdir -p ~/.dsh/profiles/node_modules/@deepseek-ai/dsh-system-prompt/lib
cp <theme@0.3.0-rc.1>/lib/client.js  ~/.dsh/profiles/node_modules/@deepseek-ai/dsh-client-ui-theme/lib/
cp <system-prompt@0.3.0-rc.1>/lib/index.js ~/.dsh/profiles/node_modules/@deepseek-ai/dsh-system-prompt/lib/
node theme-token-test.mjs && node section-order-test.mjs
```

结果：

- `theme-token`：13 项全 PASS，包含原本 SKIP 的
  `tokens: the allowlist still matches the installed theme package`。
  即 1.7.1 修的颜色 token（`--dsw-alias-label-primary-foreground`、
  `--dsw-alias-bg-layer-2`、`--dsw-alias-button-primary-hover`）在 **0.3.0-rc.1 的真实主题里都存在**。
- `section-order`：6 项全 PASS —— 0.3.0-rc.1 的 `SECTION_ORDERS` 仍为
  `FILE_REFERENCE=900`、`TOOL_BASH=1000`，**950 仍空**，`SECTION_ORDER=950` 不变。

---

## 4. 真实挂载执行（不是桩）：0.3.0-rc.1 的 system-prompt + host-webserver

```bash
mkdir /tmp/mount-probe && cd /tmp/mount-probe && npm init -y
npm i @deepseek-ai/cordis@4.2.0 \
      @deepseek-ai/dsh-system-prompt@0.3.0-rc.1 \
      @deepseek-ai/dsh-host-webserver@0.3.0-rc.1 --no-audit --no-fund
```

用 `DSH_HOME=<临时目录>` 把插件 `lib/index.js` 挂进真实 cordis 4.2.0；`sessionProjections`
提供一个最小替身（`register()` 返回 `stateOf()`），`connection` 提供一个满足宿主
`webserver/authorize` 契约的替身（必须带 `peer.signal`，否则宿主 `authorize()` 抛
`Cannot read properties of undefined (reading 'aborted')`），然后：

```
services: function 41995                     # ctx.systemPrompt.section / webServer.port
B. state        -> 200  {"ok":true,...,"rev":1,...}
C. save-entry   -> 200  {"ok":true,...,"rev":2,...}
D. sections     -> harness:identity, deployment:persona-prefix, instruction-memory, deployment:persona-suffix
E. renderPrompt -> 含字面 "{{upstream}}"，含保存的 "probe"     # interpolate:false 生效
F. injection    -> {"registered":true,"chars":384,"activeCount":1,"pulls":1,"error":null}
G. SSE (Accept: text/event-stream) -> 200，首帧 "retry: 5000\n\n"
```

这同时验证了 0.3.0-rc.1 上三个最容易漂移的契约：

- `systemPrompt.section({name, order, text, interpolate:false})` 仍接受函数型 `text`，
  且 `renderPrompt()` 不会把用户写的 `{{x}}` 当变量抛错；
- `webServer.register({kind:'prefix', path, handler})` 的 handler 第三参 `peer` 正常传入；
- `connection.admit(req)` 返回 `{peer}` 即放行，写操作 200。

---

## 5. 双端 smoke:hosts：本机跑不了（这是环境事实，不是插件结论）

```bash
npm run smoke:hosts
# ✗ web :8080      unreachable — connect ECONNREFUSED 127.0.0.1:8080
# ✗ desktop :19387 unreachable — connect ECONNREFUSED 127.0.0.1:19387
# PROBLEM  web/desktop: 无法连接 ...
```

脚本本身行为正确（拒绝把"没探测到"说成通过，退出码 2）。缺的是运行中的宿主。
若你的实例不是 8080/19387（0.3.0 的端口是动态的），用：

```bash
node live-host-smoke.mjs --base http://127.0.0.1:<实际端口> --token <启动令牌> --require-pulls
```

---

## 6. 发现的"问题"清单（按归属）

| # | 归属 | 结论 | 证据 |
| --- | --- | --- | --- |
| F1 | 测试（本角色） | `host-range` 无 semver 时整段 SKIP 且退出 0，裸检出上的"10/10 绿"不含版本闸门 | §2.1 与 §2.2 两次输出对比 |
| F2 | 证据维护（本角色） | `DSH-VERSION-COMPAT.md` 只到 **0.2.1-rc.3 / 1.4.2（2026-10-24）**，没有 0.3.0-rc.1 的 L1/L2/L3 记录；0.3.0 证据只散落在 `CHANGELOG.md §1.7.0` | `grep '^## ' DSH-VERSION-COMPAT.md` |
| F3 | 宿主契约（非插件缺陷） | 0.3.0-rc.1 里 `WebRoute.auth` 默认 `required`；若 profile 有 `webServer` 但**没有** `connection` 的 `webserver/authorize` 监听，宿主在插件 handler **之前**回 `503 text/plain "authentication unavailable"`。插件自带的 loopback 兜底在该宿主上不可达，设置页只会显示"宿主返回 HTTP 503" | 单挂 `systemPrompt+webServer`、未提供 connection 时：`{"status":503,"text":"authentication unavailable"}` |
| F4 | 未验证（需真机） | 桌面 `dsh-app://app/` 端到端（保存、删除、导出、SSE、locale 切换）、网页端真实浏览器行为 | 无宿主；本轮全部结论止于 §4 的进程内挂载 |
| F5 | 已知、非回归 | 浅色主题 11px 警告小标签约 2.8:1（`--dsw-alias-state-warn-label` 官方色值），1.7.1 已声明不覆盖 | `CHANGELOG.md §1.7.1「仍未覆盖」` |

**没有复现的**：10 段测试无 FAIL；0.3.0-rc.1 的 theme token、SECTION_ORDERS、section 注册、
`interpolate:false`、路由读写、SSE、`connection.admit` 全部通过。不存在"整包不加载 / 设置页消失"
这类 1.7.0 修过的症状。

---

## 7. 需要用户补充的信息（决定能否把 F4 变成结论）

1. **两端各自的实际版本**：桌面端 `resources/runtime/primary-runtime/runtime.json` 的
   `desktopVersion`（或关于页）；网页端 `npm ls -g @deepseek-ai/dsh` / 启动命令。
2. **插件是否出现在设置页**：设置页左侧是否有"指令记忆"；没有时，宿主日志里搜
   `[instruction-memory]`（正常应有 `mounted: ... onDisk=... entries=... section=... pulls=0`）。
3. **具体症状 + 复现步骤**：哪一端、什么主题、点了什么、期望与实际。
4. **控制台原文**：桌面端 DevTools Console、网页端浏览器 Console（尤其
   `[instruction-memory]` 开头的行与网络面板里 `instruction-memory/api` 的状态码）。
5. **路由状态码**（最能区分归属）：

   ```bash
   curl -s -o /dev/null -w '%{http_code}\n' -X POST \
     http://127.0.0.1:<端口>/instruction-memory/api \
     -H 'content-type: application/json' \
     -H 'origin: http://127.0.0.1:<端口>' \
     -d '{"method":"state"}'
   ```

   - `404` → 路由没注册（插件没挂载 / 版本门禁拒绝）
   - `401/403` → 宿主鉴权门拒绝（cookie/Origin/Host）
   - `503` 纯文本 → 宿主没有 `webserver/authorize` 监听（F3）
   - `200` → 宿主侧正常，问题在客户端渲染
6. **运行中的两端与启动令牌**（`--token`），以便我跑 `smoke:hosts` 的 20 轮延迟 + SSE + 跨端快照一致性。

---

## 8. 复现清单（本轮全部证据）

```bash
npm test                                   # 10/10；注意 host-range 的 SKIP
node check-metadata.mjs                    # 通过（浅克隆会跳过 tag 校验）
node theme-token-test.mjs                  # 放真实 theme 后 13/13
node section-order-test.mjs                # 放真实 system-prompt 后 6/6
# /tmp 副本 + npm 自带 semver：host-range 真实断言 0.3.0-rc.1 放行、0.4.0 拒绝
# /tmp/mount-probe：cordis 4.2.0 + system-prompt/host-webserver 0.3.0-rc.1 真实挂载
npm run smoke:hosts                        # 本机 ECONNREFUSED，退出码 2
```

---

## 9. 修复状态（同日，待审阅）

以下改动都在工作树里，**未提交、未推送**：

| # | 状态 | 落点 |
| --- | --- | --- |
| F1 | 已修 | `package.json` 增加 `devDependencies.semver`；`host-range-test.mjs` 缺 semver 时直接 FAIL（不再 `ALL PASS (skipped)`）；README 测试表注明先 `npm install` |
| F2 | 已修 | 本目录 `DSH-VERSION-COMPAT.md` 新增「14. 2026-12-14 复核（1.7.1 × 0.3.0-rc.1）」 |
| F3 | 已修（插件侧） | `lib/index.js` 启动日志区分有无 connection fence；`live-host-smoke.mjs --diagnose` 归类 404/401/403/503/200；README 新增 503 章节与归属表。宿主代码未改 |
| F4 | 已补 | README「双端实机验证」：`--diagnose` / `--base` / `--token` 命令 + 桌面 `dsh-app://` Console 两段脚本 + 现象→归属表；`theme-token` / `section-order` 支持 `DSH_THEME_CLIENT` / `DSH_SYSTEM_PROMPT_INDEX` 指向真实 0.3.0-rc.1 包 |
| F5 | 已修 | 11px 警告色改为 70/30 `warn-label` + `label-primary`（亮 4.90:1、暗 7.63:1）；`theme-token-test.mjs` 新增 11 条断言（含真实 token 对比度） |

验收（含真实 0.3.0-rc.1 包）：

```bash
npm install                     # semver（devDependency）
DSH_THEME_CLIENT=<theme>/lib/client.js \
DSH_SYSTEM_PROMPT_INDEX=<system-prompt>/lib/index.js npm test
# => ALL SECTIONS PASS (10/10)
# host-range: admits 0.3.0-rc.1 / rejects 0.4.0（默认与 includePrerelease 两种语义）
# section-order: [explicit v0.3.0-rc.1] 6 项 PASS
# theme-token: 25 项 PASS（亮/暗对比度 4.90:1 / 7.63:1）
```
