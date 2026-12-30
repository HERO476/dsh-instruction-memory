# 更新日志（Changelog）

本文件记录 dsh-instruction-memory 的逐版本变更。格式参照 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)；
历史版本日期取自 Git 提交记录。每个已发布版本的详细背景见对应提交说明与 README。

> 1.0.10 / 1.0.11 / 1.0.12 因当时尚未配置 CI 发布，由本地令牌发布，**无 tag、无 provenance**；
> 1.0.13 起由 CI 经 OIDC Trusted Publishing 发布（首个带 provenance 的版本）。
> 这些历史 tag **不应回填**——npm 上的版本号已被占用。

## [1.8.1] — 2026-12-30

**文档修正：更正 1.8.0 的发布状态，并补齐 DSH 0.4.0-rc.1 桌面端 + 网页端的实测记录**。
2026-12-30 经 CI Trusted Publishing（OIDC）发布，tag `v1.8.1`，带 provenance。本版无代码改动。

### 修复（仅文档：`CHANGELOG.md`、`README.md`）

- `CHANGELOG.md`：`[1.8.0]` 节此前标着「未发布 / 尚未发布到 npm、无 tag」，与事实不符——1.8.0 已于
  2026-12-24 发布（npm `latest`，tag `v1.8.0`，带 provenance）。已改为已发布状态，并补充 npm 发布时间
  （2026-12-24T06:33:26Z）。
- `CHANGELOG.md`：`[1.8.0]` 节新增「2026-12-27 复查：DSH 0.4.0-rc.1（桌面端 + 网页端）」小节，记录隔离
  网页端与隔离真实桌面端（Electron）的实测结果；同时注明约 500px 极窄窗下宿主设置对话框导航栏截断
  「指令记忆」项是 DSH 设置壳行为，不是插件面板缺陷。
- `README.md`：兼容性「① 真实启动」覆盖列补入 `0.3.0-rc.4`、`0.4.0-alpha.1`、`0.4.0-rc.1`，并新增
  脚注 ⁽⁷⁾ 说明各版本实测内容与证据文件。

### 测试

- `node check-metadata.mjs` → 通过；`node test-all.mjs` → 10/10 段全绿（exit 0）。
- 0.4.0-rc.1 隔离网页端（npm `@deepseek-ai/dsh@0.4.0-rc.1`）与隔离真实桌面端（Electron 0.4.0-rc.1）
  分别 23/23 API 断言通过，设置页在两端实机截图验证；证据见
  `dsh-memory-verification/out/compat-1016-live-rc1-{1.8.0,desktop-1.8.0}.json` 与
  `…-rc1-{web-panel,web-panel-dark}.png`、`…-rc1-desktop-panel.jpg`。

## [1.8.0] — 2026-12-24

**兼容 DSH 0.4.0-alpha.1：新增 0.4.0 枚举段并把 0.4.0-alpha.1 列入真实启动验证**。
2026-12-24 经 CI Trusted Publishing（OIDC）发布，tag `v1.8.0`，带 provenance（npm 发布时间 2026-12-24T06:33:26Z）。

### 症状

- npm `alpha` 通道的 DSH `0.4.0-alpha.1`（2026-12-23 发布）启动时打印
  `dsh: skipping profile bundle "dsh-instruction-memory": ... incompatible with dsh 0.4.0-alpha.1`，
  插件整包被丢弃：设置页没有「指令记忆」栏目、`/instruction-memory/api` 无路由、注入不生效。
- 根因只是版本声明：兼容范围最后一段是 `>=0.3.0-0 <0.4.0-0`，而 semver 的预发布门禁要求
  比较符与新版本 tuple 相同，`0.4.0-alpha.1` 的 tuple 没有任何一段能接住。

### 修复（仅声明与测试，无运行时代码改动）

- `host-range-test.mjs` 的 `COVERED_LINES` 增加
  `{ floor: '0.4.0-0', below: '0.5.0-0' }`；`MUST_PASS` 增加 `0.4.0-0` / `0.4.0-alpha.0` /
  `0.4.0-alpha.1` / `0.4.0`，`MUST_FAIL` 的 `0.4.0` 换成 `0.5.0`（新上限必须仍被拒）。
- `package.json` 的 `peerDependencies` 与 `dsh.engines.dsh` 同步为生成值，末段追加
  `>=0.4.0-0 <0.5.0-0`；README 的兼容范围代码块同步。
- 0.4.0-alpha.1 的破坏性升级项逐条核对后均不涉及本插件：`ctx.on()` 未使用第三个布尔参数
  （唯一监听 `session/event` 只有两个参数）、`inject` 只用 `systemPrompt` / `connection` /
  `webServer` / `slots` / `locale`（无关联子服务键名）、不导出/使用 `agentCarrier`、
  `parentAgentOptionsForDelegation`、`outputSchema`，也不实现 JobRegistry 或挂载工具注册表。

### 测试

- `npm test` → 10/10 段全绿；`host-range-test.mjs` ALL PASS（0.4.0 两种 semver 判定模式均放行，
  0.5.0 仍拒绝）。
- 隔离网页端（npm `@deepseek-ai/dsh@0.4.0-alpha.1`，独立 DSH_HOME）：API 实机检测 **23/23**
  （证据 `dsh-memory-verification/out/compat-1016-live-alpha4-range.json`）；
  设置页渲染、暂停/恢复、版本历史与回滚、源码模式、导出下载全部通过；
  1440px 与 390px 筛选标签均单行、无横向溢出；错误红 6.29:1（浅）/ 5.90:1（深）；
  25 个 POST 200、SSE 200、0 error。
- 说明：0.4.0-alpha.1 只发布了 npm 运行时（无桌面安装包），因此本版在该版本上的验证是
  **网页端宿主**；True 桌面端（Electron）当前为 0.3.0-rc.5，1.7.3 的桌面端验证见上一节。

### 2026-12-27 复查：DSH 0.4.0-rc.1（桌面端 + 网页端）

- `npm test` → 10/10 段全绿（exit 0）；`engines.dsh` 范围接纳 0.4.0-rc.1，section order 950 仍落在
  FILE_REFERENCE(900) 与 TOOL_BASH(1000) 之间。
- 隔离网页端（npm `@deepseek-ai/dsh@0.4.0-rc.1`，独立 DSH_HOME + link 本仓库）：API 实机检查 **23/23**
  （证据 `dsh-memory-verification/out/compat-1016-live-rc1-1.8.0.json`）；Edge headless 实测设置页
  1440×960 浅色/深色、390×844（无横向溢出、筛选标签单行 26px）、新增保存→已挂载 368 字符、查看实际
  注入内容、暂停 30 分钟→立即恢复、删除回 0 条，0 console error/warning。
- 隔离真实桌面端（Electron 0.4.0-rc.1，独立 userData/DSH_HOME）：账号菜单 → 设置 → 指令记忆面板渲染
  完整；新增保存 → 已挂载 401 字符；删除 → 未挂载、共 0 条；同进程内置 web 宿主 API 检查 **23/23**
  （证据 `dsh-memory-verification/out/compat-1016-live-rc1-desktop-1.8.0.json`）；0 console error。
  截图证据 `…-rc1-web-panel.png`、`…-rc1-web-panel-dark.png`、`…-rc1-desktop-panel.jpg`。
- 0.4.0-rc.1 安装包的升级指南在 0.4.0-alpha.3 之后仅有 `@deepseek-ai/dsh-llm/types` 映射表声明一条，
  与本插件无关；0.4.0-alpha.4 → 0.4.0-rc.1 之间无新增升级条目。
- 已知宿主行为（非本插件缺陷）：DSH 0.4.0-rc.1 设置对话框在约 500px 极窄宽度下导航栏会横向滚动并
  截断「指令记忆」项；插件面板自身在 390px 下无横向溢出。

## [1.7.3] — 2026-12-21

**UI 修补：有指令时筛选栏标签被压成两行/竖排，以及浅色主题错误红文字对比度不足**。
2026-12-21 经 CI Trusted Publishing（OIDC）发布，tag `v1.7.3`，带 provenance。

### 症状

- 列表中只要有至少 1 条指令，筛选栏「生效方式 / 状态 / 排序」三个标签就折成两行（1440px 实测标签高 38px、宽 136/100/124px）；
  390px 窄屏下变成「生效/方式」竖向堆叠，下拉框挤成两列。
- 浅色主题下 `--dsw-alias-state-error-primary` 为 `#ec1313`，白底对比度 4.4976:1，略低于 WCAG AA 的 4.5:1；
  删除按钮、已截断标签、错误提示与本地预演高风险标签都使用这个颜色。

### 根因

1. `.im-select { width:100% }` 在 `.im-fselect` 这个 flex 标签内部，让 select 抢走宽度，匿名文本项被压缩换行。
2. 错误文字直接使用主题的 error-primary：该 token 在浅色下只到 4.4976:1。

### 修复（仅 lib/client.js 的样式表）

- `.im-fselect` 增加 `white-space:nowrap; flex:0 0 auto`，新增 `.im-fselect .im-select-sm { width:auto; flex:0 0 auto }`；
  外层 `.im-filter-selects` 继续以 `flex-wrap:wrap` 整组换行。
- `.im-btn-danger`（含 hover）、`.im-tag-cut`、`.im-err`、`.im-tag-sim-high` 改用
  `color-mix(in srgb, var(--dsw-alias-state-error-primary,#ec1313) 80%, var(--dsw-alias-label-primary,#0f1115))`。

### 测试

- `theme-token-test.mjs` 新增：筛选栏规则静态断言（nowrap + flex + select 自然宽度 + 外层允许换行）；
  错误红混色形状与两套主题下的 WCAG AA 数值断言（浅色 6.28:1、深色 5.89:1，按安装主题包实算）。
- `npm test` → 10/10 段全绿。
- 隔离网页端（npm DSH 0.3.0-rc.4，Edge headless）实测：1440px 与 390px 三个标签均单行（高 26px），
  390px 无横向溢出；浅色错误红文字 6.29:1、深色 5.90:1。
- 真实桌面端（Electron 0.3.0-rc.4，独立 DSH_HOME/userData，CDP 连接 `dsh-app://app/`）实测：
  标签高 25px 单行；删除按钮与已截断标签 6.29:1；`POST /instruction-memory/api` 与 SSE 均 200，0 console error。

## [1.7.2] — 2026-12-17

**可读性 + 窄屏修补：警告文字的两套主题对比度，以及 390px 设置页里被挤成竖排的主控区**。
2026-12-17 经 CI Trusted Publishing（OIDC）发布，tag `v1.7.2`，带 provenance。

### 症状

- **浅色主题，警告色文字只有 2.79:1**（白卡片 `#ffffff` 上）。受影响的是 11px 的
  `.im-tag-high`（高优先级）、`.im-tag-off`（已暂停/已省略）、`.im-tag-sim-mid`（本地预演中风险），
  以及 12px 的 `.im-warn` 警告正文。深色主题下 `warn-label` 尚可（5.62:1），但 `.im-warn` 的 12px
  正文也只有 5.62:1，未达到正文的最佳可读性。
- **390×844 视口（窄屏 / 手机 WebView / 桌面窗口被拖窄）**：主控行「指令记忆」标题在左、
  开关与「暂停注入…」在右的左右布局里，右侧列被挤到约 50px 宽，「暂停注入…」被逐字折成
  **竖排**（每行 1–2 个字）、「总开关」折成两行。功能仍可用，是纯可读性/触控目标缺陷。

### 根因

1. `--dsw-alias-state-warn-label` 在 0.3.0-rc.3 主题包里是 `--dsw-static-amber-600` = `#dd8629`
   （不是插件 fallback 写的 `#b45309`）。它在浅色卡片上只有 2.79:1、在浅色层 `#f9fafb` 上
   2.67:1；`warn-primary`（`#f59e0b`）更糟。1.7.1 的更新日志写的「警告条正文已改到
   `--dsw-alias-label-primary`」与 1.7.1 的实际样式不符——`.im-warn` 仍在使用 `warn-label`。本版更正。
2. `@media (max-width:560px)` 当时只处理了 `.im-grid2` 与 `.im-batch-tags`：主控行 `.im-row`
   没有任何换行规则，`.im-btn` 也没有 `white-space:nowrap`，中文标签可以在任意字符处折行。

### 修复（仅 `lib/client.js` 的样式表与主控行 JSX）

- `.im-tag-high` / `.im-tag-off` / `.im-tag-sim-mid` 的前景改为
  `color-mix(in srgb, var(--dsw-alias-state-warn-label,#dd8629) 55%, var(--dsw-alias-label-primary,#0f1115))`。
  `label-primary` 随主题翻转，一条声明同时覆盖浅色（深琥珀）与深色（暖沙色），不硬编码颜色。
- `.im-warn` 改用 `var(--dsw-alias-label-primary,#1f2329)`，与 1.7.1 原本承诺的设计一致。
- 主控行 JSX 加上 `im-master-row` 钩子类；`@media (max-width:560px)` 新增：
  `.im-master-row { flex-wrap:wrap }`、
  `.im-master-row .im-master-col { flex:1 1 100%; align-items:flex-start }`、
  `.im-master-row .im-pause-row, .im-master-row .im-pause-bar { justify-content:flex-start }`。
  只作用于这一行，不改其它 `.im-row`。
- `.im-btn` 与 `.im-switch` 加 `white-space:nowrap`，任何按钮/开关标签都不再被逐字竖排。

### 测试

- `theme-token-test.mjs` 新增断言：
  - 任何把 `--dsw-alias-state-warn-label` 当前景色（`color`）的规则必须与
    `--dsw-alias-label-primary` 做 `color-mix(in srgb, …)`，否则失败；`.im-warn` 必须使用
    `--dsw-alias-label-primary`；混色比例必须在样式表里显式写出。
  - 用本机已安装主题包的真实值解析 `body` 与 `body[data-ds-dark-theme]` 两套变量，对
    `bg-layer-1` 与实测卡片底色分别计算混色后对比度，两套主题都须 ≥ 4.5:1
    （无主题包时该数值半段 SKIP，静态形状断言仍执行）。
  - 窄屏：560px 媒体块内必须有 `im-master-row` 换行、列占满并左对齐、暂停控件左对齐；
    `.im-btn`/`.im-switch` 必须 `white-space:nowrap`；JSX 必须真的带上 `im-master-row`。
- `node test-all.mjs` → 10/10 段全绿。
- 浏览器实测（隔离 web profile，DSH `0.3.0-rc.3`，Edge headless；Chromium `getComputedStyle` 取值后算 WCAG 对比度）：

  | 元素 | 浅色 修前 | 浅色 修后 | 深色 修前 | 深色 修后 |
  |---|---|---|---|---|
  | `.im-tag-high`（真实 UI 的「高」标签） | 2.79（按修前规则算） | **6.71** | 5.62 | **8.88** |
  | `.im-tag-off`（注入同 class 量取） | 2.79 | **6.71** | 5.62 | **8.88** |
  | `.im-tag-sim-mid`（注入同 class 量取） | 2.79 | **6.71** | 5.62 | **8.88** |
  | `.im-warn` 警告正文 | 2.79 | **18.90** | 5.62 | **15.03** |

- 窄屏实测（390×844，真实设置页）：`.im-master-row` 计算值 `flex-wrap: wrap`；
  `.im-master-col` 宽 322px（整行）且左对齐；「暂停注入…」按钮 83×28、单行
  （`white-space:nowrap`，`scrollWidth` = `clientWidth` = 81）；「总开关」57×19 单行；
  文档与 `.im-root` 均无横向溢出（`scrollWidth == clientWidth`）；控制台 0 error。
- 生效方式：`lib/client.js` 由宿主每次从磁盘读取，设置页刷新/重开即生效，无需重启 DSH。
- 仍未做：真实桌面窗口内的人工点击复核（本会话 Windows 拒绝把该窗口交给工具前台）；
  改动是纯客户端 CSS/JSX，桌面壳与网页端共用同一份 bundle。

## [1.7.1] — 2026-12-13

**可读性修补：深色主题下的"白色按钮看不见字"**。2026-12-13 经 CI Trusted Publishing（OIDC）发布，
tag `v1.7.1`，带 provenance。
这不是对比度偏低，而是前景和底色成了同一个颜色：设置页在深色主题下实测主按钮 1.05:1、
确认面板文字 1.03:1、主按钮 hover 1.00:1。

### 症状（桌面端 0.3.0-rc.1，深色主题）

- 「反馈」按钮是一个纯白圆角块，标签看不见。
- 配置集切换、确认/取消、标签筛选的选中态同样白底白字。
- `.im-confirm` 面板在深色主题下是浅灰底 + 近白字。
- 浅色主题也不是无懈可击：主按钮 hover 时背景被 `.im-btn:hover` 顶成浅灰，标签仍是白色。

### 根因

两处都不是笔误，单看 diff 看不出来：

1. `--dsw-alias-brand-primary` 是主题的**对比面**（浅色主题 `#0f1115`，深色主题近白），不是品牌蓝。
   `.im-btn-primary` 把它当底色又硬编码 `color:#fff`，深色主题下前景与底色同色。
   正确的前景是配对 token `--dsw-alias-label-primary-foreground`，它随主题翻转。
2. `.im-confirm` 用的是 `--dsw-alias-bg-l2`——DSH 主题从未定义这个名字（真名 `--dsw-alias-bg-layer-2`），
   于是 `var()` 永远走浅灰回退，而深色主题的近白标签继承下来压在上面。
   另有 `--dsw-alias-state-warn-bg` 同样不存在，一直是死回退。

### 修复（仅 `lib/client.js` 的样式表）

- 主按钮、选中态标签的前景 → `var(--dsw-alias-label-primary-foreground, …)`。
- 补 `.im-btn-primary:hover:not(:disabled)` 自带前景与背景：`.im-btn:hover` 特异性更高，
  原来会把它顶成浅灰底 + 白字。
- `--dsw-alias-bg-l2` → `--dsw-alias-bg-layer-2`。
- 删掉两个不存在的 token，警告底改用
  `color-mix(in srgb, var(--dsw-alias-state-warn-primary) N%, transparent)`，两种主题下都随主题走。
- 警告条正文 → `--dsw-alias-label-primary`（12px 文字不再落在 ~2.8:1）；
  （**1.7.2 更正**：这一条在 1.7.1 实际发布的 `lib/client.js` 里并未落地——`.im-warn` 当时仍用
  `warn-label`。该声明与 1.7.2 的修复一起才真正生效，见 [1.7.2]。）
  高危/已暂停小标签 → `--dsw-alias-state-warn-label`。
- chip 关闭按钮的硬编码 `rgba(0,0,0,.08)` hover → `--dsw-alias-interactive-bg-hover`。

### 测试

- 新增 `theme-token-test.mjs`（已挂进 `test-all.mjs` 的 `theme-token` 段），静态解析样式表并断言：
  ① 引用的每个 `--dsw-*` 都在主题 token 名单内，且能与本机已安装的 `dsh-client-ui-theme` 交叉校验；
  ② 任何承载文字的 brand-primary 面必须配 `label-primary-foreground`；
  ③ 全文不得出现字面白色前景；
  ④ 主按钮必须自带 hover 的前景与背景；
  ⑤ 字面浅色背景必须配主题色文本。
  这五条正对本次两个根因——换成别的写法同样会红。
- `node test-all.mjs` → 10/10 段全绿。

### 验证（实测，数据非估算）

按 DSH 主题包的真实 token（`body` 与 `body[data-ds-dark-theme]` 两套）在浏览器里渲染面板，
取计算样式算 WCAG 对比度：

| 元素 | 深色：修前 | 深色：修后 | 浅色：修后 |
|---|---|---|---|
| 主按钮 | 1.05 白/白 | 18.08 | 18.9 |
| 选中态标签 | 1.05 白/白 | 18.08 | 18.9 |
| 确认面板文字 | 1.03 | 13.34 | 18.9 |
| 主按钮 hover | 1.00（浅色） | — | ≥8 |

- client bundle 由 host 每次请求从磁盘读取（`dsh-client-modules` 的 `fetchBundle` 每次都 `readFileSync`），
  所以设置页刷新即生效，无需重启 DSH。
- 桌面 profile 通过 junction 指向本仓库，改动直接进入运行实例。

### 仍未覆盖

- 11px 的警告小标签在浅色主题下是 2.8:1：那正是 DSH 官方 `--dsw-alias-state-warn-label` 的色值，
  这里不自造更深的颜色去覆盖官方 token。
  （**1.7.2 已修复**：改为与随主题翻转的 `--dsw-alias-label-primary` 做 `color-mix(in srgb, … 55%, …)`，
  不硬编码颜色；浏览器实测浅色 6.71:1、深色 8.88:1，见 [1.7.2]。）
- 真实窗口里的逐屏复核需要在桌面端点开设置页刷新后由人眼确认；本节的数据来自同一套 token 的浏览器渲染。

## [1.7.0] — 2026-12-13

**DSH 0.3.0 兼容版本**。2026-12-12 桌面端升级到 `0.3.0-rc.1` 后，本插件在**桌面端与网页端两侧都彻底不加载**——
不是功能退化，而是整包从未挂载。本节记录的是实测证据、根因和一行区间修复；不是推测。

### 症状（0.3.0-rc.1 实测，桌面 profile）

- `plugin_manager list_bundles` 对 `dsh-instruction-memory@1.6.9` 返回
  `error.code = "incompatible-version"`，`rows` 为空数组，`runtimeVersion = 0.3.0-rc.1`。
- `cordis_inspect` 的 loader 目录（295 项）里**没有任何** `instruction-memory` 条目；
  `listConfigs name=dsh-instruction-memory` 与 `entry=instruction-memory` 均返回 unknown entry。
- `GET http://127.0.0.1:12264/instruction-memory/api?method=state` → **404**（`webServer.register`
  根本没执行）。
- 设置页 `settings.section` 的 occupant 列表里没有本插件（只有 account/general/models/… 与其它第三方）。
- 后果：记忆不注入、设置页消失、"指令记忆"整块不存在。`memory.json` 仍完好（rev 7、8 条 + 1 条形象），
  只是没有读者。

### 根因

`dsh-app-boot` 的门禁读**顶层 `engines.dsh`，否则 `peerDependencies`**，两者都是 `includePrerelease: true`。
1.6.9 的窗口是 `… || >=0.2.0-0 <0.3.0-0`——上界正好把 `0.3.0-rc.1` 挡在外面（semver 里
`0.3.0-0 < 0.3.0-rc.1`，所以 `<0.3.0-0` 排除整个 0.3.0 元组）。0.3.0 是新的 minor，按 `RANGE_TAIL`
的既有承诺"新 minor 必须显式加一行"，它没有被加，于是被当成不兼容。

### 修复

- `host-range-test.mjs`：`COVERED_LINES` 新增 `{ floor: '0.3.0-0', below: '0.4.0-0' }`；
  `MUST_PASS` 增加 `0.3.0-0 / 0.3.0-alpha.0 / 0.3.0-rc.1 / 0.3.0`，`MUST_FAIL` 移除 `0.3.0`
  与 `0.3.0-rc.1`（`0.4.0` 仍必须被拒）。
- `package.json`：`dsh.engines.dsh` 与 `peerDependencies["@deepseek-ai/dsh-system-prompt"]`
  同步为生成值，末段追加 `>=0.3.0-0 <0.4.0-0`；版本 1.6.9 → 1.7.0。

### 接口核对（0.3.0-rc.1 现场读取，不是按记忆推断）

插件用到的三个宿主面在 0.3.0-rc.1 上仍然存在，形态未变：

- `systemPrompt.section(section)` 仍在；`SECTION_ORDER 950` 仍空（`section-order-test` 对
  asar 0.3.0-rc.1 的三条断言全绿）。
- `webServer.register({ kind: 'prefix', path, handler })` —— `WebRoute = { kind, path, handler, auth? }`，
  `WebRouteKind = 'exact' | 'prefix'`，与插件一致。
- `connection.admit(req): { peer } | { rejection: 401|403|503 }` —— 插件 `connectionGateVerdict`
  的第 2 档正是这个契约；0.3.0-rc.1 **不提供** `requestRejection` / `isTrustedRequest`，因此实际走
  `admit`。注意 0.3.0 的 `admit` 返回 `rejection` 是**数字状态码**（旧档位里也有 verb 直接返回状态码），
  插件的 `'rejection' in admission` 分支按原值透传，行为一致。

### 仍未验证（不要当成已修）

- **桌面壳的写入**：1.6.9 已记录 `dsh-app://` 转发会删掉 `Origin` 与 `Sec-Fetch-Site`，因此
  `ALLOW_UNGUARDED_WRITES=1` 在桌面端无效。0.3.0-rc.1 上这条只能靠 `connection.admit` 的 cookie
  判定来通过——**本版没有在能加载的状态下真跑一次保存**，需要在 0.3.0-rc.1 桌面窗口里点一次保存才算坐实。
- **独立网页端**：`~/.dsh/profiles/web` 是只有 `@deepseek-ai/dsh-base` + `@deepseek-ai/dsh-web-app`
  的最小 profile，本插件**没装**。网页端的 12264 入口是桌面进程自己的 web server，与桌面端同进程，
  所以两侧受同一个门禁影响。
- 同批被 0.3.0-rc.1 门禁挡住的一共 13 个 bundle，已全部处理（`dsh-memory-verification/scripts/compat-scan.mjs`
  可离线复算）：
  - **本地源码改区间（2 个）**：本插件；`D:\Users\34332\AI\dsh-sidecard-ask`（3.0.4，`engines.dsh` 追加
    `>=0.3.0-0 <0.4.0-0`，`test/verify.mjs` 的固定串断言同步更新，测试 89/0 + 1600/0 + 479/0 + locale 同步）。
  - **安装副本走版本豁免（11 个）**：`dshmarket@1.88.0`、`dsh-pdf-edit@0.4.5`、`dsh-office-tools@1.0.9`、
    `dsh-our-free-model@2.1.0`、`dsh-plugin-wallpaper-engine@1.5.3`、`@michengai/dsh-agency-agents@1.4.5`、
    `@michengai/dsh-skills-manager@1.5.9`、`@michengai/dsh-automation@1.1.5`、
    `@ebony-vinyl/dsh-our-free-model@2.8.5`、`dsh-cost-meter@1.9.110`、`dsh-mnemon@0.5.65`。
    写进 profile 的 `compatibility.json`（`plugin_manager list_version_exemptions` 可查、可撤）。
    走豁免而不是升级，是因为桌面端的 `resources/runtime/primary-runtime/dependencies/pnpm/bin/pnpm.mjs`
    在这台机器上不存在，`plugin_manager` 的安装/升级一律 `MODULE_NOT_FOUND`；豁免路径不需要 pnpm。
  - **上游已适配、可择机升级（不阻塞）**：`@michengai/dsh-agency-agents@1.4.7`、`skills-manager@1.5.11`、
    `automation@1.1.7`、`dsh-cost-meter@1.9.111`、`dsh-mnemon@0.5.67`、`dshmarket@1.88.1`、
    `@ebony-vinyl/dsh-our-free-model@3.1.0` 的声明已覆盖 0.3.x；`dsh-pdf-edit`、`dsh-office-tools`、
    `dsh-plugin-wallpaper-engine`、`dsh-our-free-model` 仍是旧声明（npm 上也没有新版）。
  - **导入面已核对**：11 个被豁免包 + 2 个本地包的源码没有 import 任何 0.3.0 移除的 `@deepseek-ai/*` 包
    （`compat-api-scan.mjs`，对照宿主 asar 里的 390 个包名），所以"豁免后能加载"不是纯粹赌版本号；
    但**未做运行时行为验证**——这条只有重启后逐个开关一遍才算数。

### 测试

- `node host-range-test.mjs` → ALL PASS（含 `range admits 0.3.0-rc.1`、`range rejects 0.4.0`）。
- `node test-all.mjs` → 9/9 全绿。
- 加载验证需要重启宿主；重启后应看到 `[instruction-memory] mounted: …`，`/instruction-memory/api?method=state`
  返回 200，设置页出现"指令记忆"。

## [1.6.9] — 2026-12-11

第四轮审计的**复查批次**。2026-12-11 在桌面端（Electron 0.2.2-rc.5，`dsh-app://app/`）与网页端
（`http://127.0.0.1:6272/`）两个承载上重新验了 1.6.6 / 1.6.7 / 1.6.8，并把 `0.2.3-alpha.3` 的
`client-connection` 与 `host-webserver` **真包拉下来读了实现**（不再靠推断）。结果推翻了自己前两版
的两个论断。

### 修复

- **trust-only 档按"宿主是否签发 peer"判定，不再是"一律封写"**（`lib/index.js`
  `rejectUntrustedCaller` / `handler` / `handleEventStream`）。1.6.7 在只暴露 `isTrustedRequest` 的
  宿主上拒绝**所有写**，理由写的是"该 verb 不建立身份"。读过宿主源码后这条站不住：
  `dsh-host-webserver.authorize()` 在 handler **之前**执行，
  `authPolicy(auth) { return ... : auth ?? "required" }` 默认 `required`，
  `if (policy === "required" && admission.peer === void 0) deny 503`，然后才
  `responder.handler(req, res, admission.peer)`。插件注册路由时不传 `auth`，所以策略就是
  `required`，**能到达 handler 的请求必定已由宿主验过 cookie，peer 就是凭据**（connection 自己的
  路由也是这么写的：`async (req, res, peer) => { if (peer === void 0) return }`）。
  于是：**有 peer → 完整授权（可写）**；**无 peer → 整条路由 503，读写都关**（这才是
  `auth: "anonymous"` 该有的待遇，因为此时连"谁在调用"都没建立，而一次读就能拿走全量
  store）。1.6.7 的做法使 alpha.3 用户"能看不能改"，是真缺陷，不是安全收益。
- **待确认条队列无界（1.6.7 引入的回归，`lib/client.js`）**。1.6.7 把单槽改成队列解决"第二条
  覆盖第一条"，但没有上限。在 `confirm` 不可信的端（Android WebView，或桌面壳抑制了对话框），
  每点一次破坏性操作就追加一条问题及其 action 闭包；确认条只显示队首，用户看到一个、实际排着
  N 个，得点 N 次才清空，闭包还各自钉住一份条目/File 引用。现在上限 4 条，超出**拒绝并说明
  原因**而不是静默丢弃——静默丢弃正是这套守卫存在的理由。

### 推翻自己前两版的论断（附证据）

- **1.6.6 说"`admit()` 在未 inject `connection.authentication` 的 fiber 上会抛
  `cannot get property ... without inject`"——错。** alpha.3 的
  `HostConnectionService` 在构造函数里就把它取好了：
  `this.authentication = ctx["connection.authentication"]`（第 371 行），而
  `new HostConnectionService(connectionCtx, ...)` 建在
  `ctx.inject(["connection.authentication"], ...)` 的回调里。`admit()` 访问的是这个普通字段，
  不会因为**调用方** fiber 没 inject 而抛。结论：alpha.3 上插件调 `admit()` 是可行的，
  trust-only 档在正常部署里根本不该触发——它现在只剩"`admit` 真的抛错或不存在"这一种触发条件。
- **1.6.7 的"trust-only 一律封写"——过度保守，见上**。
- **上一轮报告说 B2"本机 GUI 从 `http://127.0.0.1:PORT` 打开 → 桌面分支不启用 → 坏"——错。**
  那个 http 入口是**网页端**，走浏览器分支才是正确行为；桌面端是 `dsh-app://app/`。实测 `/ui`
  与 `/app` 都是 404，SPA 只挂根路径，两端 `apiEndpoint` 解析都正确（新增
  `dsh-memory-verification/scripts/two-surface-probe.mjs` 固定这条）。
- **`isDesktopShell` 的 `loopback + Electron` 分支永不触发**。`dsh-app://app/` 的 hostname 是
  `app`，不满足 loopback；网页端 UA 不含 `Electron`。它是无害的防御性死代码，但说它"修好了 B2"
  并不成立——B2 本来就不是缺陷。

### 本轮核实为正常（实测，非推断）

- 写门在 6272 上有效：匿名 `state` / `save-entry` → 401；伪造 `Origin` + `Sec-Fetch-Site` → 仍 401。
- 端口 6771→6272 不影响桌面端：壳的 `hostUrl = await host.start()` 动态取，无硬编码。
- `dsh-app` 注册了 `standard + secure + supportFetchAPI + stream`，桌面端 SSE 可行性成立。
- `will-download` 只接管 `#dsh-download=`，插件的 `blob:` 导出走 Chromium 默认下载；插件
  "无法确认落地、给面板内 JSON"的文案是诚实的。
- `0.2.3-alpha.3` 的 verb 形状实测：`requestRejection` **0 次**、`isTrustedRequest` 3 次、
  `admit(` 1 次——与 1.6.6 的描述一致（除了它对 admit 是否抛错的解释）。

### 仍然未修（需要真机/真窗口，不要当已修）

- **桌面渲染进程端到端**：删除→确定→条目 −1、导出落地、SSE 走 `dsh-app://`，三项都只有静态可行性。
- **`0.2.3-alpha.3` 实机未跑**：本轮的 alpha.3 结论来自**真包源码**，不是运行中的宿主。要坐实
  "alpha.3 可写"，仍需要在那个宿主上起一次真实保存。
- **`memory.json` 自 2026-11-19 未变**：无法区分"用户没编辑"与"写入路径有问题"，需要一次真实
  保存来分辨。

## [1.6.8] — 2026-12-04

1.6.7 的**补发**：同一批审计修复，加上两条只在 CI 上才暴露的问题，以及一次发布流程的更正。

### 为什么会有 1.6.8

1.6.7 的 tarball 是**本地** `npm publish` 上传的（registry 时间 2026-12-04T11:00:42Z），因此**没有
provenance** —— 这与"1.0.13 起一律由 CI 经 OIDC Trusted Publishing 发布"的约定不符。而 CI 当时发不出去，
原因正是下面两条：`check-metadata.mjs` 在浅克隆上把"这个检出没有 tag"误判成"所有版本都没有 tag"，
在 npm 见到包之前就整条流水线拒了；Windows 上的 `rename` 抖动又让 `contract` 段落在矩阵上红。

1.6.8 是这版代码**经 CI 的首次正式发布**（带 provenance），内容 = 仓库 `main` 与 `v1.6.7` tag 指向的那份。

### 修复（只在 CI 上暴露，产品行为不变）

- **`check-metadata.mjs` 先问 `git rev-parse --is-shallow-repository`**。tag 触发的 `actions/checkout`
  只取那一个 tag，`git tag --list` 于是只返回 `v1.6.7`，历史小节全部"缺 tag"，CI（run 47321210937）
  与 Publish（47321215014）都红了。"这个检出拿不到 tag"与"没有 tag"是两个问题：前者打印原因并跳过，
  后者才失败。
- **Windows 上 `memory.json` 的换名重试**（`lib/index.js`）。`rename(tmp, target)` 在目标文件被杀软或
  索引器短暂占用时返回 `EPERM` / `EBUSY`，这不是用户能处理的权限问题；`contract` 的
  `hand-edited options` 用例因此在 Windows 矩阵上偶发红（run 47321737971）。现在重试四次（约 230 ms）
  后仍失败才抛出原错误；`ENOENT` 保留原有的"临时文件被外部删除"修复分支。

### 发布流程更正

- `v1.6.7` tag 指向的主干**包含**以上两条修复，而 npm 上的 1.6.7 **不包含**（它是本地那次 publish
  的产物）。以 1.6.8 为准。
- 从本版起，tag 一致性校验只在**完整检出**上生效；浅克隆会打印提示并跳过，不再把环境限制当成缺陷。

### 测试

- `node test-all.mjs` → 9/9；`node check-metadata.mjs` 在完整检出与无 tag 的模拟克隆上都通过。
- CI（run 47322417989，1.6.7 主干）`test` 全矩阵绿，`host-range` 全绿。

## [1.6.7] — 2026-12-04

第四轮审计（技术评审团三条线：架构 / 应用安全 / 验收）的修复批次。本轮**没有新功能**，只修审计
在 1.6.3→1.6.6 之间确认的缺陷，其中两条是"一端坏、另一端好"的真差异。

先把前提说清楚：**1.6.4 从未发布**——无 tag、无独立提交、npm 上 `@1.6.4` 返回 404，其客户端改动
（444+/101−）被压进了 1.6.5 的提交。上一节的 `[1.6.4]` 已改标「未发布」。因此"近三个版本"实际是
1.6.3 / 1.6.5 / 1.6.6，而"1.6.5 修好了 1.6.4 的 P0"这句话在证据上不可二分。

### 修复（写门）

- **A1 · 门禁 verb 抛错不再决定整个请求**（`lib/index.js` `connectionGateVerdict`）。1.6.6 按
  "第一个存在的 verb"择一，且调用方把抛错归一成 401——于是当宿主同时暴露 `requestRejection`
  （内部可能转调 `admit`，而 `admit()` 在未 inject `connection.authentication` 的 fiber 上会抛）
  时，**读也 401，设置页整页打不开**，提示还误导成"需要登录"。现在三个 verb 按强度逐个试，
  抛错记日志继续下一个，全部不可用才拒绝，并在文案里说明"这是宿主版本不匹配，不是登录问题"。
- **A2 · trust-only 门只放行读，写一律 503**（`connectionGateVerdict` / `rejectUntrustedCaller` /
  `writeGateRefusal`）。`isTrustedRequest` 只校验来源，宿主源码自述它 "never establishes identity"。
  在只暴露该 verb 的宿主（0.2.3-alpha.3 形状）上，本机任意进程带 `Host: 127.0.0.1:PORT` 即可穿过，
  而本路由的每一次写都会进"注入到此后每轮对话"的文本。现在把"门只证来源"这一档标成
  `gate-trust-only`：读照常（面板要能打开并说清原因），写返 503 并给出原因与两条出路。
- **A2 附带**：`admit()` 从"最后备选"提到 `isTrustedRequest` 之前——它是唯一能确认身份的 verb，
  有它就不该退到弱的那一档。
- **B1 · 只有桌面端会踩的死锁，改为说清楚**（`writeGateRefusal` 的 403 文案）。fence-less 且用户
  按 503 文案设了 `DSH_INSTRUCTION_MEMORY_ALLOW_UNGUARDED_WRITES=1` 之后，写仍要求 `Origin` 或
  `Sec-Fetch-Site: same-origin`，而桌面壳转发时会**删掉这两个头**——桌面端永久 403、网页端能写。
  **判定不改**（放宽来源校验等于签收一个调用方自带的头，这正是 1.6.3 已否决的设计），只把事实写进
  文案：桌面端该开关无效，要写只能让宿主提供 `connection` 服务。

### 修复（客户端）

- **A3 · `confirmThen` 不再有返回值**（`lib/client.js`）。1.6.5 三个分支都 `return true`，返回值零
  信息量；而 1.6.4 的 P0（"点删除→确定→什么都不发生"）正是一个把它当布尔读的调用点。现在函数返回
  `undefined`，调用点统一是"裸调用 + `return`"（九处已全部是这个形态），`lint.mjs` 新增**位置门禁**：
  `confirmThen(` 不得出现在 `if (...)` / `while` / `switch` 头、`return`、三元 `?`、`&&` / `||` / `!`
  或普通的 `=` 赋值之后；注释里引用的示例不误报。
- **A4 · 待确认条从单槽改为队列**（`pendingConfirm` → `pendingConfirms`）。原来第二条问题会**覆盖**
  第一条：用户看到一条，点【确认】执行的却是第二条动作（意图错位，不只是丢失）。现在队列头部渲染、
  确认/取消各弹出队首、下一条自动接上；打开编辑器仍清空整个队列（此时用户已不在这批问题上）。
- **A4 连带 · 一次性闸门改成按问题 id**（`confirmFiringRef`）。队列化把这个布尔闸门的两个错解同时暴露
  出来：一直保持 `true` 会把**下一条**永久锁死（它的按钮永远是 disabled），每次出队都重置又会让一次
  双击执行**两条不同的**删除。现在闸门存"刚执行的那条问题的 id"，只对同一条判等；`ui-test` 新增
  「连续排队两条 → 两条都能依次确认」的用例，正是这条的回归。
- **B2 · 桌面分支在 http 入口也能认出来**（`isDesktopShell`）。判据原来只认 `location.protocol ===
  'dsh-app:'`，而桌面宿主同时用 `http://127.0.0.1:PORT` 提供同一个 profile——从那个入口打开时桌面
  分支不启用，导出退化成"已请求保存"，保底 JSON 不给。现在补一条"回环 host + UA 含 `Electron`"。

### 修复（交付面）

- **A5 · CHANGELOG 不再把未发布批次写成已发布**。`[1.6.4]` 改标「未发布（内容已并入 1.6.5）」；
  1.6.5 的"工作区仍未提交"一条更正为已在 `101f0a5` 提交。`check-metadata.mjs` 新增双向校验：
  每个 `## [x.y.z]` 节要么有 `v<版本>` tag、要么写明未发布（1.0.10–1.0.12 按文件头的既有声明豁免）；
  反过来，`package.json` 的版本必须有同名节与同名 tag。无 git 时只跳过 tag 那一半，不静默通过。

### 测试

- `contract-test.mjs`：翻转 `alpha.3 fence: isTrustedRequest() true admits a write`，改为"读 200 /
  写 503"两条；新增 `1.6.7: a throwing requestRejection falls through to admit()（读仍 200）`与
  `1.6.7: every verb throwing is still a refusal (401)`。
- `lint.mjs`：确认门禁从"第二实参是否含 `send(`"扩到"调用所处的语法位置"，并豁免注释。
- `check-metadata.mjs`：见上。
- 全量：`node test-all.mjs` → 九段全绿；本轮另跑了一次单段 `contract` / `ui` / `mobile-shape` 复核。

### 已知边界（本轮仍未解决，不要当成已修）

- **桌面渲染进程（`dsh-app://app`）仍无端到端证据**：`grep isDesktopShell|desktopHint *.mjs` 在
  本轮之前零命中，B2 的修复也只到"判据正确"，没有真窗口点击、导出落地、`EventSource` 走自定义
  协议的实测。这一条是验收门，不是代码缺陷。
- **alpha.3 实机仍未复测**：A2 的 503 档在单元层面已锁，但没有在真实的 0.2.3-alpha.3 宿主上跑过；
  复测产物需同时记录宿主版本与探测到的 verb，否则"通过"不可解释。
- **W1（网页端 cookie 按 Host 名签发，`localhost` / `[::1]` 混用即 401）** 仍归宿主，插件侧只在
  文档里写明"用 `127.0.0.1`"。
- **`1.6.4` 的客户端改动** 仍在 1.6.5 的提交里，无法按版本二分；只能按本节叙述回溯。



写门禁恢复对 DSH 0.2.3-alpha.3 的兼容。

alpha.3 的 `HostConnectionService` **移除了 `requestRejection()`**，改为公开
`admit(req) -> { peer } | { rejection: 401|403|503 }`，并保留了只做来源校验的
`isTrustedRequest(req)`。插件仍只探测旧 verb，于是在 alpha.3 上 `connectionGate` 一直是
null：宿主明明已经完成会话鉴权，设置页却只能读，所有写操作（保存、删除、导入、选项）
一律 503「没有宿主的 connection 会话鉴权门」。

### 修复

- **门禁探测兼容三种契约**（`lib/index.js`）：`requestRejection`（≤0.2.2）、
  `isTrustedRequest`、`admit`；判断"服务可用"的条件同步放宽。
- **alpha.3 优先 `isTrustedRequest`**。`admit()` 通过 Cordis 从**调用方 fiber** 解析
  `this.authentication`，插件未注入 `connection.authentication` 时调用它会抛
  "cannot get property … without inject"，并让所有请求变成 401。该路由在宿主 webserver
  层默认 `auth: 'required'`，cookie 已在 `webserver/authorize` 校验，因此这里可用的
  最强 verb 是来源/宿主信任位；`admit` 保留为后备。
- **未文档化的 admission 形状一律拒绝**（401），不把意外对象当放行。

### 测试

- `contract-test.mjs` 新增 11 条断言：`admit()` 返回 `{ peer }` 放行；401/403/503
  透传；`undefined` / `{}` / `{ peer: null }` / `{ status: 200 }` fail-closed；
  `isTrustedRequest` true 放行、false 403；无 `connection` 服务时写入仍 503。
- 隔离宿主复测：alpha.3 与 0.2.2-rc.5 各 21/22；唯一失败是既有的
  `ipv6-loopback-equivalent` 口径（cookie 按 `127.0.0.1` 签发，测试改用 `[::1]`），
  与插件无关。

### 已知边界

- `isTrustedRequest` 只覆盖 Host/Origin 半边；cookie 依赖宿主把该路由按
  `auth: 'required'` 处理。若宿主改掉这个默认值，需要在 alpha.3 上重新确认真实的
  未登录请求仍会被挡在 handler 之前。

## [1.6.5] — 2026-11-25

第三轮手机适配（1.6.4）的**回归修复**。1.6.4 把八处确认改成了"confirmThen + 重放处理函数"的形态，
其中条目删除把动作写进了重放闭包、调用点后面没有语句 —— 在有真对话框的**桌面端与网页端**点"删除→
确定"什么都不发生（0 次 POST、无撤销条、无报错），而手机（无对话框）反而正常。本轮把这个状态机
**重写成不可能再犯的契约**，并给三处缺失的护栏补上用例。

### 修复（阻断）

- **桌面/网页的单条删除恢复**（`lib/client.js` 条目行按钮）。根因不是一处笔误，而是 1.6.4 的
  `confirmThen` 契约本身反直觉：它在"真对话框点了确定"时返回 `false`（意思是"调用方继续执行
  自己的动作"），却**不调用** `run`。八个调用点里七个把动作放在 `if` 之后、只有删除把动作塞进
  `run`，于是那一处静默失效。**新契约（1.6.5）**：`confirmThen(message, action)` **总是**返回
  "调用方应停止"——有对话框就直接执行 `action`，没有就把它停到面板内确认条，用户点【确认】后执行；
  动作只有一份，不再有"重放处理函数"。八处全部改为 `confirmed` 参数 / 局部函数形态，
  批量删除的确认移到工具栏调用点（`doBatch` 内部不再问）。
- **测试门禁不再短路**（`test-all.mjs`）。`npm test` 原来是 `a && b && c …`：本机装了第二份 DSH
  时 host-range 一段红，后面七段（含 1.6.4 新增的 25 条移动端断言）**一条都没跑**，
  这条 P0 就藏在"看起来只有兼容性一条问题"的日志后面。现在九段各自独立跑、逐段报退出码、
  最后汇总；任一段失败整体仍失败，但**不会再隐藏后面的结论**。
- **确认按钮双击只执行一次**。1.6.4 的按钮点击后没有一次性闸门，两次激活（双击/触摸抖动）会
  发两条 `delete-entry`（服务端幂等救下），而 `import-data` / `restore-data` 从未验证过。
  现在 `confirmFiringRef` 在同一个问题生命周期内只放行一次，下一次排队时才重置。
- **island 分块按"转义后"长度**。1.6.4 按原始 UTF-8 字节 12 KiB 切，忽略了 JSON 转义：
  `"` 与 `\` 各翻一倍、C0 控制符变 6 单位。实测 `"`×20000 → 单帧 **24678** UTF-16 单位、
  控制符载荷 → **73830**，都超过壳的 16 KiB（`island_messages.dart` 用 `raw.length` 计），
  连一段真实的配置片段也到 **16396**。现在 `splitForBridge()` 逐 code point 计
  `islandJsonCost`（引号/反斜杠 2、控制符 6、代理对 2、其余 1），把信封本身也计入预算；
  `mobile-shape-test` 增加引号/反斜杠/换行/控制符/真实配置片段五组用例，并静态断言
  `sendToAppBridge` 必须使用它（只测 helper 会在实现被换回时仍然绿——这正是 1.6.4 漏检的原因）。

### 修复（授权与数据面）

- **跨目标免确认（arm 泄漏）被根除**。1.6.4 用"文案字符串"当一次性凭据：重放处理函数时若在到达
  `confirmThen` 之前早退（`busy`、空选择、体积判定），凭据会残留，下一次**同一文案**的动作
  （删快照 / 整体恢复 / 导入的文案都是常量）会直接执行、不再确认。新契约没有"凭据"，确认时
  直接执行那一次动作，因此不存在可泄漏状态。
- **批量删除的目标锁定**。排队期间改动选择时，文案写"删除 3 条"、实际可能删 N 条；现在批量
  动作把 ids 固定进闭包（`doBatch(op, value, ids)`）。
- **`window.DshGoIsland` 判据要求可调用**。`window.DshGoIsland = {}`（任意脚本，或共享设置页的
  其它插件）以前会把整条移动分支打开：不发 blob 下载、反馈表单换成说明、确认走面板。
  现在判据是 `typeof postMessage === 'function'`，与 `sendToAppBridge` 一致。
- **导出面板的 JSON 会自清**。全量 store（全部配置集 + 形象）渲染后常驻屏幕，会被任务切换
  缩略图/共享屏幕看到，Android ≤9 还会留在剪贴板。现在 3 分钟后自动清空，卸载时也清。
- **冲突覆盖保存改为正常确认**。`editor.conflictOverwrite` 是唯一在 WebView 上从"静默拒绝"变成
  "静默同意"的 `allow` 回退（会覆盖另一窗口的修改），现在走面板确认；取消编辑与源码重载
  仍保留"无法弹框就放行"的语义（不丢已保存数据）。
- **打开编辑器时收起待确认条**。1.6.4 的确认条只在列表视图渲染，排队后点编辑会让动作"悬空"。

### 修复（兼容性守卫）

- **LIVE GUARD 不再把"桌面壳版本"当成运行时版本**。`runtime.json` 的 `desktopVersion` 是**壳**
  版本；宿主自己的兼容门比较的是 `@deepseek-ai/dsh`。官方装两者相等所以从未暴露，而本机的
  `DeepSeek Harness Uncensored` 用日历号 `2026.1123.0` 包着一个区里看不到的运行时，
  guard 于是报 `NOT COVERED` 并建议往 `COVERED_LINES` 插一行 2026 —— 那会把"从未启动过的宿主"
  写进 `peerDependencies`/`dsh.engines.dsh` 与市场卡片。
  现在 guard 只读 `resources/app/dsh/node_modules/@deepseek-ai/dsh/package.json`；读不到（运行时
  在 `app.asar` 里）就打印 `SKIP … runtime version unavailable`，**不**断言一个宿主门不使用的数字。
  声明区间没有改：`2026.1123.0` 仍是**未声明**宿主。

### 可访问性

- 条目行的删除按钮补 `aria-label`（含条目标题）。此前页面里同时有集合删除、快照删除、批量删除
  与条目删除，四个按钮的可见文本都是"删除"，屏幕阅读器无法区分——测试也因此点错过目标。

### 测试

- `ui-test.mjs` +2 组：可信对话框点删除 → 条目恰减 1；无对话框 → 确认条出现、连点两次仍只删 1 条。
- `mobile-shape-test.mjs` +7 组：转义密集载荷的帧长度、拼回一致性、旧预算的回归护栏、
  `sendToAppBridge` 的静态连线断言、桥 stub 与可调用桥的判据。
- `lint.mjs` 新增**形状门禁**：`confirmThen(` 的第二个实参不得含 `send(`（动作不得写在重放闭包里）。
  这条规则直接对应 1.6.4 的 P0，静态可拦。
- 三处变异验证（改坏必须变红，均已还原）：把动作写回闭包 → lint 红；把分块换回原始字节 →
  帧断言红；新契约下删除用例本身即护栏。

### 已知边界

- 真实 Electron 渲染进程的点击仍是未验证项：本报告的证据链是"真实 React shim + 真实路由 +
  真实 store"，不是真窗口录制。代码路径已由 lint + ui-test 双向锁定。
- `2026.1123.0`（Uncensored 安装）**未声明支持**：要支持它必须在那个宿主上真跑一次
  （装载、注入进组装后的提示、路由应答、设置页下发）再扩声明；本轮只把 guard 的假红改成 SKIP。
- 无 Android 真机：手机侧仍为代码级结论（帧预算现在按壳的真实口径计算，但壳侧丢弃行为未在
  设备上确认）。
- ~~工作区仍未提交（`mobile-shape-test.mjs` 与 `test-all.mjs` 是新增文件）~~：**1.6.7 更正**——
  两者已在 `101f0a5`（1.6.5）提交，`npm test` 九段全跑；本条在发布时即已过期。

## [1.6.4] — 未发布（内容已并入 1.6.5）

DSH Go（Android + WebView island）适配批次（技术方案评审团三条线的结论）。**没有引入新的手机功能，
而是把三处"看起来能用、实际静默失效"的路径修掉**，并把 Android 分支第一次纳入自动化门禁。

先说一条被证实**不是**问题的事：1.6.3 的写门 fail-closed 在 DSH Go 上不可达。Go 跑的是 `dsh web`，
`dsh-web-app` 必然注入 `connection`，`writeGateRefusal` 在第一行就放行，手机端保存/删除/导入不受影响。
真机上唯一要确认的是面板没有出现「写操作已停用」警示条（或快照 `security.writeGate === 'fence'`）。

### 修复（阻断）

- **手机端八类确认操作静默无效**。DSH Go 的 WebView 没有 `WebChromeClient.onJsConfirm`
  （`island_handle.dart` 只设 NavigationDelegate 与 `DshGoIsland` 通道），`window.confirm` 因此
  **存在、不抛错、恒返回 false**；`askConfirm` 把它判成"用户点了取消"，于是删除条目、批量删除、
  删除形象、删除配置集、历史恢复、历史删除、从备份恢复、导入全都变成零反应的 no-op，连
  `confirm.unavailable` 那句提示都永远走不到（它只在 `CONFIRM_UNAVAILABLE` 分支）。
  1.6.3 把导入确认搬到宿主后更糟：客户端在 `askConfirm` 就 return，`confirm:true` 发不出去。
  **修复**：新增 `confirmDialogsAreTrustworthy()`（UA 与 `DshGoIsland` 双判据）；不可信时
  `askConfirm` 返回 `CONFIRM_UNAVAILABLE` 而不是 `no`；八处调用点改走 `confirmThen()`，
  把问题停到面板内确认条（【确认】/【取消】）并在确认后**重放同一个处理函数**（
  用一次性 `armedConfirmRef` 放行，避免在无对话框环境里自我排队）。

- **手机端导出是假成功**。`sendToAppBridge` 只要 `postMessage` 不抛就 `return true`，面板随即显示
  "已交给 DSH Go 保存"并 `return`——而 stock DSH Go 的 `parseIslandMessage` 没有 `save` 分支
  （未知 `t` 返回 null 被丢弃），保底 JSON 也被跳过。用户以为有备份，卸载 App 时 rootfs 随包清空。
  **修复**：桥改为"附加通道"——先渲染面板内完整 JSON，再尝试桥；文案改成"已发送 N 条消息，
  无法确认文件是否落地，若分享面板没出现或没保存成功请用下面的完整 JSON"。

- **island 分块按字符、上限是字节**。`CHUNK = 6000` 是 JS code unit，协议上限是
  `IslandMessageLimits.maxBytes` = 16 KB；实测 6000 个汉字序列化后 **18098 字节**（超 1714），
  同长度 ASCII 只有 6098 字节。手机上的记忆几乎必然含中文，所以就算壳以后支持 `save`，第一块就超限。
  **修复**：`splitByBytes()` 按 UTF-8 字节切、单块 12 KiB（留出 JSON 信封与 `"`/`\` 转义余量），
  按 code point 迭代因此永不切开代理对；中文安全上限落在约 4 千字/块。

### 修复（正确性 / 可观测）

- **`writeGate` 的启动竞态**：`connection` 服务 attach / detach 时只写日志，不推快照，面板可能长期
  显示过期的"写操作已停用"（而写入其实已可用）。现在两个边沿各推一次快照。
- **导出范围披露**：一次导出携带**全部配置集 + 用户形象**，而面板本身只显示激活集合。文案现在
  写明「含 N 个配置集 / M 条指令 / K 个形象」。
- **手机上的反馈入口**：`send-feedback` 需要 SMTP 配置从环境变量进来，而 DSH Go 的壳
  `environment().clear()` 后只填固定几项，按钮必然失败。Android 上改为一段说明，不再渲染表单。
- **fence-less 的 503 文案**补一句平台现实：DSH Go 里设不了环境变量，请在 App 内重启/升级 App，
  或让 App 提供带该开关的构建。

### 测试

- 新增 **`mobile-shape-test.mjs`**（并入 `npm test`，27 条断言）：按字节分块的三条不变量
  （每块 ≤ 上限、可逐字节拼回、不切代理对）+ 回归护栏（旧的 6000 code unit 分块确实超限）+
  对话框信任矩阵（普通浏览器 / `; wv)` WebView / 注入 `DshGoIsland` / confirm 缺失 / confirm 抛错 /
  无 window），以及"WebView 回答 unavailable 而不是 no""unsaved-draft 仍然放行"。
- 该文件是本仓库第一次真正执行 Android 分支：此前 `grep isAndroidWebView|DshGoIsland` 在所有
  `*.mjs` 里零命中。

### 已知边界（本轮不修，理由记在此）

- **无 `connection` 时"读"仍无闸门**：`export-data` / `read-source` 属只读方法，返回全量 store。
  正确的收紧方式是"挂载时生成一次性 nonce 注入面板、读写都要求携带"，但插件无法向宿主渲染的
  客户端 bundle 注入秘密（`settings.section` 只给 React 组件，不给 HTML），因此本轮不采用。
  手机上的实际边界是平台补丁 + 宿主 `connection`，两者都在时这条不成立。
- **SSE 32 条上限在 WebView 后台不关连接时可能被耗尽**：需要壳在 `onPause`/销毁时关闭 SSE
  （README 已列为平台待办），插件侧无法区分"同一个 WebView 重连"与"新客户端"。
- **真机未验证**：`sharing` 面板取消后的临时文件清理、`AndroidManifest` 的 `allowBackup`
  （决定 rootfs 里的指令与形象是否会被自动备份上云）、cleartext 配置、Doze 下的 SSE、字号与深色。
- README 里「无 `--patch` 时鉴权回退成仅回环、无鉴权」这句现在限定为**宿主自带路由**：
  1.6.3 起插件自己也会调 `connection.requestRejection`，只要 `connection` 服务在树里，
  本插件路由仍要求登录 cookie。

## [1.6.3] — 2026-11-20

第三轮审计（技术方案评审团：架构 / 应用安全 / 验收三条线）的修复批次。**一条阻断级缺陷**：
v1.6.0 的头号功能「触发词 → 本轮强制」在真实宿主上是死代码，桌面端与网页端同时失效；
`npm test` 全绿（1065 PASS）与机制不可用并存，因为整个套件里没有任何一条用例用过宿主真实
发送的消息形状。

### 修复（阻断）

- **触发词取不到文本，功能从未触发**。`lib/index.js` 的 `user/message` 处理器读
  `event.data.text`，而宿主交给插件的是**消息对象本身**——`{ id, role, content:
  ContentBlock[], source }`（`dsh-llm` 的 `MessageBase`；`dsh-session` 里
  `event.type === 'user/message' ? data : data.message`）。`text` 因此在真机上恒为空，
  处理器在 `text === ''` 处直接 return，只有手工构造 `{ text }` 的夹具能触发。现在按
  `content` 的 text 块拼接（保留两种字符串回退供夹具与旧宿主使用）。
- **提升赶不上本轮第一个请求**。宿主 `preStep()` 先 `systemPrompt.assemble()`、
  `step()` 里才 `append('user/message')`，而 section 文本在 assemble 时就已求值。所以即使
  上面那条修好，无工具调用的单步回合也拿不到提升。**文案已按事实更正**：标注与注释统一为
  「从命中之后的下一次注入开始生效，不追溯已发出的请求，到本回合结束为止」，不再宣称「当轮
  立刻生效」。

### 修复（安全）

- **无 `connection` 服务的 profile 默认停用写操作（fail-closed）**。v1.6.2 的写门判据是
  「请求像不像浏览器」（`Origin` 或 `Sec-Fetch-Site: same-origin`），而这两个头都由调用方
  自带——注释自己写着"只加一行 `Sec-Fetch-Site: same-origin` 即从 403 变 200"。这条路径能
  改写每轮注入的指令，等于把持久化提示注入放在一个自证头之后。现在没有宿主 `connection`
  服务时，所有修改方法一律 503（读操作照常，设置页可打开查看）；单用户设备可显式
  `DSH_INSTRUCTION_MEMORY_ALLOW_UNGUARDED_WRITES=1` 恢复旧的宽松判据（重启生效）。
  设置页会读取快照里的 `security.writeGate`（`fence` / `opt-in` / `refused`）**在用户动手
  之前**就把这件事说出来。
- **`reload` 真正只读**。它列在只读集合里，但 `readFromDisk()` 的 `.bak` 提升分支会
  `writeToDisk()`——一个被归为"读"的方法能落盘。现在 `reload` 传 `write: false`：备份被载入
  内存、注入照常，但写回留给下一次真实保存，且 `saved` 恒为 `false`（字段含义保持"本次操作
  是否持久化了存储"）。
- **导入 / 整体恢复 / 迁移旧文件的确认从客户端移到宿主**。v1.6.1 只加了面板对话框，任何能
  通过写门的调用方都可以不经确认直接 POST 同一份 payload，而导入的条目会保留 `triggers`
  与 `when`——配合 1.6.0 的语义，一行文本就能变成"每轮必执行"。现在
  `import-data` / `restore-data` / `adopt-legacy` 要求 `args.confirm === true`，面板在用户
  同意后发送该字段；确认文案也补上了"会保留触发词"这一句。
- **`本轮强制` 纳入防伪造白名单**。`FORGED_ENTRY_PREFIX` 只列了「始终 / 条件必做 / 按需」，
  而 1.6.0 开始输出「本轮强制」——条目正文里手写的同名行可以原样通过，读起来与本插件自己的
  结构行完全一样。标签列表改为 `ENTRY_TAGS` 一处定义，"打印的标签 ⊆ 中立化的标签"这条不变式
  由测试逐项枚举。
- **临时文件改为独占创建（`wx`）**。`.bak` 提升或重试路径会用 `open(tmpPath, 'w')` 在原路径
  重建临时文件；同一路径若被放置符号链接，会写到链接目标。`ensureSchemaFile` 同型。
- **请求体并发上限**。单个请求体有上限，但同时在途的数量没有，同用户进程可以并行打开多个大包
  压宿主堆。现在最多 8 个在途（`MAX_BODY_IN_FLIGHT`），按"仍在累积字节"计时，body 读完即
  释放，不会让慢写饿死面板自己的 `state` 轮询。

### 修复（正确性 / 可观测）

- **`FORCED_IDS` 不再是模块级全局**。它被同进程内所有会话共享，A 会话命中触发词会把该条在
  B 会话里也提升为「本轮强制」（实测：同进程两个实例，驱动 A 的监听器，A 与 B 同时变红）；
  且全文没有任何回合结束清理，提升会一直残留。现在按会话键存 `Map`，`turn/end` /
  `turn/abort` 清理；section 渲染时从装配上下文取会话键，取不到才回退到"最近一次"，因此单
  会话宿主行为不变。上下文明确给出会话时，无记录即"该会话没有提升"，绝不借用别人的。
- **提升只作用于激活集合**。匹配与键都改用 `setId\0id`（库内其它地方一致的去重键），排序前先
  过 `activeScope`/`inScope`：非激活集合里的触发词不再能改写激活集合的同 id 条目（F13）。
- **`refreshSection` 不再 dispose + 重注册**。section 文本本来就是活 thunk，每次装配都会被
  重新求值，重注册既多余又危险：它发生在 `session/event` 处理器里（与当轮装配并发），且
  dispose 抛异常时句柄已被置空，`syncSection()` 会再注册一份而旧的仍然活着——同一 prompt 里
  两份记忆块。现在只做 `syncSection()`（处理呈现/移除边沿）与快照推送。
- **`injection.forced`**：快照发布当前被提升的条目 id，面板不再"标签变了但界面什么都不说"。
- **`maxTriggers` / `maxTriggerLength` 进入 `limits`**：面板此前硬编码 `slice(0, 8)` 并复用
  标签上限，8/24 与标签上限相等只是数值巧合。schema 与代码的两侧漂移也进了 `verify.mjs` 的
  比对清单。
- **客户端能区分桌面壳**（`location.protocol === 'dsh-app:'`）。桌面导出此前没有分支，全部落
  通用 `blob:` 下载，而宿主的下载处理只认自己标记的链接——现在桌面导出会同时给出"完整 JSON"
  这条保底通道，不再声称文件一定落地。

### 测试

- `contract-test.mjs`：新增真实 `user/message` 形状用例组（真实形状提升、另一会话不继承、
  `turn/end` 回落、非人类来源不提升、扁平 `{ text }` 兼容、同一条目只出现一次提升标签）；
  新增 `desktop + fence` 形状（无 `Origin`、无 `Sec-Fetch-Site`、注入 cookie、门放行 → 写
  必须 200）——此前只测了"桌面 + 无 connection"这种出厂 profile 不存在的组合；
  新增 fence-less 默认 fail-closed 的六条断言（写 503、伪造单头无效、读仍 200）；
  `READ_ONLY_METHODS` 的源码钉改为 `METHOD_KINDS` 表 + 与 dispatch switch 的**双向**差集断言。
- `smoke-test.mjs`：四种标签（含「本轮强制」）逐项枚举中立化；`planInjection` 的 forced 参数
  与跨集合键的用例。
- `section-order-test.mjs`：候选集加入**未打包安装**（本机 `app.asar` 已改名，真正在跑的是
  `resources/app/dsh` 的 0.2.2-rc.5）；无宿主时打印 `SKIPPED` 而不是 `ALL PASS`，CI 不再把
  "什么都没断言"计成绿。
- `verify.mjs`：`triggers.maxItems` / `trigger.maxLength` 进入 schema ↔ 代码漂移比对。

### 已知边界

- 「本轮强制」的生效时机是**下一次注入**（原：当轮）。若要做到真正的同回合，需要把提升改由
  runtime-context provider 承载，并在 `agent/pre-step` waterfall 里用本轮消息计算——那是宿主
  侧装配顺序的改动，需要单独验证，本版只把语义写诚实。
- 插件仍不注册任何面向模型的工具，模型没有"被注入后自己调用工具持久化"的写入面。
- `reload`、`state`、`read-source` 仍会物化一份**本插件自己的默认空 store**（首次运行、设置页
  打开时），但物化内容从不是调用方给的。

## [1.6.2] — 2026-11-19

第二轮增量审计（桌面端 runtime 已升到 0.2.2-rc.5）的修复批次，主体是**修 1.6.1 自己引入的一个
回归**，以及让测试真正覆盖"桌面壳转发"这种请求形状。

### 修复（1.6.1 的回归）

- **`reload` 放回 `READ_ONLY_METHODS`**。1.6.1 把 `export-to-dir` / `send-feedback` 移出只读集合时
  连 `reload` 一起删掉了，而同一提交的注释、CHANGELOG、README、提交信息**四处**都写着"reload 有意
  保留"。触发条件是「桌面壳转发（必然剥掉 `Origin` 与 `Sec-Fetch-Site`）+ profile 没有
  `connection` 服务」，此时面板「重新载入」会永久 403。本机 3080 有 `connection` 门，所以线上看不
  见——这正是它需要一条**不带 origin** 的用例才抓得住的原因。

### 修复（说明与事实不符）

- **写门的注释与拒绝文案**。原文称 `Sec-Fetch-Site` "script cannot set it"，并告诉用户
  "本机脚本 / curl 的写入会被拒绝"。两者都错：`Origin` 与 `Sec-Fetch-Site` 是普通请求头，本机任何
  进程都能自带一个（实测加一行 `Sec-Fetch-Site: same-origin` 即把 403 变 200）。现在注释与文案都
  按"只挡浏览器跨站，不是身份校验"表述，并指向 `REQUIRE_AUTH_FENCE=1` 或宿主的 `connection`。
- **只读集合的注释**。"它们只读内存、不写任何东西"对 `state` / `read-source` 不准确——两者在首次
  运行时会物化一份默认空 store。改为"物化的内容是本插件自己的默认值，从不是调用方给的"。

### 修复（测试）

- **`section-order-test.mjs` 的 asar 分支此前是死代码**。asar 目录里文件的 `offset` 是**字符串**，
  而该测试要求 `typeof offset === 'number'`，于是每次读 `app.asar` 都抛错并静默回退到 profile 树。
  这台机器上 `profiles/node_modules/@deepseek-ai/dsh-system-prompt` 是 TRAE 打包的
  **0.2.2-alpha.2** junction，而真正在跑的是 asar 里的 **0.2.2-rc.5**，于是测试打印了七条绿行、
  断言的是没人使用的那份宿主。现在：`offset` 两种写法都接受；桌面安装优先；**每个存在的副本都
  单独断言**，并在每行标出种类与版本（如 `[asar v0.2.2-rc.5]`、`[profile v0.2.2-alpha.2]`）。
- **`contract-test.mjs` 增加「desktop-forward」形状用例组**：不带 `Origin`、不带
  `Sec-Fetch-Site` 的请求，`reload` / `state` / `history-list` 必须 200，`save-entry` /
  `send-feedback` / `export-to-dir` 必须 403；并把 `READ_ONLY_METHODS` 的成员从源码钉住
  （多一个或少一个都要红）。此前全部用例的默认头都带 `origin`，这个形状从未被测过。
- **`ui-test.mjs` 覆盖导入确认的两条分支**：取消 → 一个 rev 都不变；无对话框 → 拒绝合并并给出
  可读提示。1.6.1 加了这个确认却没有任何测试。
- **`section-order-test.mjs` 兼容 CRLF 检出**。CI 在 Windows 上用 `core.autocrlf` 检出，同一份
  `lib/index.js` 到那边是 CRLF；按 `\n` 锚定的正则本地全绿、只在 Windows runner 上失败。读取后
  先归一化行尾。

### 修复（存储）

- **临时文件在 rename 前消失时重写一次**。CI（Node 22）上出现过一次
  `保存失败：ENOENT … rename 'memory.json.tmp-…' -> 'memory.json'`：临时文件在 `close()` 与
  `rename()` 之间被本进程之外的清理者删掉了（安全扫描器、索引器、runner 清理 `/tmp`），
  于是用户看到"保存失败"，而存储其实完全健康。现在遇到该 ENOENT 会重写一次临时文件再 rename；
  目标目录不存在（ENOENT 的另一种含义）仍立即失败并保留原错误信息。

### 兼容性

- 存储格式不变（`version: 2`）。宿主契约复核：rc.3 → 0.2.2-rc.5 的 10 个依赖点零漂移
  （`SECTION_ORDERS` 900/1000 未动、950 仍空；`forwardWebRequest` 仍删 4 个头并注入 cookie；
  `will-download` 仍只认 `#dsh-download=`）。
- 装配：`npm test` 现为 8 个脚本（新增 `section-order-test.mjs` 已在 1.6.1 加入）；本版在
  Node 24 与 Node 22 上各自全绿。

### 未做

- 真实宿主点击级验证（面板渲染、SSE 重连、导出取消分支）仍未执行：GUI 需 launch token，本轮无
  凭据。`host-smoke` 作业仍是人工项。
- 跨进程并发写依旧是"锁超时后继续写"的活性优先策略（未改）。
- `resources\app.reapply-failed-20261119\` 是桌面壳 reapply 失败留下的整份 rc.5 副本，属环境残留，
  未清理（会让后续取证读错树，建议 owner 删除）。

## [1.6.1] — 2026-11-18

一次针对"桌面端 / 网页端两个宿主"的缺陷审计（架构、授权安全、验收边界三方独立复查 + 代码级复核）
之后的修复批次。没有新功能：改动集中在**声明与实际不一致**、**失败被静默**、**门禁够不到真实宿主**三类。

### 修复（安全）

- **`send-feedback` 与 `export-to-dir` 移出只读方法集合**。两者从来不是"读"：一个用操作者自己的
  SMTP 账号发信，一个往备份目录落盘。在没有 `connection` 服务的 profile 上，`READ_ONLY_METHODS`
  是写门唯一的豁口，等于允许本机任意进程（含 Android 上任何装了 App 的程序）用用户邮箱发信
  （冷却期内每分钟 2 封）并持续落盘。现在两者与其它写方法一致：无鉴权门时需 `Origin` 或
  `Sec-Fetch-Site: same-origin`。浏览器设置页不受影响。
- **`reload` 有意留在只读集合**：它只重读磁盘，首次落盘是幂等的；而桌面壳的转发层会剥掉
  `Origin`，把它移出会让"无鉴权门的桌面 profile"上这一按钮直接 403。

### 修复（面板行为）

- **桌面端导出不再无条件报"已保存"**。`<a download>` + blob 点击后立刻显示成功，而 Electron
  主窗口的 `will-download` 只处理 `#dsh-download=` 前缀的 URL，其余（含 blob）交给默认行为——
  用户取消保存框或下载被策略拦下时，面板和用户都不会知道。文案改为"已请求保存"，并说明
  取消 / 被拦时不会产生文件。
- **导入加了确认**。整库恢复（restore）一直有确认，导入没有；于是别人递来的一份"记忆备份"
  可以静默成为此后每轮注入的指令。现在导入走同一套 `askConfirm`，没有对话框的环境按
  fail-closed 处理（拒绝而不是静默合并）。

### 修复（声明与实际不一致）

- **删除 `dsh.compatibility.dsh`**。宿主 `dsh-app-boot` 的 `unmetRequirements()` 只读 **顶层**
  `engines.dsh`，缺失则回落 `peerDependencies`（两处都用 `includePrerelease: true` 求值）；
  本包 `engines` 只有 `node`，`engines.dsh` 写在 `dsh` 命名空间下，宿主**不读**。
  `dsh.compatibility.dsh` 在已安装运行时树（`dsh-app-boot`、`dsh-client-ui-plugin-manager`、
  `dshmarket`）里 grep 无读取方。三份"逐字节一致"的副本，实际只有 peer 那份生效。
- **区间补洞**：`>=0.1.5-alpha.1` 作为起点把 `0.1.5-alpha.0` / `0.1.5-0` 漏在区间外，
  改为 `>=0.1.5-0`。`host-range-test.mjs` 矩阵新增这两个版本，并新增
  "`dsh.compatibility.dsh` 必须不存在"断言（防第三份副本长回来）。
- **桌面端 Origin 围栏的文档说反了**：桌面壳对所有非静态路径调用 `forwardWebRequest()`，
  转发前删除 `host` / `origin` / `cookie` / `sec-fetch-site` 并注入宿主 cookie。因此插件的
  `requestOriginVerdict()` 在桌面端**根本不执行**，桌面端的边界是"回环绑定 + 宿主 cookie"。
  README 与 `TRUSTED_HOSTS` 注释按此更正；旧版"渲染器改用 `dsh-app://` 会整片 403"的推演已被证伪。
- **Windows 上的 `0o600` 不再被当作权限承诺**：Windows 文件系统忽略 `mode`，文件只是继承目录
  ACL。README 补上 `memory.json` 的 `icacls` 收紧命令（与 `feedback.json` 既有说明对齐）。
- **反馈披露补齐**：面板声明与真实发送字段对齐（补上界面语言、时区、User-Agent 的说明）。

### 修复（测试与门禁）

- **新增 `section-order-test.mjs`**：从**已安装宿主**（profile 树优先，其次桌面 `app.asar`）读出
  `SECTION_ORDERS`，断言 `SECTION_ORDER = 950` 未被占用、严格落在 `FILE_REFERENCE(900)` 与
  `TOOL_BASH(1000)` 之间，且紧邻下方仍是 `FILE_REFERENCE`。宿主换表时注入块会静默移位，
  此前没有任何断言兜住。解析兼容 `1e3` 形式的字面量（0.2.2 起宿主用科学计数法写表）。
- **CI 新增 `host-smoke`（`workflow_dispatch`，self-hosted）**：真实宿主端到端（注入 / SSE /
  路由 / 跨端快照）此前不在任何门禁里，只有 `smoke:hosts` 这个没人记得跑的手动脚本。该作业在
  缺少 `DSH_GUI_URL` / `DSH_GUI_TOKEN` 时打印 notice 并跳过，不会让 fork 变红。

### 兼容性

- 存储格式不变（`version: 2`）。**唯一的行为收紧**：在没有 `connection` 服务、也没有浏览器
  来源标记的环境里，`send-feedback` 与 `export-to-dir` 现在会被 **403**。让宿主发布
  `connection`（桌面 / 网页端默认如此）或设 `DSH_INSTRUCTION_MEMORY_REQUIRE_AUTH_FENCE=1` 均可。
- 声明上界仍是 `<0.3.0-0`：0.3.x（含预发布）**不在**声明范围内，宿主升级后本插件会被
  `skipping profile bundle` 跳过。**本次没有放宽**——没有在 0.3.x 上做过任何实测，
  不放宽未验证的声明。

### 未做（明确记录，不是"已验证"）

- 真实宿主上的点击级验证（面板渲染、SSE 重连、导出取消分支）**未执行**：GUI 需 launch token，
  本轮无凭据。`host-smoke` 作业与 token 留给有宿主的环境。
- 跨进程并发写仍保留"锁超时后继续写"的活性优先策略；契约测试里那条并发用例是进程内模拟。

## [1.6.0] — 2026-11-14

让「按需（auto）」条目第一次真正有机会被执行。此前的 auto 只在会话开头注入一次、措辞是「参考」，
模型读完第一轮就忘了；而「每次给最终答案前」这类时机，从来没有任何东西提醒过它。

### 新增

- **触发词提升（`triggers`）**：条目可配置最多 8 个触发词（每项 ≤24 字）。每个真人回合
  （`user/message`，`source.kind === 'user'`）用户话匹配一次，命中即把该条目在本回合提升为
  「本轮强制」，并重新注册 prompt section，使**当轮**注入立刻带上新标记。未配触发词的条目行为不变。
- **设置页触发词输入**：`mode=auto` 时编辑器多一个触发词输入（回车添加，复用现有标签组件），
  中英双语文案齐备；`memory.schema.json` 同步新增 `triggers` 定义。

### 变更（行为）

- **auto 的注入语义从「按需」改为「条件必做」**：条目前缀 `[按需｜优先级 X]` 改为
  `[条件必做｜…]`；场景行 `适用场景：…` 改为 `出现以下情形时必须执行，不得跳过：…`。
  起因是注入块头部那句「[按需] 条目仅在与当前问题或任务相关时生效；不相关时直接忽略」——
  它等于插件自己给了模型一个合法跳过的理由。
- 伪造前缀中和正则同步扩到 `条件必做`（保留 `按需` 以兼容历史内容）。

### 修复

- `ctx.on` 在没有事件总线的假宿主（测试与裁剪环境）上会抛 `TypeError`，改为能力检测后再订阅。

### 兼容性

- 存储格式不变（`version: 2`）；新字段缺省为空数组。旧版本读到含 `triggers` 的文件会忽略该字段。

## [1.5.7] — 2026-11-14

针对**最新版桌面端（`dsh-desktop-runtime 0.2.2-rc.3`，Electron）与网页端**全量审查后的修复轮。
审查结论先说清楚：**功能性缺陷只有 1 条**（测试守卫读错宿主），其余是注入链路的加固、一处
无鉴权无确认的自动写路径、以及若干"声明/文档与实现不符"。审查同时**撤回了一条看起来该改、
实测不该改**的建议（见末节）。

### 修复

- **回归守卫读错宿主，对着错误的版本虚假通过（B1）**：`host-range-test.mjs` 的 LIVE GUARD
  只在 `profiles/*/node_modules`、`/usr/lib…`、`/usr/local/lib…` 和 TRAE 字面路径里找宿主。
  桌面端把 dsh 打包进 `app.asar`，这些路径**永远不命中**；本机因此命中一条与本机无关的软链
  （TRAE 捆绑的 `0.2.2-alpha.2`），并在桌面端实际运行 `0.2.2-rc.3` 时打印
  `PASS LIVE GUARD: the installed host 0.2.2-alpha.2 ...`。这正是该守卫注释里声称要防的
  false negative。现在优先读取 `resources/runtime/primary-runtime/runtime.json` 的
  `desktopVersion`（可选 `DSH_DESKTOP_RUNTIME_ROOT` 覆盖），桌面证据存在时以它为准，
  `profiles/node_modules` 的软链树降级为"没有桌面安装时"的证据；标签里**打印版本来源路径**，
  免得下次读错树又是静默通过。
- **`systemPrompt` 一次性捕获，服务重发布后注入静默死亡（A1）**：`apply()` 里
  `const systemPrompt = ctx.systemPrompt` 只取一次。宿主 dispose 并重新 publish 该服务后
  （宿主重启、fiber 重挂、profile 重载），旧实例仍然接受 `section()` 并返回 disposer、
  不抛错，新实例一个 section 都收不到 —— 于是此后整轮对话都不再有指令记忆，且没有任何报错。
  改为可变引用 + 非阻塞 `ctx.inject(['systemPrompt'], …)`（与 `webServer` 注册同构）：
  服务换实例时先 dispose 旧注册再在新实例上重建；服务下线时把
  `注入服务已重新发布/下线` 写进 `injection.error`，而不是假装无事发生。

### 安全

- **旧位置文件不再自动采纳（A4）**：`process.cwd()` 下的 `.dsh-instruction-memory.json`
  过去会被**直接写进 memory.json 并在下一轮注入**——没有鉴权门、没有确认，是全插件唯一
  这样的写路径。`cwd` 不属于插件：任何同权限进程在那里放一份 store 形状的 JSON，就能变成
  "用户的长期指令"。现在只**检出**（`storage.legacyPending`，设置页显示条数与路径），
  由用户点「导入旧位置数据」才采纳（`adopt-legacy`，走与其他写入相同的门禁，且在接纳前
  重新读取并复核该路径**仍是**本插件的 store）；「忽略」为 `dismiss-legacy`，原文件不动。
- **注入文本剥离不可见字符（A3）**：`cleanText` 过去只归一 `\r`。现在剥离 C0 控制符
  （保留 `\n`/`\t`）、DEL、`U+200B–U+200F`、`U+202A–U+202E`、`U+2066–U+2069`、`U+FEFF`，
  并把 `U+2028/2029` 归一成换行。理由是**设置页所见必须等于模型所读**：bidi override 能让
  一行显示成另一个词（Trojan-Source 类），零宽字符能拆词躲过关键词与去重检查。
- **注入块加不可伪造定界（A2）**：整段现在由 `<user-instruction-memory>` /
  `</user-instruction-memory>` 包裹，且 `content` 中同形的标签、本插件自己的段头
  （`## 用户长期指令记忆`、`## 关于用户（用户形象）`）与条目前缀（`[始终｜优先级`/`[按需｜优先级`）
  会被换成全角近似字符，无法再冒充系统段头或伪造优先级。普通 Markdown 标题
  （如 `## 实验步骤`）不受影响。
- **无鉴权门时，写方法要求浏览器来源标记（A9/A12）**：`requestOriginVerdict` 的每条分支都以
  "有 Origin"为前提，因此**本机脚本/curl 不带 Origin 就能在无 `connection` 服务的 profile 上
  直接改记忆**。回环在"同机任意程序都以该用户身份运行"的机器上不再是边界。现在：
  ① 无鉴权门且主机名白名单被放宽（`hostGuarded === false` + `trustedHostCount > 0`）时，
  写方法一律 **503**；② 无鉴权门时，写方法必须带 `Origin` 或 `Sec-Fetch-Site: same-origin`
  （浏览器必发其一，设置页不受影响），否则 **403**。只读方法（`state`、`history-list`、
  `read-source`、`export-data`、`export-to-dir`、`reload`、`send-feedback`）不受限制。
  `DSH_INSTRUCTION_MEMORY_REQUIRE_AUTH_FENCE=1` 仍可让整条路由 fail closed。
- **崩溃残留的临时副本会被清理（A13）**：原子写用
  `memory.json.tmp-<pid>-<uuid>`，在 `open` 与 `rename` 之间崩溃会留下**一份完整的记忆明文**，
  且永不清理。载入时按插件自己的命名模式清扫；记录里的 pid 仍存活则跳过（那是另一个进程
  正在写，不是垃圾）。

### 变更

- 新字段 `injection.envelopeChars`：`chars` 里有多少是定界包裹。面板的用量条改为
  `entryChars + profileChars + envelopeChars`（旧宿主不发该字段，按 0 计），这样条上的数字
  与宿主真正执行的预算一致。
- 新字段 `storage.legacyPending`（`{ path, entries, profiles }` 或 `null`）与
  `security.routeRegistered`（设置页路由是否真的挂上了 —— 没有 `webServer` 的 profile 里过去
  只有一行 `console.error`，面板无法自述其缺席）。
- 新方法 `adopt-legacy` / `dismiss-legacy`。
- `peerDependenciesMeta` 把 `@deepseek-ai/dsh-system-prompt` 标为 **optional**：插件代码
  全文只 import `node:` 内置模块，服务靠 `inject = ['systemPrompt']` 与鸭子类型取得，
  把 peer 标成强制只会在 `strict-peer-dependencies` 下误伤安装。
- `description` 措辞更正：从"模型没有任何写入口"改为"**插件不注册任何面向模型的工具**，
  模型没有插件内的写入口"——原话与本仓库 README 自述（同权限进程可直接改文件）自相矛盾。

### 未改动（审查建议过，复核后撤回）

- **冗余区间段不能删（A14 撤回）**：`>=0.2.1-alpha.0`、`>=0.2.2-alpha.0` 在
  `includePrerelease: true`（宿主门）下确实被 `>=0.2.0-0 <0.3.0-0` 吸收，但在**默认 semver
  语义**（pnpm / npm 的 peer 解析）下，预发布版本要求**同一 tuple** 的比较器存在，删掉这两段
  会让 `0.2.1-alpha.x` / `0.2.2-alpha.x` 被判不兼容。宿主门用 includePrerelease、包管理器用
  默认语义，两套并存，所以每一段都是必需的。README 的兼容性小节据此更正了
  `peerDependencies` 被称作"真正的门禁"的说法。

## [1.5.6] — 2026-11-13

### 新增

- **导出可以真正落到文件（仅在 DSH Go 里生效）**：`doExport()` 现在先探测 `window.DshGoIsland`
  ——那是 DSH Go 的 island 桥。存在时把 JSON 按 6,000 字符一块（不切断代理对）`postMessage` 给 App，
  由 App 写文件并唤起系统分享面板，面板提示「已交给 DSH Go 保存」。不存在时行为不变：普通 WebView
  回退到面板内 JSON，浏览器/Electron 仍是 `<a download>`。
  壳侧需要配套补丁（island 协议新增 `t:'save'` 分块消息），已在仓库外单独产出
  （`dsh-go-patch` 的 `README-PATCH.md`，放在本机独立目录，未随本仓库或 npm 包分发）；
  本仓库不含任何上游代码。

### 文档更正

只改文档的部分，**更正 1.5.5 发布说明里两处对 DSH Go 壳的描述**——都是读源码（`ccch1mneyyy/dsh-go`，2026-11-12）后确认写错的：

- **引擎环境不是 `/usr/bin/env -i`**：壳用 `ProcessBuilder`，`environment().clear()` 后逐项填
  `PATH/HOME/TMPDIR/ANDROID_ROOT/ANDROID_DATA/PROOT_TMP_DIR`，再合并运行时清单的 `launchEnv`。
  `HOME` 是 App 的 `filesDir`，不是 `/root`。结论不变（宿主变量不继承、备份开关仍不可达），
  但机制与取值之前写错了。
- **文件选择器壳里已经实现**：`island_handle.dart:197` 的 `_files.attach()` →
  `web_file_chooser.dart:26` 的 `setOnShowFileSelector` → 原生 `dsh/web-files` 通道
  （content:// 校验、按文档代际取消）。所以 1.5.5 里"导入依赖文件选择器、壳没实现"的说法不成立；
  面板那行提示保留为兜底（非 http(s) 页面、`canChoose()` 为假、旧版 App）。

仍未实现、且确实在壳侧的只有三件：**导出用的保存/分享桥**（island 消息协议上限 16 KB，需分块）、
`onJsPrompt`（webview_flutter 不暴露，插件已绕开，可不做）、**备份开关的环境变量**（壳能加，现未加）。

## [1.5.5] — 2026-11-12

DSH Go（Android / WebView）适配。**没有真机验证**（本机 `adb devices` 为空），所以这一版只做
"插件侧能自救的部分"：把所有**静默失败**变成可见的降级路径，其余列给平台侧。存储格式、注入文本
与面板在浏览器/桌面上的行为均不变。

### 修复（Android / WebView 静默失败）

- **导出在 WebView 上点了没反应**（P1）：`<a download>` 只在宿主实现 `DownloadListener` 时才有
  意义，且 Chromium WebView 拿不到 `blob:` 的字节。现在识别 WebView 后不再点那个必然失败的链接，
  直接把完整 JSON 渲染在面板里（可全选复制）；非 WebView 路径补上「已开始下载」反馈。
- **导入 / 从备份恢复依赖文件选择器**（P1）：WebView 未实现 `onShowFileChooser` 时点击完全无反应。
  面板在 WebView 上常驻一行提示，指向不依赖任何原生能力的「源码模式」粘贴通道。
- **批量加标签被误判成"用户取消"**（P1）：这段判定当初是为 Electron（`prompt` 抛错）写的；Android
  WebView 是第四种形态——`typeof === 'function'`、不抛错、但返回 `null` 且不弹框。现在 WebView 上
  把 `null` 判为"问不了"，直接走内联输入框。
- **SSE 断流后静默陈旧**（P2）：连续 6 次（≈30 秒）订阅失败后显示「实时更新已断开，请重新载入」，
  收到下一帧自动清除。此前只有手动「重新载入」能救。同时给事件流 socket 打开 TCP keepalive 与
  `setNoDelay`，让被系统杀掉的 WebView 能被 OS 更快发现（半开连接占满 32 条上限的窗口收窄）。

### 加固

- **新增 fail-closed 开关** `DSH_INSTRUCTION_MEMORY_REQUIRE_AUTH_FENCE=1`：缺少宿主 `connection`
  服务时直接 503，而不是退回"仅回环"。Android 的回环由整机共享，"仅回环"在手机上不构成边界。
- **备份目录的提示在 Linux / Android 上不再给死指令**：原来一律让用户"设置环境变量后重启宿主"，
  而 DSH Go 用 `/usr/bin/env -i` 启动引擎，那条路根本走不通；现在补一句"该变量设不了，请改用
  「导出」复制 JSON"。

### 其它

- 面板 `-webkit-text-size-adjust:100%`（挡住 Android 系统字号把固定 px 卡片排成乱行）、挂载失败
  提示避开 `env(safe-area-inset-bottom)`。
- `docs/demo.html` 进入 npm 发布物（手机上可直接打开预演布局）。

### 测试

- `contract-test.mjs`：新增 fail-closed 三连断言（开开关 503 / 文案点名开关 / 关掉同一 handler 恢复
  200），确保"503 是开关造成的"而不是别的原因。
- `ui-test.mjs`：新增「6 次流错误后必须出现重新载入提示」，并在同一渲染里验证订阅的是 `?lite=1`。

## [1.5.4] — 2026-11-12

2026-11-12 的三方评审（架构 / 安全 / 验收，桌面端 0.2.2-rc.1 + 网页端同进程）落地的一轮修复。
没有新增功能，存储格式、注入文本与面板行为在正常路径上不变；改的是**一处承诺与实现相反**、
**一处静默丢事件**、**一处验收脚本假绿**，以及三处缺失的回归护栏。

### 修复

- **面板与 JSON Schema 仍在说「形象独立于指令字数上限、完整注入、不做裁剪」**（P1，已复现）：
  这是 1.2.0 修「形象绕过注入预算」时漏改的文案——`lib/index.js` 从那时起就把形象段夹在
  `MAX_PROFILE_INJECT_CHARS`（4000）与共享 budget 之内，而 `lib/client.js`（中/英两套字典）和
  `memory.schema.json`（两处 description，会随 store 复制到 `~/.dsh/instruction-memory/`）还写着
  相反的话。实测 2 张 3900 字形象 + 4000 预算：只注入 4000 字符、第二张整段丢弃，面板却逐字宣称
  "完整注入"。现已改为「与指令共用同一注入字数上限；超出时按序截断，段末会说明」。
- **形象被截断/被丢弃时，面板上没有任何标记**（P2）：宿主早在 `injection.profiles[]` 里发布了
  `truncated`，其注释写着"必须披露"，而 Client 对该字段零引用——条目有「已截断」红标、形象卡却
  什么都不显示，用户只能从「查看实际注入内容」里自己发现。现在形象行会渲染「已截断」/「本轮未包含」，
  数据全部来自既有快照字段，旧宿主缺该字段时不渲染标记。
- **`?lite=1` 的帧只带 `rev`，两条不写盘的变更推不出去**（P1）：`rev` 是磁盘修订号，"暂停注入到期"
  （状态变化、按规定不落盘）与"手改 `memory.json` 但保留 rev"都改变宿主看到的内容却不改 rev，
  于是推出去的帧与上一帧逐字节相同，面板静默停在旧状态（仍显示静音、用量条仍是 0）。帧里现在带
  单调递增的进程内计数器 `seq`，rev 未变而 seq 前进时面板同样回拉一次；`seq` 不落盘，旧客户端
  忽略它、旧宿主不发它，两个方向都兼容。
- **`live-host-smoke.mjs` 同时给 `--web` 与 `--desktop` 会一个宿主都不探测，却打印
  `ALL CHECKS PASSED`**（P1，已复现）：两个 flag 各自"排除对方"，同时给就互相抵消，`PORTS` 为空，
  但汇报阶段只看 problems 是否为空。现在冲突直接报错退出；`PORTS` 为空时打印 `NO HOST PROBED`
  并退出 2，绝不再打印成功。另加 `--base <origin>`（单宿主同时服务两端的真实拓扑，parity 显式
  跳过）、`--both`；401/403 不再被说成"无法连接"。

### 测试

- `contract-test.mjs` 新增 5 条断言：lite 帧带 `seq`；**rev 不变而内容变化时必须产生可判定的帧**；
  `res.write()` 恒返回 `false` 且不抛错的"慢但健康"订阅者**不得**被当成死连接（1.5.3 的回归护栏）；
  宿主 watcher 报 `error` 后 5 秒轮询仍能发现外部改动（1.5.2 的回归护栏，经 `apply(ctx, { watch })`
  注入假 watcher）。
- `verify.mjs`：`host: no longer depends on the harness fs service` 这条断言名与断言体不符（只检查函数
  存在），改为真正断言"存储解析在 `<DSH_HOME>/instruction-memory` 下"。
- 上述两条护栏都做过变异验证：把对应修复回滚后，新断言必须转红。

### 文档

- README「外部改动自动刷新（SSE）」补 `seq` 与"不写盘的变更"；「用户形象」补面板截断标记；
  `live-host-smoke.mjs` 一行补 `--base` / `--both` 与单宿主拓扑的说明。

## [1.5.3] — 2026-11-09

1.5.2 的发布后修正，两处都是当天发现：一处**判断依据用错**，一处**依赖了初始化顺序**。没有新功能，
存储格式、注入文本与面板行为不变。

### 修复

- **背压判断把健康但读得慢的订阅者当成死连接（1.5.2 引入）**：1.5.2 让 `send()` 返回 `res.write()`
  的结果，并在返回 `false` 时立刻 `cleanup()`。但 `write()` 的 `false` 只表示**这一次写入超过了
  socket 缓冲的高水位**——一个健康、但此刻读得慢的客户端同样会拿到 `false`。于是一个大帧（极限存储
  约 3.4 MB）就可能把正常订阅者踢下线。现在返回值不再用作存活判据：心跳只负责让"写失败"这条路走通
  ——对端真的消失时，写入会报错并触发该流早已注册的 `close`/`error` 清理；`pushSnapshot` 恢复
  1.5.1 的语义。
- **`diskRevFrom()` 的声明顺序依赖**：1.5.2 把它定义在 `writeToDisk()` 之后。`apply()` 是同步函数，
  通常情况下没有问题；但"缺主文件时从 `.bak` 恢复"这条路径会在 boot 序列里调用 `writeToDisk()`，
  那是一次**可能先于声明执行**的调用，而 `const` 会落在暂时性死区并抛 `ReferenceError`（保存因此
  失败、`storageError` 报"保存失败"）。现在两个 helper 提到 `writeToDisk()` 之前，用顺序消除这个
  假设，而不是依赖"今天恰好先 await"。

### 验收

- 全套 7 个套件与 `node check-metadata.mjs` 全绿；`contract-test.mjs` 连续独立运行 5 次均 ALL PASS。
- 1.5.2 的 CI 在 `windows-latest / Node 24` 上失败了 2 条 SSE 断言：
  `sse: a writer that throws on broadcast is fully disposed (response ended)` 与
  `sse: disposing the dead writer does not interrupt a healthy stream`。本版按上面的修正重新验证这两个
  断言所在的路径（死连接清理 + 健康流不受牵连）。

## [1.5.2] — 2026-11-09

针对 2026-11-09 的代码审查（Host 侧与 Client 侧并行只读审查，逐条复核后落地）。本版**没有新增功能、
没有格式变更**：存储文件、注入文本与面板行为在正常路径上与 1.5.1 逐字节一致，改的是一条静默失效的
降级路径、一条失效的乱序保护，以及几处可以量化的重复 I/O 与空转渲染。

### 修复

- **watcher 降级把轮询器一起杀掉了（P0）**：`storeWatcher.on('error')` 的日志写的是「falling back to
  the 5s poller」，紧接着却调用 `stopWatching()` —— 而该函数同时 `clearInterval(storePoll)`。于是
  `fs.watch` 一旦报错（被监视目录被删或 rename、Windows 目录句柄失效、inotify 句柄耗尽），**watcher
  与轮询器双双消失**，外部改动检测彻底静默，直到本进程下一次保存成功才重新装回。期间手改
  `memory.json`、或另一个 DSH 进程保存，本窗口会一直显示旧数据，而面板没有任何提示。现在错误分支
  只关闭 watcher 并显式 `startPolling()`（幂等），注释所承诺的降级才真的发生。
- **SSE 乱序快照保护在推送路径上失效（P1）**：`absorb()` 用渲染作用域的 `view` 判定「到来的快照是否
  比已在屏上的更旧」，但 SSE effect 的依赖是空数组，它捕获的是**首渲染**那份 `absorb`，其闭包里的
  `view` 恒为 `null`，`currentRev` 永远是 `undefined` —— 于是注释点名的「SSE 触发刷新与 POST 回包
  竞争」恰恰是唯一没被保护的那条路径。现在改读 `viewRef.current`（面板一直在维护它）。

### 性能与加固（不改变外部行为）

- **一次保存不再整读同一个文件三次（P1）**：`writeToDisk()` 在跨进程锁内依次 `readDiskRev()`、
  再一次 `readDiskRev()`、再 `readStoreFile()`，只为拿磁盘 rev（两次结果必然相同，锁在自己手上）
  与 `.bak` 的形状判定。现在一次读取同时供两处使用，`diskReadError` 保留原有 `ENOENT` / 空文件 /
  非本插件存储三条分支的语义。极限存储（200 条 × 6000 字 ≈ 3.4 MB）下每次保存少约 10 MB 读取与
  2 次整文件 `JSON.parse`，并缩短了锁的持有时间。
- **事件流加上心跳与背压（P2）**：原来的 `send` 丢弃 `res.write()` 的返回值，清理只依赖
  `close`/`error` 事件。客户端崩溃或休眠（没有 FIN）时条目不会被移除，积满 `MAX_SSE_STREAMS=32`
  后所有新订阅者都被 503 拒绝，面板实时同步失效直到重启宿主；慢客户端还会让极限 3.4 MB 的全量帧
  在 socket 缓冲里无界堆积。现在 25 秒共享心跳（`: ping` 注释帧，SSE 客户端按规范忽略）逐个探测，
  `write()` 返回 `false` 即清理该流；`pushSnapshot` 同样按返回值清理。
- **暂停倒计时不再空转重渲染整个面板（P2）**：`nowTick` 每秒写一次 state，但全文没有任何地方读取它
  （剩余时间在渲染时用 `Date.now()` 现算）——每秒重跑并 diff 约 3000 个 vnode，只为让一行文字变化。
  现在倒计时抽成 `MuteCountdown` 子组件，自带 1s tick，且只在归零时回调一次（SSE 已断、宿主不再推
  快照时，暂停条也能自行退场）。
- **列表派生计算记忆化（P2）**：排序、标签索引、筛选、关键词扫描与「按需预演」打分原先全部裸写在
  渲染体里，每次按键或勾选一条都要重排 200 条并对全部正文重复小写化。现在收进 `deriveListState()`
  并由 `useStableMemo()` 按（快照, UI 状态）缓存；预演只在展开时才打分（收起后不再扫全库）。
  `useStableMemo` 建在 `useRef` 上而不是 `useMemo` 上，因为 ui-test 里那套迷你 React 只实现了
  `useState`/`useEffect`/`useRef` —— 这样测试与生产走同一条代码路径，而不是为了测试加分支。

### 验收

- 全套 7 个套件（lint / host-range / smoke / contract / verify / feedback / ui）与
  `node check-metadata.mjs` 全绿；`lib/` 13 个文件全部 PARSE 且无宿主包名导入。
- **未做的验证（明确记录）**：watcher 故障注入没有做成真机测试——`storeWatcher` 是闭包内变量，
  无法从外部触发 `error`，Windows 上删除被监视目录只会产生 `rename` 事件。第一条的保证来自
  「`stopWatching()` 现在只剩插件卸载一处调用点」这一结构性证明，不是行为测试。

## [1.5.1] — 2026-11-05

针对 2026-11-05 桌面端 / 网页端复核（架构 / 安全 / 验收三方）的 P1–P3 逐项修复。运行时在
`0.2.1-rc.5` 与 `0.2.2-rc.1` 上都没有 blocker；这一版修的是**守卫的边界**和**验证工具链本身**。

### 修复

- **写入根（P2）**：`backupDir` 的子树的规则此前只在「设置页」与「导出」两处执行，保存路径
  （`.bak` 与历史快照）没有——一个手改的、指向 `$DSH_HOME` 之外的 `backupDir`，会在下一次保存时
  在外目录里留下 `memory.json.bak` 与 `history/*.json`，与 README 的承诺直接矛盾。现在两处写盘
  路径都过同一条判断，越界值被忽略并在面板披露，备份与快照写回默认位置。
- **鉴权门对未知形状 fail-open（P3）**：`requestRejection()` 过去只在返回**数字 ≥400** 时拒绝，
  其余一律当作通过。宿主今天只返回 `undefined | 401 | 403`，所以不可利用；但这是没写进契约的
  假设。现在 `undefined/null/false` 才算通过，其余（对象、字符串、Error）一律按 401 拒绝并记日志。
- **版本号类型误导（P3）**：`{"version":"2"}` 会报「声明为格式版本 2，本插件支持的格式版本为 1 / 2」
  ——自相矛盾。现在按类型区分：非数字版本报「version 字段类型不正确：必须是数字，当前是 "2"」。
- **拒绝文案泄露绝对路径（P3）**：备份/导出越界的提示里回的是未折叠的 `$DSH_HOME`，现改用
  与快照一致的 `displayPath()`。
- **可信主机名不提供认证这件事写进文档与面板（P2）**：README 该节加了醒目说明，快照新增
  `security.trustedHostCount`；当「非回环绑定 + 无鉴权门 + 配了可信主机名」三者同时成立时，
  面板显示专门的橙色警告（只放宽主机名校验，不认证任何人）。
- **`install.mjs` 的优先级写错了（P3）**：注释曾写「profile 由 `$DSH_HOME` 决定」，实际是
  `$DSH_PROFILE_DIR` > `--profile` > `$DSH_PROFILE` > `web`（`$DSH_HOME` 只决定 profiles 根）。
  DSH 会把前两个变量导出给子进程，因此"只设了 `DSH_HOME`"的安装会落进**正在运行的 profile**；
  现在两者不一致时脚本会先打印警告再动手。

### 验收工具链（P1）

- **两条 L3 活体验证脚本在带鉴权门的宿主上已经失效**：`compat-1016-live-check.mjs` 把启动 token
  只拼在 SSE 的 URL 上、`live-host-smoke.mjs` 完全没有鉴权代码，于是在任何真实宿主上得到
  **2/20 PASS、18 FAIL** 与「HTTP 401 无法连接」。现在两者都先 `GET /?token=` 换会话 cookie
  （与 GUI 完全相同的换法），`live-host-smoke.mjs` 新增 `--token <启动 token>`，
  `compat-1016-live-check.mjs` 的第四个参数即 token。
- 新增 10 条回归断言：写入根（3 条，含负向对照——把判断退回旧行为时外部目录确实多出
  `history/` 与 `memory.json.bak`）、版本类型（3 条）、鉴权门形状（4 条：对象/字符串/Error 一律
  401，`undefined` 仍放行）。全套 7 个套件、lint 13 个文件全绿。

## [1.5.0] — 2026-11-04

针对 2026-11-04 全面复核（数据安全 / 并发 / 注入 / SMTP / 设置面板）逐项修复。主线是
**“合法 JSON 但不是本插件的存储”这一整类输入**：1.4.8 会把 `[]`、`123`、`{"version":"3"}`
当作未声明格式的空 store 载入，然后在用户下一次保存时用空库覆盖磁盘。

### 数据安全

- **存储形状门**：新增 `storeShapeVerdict()`，区分「不是对象」「对象但不是本插件的存储」
  「空对象」「合规存储」。前两种不再被采纳，写入被暂停并给出可操作的提示；用户可经历史回滚 /
  备份整体替换 / 修正文件后重新载入恢复，首次成功写盘后自动解除。
- **`.bak` 轮转守卫兑现注释承诺**：旧实现只验 `JSON.parse`，畸形主文件会覆盖唯一的好备份；
  现在只有通过形状门的文件才配称为“上一版备份”。
- **版本声明收紧**：`{"version":"3"}`、`{"version":"2.0"}` 这类字符串声明不再被当作“未声明版本”
  而静默降级覆盖，一律拒绝写入。
- **`adoptParsedStore` 改用同一形状判定**（导入 / 整体替换路径）。
- **旧位置迁移**：cwd 里的历史文件不是存储时忽略并保留原文件，不再迁移。

### 并发与持久性

- **锁回收不再误删**：陈旧锁在 `unlink` 前二次 `stat` 比对 mtime/size，`LOCK_STALE_MS` 10s → 30s。
- **临时文件唯一化**：`memory.json.tmp-<pid>-<uuid>`，两个进程不会再写同一个临时文件。
- **落盘栅栏**：tmp 写入 `fsync`，备份复制后 `fsync`，`rename` 后对目录 `fsync`。
- **重载后强制真写盘**：`readFromDisk` 重置 `lastPersistedKey`，消除“内容巧合相同 → 跳写却报
  saved:true”导致的面板与磁盘分叉；跳写分支同步更新 `savedAt`。
- 历史清理的设备预算与全局兜底在注释中改为如实描述（跨设备删除是有意保留的例外）。

### 注入与快照

- `buildProfilesBlock` 删除死变量；`snapshot()` 的 `injection.profiles` 恢复 `truncated` 标记。

### 反馈邮件（零依赖 SMTP）

- EHLO 失败（500/502/504）回落 HELO。
- 多行响应以最后一行的状态码为准；跨 TCP 块的 UTF-8 用 `StringDecoder` 解码。
- 服务器未声明 LOGIN/PLAIN 时直接给出机制清单，不再盲目发 `AUTH LOGIN`。
- `Message-ID` 只接受形如 `local@domain` 的值，其余回退生成；加解密与投递统一走 `mailboxVerdict`。

### 设置面板

- **乱序响应不再回退视图**：`absorb()` 拒绝 rev 更旧的快照。
- **初始加载失败可自愈**：lite 帧在 `view === null` 时也触发重新拉取，并新增「重新载入」按钮。
- **冲突后不再无限重试**：源码保存的 `baseRev` 在冲突响应后同步为最新 rev；单条记忆在冲突时
  会先请求确认再覆盖对方修改。
- **`busy` 改为计数**：首个返回的请求不再提前解锁按钮。
- **卸载后不再 setState**：组件级 `disposed` 标志。
- **历史回滚先过体积门**，确认文案带上快照文件名；**切换记忆集前检查用户形象草稿**是否未保存。
- `normalizeResult` 校验 `data` 是对象且 `entries` 是数组；`resolveSlots()` 的异常不再逃出挂载守卫。

## [1.4.8] — 2026-11-03

针对 2026-11-03 三方复核（架构 / 安全 / 验收）下达的 R1–R11 逐项修复，以及同日第二轮复核
（同一批专家 + 我方对运行中实例的 HTTP 探针）追加的 9 项。宿主侧没有新 API 可用，所以安全项
走的是"能用宿主的就用，用不上就 fail-closed"。

### 安全

- **设置路由接入宿主的鉴权门**：注册后向宿主申请 `connection` 服务，每个请求先过
  `connection.requestRejection(req)`——宿主 403（Host/Origin 不被信任）与 401（未登录）
  原样回绝，鉴权组件抛错按 401 处理（守卫坏掉不能变成敞开的门）。没有该服务时**非回环绑定
  一律 503**：此前 `--host 0.0.0.0` 的机器等于把"改写此后每一轮注入内容"的写入口敞开给
  整个局域网。回环绑定（默认部署）不受影响，仍然吃 Host / Origin / Sec-Fetch-Site 三道本地校验。
- **`DSH_INSTRUCTION_MEMORY_TRUSTED_HOSTS`**：回环绑定下显式放行额外的 `Host` / `Origin`
  主机名（`hosts` 别名、Tailscale MagicDNS、隧道域名）。逗号分隔，可写完整 origin / 带端口 /
  IPv6 方括号，统一折成小写、去端口、去括号的主机名；只放宽回环绑定那两处校验，端口比对不变。
- **备份位置与导出目录默认限定在 `$DSH_HOME` 内**：该路由在没有鉴权门的 profile 上等于
  "仅回环可访问"，而 `backupDir` 此前接受任意绝对路径（设置时探针写入、之后每次保存都写副本），
  是一个"把磁盘写满"的原语。改用非 `$DSH_HOME` 路径必须显式设
  `DSH_INSTRUCTION_MEMORY_ALLOW_EXTERNAL_BACKUP=1`；手改存储文件把 `backupDir` 指到外面同样被拒。
- **导出 2 秒节流**：整份存储（满配约 1.2 M 字符）连点不再变成写放大。
- **报错文本折叠自定义备份目录**为 `<备份目录>`（云盘路径常带账号名），此前只有当它位于家目录
  之下才会被折叠。
- **状态目录按 0700 创建**（`instruction-memory/`、`history/`、备份目录），不再继承 umask 的 0755。

### 复核跟进（第二轮，同日）

- **有鉴权门时不再重复判 `Origin`**（P1，可用性缺陷）：此前门放行后插件仍用自己的
  `requestOriginVerdict` 复审，而它只知道**绑定地址**——绑 `192.168.1.5`、经反向代理用
  `https://dsh.example.com` 访问一律 403。宿主那道门已经用**它**的 `trustedHosts` 与绑定地址
  判过同一件事，且知道对外域名，所以门放行后跳过本地那套 Host/Origin/Sec-Fetch-Site 判定；
  门不存在时它仍是唯一防线（非回环绑定 503 不变）。README 原先"Origin 与转发 Host 一致即可"
  的说法同时更正。新增契约断言：三种非回环绑定下，带门的反代域名请求 200、无门的仍是 503。
- **升级路径上的目录权限**：`mkdir({mode:0o700})` 不会作用到已存在的目录，1.4.7 建的
  `instruction-memory/`、`history/` 升级后仍是 0755——实测本机就是 755。现在启动时对**已存在**
  的目录做一次 best-effort `chmod 0700`（不创建目录：首次运行保持惰性，仍由"启动不建目录"的
  契约钉住）；写入路径统一走 `hardenDir()`。
- **面板鉴权状态可见**：快照新增 `security.authFence`；非回环绑定的告警分两文案——门已挂载时
  说明"仍需登录"，而不是谎称"无鉴权可访问"。
- **门被 dispose 时不再静默**：宿主撤销 `connection` 服务后，若插件仍在挂载，记一条日志并把
  `authFence` 反映为 false，而不是无声退回回环规则。
- **提示词拉取计数不再能中断整轮**：`assembledSectionText()` 里的 `logDebug` 移进 try——宿主
  组装提示词时不包 try/catch，日志实现抛错会直接毁掉整轮对话。
- **`SECTION_ORDER` 改为向宿主询问**：`systemPrompt.getSectionOrder()` 存在时取
  `FILE_REFERENCE`(900) 与 `TOOL_BASH`(1000) 的中点，宿主表将来在 950 插入条目也不会变成
  "静默并列、按字典序"。取不到时仍回落 950。
- **`feedback.json` 权限提示**：该文件可能含 SMTP 凭据，权限对 group/others 开放时记一条日志
  （插件不创建这个文件，只能提示）。
- **威胁模型表述更正**：README 不再暗示"模型绝对写不进去"——插件不注册模型工具，但同 UID
  的进程（含被授予 shell 的 agent）可以直接改存储文件，轮询会照常载入。
- **`--host 0.0.0.0` 文档更正**：本宿主在加载期就拒绝通配绑定，示例改为具体 IP，并说明对外
  域名要写进宿主 `dsh-client-connection` 的 `trustedHosts`（插件的
  `DSH_INSTRUCTION_MEMORY_TRUSTED_HOSTS` 只对没有门的 profile 生效）。

### 修复

- **`fs.watch` 兜底轮询**：WSL 的 drvfs（`/mnt/c`、`/mnt/d`）、部分网络盘与容器挂载上
  `fs.watch` 可能从不触发，而"从不触发"与"存储没变"无法区分——没有事件可用于触发降级。现在
  宿主**总是**并行跑 5 秒的 `size:mtime:ino` 签名轮询，变化时走与 watcher 相同的重读路径；
  原生文件系统上它看到的签名就是 watcher 刚处理过的那个，不产生额外重载。定时器 `unref()`。
- **子路径挂载时设置页打错 API 基址**：客户端改用以 `document.baseURI` 解析的绝对 URL，
  GUI 不再假定自己挂在站点根上。
- **设置页挂载失败曾经完全静默**：slot 挂载抛错时现在有可见告警，而不是"入口消失但日志空白"。
- **`install.mjs` 把 profile 写死成 `web`**：解析顺序改为 `$DSH_PROFILE_DIR` → `--profile <名>`
  → `$DSH_PROFILE` → `web`；目标 profile 不存在（没有 `package.json`）时**拒绝写入**并列出
  `<DSH_HOME>/profiles/` 下真正有 profile 的目录，而不是装进一个不会被加载的目录后打印成功。

### 测试与工具

- **`host-range-test.mjs` 不再只认 web profile**：枚举 `$DSH_HOME/profiles/*/node_modules`、
  `profiles/node_modules` 与全局安装去找 `semver` 和 `@deepseek-ai/dsh/package.json`。此前在
  superagent 这类 profile 上探测不到宿主版本，测试会以 `ALL PASS (skipped)` 假绿。
- **5 个套件的临时目录移出仓库**：改用 `os.tmpdir()` + `mkdtemp()`，崩溃的运行不再在检出的
  仓库里留下 `.test-dsh-home*` / `.test-install-*`；spawn `install.mjs` 的子进程环境里剥掉
  继承来的 `DSH_PROFILE_DIR` / `DSH_PROFILE`，夹具 home 不会被新解析顺序顶掉。
- **`lint.mjs` 增加静态断言**：`lib/` 内不得出现 `@deepseek-ai/*` 的包名导入（插件只通过宿主
  传入的上下文对象接触宿主；按包名 import 会把插件钉死在某个安装位置）。
- **契约 / 设置页测试跟到 fail-closed 语义**：非回环绑定 + 有鉴权门 → 200 且面板显示安全警告；
  没有门 → 503 且面板显示被拒原因（此前断言"面板能读快照并警告"，与新行为相反）。
- 全套 7 个套件（含 `lint.mjs`）在宿主 `0.2.2-alpha.3` / WSL drvfs 上全绿。

### 源码复核的第 2 轮补丁（2026-11-03）

上面那批改动做了一次逐行复核，补了 5 处；前两条都出在"守卫自己判断得对不对"上。

- **"在 `$DSH_HOME` 内"改为按真实路径判断**：`isInsideDshRoot` 原来只比字符串前缀。Windows 上
  建 junction 不需要任何权限，所以 `$DSH_HOME` 里一个指向外部的链接就能让"备份位置限定"形同
  虚设——已用临时 junction 复现：词法检查通过、`realpath` 在外部。现在两端都取 `realpath`
  比较，尚不存在的目标按"最深的已存在祖先的真实路径 + 待创建部分"判断（负向对照：把判断退回
  词法版本，新断言会失败）。
- **`$DSH_HOME` 由解析得出，不再反推**：`dirname(dirname(storePath))` 今天恰好等于它，但存储
  目录多一层、或文件上移一层，这个"守卫的根"就会静默变成**父目录**。新增
  `resolveDshRoot()`（`resolveStorePath` 改为复用它），`$DSH_HOME=/` 这类极端值也不再无声放开。
- **`--profile` 只接受名字**：`install.mjs` 直接把参数拼进 `profiles/`，`--profile ../../x`
  可以逃出 profile 根（仍需目标已有 `package.json`）。现在用 `^[a-z0-9][a-z0-9._-]*$` 校验，
  不合规就报错退出并提示改用 `$DSH_PROFILE_DIR`。
- **`fs.watch` 失败不再静默**：watcher 报错时只 `stopWatching()`，之后仅靠 5 秒轮询兜底，
  用户与日志都看不到"已经降级"。现在先记一行 `logInfo` 再降级。
- **文档两处对齐**：非回环绑定那一行补上"该结论以宿主发布了 `connection` 为前提，否则一律 503"
  的交叉引用；`DSH_INSTRUCTION_MEMORY_TRUSTED_HOSTS` 一节写明它**不放宽** `Sec-Fetch-Site`
  （反代 + 子域若发出 `same-site` 仍 403，应改用隧道）。
- **补齐这两类开关的测试**：可信主机名 8 条（放行 / 其他名仍拒 / 外来 `Origin` 仍拒 /
  `same-site` 仍拒 / `cross-site` 仍拒 / 空表不放宽 / 解析折叠 / 垃圾项丢弃），备份根 4 条
  （默认拒绝并在拒绝时不落库、`=1` 后放行、链接解析到外部被拒）。全套 7 个套件 **965 条断言** 全绿。

## [1.4.7] — 2026-10-31

**文档版**：没有一行运行时代码变更，只把 2026-10-31「插件在 DSH Go（Android）上的适配性」
审计结论写进 README，并补上新跑的一组实机证据。

### 新增证据

- `0.2.1-rc.4`（正是 DSH Go 锁定的内核版本）在隔离 `DSH_HOME` 上复跑
  `compat-1016-live-check.mjs`：**21/21**；注入 `chars=292 / budget=4000`、`state` p95 1.09 ms、
  SSE 首帧 0.71 ms。证据文件 `dsh-memory-verification/out/compat-1016-live-rc4-audit.json`。

### 文档

- README「请求来源防护」新增一节：**DSH Go 的鉴权来自平台补丁** `runtime/patches/route-guard.diff`
  （钉在 `0.2.1-rc.4`），在 `route.handler` 之前对 `exact`/`prefix` 路由统一执行
  `connection.requestRejection()`，缺 cookie → 401、`connection` 未挂载 → 503；
  并写明这层保护是**平台属性**——手动 `dsh web` 不带 `--patch`、或升级到锚点对不上的内核，
  就会回退成"仅回环、无鉴权"。
- README「兼容性」新增「在 DSH Go（Android）上运行」：引擎经 `/usr/bin/env -i` 启动，
  `HOME=/root`、`DSH_HOME=/root/.dsh`（App 侧设置的 `HOME` 对引擎无效）；数据落在
  `/root/.dsh/instruction-memory/memory.json`（App 私有、与桌面端不共享）；配置入口是网页岛
  （本插件没有 config schema）；发现页索引 `api.dshfind.com/market/dsh-index.json` 仍只登记
  `1.4.2`，要最新版需在 guest shell 里 `dsh plugin --profile web add dsh-instruction-memory`。

## [1.4.6] — 2026-10-30

针对 1.4.5 的三方复核（架构 / 安全 / 验收）结论做的修复版本。安全面**没有新增对外暴露**，
下面的每一条都是"本该做对但做漏了"的一致性缺陷；无鉴权路由属已知设计取舍，本版不改。

### 修复

- **非回环绑定的 `Origin` 校验此前是自证**（`requestOriginVerdict`）：绑定具体地址时 Host 校验
  关闭，而 `Origin` 仍与**请求自带的 `Host`** 比较——两者都由攻击者提供，于是
  `Host: attacker.example` + `Origin: http://attacker.example` 在 LAN 绑定上直接通过。现在绑定
  具体地址时 `Origin` 必须等于**该绑定地址**；通配绑定（`0.0.0.0` / `::`）仍无从得知合法来源，
  行为不变。回环绑定不受影响，`127.0.0.1` / `localhost` / `[::1]` / `[::ffff:127.0.0.1]` 互访照旧。
- **`export-to-dir` 的成功消息泄露绝对路径**：消息里回的是 `已写入 C:\Users\<账号>\...`，而同
  一响应的 `storage.path` 早已折叠——1.4.4 的路径折叠漏了这条命令。现在同样折叠。
- **`storage.migratedFrom` 未折叠**：迁移提示里的旧库绝对路径原样下发，现与其它路径字段一致。
- **`displayPath` 大小写敏感**：Windows 上 `c:\users\me` 与 `C:\Users\me` 是同一目录，早期按
  字符串前缀比较，大小写不同就不折叠，等于把原始家目录漏出去。现在 Windows 路径比较不区分大小写。
- **错误文本的折叠与快照不一致**：`describeErrorSafe` 在 Windows 折成 `~`，而快照字段用
  `%USERPROFILE%`（资源管理器/CMD 都会展开，`~` 不会）。两者统一为同一 token。
- **`install.mjs` 在读写 manifest 之前就动了文件系统**：`--remove` 先删 junction 再解析
  `package.json`，安装分支先建 junction/滚备份再解析——一个损坏的 manifest 就留下"依赖还在、
  junction 没了"的半状态，而脚本只抛一个 JSON 解析错误。现在两种情况都**先解析、后动手**，
  失败时明确指向 `.bak` 备份且不改动任何文件。

### 明确未修

- **设置路由没有鉴权**：插件路由挂在宿主 Web 服务器上，宿主只保护自己的路由（无 token 时 `/` 返回
  401），插件这条路径仍是同端口无鉴权可读写。宿主 `0.2.1-rc.5` 未提供任何鉴权 API，插件层无法
  自行补上而不与宿主 token 逻辑打架。默认回环绑定下只有本机可达；`--host <LAN IP>` 时才暴露到
  网络，README「对外发布」一节已标注。本版不声称此项已解决。

### 测试

- 新增断言：非回环绑定的 Host+Origin 伪造组合必须 403、回环绑定的映射地址写法仍须放行、
  `export-to-dir` 消息与快照全部路径字段不含原始家目录、Windows 不同大小写的家目录仍折叠、
  `install.mjs` 在 manifest 损坏时（装/卸两个方向）不改动文件系统并给出恢复指引。
- 契约范围表补入 `0.2.1-rc.5`（本轮复核的宿主版本）。
- 全套 6 个套件 945 条断言通过。
## [1.4.5] — 2026-10-29

对 1.4.4 发布物与最新桌面端 / 网页端复核（桌面 `0.2.1-rc.3`，网页 `0.2.1-rc.4` 与
`0.2.2-alpha.2`）后修复的缺陷。

### 修复

- **发布包自依赖**：1.4.4 的 `dependencies` 里混入了 `dsh-instruction-memory@^1.4.3`，
  pnpm 安装时会多拉一份嵌套的 1.4.3（`pnpm-lock.yaml` 同时出现 1.4.3 与 1.4.4）。
  已删除整个 `dependencies`（本插件没有运行时依赖），并新增发布前与 `verify.mjs` 断言，
  禁止包依赖自身。
- **Windows 上折叠路径不可用**：快照把家目录折叠成 `~`，Windows 资源管理器 / CMD 不会展开它。
  现在 Windows 折叠为 `%USERPROFILE%`（资源管理器、CMD、PowerShell 都会展开），macOS/Linux
  仍为 `~`；新增 `expandDisplayPath()` 作为 `displayPath()` 的逆函数，README 与代码注释同步。
- **L3 验证脚本假阴性**：`compat-1016-live-check.mjs` 直接用折叠后的 `storage.path` 与绝对
  `DSH_HOME` 比较，1.4.4 之后 `store-inside-home` / `store-on-disk` 必然 FAIL。现在先展开
  平台占位符再判定；隔离宿主复验 **21/21 PASS**。
- **全新 profile 安装失败**：`install.mjs` 在 `profiles/web/node_modules` 不存在时
  `symlinkSync` 报 `ENOENT`。现在先 `mkdirSync(dirname(link), { recursive: true })`，
  并新增“没有 node_modules 的全新 profile”回归测试。

### 兼容区间

- 尾部收窄为 `>=0.2.0-0 <0.3.0-0`：1.4.4 写的 `<0.4.0-0` 仍会放行未发布的 `0.3.0`，
  与“新 minor 必须显式加一行”的承诺不符。`0.3.0` 与 `0.3.0-rc.1` 现在在默认与
  `includePrerelease` 两种语义下都被拒绝。
- 更正 1.4.4 说明中的版本错误：npm `alpha` 标签当时是 `0.2.2-alpha.2`，不是 `alpha.5`；
  `0.2.2-alpha.2` 已在网页隔离宿主实机启动验证（路由 200、section 注册、设置页渲染）。

## [1.4.4] — 2026-10-29

最新版审计（桌面端 0.2.1-rc.3、网页端同一宿主，并对照 npm `next` 上的 0.2.1-rc.4）发现的缺陷修复。

### 修复

- **注入字数上限真的会越界**：形象区块与条目区块各自预留"另有 N …"尾注空间，但都按 `footerFor(omitted + 1)` 预留、按 `footerFor(omitted)` 渲染——被省略的数量跨过一位数时就少留字符。实测 1.4.3：12 个形象 × 292 字符、上限 800，渲染出 **801** 字符。现在两侧都按"最坏情况（全部省略）"预留，形象区块还会先让出条目尾注所需的字符。
- **条目被形象挤空时尾注消失**：形象占满预算后条目区块文本为空，于是"另有 N 条指令未包含"永远不会出现，模型在毫无提示的情况下丢掉用户指令。现在会显式追加该尾注。
- **`injection.available` 恒为 `true`**：现在反映提示词区块是否真的注册成功，失败（`sectionError`）时为 `false`，与 `injection.error` 一致。
- **快照泄露绝对路径**：`storage.backupPath` / `storage.historyDir` / `storage.schemaFile` 之前直接给绝对路径，现在与 `storage.path` 一样经 `displayPath()` 把家目录折叠成 `~`（真实路径只用于读写，不对外暴露账号名）。
- **`install.mjs` 不在 npm 包里**：`files` 白名单缺它，而 README 让用户跑 `node install.mjs`。已加入。

### 兼容区间

- 尾部 `|| >=0.2.0-0` **没有上界**：`0.3.0`、`1.0.0`、`9.9.9` 都被判兼容。现收窄为 `>=0.2.0-0 <0.4.0-0`（仍会放行 `0.3.0`，1.4.5 进一步收窄为 `<0.3.0-0`）。
- 新增 `>=0.2.2-alpha.0 <0.3.0-0`：semver 只在同一 tuple 上匹配预发布号，`0.2.0` 那段够不到 `0.2.2-alpha.N`（npm `alpha` 标签当时为 `0.2.2-alpha.2`；原文误写为 `alpha.5`，1.4.5 更正）。该线在 1.4.4 时只做过契约比对；1.4.5 已实机启动验证。
- 三处声明（`peerDependencies` / `dsh.engines.dsh` / `dsh.compatibility.dsh`）仍由 `host-range-test.mjs` 生成并校验一致。

### 说明（未改动，但需要知道）

- 设置页依赖宿主的 `slots` 服务；`@deepseek-ai/cordis` 没有"可选注入"，只能声明硬依赖。宿主不提供该服务时插件不装载设置页，只打印一行说明——平台要求，已写入 README。
- 插件 HTTP 路由在宿主网页端**没有鉴权**（README 早已写明）。桌面端同端口下 `/` 返回 401 而插件路由 200，这一层插件自己修不了，只能靠宿主或反向代理。

## [1.4.3] — 2026-10-27

技术方案评审团（3 名专家独立评审 + 逐条复现）列出的缺陷**全部修复**，并补上对应的回归断言。
其中两条是**数据安全级**的：都会让用户以为"已保存"而实际丢数据。

### 修复（数据安全）

- **跨进程静默覆盖（P0）**：两个 DSH 进程共享同一 `$DSH_HOME` 时，后保存的进程会把**自己那份
  过期内存**整份写回磁盘，另一个窗口刚保存的条目静默消失，调用方还收到"已保存"。原因是写盘时
  只把 `rev` 递增到 `max(自己, 磁盘)+1`（看起来单调，内容却是旧的）。现在写盘前先读磁盘 `rev`，
  发现磁盘更新即**拒绝写入**并提示"另一个 DSH 进程刚保存过，请重试"。
- **`.bak` 被不可用的主文件覆盖（P0）**：备份保护只判断"主文件字节数不为 0"，于是一份**非空但
  解析不了**的 `memory.json`（截断、手工改坏、空白）会把唯一完好的 `.bak` 覆盖掉——恰好在最需要
  备份的时刻销毁它。现在只有**解析得出合法存储**（或主文件缺失/为空）才覆盖 `.bak`。

### 修复（预算与注入）

- **用户形象绕过注入字数上限（P1）**：形象段此前完全独立于预算，十几个填满的形象能在指令预算
  还没被考虑之前注入约 5 万字符。现在形象与指令**共用同一个上限**：形象优先占用，指令拿余量，
  超出部分按顺序截断并说明；形象自身仍有 4000 字符硬上限。`text.length ≤ budget` 与
  `profileChars ≤ min(4000, budget)` 在 3000 组随机存储形状上零越界。
- **用量条只计指令、不计形象（P1）**：宿主按 `entryChars + profileChars` 裁剪，面板却只显示
  `entryChars`，于是宿主已经在截断、面板仍显示"很空"。现在两者都计入（老宿主缺 `entryChars`
  时不重复累加）。
- **代理对截断（P2）**：按 UTF-16 长度截断会切在代理对中间，产生半个 emoji/CJK 扩展 B 字符。
  新增 `cutText()`，截断时若末位是高代理项则少切一位；`cleanText()` 与所有截断点统一走它。

### 修复（请求门禁）

- **端口不参与 `Origin` 比对（P1）**：`127.0.0.1:1` 这类同主机不同端口的页面被当成同源。
  现在要求 scheme + 主机名 + 端口一致（默认端口 80/443 归一为无端口）。
- **`same-site` 被放行（P1）**：回环绑定下同站判定不看端口，等于放行任意本地端口上的页面改写
  长期指令。现在回环（受保护）时 `cross-site` 与 `same-site` 都拒绝；非回环绑定只拒绝
  `cross-site`（反向代理可能合法改写端口）。
- **FQDN 尾点绕过（P2）**：`localhost.` 与 `localhost` 被当作两个主机名。`hostnameOf()` 统一
  去尾点。
- **重复 `Host` 头（P2）**：多个 `Host` 头取第一个即可被前置代理注入绕过，改为直接拒绝。
- **`content-type` 用子串匹配（P2）**：`text/plain; x=application/json` 这类可绕过，改为精确
  解析 media type 并拒绝参数夹带。
- **SSE 连接无上限（P2）**：订阅数不设限可被本机进程耗尽。新增连接上限，超出即以 503 拒绝。

### 修复（其他）

- **`{enabled:true, disabledUntil:0}` 被拒（P2）**：两者都表示"未暂停"，却被当成矛盾组合拒绝。
  现在只有**真实暂停**（未来时刻）与总开关同传才算矛盾。
- **`install.mjs --remove` 半卸载（P2）**：链接路径是真实目录（pnpm 物化的副本）时拒绝删除，
  但拒绝之后仍然把 `dependencies` 与 `dsh.profile.bundles` 里的条目删掉了——插件还在磁盘上，
  profile 却报告它不存在。现在拒绝即**原样退出**，不碰 `package.json`。
- **`install.mjs` 卸载时 `unlinkSync` 抛错（P2）**：链接被占用时抛出未捕获异常，看起来像崩溃。
  现在捕获并提示"关闭 DSH 后重试"，退出码非 0。
- **版本历史去重键含 `rev`（P2）**：同一份内容在不同 `rev` 下被重复记为两份。去重键改为内容哈希。
- **集合复制的命名（P2）**：派生集合的名字没做去重，可能出现两个同名集合。
- **临时文件与 0600 权限（P2）**：临时文件改为 `0600` 创建，避免短暂以默认权限暴露存储内容。

### 测试

- `install.mjs` 补断言：真实子进程跑安装 / 卸载 / 幂等 / **拒绝半卸载**（链接是真实目录时不得
  改 `package.json`）。
- 跨进程与备份保护补断言：真实两个 handler 实例模拟"另一个进程刚保存"，以及三种不可用主文件
  （缺失 / 空 / 非空但不可解析）下 `.bak` 的处置。
- 请求门禁（端口 / `same-site` / 尾点 / 重复 `Host` / MIME 精确匹配）、静音解析、用量条与预算
  上限均补断言；预算不变量另用 3000 组随机存储形状做模糊验证（0 违例）。
- `npm test` 全套通过：**928 项断言，0 失败**。`lint.mjs` 增加管道子进程不可用时的
  `stdio: inherit` 回退，使语法门禁在受限沙箱内也能给出真实结论（此前会被误报为全部解析失败）。

## [1.4.2] — 2026-10-24

适配性复核（宿主 `0.2.1-rc.3`，桌面端 + 网页端）。**没有任何运行时代码改动**——这一版把复核证据
固化进仓库，并补上了一条此前一直缺的**直接**证据。

### 新增证据

- **网页端 rc.3 隔离实测**：独立 `DSH_HOME` + 真实 `dsh web` 宿主（`0.2.1-rc.3`）驱动 21 项 HTTP
  断言——**21/21 PASS**（CRUD、落盘持久化、SSE 连接帧、`section` 注册/注销、4 项请求门禁、
  IPv6 同源等价与混源拒绝、30 连发稳定性、清理回基线）。冒烟 `state` p50 0.45 ms（空库）/
  0.77 ms（1 条生效）、p95 ≤ 0.93 ms、SSE 首事件 0.54–0.61 ms。
  证据：`dsh-memory-verification/out/compat-1016-live-latest-rc3.json`、`…-rc3b.json`。
- **桌面端 rc.3 活体实测**：`live-host-smoke.mjs --desktop 14582` → `registered=true`、
  `chars=546`、`activeCount=3`、**`pulls=5052`**（真实 Agent 回合真的拉取过 5052 次）、
  p50 0.72 ms / p95 1.11 ms、SSE 首事件 1.2232 ms、`problems=[]`。
- **首次拿到「客户端模块确实被下发」的直接证据**：`0.2.1-rc.3` 网页宿主的 boot HTML 预加载清单里
  出现 `dsh-instruction-memory/client.js`，抓取该合并 bundle 返回 `200 text/javascript`
  （2,204,270 字节），正文含本插件 Client 半的源码头注释与「指令记忆」文案。此前 `0.2.0-rc.1`
  只能用"合成器硬校验 + 契约包逐字节未变"间接推断（见 README ⁽*⁾），现在这一项对 rc.3
  是直接观测。

### 兼容面判定

- **`0.2.1-rc.2` → `0.2.1-rc.3` 只是重新构建**：与 npm 上 `rc.2` 发布物逐文件 SHA-256 比对——
  `dsh-system-prompt` / `dsh-client-ui-renderer` / `dsh-client-ui-settings` / `dsh-host-webserver` /
  `dsh-app-boot` **仅 `package.json` 变**（版本号与 peer 指向自身 rc.3）；`dsh-client-modules` 的
  1001 行里只有 `const commit` 一行变；`dsh-agent-loop` 自身代码未变（仅把 `zod` 打进包内）。
  ⇒ 对插件可见的契约面是重建，不是行为变化。

### 仍未验证

- 设置页的**人工视觉确认**：桌面端与网页端都还没有"用眼睛看过一次"（打开 设置 → 指令记忆）。
- 隔离网页宿主的 `pulls` 为 0（没跑过真实 Agent 回合）；真实回合的拉取计数只在桌面端有 5052 次观测。

### 已知环境坑（不是缺陷）

`npm test` 第一步 `lint.mjs` 在 DSH 的 Windows 沙箱下会误报 `13 FAILED TO PARSE`：它用
`spawnSync(..., { encoding: 'utf8' })` 捕获子进程输出，而该沙箱不允许管道 stdio（EPERM），
`res.status` 变成 `null`。等价手工核验（逐个 `node --check`）13/13 全部通过，CI 亦不受影响。

## [1.4.1] — 2026-10-22

运行期缺陷（桌面端 / 网页版审计）与安全审查（对 1.4.0 源码）发现的问题修复，
加上双宿主（网页端 :8080 / 桌面端 :19387，宿主均为 0.2.1-rc.2）适配性审计后的加固。

### 修复

桌面端 / 网页版审计（宿主 `0.2.1-rc.2`、Electron 44.7.0）发现的三条运行期缺陷：

- **指令里出现 `{{…}}` 会让整个 Agent 回合崩溃**：`systemPrompt.section()` 注册时没有关掉宿主的
  模板插值。宿主 `renderPrompt()` 默认对每个 section 做 `{{变量}}` 替换，遇到无法解析的引用直接抛
  `unknown prompt variable "{{x}}" in section "instruction-memory"`；而 agent-loop 在 `step()` 里
  裸调 `renderPrompt()`（无 try/catch），于是一条写着 `proxy_pass {{upstream}};` 的指令
  （Nginx 片段、Vue/Jinja/Handlebars 模板都算）就会终止当前回合。现在注册时显式传
  `interpolate: false`，该 section 按字面量渲染。
- **桌面端「批量加标签」点击即抛异常**：Electron 44 把 `window.prompt` 替换成
  `function () { throw new Error("prompt() is not supported.") }`，并经 contextBridge 推进主世界，
  `typeof` 仍返回 `'function'`，原来的类型守卫形同虚设。现在调用点用 try/catch 判定
  （`batchTagOutcome()`）：prompt 缺失或抛错时改用面板内的行内输入框；用户主动取消（返回 `null`）
  仍按「取消」处理，不会被误判成"环境不支持"。
- **桌面 profile 缺依赖声明**：`profiles/desktop/package.json` 的 `dsh.profile.bundles` 列了
  `dsh-instruction-memory`，`dependencies` 却没有它、`pnpm-lock.yaml` 也无记录，运行期靠手工
  junction 维持。该 profile 下次 `pnpm install`（插件增删/更新都会触发）会清掉链接，随后 `dsh`
  只在 stderr 打一行 `skipping profile bundle` 就静默跳过，插件在桌面端凭空消失。现在补齐
  `dependencies` 里的 `link:` 声明。

安全审查（对 1.4.0 源码）发现的问题：

- **并发提交可绕过 30 秒冷却、重复投递**：冷却时间戳原本在 SMTP 会话结束后才写入，
  两个同时到达的请求都能通过检查、各发一封。现在冷却在发送开始前就占位，失败时立即释放。
- **面板 15 秒超时短于宿主的投递上限**：SMTP 慢时页面报"超时"，而邮件仍在路上，
  用户重试就会收到重复邮件。面板改为最多等待 90 秒，宿主新增整封投递上限 `SMTP_TOTAL_TIMEOUT_MS`（60 秒）；
  `verify.mjs` 固定两者的大小关系。
- **配置文件里 `smtp.pass` 写成数字时被静默丢弃**：端口/`secure` 早已按 JSON 标量处理，密码却只接受字符串，
  导致"密码明明填了却认证失败"。现在数字会被字符串化，对象/数组则明确报 `smtp.pass 类型无效`。
- **`to` 与 `toEncrypted` 同时存在时明文静默优先**：会让"我已加密"变成假象，损坏的密文也不会被发现。
  现在直接拒绝并说明原因；环境变量 `..._FEEDBACK_TO` 仍可临时覆盖。
- **地址校验过于宽松**：`EMAIL_RE` 原本放行 NUL 等控制字节与非 ASCII 地址，
  而 `buildRawMail` / `sendSmtpMail` 依赖调用方先校验。现在校验排除控制字节，
  非 ASCII 地址明确报错（未实现 SMTPUTF8），且组信与发信入口各自再做一次换行/控制字符断言。
- **`\bLOGIN\b` 误判 AUTH 机制**：EHLO 中任何含独立单词 `LOGIN` 的扩展都会让客户端错误选择 `AUTH LOGIN`。
  现在只解析 `AUTH` 能力行（RFC 4954）。
- **响应行缓冲无上限**：行为异常或恶意的服务器可持续发送无 CRLF 数据撑大内存，
  现在上限 64 KiB，超出即断开并报 `SMTP 响应过长`。
- **超长主题只生成一个 RFC 2047 编码词**：最长约 240 字符，部分客户端无法解码。
  现在按 45 字节切分为多个、每个不超过 75 字符的编码词。
- **日志脱敏漏掉 SMTP 用户名**：服务器拒绝文本可能回显登录账号，现在用户名也一并隐藏。

### 优化（源码审查第二轮）

- **相对 `$DSH_HOME` 会让存储路径保持相对**：`resolveStorePath()` 原样返回
  `rel-home\instruction-memory\memory.json`，与 README「设置页显示完整绝对路径」矛盾，
  `dirname()` 还会退化成 `.`，同一份存储在进程内的身份取决于路径写法。现在相对的
  `$DSH_HOME` 在启动时按 cwd 解析为绝对路径（空白仍视为未设置）；`install.mjs` 同步修正。
- **陈旧锁删不掉时保存会永久挂起**：`acquireStoreLock()` 的 `unlink` 失败被吞掉后直接
  `continue`，绕过了下面的 deadline 判断；只要锁文件持续不可删（Windows 句柄未共享删除、
  只读卷），这次保存就永远不返回，后续所有磁盘操作都堵在同一队列里。deadline 现在在每次
  尝试的**顶部**判断，且每次失败都先等待 50 ms 再重试。
- **面板把每字段上限硬编码**：编辑器写死 120/6000/200 与标签 8/24，而 `snapshot.limits`
  只发布了部分上限——宿主改上限后面板会接受加载器随后截断的文本。现在
  `maxTitle`/`maxContent`/`maxWhen`/`maxTagsPerEntry`/`maxTagLength` 全部随快照发布，
  编辑器按快照取值（对旧宿主仍保留原默认值）。
- **历史快照只按份数保留，磁盘占用无上限**：满配存储一份快照约 3.6 MB，20 份约 72 MB，
  自定义备份目录指向云盘时等于同量上传。新增按设备的 **32 MB 字节预算**，超出时从最旧
  逐出、最新一份永远保留；策略抽成纯函数 `planHistoryPrune()` 便于单测。
- **SSE 每帧都推全量快照**：满配时约 1.24 M 字符（中文约 3.4 MB）/帧，且每次保存推给
  每个打开的设置页。设置页现在以 `?lite=1` 订阅，宿主只推 `{ rev, lite: true }`（约 40
  字节），客户端发现 rev 落后再拉 `state`；不带该参数的旧客户端仍收到完整快照，双向兼容。
- **可访问性**：表单 `<label>` 全部补 `htmlFor`/`id`（此前 0 个关联，点标签不聚焦、读屏
  不关联）；「展开全部/收起」从可点击 `div` 改为 `<button aria-expanded>`；错误与提示分别
  补 `role="alert"` / `role="status"`；标签删除按钮补可访问名「移除标签 X」。
- **编辑器错误提示不可见**：条目编辑器是提前返回的分支，不渲染面板级错误行——空标题保存、
  冲突或写盘失败时 `setError()` 设了消息却什么都不显示。现在编辑器内自带错误行（并带
  `role="alert"`）。
- **发布包体积**：`docs/screenshot.png` 由 262 KB 压到 97 KB（同尺寸调色板量化），
  整个 tarball 从 435 KB 降到约 270 KB。
- **发布前跑测试**：`prepublishOnly` 现在执行 `check-metadata.mjs && npm test`，本地
  `npm publish` 不再能绕过测试套件（CI 的 publish.yml 原本就会跑）。

### 优化（双宿主审计跟进，宿主 0.2.1-rc.2 / Electron 44）

- **破坏性确认的降级策略前后矛盾**：批量删除、集合删除、形象删除、单条删除写的是
  `typeof window.confirm === 'function' && !window.confirm(…)`——没有对话框时条件整体为
  `false`，删除**照常执行**；而版本回滚与整体恢复是「没有对话框就拒绝」。同一类不可恢复
  操作在缺 `window.confirm` 的宿主里行为相反。现在统一走 `askConfirm(message, unavailable)`：
  持久数据类默认 `deny`（无对话框即拒绝，并在面板显示 `confirm.unavailable`，不再静默吞掉
  点击），只有「丢弃未保存草稿」类（退出编辑器、重载源码视图）用 `allow`——那里拒绝会把
  人困在死按钮上，且不涉及已落盘数据，`verify.mjs` 对此有既有守护。
  返回值改为三态 `yes`/`no`/`unavailable`，用户主动取消不会被误报成「环境不支持」；
  `confirm` **存在但调用即抛**（Electron 44 给 `prompt()` 用的正是这种桩）按缺失处理，
  而原先的 `typeof` 判断对这种桩完全失效。
- **窄窗口双列表单挤成竖排断字**：`.im-grid2` 固定 `1fr 1fr` 且没有任何断点，桌面端把窗口
  拉窄后每列不足 250px，标签与占位文本逐词换行。新增 560px 断点：表单转单列，批量标签
  输入去掉 160px 下限并独占一行（此前会横向溢出）。
- **双端冒烟没有一条可复现的命令**：新增 `live-host-smoke.mjs`（`npm run smoke:hosts`），
  一次测完 `state` 的 p50/p95、SSE 首事件、注入注册与字符数、以及两端快照的逐字段一致性；
  任一项超阈值（p50 > 50 ms）或快照出现 `injection.pulls` 之外的差异即以退出码 1 失败。
  脚本内全部请求走 Node `http` 直连，**不继承 `http_proxy`**——本机代理指向 `127.0.0.1:9708`，
  连回环请求也转发，审计期间正是它让 SSE 读数从 0.7 ms 虚高到 6 ms。
  `--require-pulls` 把「该宿主从未经历真实 Agent 回合」判为失败，用于桌面端注入链路的验收。
  该脚本**刻意不接入 `npm test`**：CI 没有桌面端，接进去必然常红。

### 测试

- `verify.mjs` 新增运行期缺陷的回归用例：注册的 section 必须带 `interpolate: false`
  （宿主渲染期崩溃的守卫）、`__batchTagOutcome()` 的四种输入（正常作答 / `null` 取消 /
  抛错 / 非字符串答案）。并在宿主 `0.2.1-rc.2` 的**真实** `renderPrompt()` 上端到端确认：
  带该标志时含 `{{upstream}}` 的指令按字面量渲染，去掉标志则复现原报错。
- `feedback-test.mjs` 新增上述每一条的回归用例：并发路由（只投递一封、且不额外建连）、
  数字/非法类型 `pass`、`to`+`toEncrypted` 冲突、控制字节与非 ASCII 地址、
  组信头部注入断言、长主题切分与还原、AUTH 机制解析、60 秒总上限、无 CRLF 洪泛的有界缓冲。
  假 SMTP 服务器支持自定义 EHLO 能力行与洪泛选项。
- 本轮新增：`smoke-test.mjs` 覆盖相对 `$DSH_HOME` 的绝对化与 `planHistoryPrune()` 的
  份数/字节/保底规则；`contract-test.mjs` 断言五个逐字段上限随快照发布且与代码一致，
  并验证 `?lite=1` 的连接帧与变更帧都是紧凑 rev 标记、普通流仍收完整快照；
  `ui-test.mjs` 断言每个字段标签都指向真实控件、校验错误带 `role="alert"`，并以
  EventSource 桩确认客户端确实以 `?lite=1` 订阅、收到更新的 rev 时会回拉 `state`。

## [1.4.0] — 2026-10-18

### 新增

- **设置页「反馈」按钮（可选 SMTP 邮件）**：位于设置卡片最上方，填写问题类型、标题、正文与可选联系方式后，
  由 Host 进程通过 `node:net` / `node:tls` 手写的 SMTP 会话直接发信，**未引入任何第三方依赖**。
  正文自动附带插件版本（运行时读 `package.json`，不硬编码）、Node/DSH 版本、平台与架构、
  界面语言、时区、`User-Agent` 与提交时间，**不附带任何条目正文或形象内容**。
  新增 `lib/mailer.js`（表单校验、环境变量/仓库外 `feedback.json` 配置、MIME 组信、SMTP 会话）
  与 Host 的 `send-feedback` 分发方法；客户端补充加载态、成功/失败提示、30 秒冷却与错误日志。
  收件邮箱、SMTP 主机与凭证只从环境变量或仓库外配置文件读取，**不写入仓库**。
  表单「联系方式」若为纯邮箱地址会自动写入 `Reply-To`，维护者可一键回复反馈者；自由文本不会进入邮件头。
- **收件邮箱静态加密（可选）**：`feedback.json` 支持 `toEncrypted`（`im1:` + AES-256-GCM 密文，
  scrypt 派生密钥，含认证标签），密钥只从 `DSH_INSTRUCTION_MEMORY_FEEDBACK_SECRET` 读取；
  `node lib/mailer.js encrypt-to <email>` 生成密文。错误提示、页面与日志中的发件/收件地址会被隐藏。
  明确边界：SMTP 信封仍向服务器明文提交收件人，本项只保护配置文件静态副本。
- **复用已有 SMTP 凭据**：可读取本机共享的 Windows 用户级 `DSH_CRB_SMTP_URL`
  （`smtps://user:pass@host:port`），逐字段优先级为插件专用 `..._SMTP_*` > 该 URL > `feedback.json`；
  `smtp://` 默认 STARTTLS、端口 465 自动按隐式 TLS，特殊字符需 URL 编码，错误信息不回显 URL/密码。
- 测试新增 `feedback-test.mjs`（纯函数 + 假 SMTP 服务器 + 真实路由端到端 + 加解密/密钥错误用例），
  并在 `ui-test.mjs` 覆盖按钮/表单/本地校验/未配置提示/清空/收起及「反馈位于卡片最上方」。
  README 增加配置、加密与排查说明。

### 修复

- **开发安装后，插件能运行但不出现在插件市场的「已安装」列表**：宿主只需 junction +
  `dsh.profile.bundles` 就能装载插件，而 dshmarket 的已安装列表只取 profile `package.json`
  的 `dependencies`（`readInstalled()`），因此「开发安装」的插件一直对市场不可见。
  `install.mjs` 现在增加第三步，把 `dsh-instruction-memory: link:<本仓库路径>` 写进 profile
  依赖（`--remove` 同步删除），幂等且与 `pnpm-lock.yaml` 一致。
  仅影响开发安装流程；npm 包内容不变（`files` 不含 `install.mjs`）。

## [1.3.3] — 2026-10-16

一处注释整理，无代码与行为变更。

### 变更

- **合并 `lib/index.js` 中重复的一段注释**：`case 'state'` 首次物化处的说明被整段写了两遍
  （1.3.1 追加「经同一磁盘队列、不会与在途写入交错」这句时保留了原段），现合并为一段并保留该句。
  纯注释：`git diff` 仅 3 行删除，不改变任何代码路径或行为。

## [1.3.2] — 2026-10-16

1.3.1 发布后的两轮全量体检产出：CI 测试基建根治、client/demo 边界修复与宿主生命周期加固。

### 修复

- **CI 测试基建：路由等待按墙钟计时**：contract/ui 的 rawRoute 原以固定迭代数轮询
  （约 2s 上限），高负载 runner 上真实磁盘写路径（锁、双备份、rename、历史快照）可能偶发
  超限，导致整套测试崩溃（`route never responded`），且崩溃无断言痕迹。CI 偶发红
  （1.2.0 时代即有先例）的根因即此。现改为墙钟 15s 上限，并给每个套件装崩溃钩子
  （失败时输出 GitHub `::error::` 注解，含断言与堆栈），verify 的固定 60ms boot 等待改为
  轮询到条件成立。仅测试基建，不影响已发布包内容。
- **CI 假绿窗口收口**：套件尾部 `process.exit(failures===0?0:1)` 会覆盖崩溃钩子设置的
  exitCode——最后一次校验之后的浮游 rejection 可能被吞成「ALL PASS + exit 0」。现在退出码
  尊重钩子状态；ui-test 的 scratch 清理移到退出码捕获之前；fetch 包装器在路由超时抛出时
  递减 inFlight（否则后续每次 settle 都烧满等待窗口）。
- **测试 scratch 目录自清理**：contract/verify/ui 现在都注册按 PID 的退出钩子，任何退出路径
  （崩溃、抛错、失败）都删掉本进程的家目录；此前每次跑测试都会在仓库里留下
  `.test-dsh-home-*` 目录（实测累积到 39 个）。仅测试基建。
- **verify 三条恒真断言修正**：F17 相关性分词的三个 check 把比较器写在了 detail 位、
  ok 位是恒真值，实际从未断言（c74bfcc 引入的既有问题，本轮审阅发现）；改为真布尔断言。
- **demo 桩 `sets.total` 计数错误**：scoped 数组覆盖克隆后才读计数，「全部配置集合计」显示的是
  当前集合数而非全库数；改为覆盖前从原库统计。
- **client：`data:null` 快照穿透 normalizer**：absorb 读取 `data.budgetChars` 抛错，初始加载
  会永久卡在加载态且无错误提示（当前宿主不产生该形状，防御性收口，verify 钉住）。
- **client：重进源码模式不再静默丢弃未保存草稿**：源码草稿与最近一次读/存的基线比对，有改动
  走标准弃用确认（基线随读取与保存推进）。
- **client：F17 本地预演不再给已停用条目标注命中**（它们永远不会被注入，此前会误导）。
- **host 生命周期三处加固**：初始 `state.data` 字面量补齐 `disabledUntil` 键（watcher 自写
  检测在新进程首次保存时因键形状不一致必然失配，产生一次多余重载与冗余 SSE 帧，探针实证）；
  卸载栅栏（in-flight 操作完成后不再重注册注入段/重启 watcher/推送快照）；`state` 路由的
  首次物化纳入磁盘队列（与 readSource 一致）。

### 变更

- **暂停倒计时改用渲染时时钟**：剩余时间在渲染时直接取 `Date.now()` 计算，1 秒 interval
  仅作重渲染触发器。此前 nowTick 在两次暂停之间可能陈旧任意久（如隔天再暂停），首帧
  剩余时间会虚大；原描述「最多偏大 1 秒」低估了陈旧量。仅展示层。

## [1.3.1] — 2026-10-15

1.3.0 发布当天的评审跟进：一个披露计数回归与三个展示层小修正。

### 修复

- **ui-test 去竞态**：F7 真实定时器冒烟中「暂停后立刻断言注入已静音」与 50ms 定时器存在调度竞态
  （高负载 runner 上定时器可能已过期），改为确定性地断言到期时刻已写入存储文件，并把到期等待
  从 300ms 放宽到 1s。仅测试基建，不影响已发布的包内容。
- **导入回退去重后的计数披露**：「新增指令 N 条 / 新增用户形象 N 个」按实际落库数（staged）
  统计，不再包含被回退去重跳过的项；截断披露同样只统计实际落库项。a2b885b 引入的口径回归，
  contract-test 新增断言钉住「2 通过 − 1 回退重复 = 新增指令 1 条」。
- **暂停倒计时与复制路径的三个小修正**：新起暂停时先取当前时刻再起秒表（否则长开面板的
  首帧剩余时间可能偏大最多 1 秒，下一秒自愈）；他窗发起暂停时复位暂停菜单展开态；
  剪贴板 execCommand 抛错路径也移除游离的辅助 textarea。均为 1.3.0 评审发现，仅展示层。

## [1.3.0] — 2026-10-15

两个审查修复与两项体验增强（F12 / F7）。

### 修复

- **切换配置集时关闭打开中的编辑草稿**：切换成功后同时关闭指令编辑器与用户形象编辑器
  （并退出批量选择模式）。此前留在屏幕上的表单仍显示旧集合的内容，保存时会落进新集合
  （服务端跨集合保护保证不覆盖、不丢数据，但表单本身就是误导）。若切换时确有草稿被关闭，
  会在提示里说明。ui-test 新增回归：打开形象编辑器 → 切换集合 → 断言编辑器消失且有披露；
  并钉住「条目编辑器为整页接管，打开时切换按钮不可达」这一结构事实。
- **导入回退到激活集合时按目标集合重新去重**：导入条目声明的集合不存在（或已达 20 个上限
  无法创建）时会归入当前激活集合，但去重仍按**声明的集合**计算，可能把与激活集合已有条目
  title+content 完全相同的内容再插一份。现在在提交阶段先确定每项的真实归属，再对回退项
  按目标集合补一次查重（含同批其他回退项与正常落集项之间的互查）：重复的不再插入并单独
  计数披露（「另有 N 项因回退到当前配置集后与已有内容重复被跳过」）；全部被跳过时保持
  no-op 不写盘。回退目标中 id 已被占用而正文是新内容时改发新 id，不再把重复 id 写进同一
  集合。正常路径（集合存在/成功创建）的幂等性不变——重新导入同一导出文件仍是 no-op。

### 新增

- **诊断与安全状态集中面板（F12）**：设置页新增可折叠「诊断信息」卡片（默认收起、纯展示、
  无写路由），集中展示存储（路径/在盘/载入来源/最近保存/rev）、注入（注册状态、`pulls`
  自启动计数、字符数/上限）、备份与历史（位置、`.bak`、历史目录与快照数、Schema 文件）与
  全部错误/警告；「复制诊断信息」生成含 `navigator.userAgent` 的纯文本（**不含任何用户文本**，
  剪贴板不可用时降级为手动全选文本框；序列化为导出纯函数 `__diagnosticsText` 并被
  `verify.mjs` 锁定）。快照新增 `security`（`hostGuarded`/`boundHost`，与路由 Host 校验同源）与
  `diagnostics`（`loadedFrom`/`rev`）：绑定在非回环地址时页面顶部显示醒目橙色安全警告，
  补上对外发布场景缺失的信号。`docs/demo.html` 桩同步补齐。
- **临时静音（F7）**：总开关旁「暂停注入…」——30 分钟 / 1 小时 / 到今天结束（本地时区
  24:00），暂停期间指令与形象都不注入（系统提示词与未安装插件逐字节一致），到期由宿主侧
  定时器自动恢复，**无需操作、不写盘（rev 不变）**；状态存于新增的**可选**顶层字段
  `disabledUntil`（epoch 毫秒；0/缺失 = 未暂停；格式版本仍为 2，无迁移；跨重启保留）。
  `set-options` 接受该字段：0 = 立即恢复，过去时间视为 0，超过 7 天上限钳到 now+7d 并披露；
  手动切换总开关清零它（显式开关优先于定时）。注入渲染引入**可注入时钟**：`isMuted(data, now)`、
  `planInjection(data, now = Date.now())`、`buildBlock(data, now = Date.now())`（默认参数仍是
  当前时间，纯函数允许固定 now，字节结果可复现）；到期决策 `muteExpired(data, now)` 由
  `syncSection` 末尾的单一定时器消费（每次状态变化先清旧定时器，插件卸载时清理，`unref`
  不阻退出）。客户端提供暂停菜单、剩余时间倒计时（1s interval，随暂停状态自动建立/清理）
  与「立即恢复」；`memory.schema.json`、README、demo 桩同步更新。

### 测试

- contract-test：导入回退去重六组回归（激活集合重复 / 20 集上限 / 批内互查 / 形象重复 /
  id 重发 / 跨集同文不误伤）；先红后绿验证（回退修复后新用例失败）。
- ui-test：切换集合关闭草稿回归；同以 stash 验证测试有效性。
- smoke-test：isMuted 真值表与 muteExpired 到期决策；planInjection/buildBlock 注入时钟在
  暂停前/后的字节一致性（暂停中 ≡ enabled:false；到期后 ≡ 未暂停）；形象随暂停一起置空；
  时钟参数可省（arity = 1）。
- contract-test（F7/F12）：set-options disabledUntil 写入/披露/过去归零/7 天钳制/随总开关
  清零/非法拒绝；暂停中快照 injection.muted=true、registered=false、preview 为空；存储文件/
  导出/restore 往返/源码模式携带该字段；手改非法值载入时重置并披露；F12 security/diagnostics
  字段存在且 hostGuarded 随绑定地址变化（回环 vs 0.0.0.0）。
- verify.mjs：__diagnosticsText 输出含关键字段、含环境信息、不含条目/形象/预演文本；
  schema 记录 disabledUntil（integer ≥ 0）；F12/F7 双语键组检查。
- ui-test（F12/F7）：诊断卡片展开/收起与复制降级路径（无剪贴板 → 可手动全选的转储，断言
  不含用户文本）；非回环绑定警告出现/消失（第二宿主实例真实切换绑定）；暂停菜单三档 →
  状态条倒计时 → 立即恢复；50ms 真实定时器到期自动恢复（文件字节不变的到期语义）。
  ui-test 垫片补上 React 的 effect cleanup 语义（重跑前先清理），倒计时 interval 不再泄漏到
  后续断言。

## [1.2.0] — 2026-10-15

P2 进阶增强：多情境配置集、版本历史与回滚、手改友好化（JSON Schema）、源码模式、
按需指令的本地预演、自定义备份位置。

### 新增

- **多情境配置集（F13）**：一份存储文件内可维护多个命名集合（「工作」「个人」「某客户」…），
  设置页顶部列出全部集合并可**一键切换**，注入**只渲染当前激活的那一套**。
  （字段名用 `sets` 而非需求里的 "Profiles"：`profiles` 已被 1.1.0 的「用户形象」占用，
  两者含义完全不同。）
  - 存储格式升到**版本 2**：新增 `activeSetId`、`sets`（每项仅 `id` + 名称），条目与用户形象
    通过 `setId` 声明归属。切换只是改一个字段，**不移动任何用户文本**，因此不存在"切到一半"
    的中间态；新建与复制**不会**自动激活。
  - 版本 1 文件**平滑迁移**：条目与形象全部归入合成的「默认」集合，载入本身不写盘，
    下次保存才写为版本 2，并明确提示。反过来，旧版插件打开版本 2 文件会**拒绝载入并暂停修改**
    （原文件保留、数据完好），这是刻意设计——旧版看不到 `sets`，按 v1 读进去再保存就会抹掉配置集。
  - **红线：绝不按进程 cwd 隐式建集或切换。** `activeSetId` 只由用户显式命令写入；这条纪律
    来自早期"cwd 漂移导致记忆像消失"的真实事故（见 README）。
  - 新路由：`save-set`（新建/重命名）、`delete-set`（拒绝删除激活集合；删除其他集合会连同其中
    条目与形象一并删除并报数）、`set-active-set`（切换，写盘并推进 rev）、`duplicate-set`
    （以全新 id 复制集合内容，用于模板派生）。上限：20 个集合；指令/形象仍按**全集合总量**计
    （200 / 50）。
  - 隔离是硬性的：注入计划、设置页快照、条目/形象的单条与批量增删改**全部**限定在激活集合。
    特别地，提交一个属于**其他集合**的 id 时不再就地覆盖，而是改用新 id 在当前集合新建
    （否则一次"保存"就能把别的集合的条目搬过来并改写内容）。
  - 导出为**整份存储**（所有集合）；导入时若文件带 `sets` 会按需创建对应集合并把条目放回原集合，
    去重按**集合内**计算（同一句话可以同时存在于两个集合，且重复导入仍是幂等 no-op）。

- **版本历史与回滚（F14）**：每次成功保存后把该版本原样写入 `<备份位置>/history/` 下的
  时间戳快照（文件名 `20261015T152355123Z-r12-laptop.json`：UTC 时间 + rev + 写入设备，
  固定宽度所以按名排序即按时间排序）。
  - 每台设备各保留最近 20 份，逐出最旧；**不改名、不碰**任何不符合命名的文件。放在
    `history/` 子目录是为了避开监听 `memory.json` 的 `fs.watch`（子目录不在非递归监听范围内，
    文件名过滤再兜底一层）。快照写失败不会让保存失败，只在面板说明。
  - 设置页「版本历史」可展开（时间、rev、条目/形象数、体积、是否来自其他设备），一键回滚或删除。
    回滚把快照内容作为**新的一版**写回（rev 只增不减），并且回滚自身也留快照——可以再回滚回来。
  - 新增**「从备份恢复…」**入口：导入只能合并、无法还原整份，这个入口按确认后**整体替换**当前
    记忆，替换前的内容仍在 `memory.json.bak` 与版本历史里。
  - 新路由：`history-list`、`history-restore`、`history-delete`、`restore-data`。

- **手改友好化（F15）**：随包发布 `memory.schema.json`（draft-07），描述 v1/v2 两种形状与全部
  长度上限；写出的文件带 `"$schema": "./memory.schema.json"`，宿主同时把该 Schema 的副本放到
  `memory.json` 旁边，因此任何支持 JSON Schema 的编辑器打开存储文件即可获得校验与补全，
  无需知道包的位置。`verify.mjs` 逐项断言 Schema 与代码中的上限一致，防止漂移。
  另外**首次需要落盘前会先重读一次磁盘**，若文件在此期间出现（手放/别的工具恢复）就采用它，
  不再用空存储覆盖。
- **CLI 管理命令不在承诺范围内**（依赖宿主是否开放插件命令能力，未经验证）——`tui`/`headless`
  仍只能手改 JSON，这是当前官方路径。

- **设置页源码模式（F16）**：在文本框里直接编辑整份存储 JSON。输入时实时做语法校验（防抖 250ms）
  并摘要条数；保存走与手改文件**完全相同**的路径（归一化 + 披露 + `rev` 冲突保护），披露包括
  未能载入的条目、被修正的选项值、被截断的字段、指向不存在集合的 `setId`、未来格式版本拒绝。
  一次拒绝**不会**丢失草稿；提交携带的是**打开源码时**读到的 rev，因此编辑期间的他人修改会被
  如实判为冲突。与卡片编辑互斥（有草稿在编时按钮禁用）。新路由：`read-source`、`write-source`。

- **按需指令的本地预演（F17）**：设置页输入一句任务描述，前端**纯字面关键词**匹配各条「按需」
  指令的适用场景/标题/内容（场景权重最高），列出重合度较高的条目并给高/中/低分档，同时在列表
  里打标。中文用 2/3 字滑窗切词（无分词依赖），术语上限 40，纯本地计算、不发请求。
  界面明确标注**「本地预演 ≠ 模型的真实判断」**，`verify.mjs` 断言该免责声明在两种语言中都存在；
  它不参与注入，也不代表模型是否采纳。

- **自定义备份位置（F18，不含网络同步）**：可把备份指向用户指定目录（如本地云盘）。
  影响 `history/` 快照目录、「导出到备份目录」的去向，以及**额外**一份 `memory.json.bak`；
  **存储文件本身与它的跨进程锁不会移动**（崩溃恢复用的 `.bak` 必须留在存储目录）。
  设置时当场校验（绝对路径、目录存在、探针写入成功），不满足即拒绝并说明原因；它是**本机设置**，
  整体替换与回滚**不会**改写它。README 给出多设备指引（只同步导出文件与历史快照，
  **不要**同步存储目录本身）。新路由：`export-to-dir`。

### 变更

- 存储格式版本 **1 → 2**（见上）；导出信封 `version` 同步为 `2`。
- 版本拒绝文案改为列出**受支持**的版本（`1 / 2`）而不是"只支持版本 1"。
- 设置页新增「配置集」「按需指令本地预演」「版本历史」「备份位置」四块区域；「从备份恢复…」
  与「源码模式」两个入口；`zh`/`en` 文案同步。
- `.gitignore` 的临时 harness 规则放宽为 `.test-dsh-home*/`，覆盖各套件各自的家目录变体
  （清理由重命名/沙箱阻止时不再留下未跟踪噪声）。

### 测试

- `smoke-test.mjs` 新增：作用域解析（无集合=旧形状、未知 `activeSetId` 回退首个、无归属条目
  跟随激活集合）、**只渲染激活集合**的隔离断言、`sanitizeSet`、`setId` 保留规则、
  快照命名与解析往返、设备标签清洗、`LIMITS` 冻结与请求体上限下界。
- `contract-test.mjs` 新增独立宿主块（约 60 条断言）：v1 → v2 迁移与披露、切换/新建/重命名/
  复制/删除的全部分支与拒绝路径、跨集合删除与批量的 no-op、跨集合 id 不得覆盖、
  快照目录与命名、回滚推进 rev、20 份保留上限、源码模式的采纳与全部拒绝分支（语法/空对象/
  非对象/未来版本/过期 rev）、整体替换（含"本机设置不被采用"）、导入的集合创建与回退计数、
  备份位置校验与两个 `.bak` 副本、Schema 副本落盘。原「未来版本」场景的种子升到 `version: 3`。
- `verify.mjs` 新增：Schema 与 `LIMITS` 的逐项一致性（含 v1 仍可校验）、请求体上限断言改用
  宿主发布的真实常量、`__relevanceTerms`/`__relevancePreview`/`__sourceParseVerdict` 的行为断言、
  F13–F18 的双语文案键集与免责声明断言，以及**每个 `t('…')` 调用点都能在两种语言里解析到文案**
  （键集相等不足以保证这一点：漏声明的键会在界面上直接显示成键名）**且没有从未使用的死文案**。
- **新增 `ui-test.mjs`**：用约 60 行的 React 垫片（保持 hook 状态、按依赖运行 effect、展开函数
  组件）真实渲染设置页并**点按钮、填输入框**，路由直连真实宿主。覆盖：v1 迁移后的界面、
  新建集合→切换→**注入内容随之清空**、新条目落在激活集合、预演命中、历史列表与回滚、
  源码模式的实时校验与保存、备份位置应用与导出。同时断言**每次渲染的 hook 顺序稳定**
  （能抓出条件式 hook）。已并入 `npm test`。面板语言在测试内**固定为 zh**：Node ≥ 21 的全局
  `navigator` 会把 CI 运行器的英文语言带进面板，与断言中的中文文案冲突（本机 zh 通过、
  CI 英文失败——已在 CI 上实测到并修复）。
- `docs/demo.html` 演示宿主补齐 F13–F18 的路由与快照字段（演示数据现在是两个集合，
  切换能立刻看到注入内容变化）。

### 兼容性

- 宿主支持范围**不变**（`>=0.1.3-alpha.2` 起的各段，见 `host-range-test.mjs`）。
- 存储文件：v1 可读可迁移；v2 只能由本版本及以后读写（降级会被拒绝并暂停修改，数据无损）。

## [1.1.0] — 2026-10-13

### 新增

- **用户形象（关于用户本人的画像）**：设置页新增「用户形象」分区，可维护若干关于**用户本人**的信息
  （身份背景、喜好、性格、长期追求等），每张卡片可单独勾选「使用该形象」——支持不使用、使用一个或
  同时使用多个（多个作为同一画像的不同侧面综合）。这与"要求 AI 怎么做"的指令条目是两类数据：
  - Host 新增可选 `profiles: [{ id, name, content, enabled, updatedAt }]`（与 `entries` 平级，存储格式
    仍为 v1，旧记忆无该字段即按空数组加载，无需迁移）；名称单行 ≤40 字符、内容 ≤4000 字符、最多 50 个，
    名称与内容同时为空或超限时载入会剔除并明确披露，名称缺失时取内容前 20 字符。
  - 注入时形象段以「## 关于用户（用户形象）」抬头输出在指令块**之前**，抬头自带优先级护栏：仅供 AI
    在保证回答正确、完整、客观且扣题的前提下调整详略/举例/建议侧重，不得为迎合而改变事实、省略风险
    提示或偏离问题，无关时忽略；形象不是让 AI 扮演的角色。
  - 形象段**不参与指令字数预算裁剪**，始终完整注入；快照的 `injection` 新增 `profiles` / `profileChars`
    / `entryChars`（指令用量条只计量指令部分，不被形象体积顶高）。
  - 新增 `save-profile` / `delete-profile` 路由（复用 rev 乐观锁、原子写盘、未来版本拒绝、写盘失败
    回滚与 SSE 多窗口同步）；导入/导出支持 `profiles`，导入仍为只增合并（同 id 或同名+同内容去重），
    指令与形象在同一事务内落盘；空形象拒绝保存；请求体上限推导纳入形象容量。
  - 设置页新增形象卡片列表（勾选开关、展开/收起、编辑、删除确认）、独立编辑器与已启用形象合计字符
    提示；旧宿主不发布形象字段时客户端自动按无形象处理，两侧均向前/向后兼容。

### 测试

- `smoke-test.mjs` 新增形象清洗与注入语义断言（0 个时与旧块逐字节一致、1/多个抬头与顺序、停用/空内容
  不注入、仅有形象时仍注入、总开关同时关闭两段、形象不受预算裁剪、确定性）。
- `contract-test.mjs` 新增独立形象验证块：经真实路由断言保存/更新/删除（rev 恰好 +1、no-op 不写盘）、
  空形象拒绝、stale rev 冲突、快照与 preview 字段、勾选/取消勾选的注入变化、50 个上限、混合导入一次
  事务与去重、仅含形象的导入文件有效。
- `verify.mjs` 新增形象双语文案键断言，以及预算用量条在形象宿主上只取 `entryChars` 的接缝断言。
- `docs/demo.html` 演示数据加入 3 个形象（含停用示例），演示宿主支持 `save-profile`/`delete-profile`
  并实时计算形象注入段。

## [1.0.18] — 2026-10-13

### 新增

- **标签分组（F2）**：每条指令可维护若干标签（编辑器内回车/逗号/分号提交的 chips，最多 8 个、
  单个不超过 24 字符；去空白、折叠连续空白、去重）。标签只服务于设置页，**不会进入注入文本**，
  `buildBlock`/`planInjection` 的输出与决策不受其影响。条目新增可选 `tags: string[]`（格式仍为 v1，
  旧记忆无该字段即按无标签加载）。
- **多维筛选与排序（F2）**：列表可按标签（chips）、生效方式（始终/按需）、启用状态组合筛选，
  并在按优先级 / 按更新时间 / 按标题之间切换排序；关键词搜索与这些筛选叠加且覆盖标签文本。
  排序仅影响列表展示，宿主侧注入顺序不变。筛选无结果时给出独立空态文案。
- **批量操作（F3）**：设置页新增多选模式，可一次性启用、停用、设置优先级、加标签或删除；
  全选只作用于当前筛选/搜索后的可见条目，批量删除需确认。Host 新增 `batch` 路由
  （`set-enabled` / `set-priority` / `add-tags` / `remove-tags` / `delete` 五个 op）：
  整批在**单次事务**内完成（一次落盘、rev 只 +1、一次 SSE 推送），先纯计算变更计划，
  全部条目已是目标状态或只涉及不存在 id 时不写盘，部分命中会在消息中注明未找到的条数；
  复用未来版本拒绝、rev 冲突、写盘失败回滚等既有保护。批量元数据调整不重盖 `updatedAt`。
- 请求体上限推导纳入标签字段，继续保证「本插件导出的文件必能导回」。

### 测试

- `smoke-test.mjs` 新增标签规范化与「标签不进注入文本/计划」断言。
- `contract-test.mjs` 新增独立 `batch` 验证块：经真实路由断言五个 op、单次事务（rev 恰好 +1）、
  no-op 不写盘、部分命中计数、非法 op/value/空 ids 拒绝、stale rev 冲突、标签不进 preview。
- `verify.mjs` 新增客户端 `__parseTagInput` 断言（分隔符、空白折叠、去重、上限、非字符串输入）
  与 F2/F3 双语文案键存在性；`draftIsDirty` 对 `tags` 缺省/`[]` 归一比较，旧条目不被误判为已修改。
- `docs/demo.html` 演示数据加入标签，演示宿主支持 `batch` 路由与标签编辑/筛选/排序/批量操作。

## [1.0.17] — 2026-10-12

### 新增

- **注入预算可视化（F1）**：设置页在「注入字数上限」下方显示用量条与「实际注入 x / y 字符
  （约 z token，估算）」（token 按 0.6 系数估算，与既有说明同一口径，仅作参考）；被上限略过的
  **生效中**条目在列表中逐条标注橙色「本轮不注入」（悬停说明原因），极端情况下首条被迫截断时
  标注红色「已截断」，用量条同时变为警示色并给出条数提示。调高上限或调整优先级保存后标记即时变化。
- Host 新增导出纯函数 `planInjection(data)`：在**不改变注入文本一个字节**的前提下，返回注入文本、
  生效上限（clamp 后的 budget）、候选条目数，以及每条 `included`（`{id, chars, truncated}`）
  / `omitted`（`{id, chars}`）的取舍明细与考虑顺序（先「始终」后「按需」、同档优先级/更新时间降序）；
  `buildBlock()` 改为它的薄封装。
- 快照 `injection` 新增 `budget` / `activeCount` / `included` / `omitted` 字段（SSE 帧随之自动携带）。
  存储格式仍为 v1、**无新增落盘字段**；旧客户端收到新字段自然忽略，新客户端对没有这些字段的旧宿主
  快照回退到 `data.budgetChars`、不显示条目标记，两侧均不报错。

### 测试

- `smoke-test.mjs` 新增 20+ 条 `planInjection` 断言：空/总开关关闭/非法输入、budget 越界夹取、
  与 `buildBlock()` 逐字节一致、停用与空条目不参与、「始终」先于「按需」、紧预算下 included/omitted
  恰好分区全部候选、单条超长首条截断标记、计划本身确定性。
- `contract-test.mjs` 新增独立验证块：经真实路由在 800 字符上限下断言快照预算、`chars === preview.length`
  且不超上限、取舍明细恰好覆盖全部生效条目且不含停用条目、预览脚注数量与 omitted 一致、提高上限后
  全部纳入；并把真实/旧版/垃圾三类快照喂给客户端 reducer 验证接缝。
- `verify.mjs` 新增客户端 `__budgetMeter` reducer 断言（计划字段优先、旧快照回退、非法项忽略、
  垃圾输入零值不抛错、percent 封顶 100、0.6 token 估算）及 6 个新 i18n 键的双语存在性；
  键集与占位符一致性仍由既有用例锁定。
- `docs/demo.html` 的演示宿主改为实时计算注入计划（与 `planInjection` 同一算法），演示数据
  默认 800 字符上限以直接展示用量条与「本轮不注入」标记；旧的手工静态预览文本移除。

## [1.0.16] — 2026-10-05

一次定向缺陷修复 + 宿主范围扩展。每项修复都有对应回归断言（`npm test` 五套件全绿：
lint、host-range、smoke、contract、verify）。

### 安全

- **修复 IPv6 回环被错误 403 的缺陷**：经 `http://[::1]:端口` 打开设置页时，保存 /
  删除 / 导入 / SSE 实时刷新此前全部不可用。两个成因：① `hostnameOf('::1')`
  把裸 IPv6 字面量按最后一个冒号截断成 `:`，永远匹配不上回环名单（名单里的
  `::1` 是死条目）；② WHATWG URL 解析器给出的 `Origin` 主机名**保留方括号**
  （`[::1]`），而 `Host` 解析去掉方括号（`::1`），同源比较永不相等。现新增
  IP 规范化比较（8 段零填充展开），同时覆盖 IPv4-mapped 地址的两种拼写
  （`::ffff:127.0.0.1` 与 URL 规范化后的 `::ffff:7f00:1` 视为同一地址）；
  DNS 重绑定等真正的跨站请求在 IPv6 上同样被拒。默认 `--host 127.0.0.1` 不受
  此问题影响。
- 绑定侧的回环判定同步走规范化比较：宿主绑定到 `::ffff:127.0.0.1` 这类等价
  地址时，Host 防护不再被错误关闭。

### 缺陷修复

- **跨进程写锁补上持有者令牌（TOCTOU）**：锁文件 `memory.json.lock` 现在写入
  本次写入的随机令牌，释放时仅当文件仍属自己才删除。此前一个超时 2 秒、"无锁
  照写"的慢持有者，其 `finally` 可能把新持有者刚接管的锁删掉，静默放跑第三个
  写者。过期死锁（超 10 秒）的接管策略不变。
- **SSE 首帧等待 boot 完成**：在宿主首次磁盘读取尚未结束时打开的设置页，不再
  先收到一帧空存储、再收到真实快照（一次"没有任何指令"的闪烁）。
- **SSE 写出异常的连接现在完整清理**：广播时 `res.write` 抛错（对端已消失）会
  注销并结束该响应，而不是只从广播集合删除、留下半注册的流；其他健康流不受
  影响。
- **编辑注入字数上限时不再被实时推送打断**：输入框聚焦期间，其他窗口/进程的
  SSE 快照不再覆盖正在输入的数字；失焦后恢复与已提交值同步。
- **删除不存在的 id 不再产生空写盘**：不再 bump `rev`、不写文件、不推送回声帧
  （删除一个已被另一窗口删掉的条目时不再制造无意义的写入）。

### 样式

- 修复错误状态红点的 CSS 变量名笔误：`--dsh-alias-state-error-primary` →
  `--dsw-alias-state-error-primary`（此前该点不跟随宿主主题，恒取兜底色）；
  verify 套件新增全文件变量前缀扫描，杜绝同类笔误再发布。

### 兼容性

- **声明范围扩展到 `0.2.1-alpha.1`（2026-10-03 发布）**：新增
  `>=0.2.1-alpha.0 <0.3.0-0` 枚举段。该版本此前在**宿主门禁**（includePrerelease）
  与市场判定下可通过、但在 npm/pnpm 的默认 peer 解析下会报 ERESOLVE；现两种
  模式一致放行。三处声明（peerDependencies / dsh.engines / dsh.compatibility）
  仍由 host-range 测试钉死逐字节一致。对 npm 上全部 30 个已发布版本穷举：
  范围内 15 个、两模式零分歧；契约矩阵对最近 10 个版本 12/12 通过。
  **0.2.1-alpha.1 仅有源码契约层证据，未做真机启动实测。**
- README 兼容性统计按当前 registry 更新（28/13 → 30/15），cordis 已发布版本
  数 6 → 7（新增 `4.0.5-alpha.1`，已核验含 `ctx.inject`/`ctx.effect`）。

## [1.0.15] — 2026-10-03

本轮为一次系统性缺陷清查后的批量修复，每一项都有对应的回归测试（`npm test` 五套件全绿：
lint、host-range、smoke、contract、verify）。

### 安全

- **Sec-Fetch-Site: cross-site 拒绝**：携带该头的请求一律 403，配合既有的
  Origin/Host 校验堵住"同源表单可绕过 content-type 巧合"的窗口。
- **Host 头校验豁免逻辑修正**：此前仅 `0.0.0.0` 绑定豁免；现在**只有绑定回环**
  （`127.0.0.1` / `localhost` / `::1` / 未指定）时才要求 Host 为回环，绑定
  `::`、`0.0.0.0` 或具体 IP（对外发布的部署）不再误拒合法请求。

### 并发与数据完整性

- **跨进程写锁**：写盘前独占创建 `memory.json.lock`，写完即删；持锁超 10 秒视为
  持锁进程已崩溃并接管，等待 2 秒仍拿不到锁**不阻断保存**（last-write-wins），
  原子替换保证任何交错下文件不损坏。
- **修订号（`rev`）乐观锁**：每次成功写盘 `rev` 加一落盘；客户端修改请求携带
  `baseRev`，与服务端不一致（另一窗口/进程刚提交）则拒绝并返回最新快照，防止
  旧窗口把别的窗口刚删的条目"复活"。不带 `baseRev` 的旧客户端保持原行为。
- **未来格式版本拒绝**：`memory.json` 声明 `version` 非 1 时拒绝载入并**暂停一切
  修改**（此时保存会用 v1 覆盖文件、可能损坏数据），提示升级插件或手动改回。
- **手改选项披露**：手改的 `enabled`（非布尔）/ `budgetChars`（越界或非数字）按
  规则修正时，在设置页明确提示**原值 → 修正值**，不再静默改写。
- **`saved` 字段语义修正**：只反映"本次操作是否真的写盘"——`state` / `reload` /
  `export-data` 等读取操作一律 `false`，载入即写回的分支（.bak 恢复、旧位置迁移、
  首次物化）才为 `true`。
- **损坏恢复分支 `onDisk` 修正**：主文件解析失败（SyntaxError）时文件明明在磁盘上，
  快照却报 `onDisk:false`，导致设置页显示"尚未写入磁盘"——已修正。

### 用户体验

- **编辑器取消确认**：草稿有未保存修改时点「取消」先确认；空白草稿或未改动副本
  仍静默取消，不打扰。
- **外部改动自动刷新（SSE）**：设置页经 `EventSource` 订阅事件流，其他窗口保存、
  其他进程或手工改写 `memory.json` 时**自动更新**，无需手动「重新载入」。宿主以
  `fs.watch` 监听存储**目录**（原子替换在 Windows 上会废掉文件级监听）、去抖 250ms
  后经与写盘相同的队列重读，内容确有变化才重载推送；发起修改的窗口按内容比对丢弃
  自己写入的回声帧（否则刚出现的"已保存"提示会被冲掉）。流不可用时降级为手动刷新，
  不弹错误。
- **删除撤销**：删除成功后出现撤销条，10 秒内可一键恢复刚删除的条目，到期自动
  消失；恢复失败（如恰好撞上 rev 冲突）时撤销条保留并重新计时，可基于最新快照重试。
- **界面中英双语（i18n）**：内置 `zh` / `en` 两套字典。优先接入宿主官方
  LocaleService（语言切换即时生效，导航标签随语言重译）；无该服务的环境按浏览器
  语言回退、再回退中文。两套字典键集与占位符由测试钉死一致。
- **宿主请求超时**：请求 15 秒无响应即显式报错并解除按钮锁定——此前挂死的宿主会让
  面板永远停在「保存中…」。
- **导入文件大小预检**：选错文件（几十上百 MB 的日志/数据集）不再整读入内存、卡死
  UI、上传后才被 413 拒绝——按宿主公布的 `maxBodyChars` 推算宽松上限（约 4 倍，
  满配导出 ≈4 MB 必不误伤），读文件前即拒绝并给出具体数字；宿主未公布上限时不拦截。
- **条目更新时间展示**：每条指令显示「更新于 …」（由宿主在每次保存时盖章）；从旧
  导入文件来的无时间戳条目不显示，不会出现 1970 年。

### 文档

- README 新增**反向代理部署指引**（`X-Forwarded-Host` / `Host` 改写与校验豁免的关系）
  与 SSE 自动刷新章节；并发保护章节补充文件锁与 `rev` 机制；组成表补记 `install.mjs`
  与 `lint.mjs`。

### 测试

- 新增 `lint.mjs` **语法门禁**：`node --check` 解析所有随包发布与本仓库运行的 JS
  文件（含 `lib/client.js` 这类生产环境只由 DSH webview 加载、node 从不导入的文件），
  已并入 `npm test` 与发布前自检。
- CI 测试矩阵扩展到 **Node 20 / 22 / 24 × ubuntu / windows**：20 是
  `engines.node >= 20` 声明的下限，24 是当前 LTS。
- `contract-test.mjs` 新增：rev 冲突拒绝、未来版本拒绝、Host 绑定矩阵、
  Sec-Fetch-Site、SSE（连接即推快照、变更推送、外部文件变更推送、回声帧与响应
  快照逐字节一致、关闭后退订）等 60+ 条断言。
- `verify.mjs` 新增 `draftIsDirty` / `sameSnapshot` / `confirmDiscard` /
  `importSizeVerdict` 纯函数断言，`normalizeResult` 的信封边界用例（冲突信封、缺省
  字段、不可用形态），以及 i18n 断言（zh/en 键集一致、占位符对齐、回退与插值行为）
  与撤销 TTL 钉死。
- **修复测试桩的环境泄漏（首个 CI 矩阵运行抓到的真实缺陷）**：`verify.mjs` 伪造了
  `window` 却沿用 Node 自带的 `navigator`（Node ≥ 21 报告**机器**语言），面板语言
  随运行机器漂移——中文开发机上碰巧绿、CI 的 en_US 运行器上必红（Node 20 因尚无
  navigator 全局而侥幸通过）。现在测试桩用 `Object.defineProperty` 钉死伪浏览器的
  navigator（zh-CN），并以带查询串的二次 import 实例化英文浏览器，把两条字典选取
  路径都变成显式断言。

## [1.0.14] — 2026-09-29

### 修复

- **声明的宿主范围此前不是门禁**：范围写在 `dsh.engines.dsh` 与
  `dsh.compatibility.dsh`，但宿主的兼容性检查读的是 `manifest.peerDependencies`，
  且该字段**缺失时直接跳过检查**——范围外的宿主可以无警告地装上。本版补上
  `peerDependencies` 条目使范围真正生效；三处范围副本统一以 `host-range-test.mjs`
  生成的值为唯一事实来源。
- 已用宿主自身的门禁函数实测：`0.2.0-rc.1` 通过、`0.1.2-rc.1` 被拦；删掉 peer
  字段可复现旧的跳过行为；含负向对照。

### 文档

- 兼容性章节修正：已发布宿主 28 个、范围内 13 个（原 27/12）；tier 1 纳入
  `0.2.0-rc.1` 并单独标出一项非直接观测；"未声明的未来 minor 预发布无法被任何
  范围覆盖"是按求值模式而定的；市场字段的结论标注为第三方证据而非官方。

## [1.0.13] — 2026-09-28

### 文档 / 基础设施

- 维护者章节改为真实的发布流程：推送 `v*` tag → CI 经 OIDC Trusted Publishing
  发布（带 provenance）；写明 npm 侧 trusted-publisher 字段与"保存时不校验、
  填错要到首次发布才报 ENEEDAUTH"的坑；记录 1.0.10–1.0.12 为何是本地发布。
- **本版是首个由 CI 发布的版本**（首个带 provenance attestation）。

## [1.0.12] — 2026-09-28

### 文档（无代码变更）

- 兼容性声明按**证据分级**重述，不再笼统："真实启动"5 个版本（插件加载、注入
  真实到达组装后的提示词、HTTP 路由应答、客户端模块送达）；"契约核对"范围内
  全部 12 个已发布版本（逐一核对本插件用到的每个符号）；"真实挂载"cordis
  4.0.2 / 4.0.4。
- 记录两条不改范围的理由：`ctx.inject`（1.0.10 新增的唯一硬依赖）在全部 6 个已
  发布 cordis 版本中都存在；范围拒绝的 15 个版本 API 完整但从未启动过，下限
  不应放宽到没人跑过的版本上。
- 记录运维事实：早期 DSH 用 caret 范围声明兄弟包，今天安装旧版 DSH 会把兄弟包
  解析到当前版本（抽样 10 个中 7 个漂移、3 个精确锁定）。

## [1.0.11] — 2026-09-27

### 修复

- **首次运行不再在启动时写空存储文件**：那是一次"无会话、无轮次、无用户动作"
  的写盘；现在文件由第一个真正需要它的动作（保存、导入、设置页读 `state`）物化，
  此前面板显示既有的"尚未写入磁盘"状态。启动期的两个写盘分支（.bak 恢复、旧位置
  迁移）不变——它们都要求磁盘上已有真实数据。
- **挂载日志不再谎报 `injected=`**：改为 `section=N chars (pending assembly)` 并
  上报可观测的 `onDisk=` 与 `pulls=`（注册的 thunk 被宿主求值的次数，即本节真实
  到达提示词的次数）。渲染内容不变：有无 logger 字节一致。

## [1.0.10] — 2026-09-25

### 修复（端到端验证发现的七个缺陷，逐项先复现后修复并加回归守卫）

- 写盘失败后内存状态（与注入的提示词）领先于 `memory.json`，模型继续遵守一条
  已被告知"未保存"的指令——变更改为经事务化助手提交，失败时回滚内存并重新同步
  提示词。
- `memory.json` 缺失而 `.bak` 完好时，下次启动得到**空存储**、用户记忆静默消失
  ——滚动备份由改名改为**复制**（改名留有主文件不存在的窗口），主文件缺失时从
  `.bak` 恢复并写回。
- 请求体上限写死 1,000,000，而满配存储（200 × 6000 字符）已达 1.2M——导出的
  文件永远导不回来。上限改由条目上限推导。
- 超长导入条目被无提示截断——`truncatedFields()` 报告被截字段并披露。
- no-op 导入谎报 `saved:true`。
- `inject: ['systemPrompt', 'webServer']` 把 web 服务器变成整个插件的前置条件：
  无 web server 的 profile（headless、tui）里 `apply()` 从不运行，设置页与提示词
  注入**双双丢失**。路由改由非阻塞 `ctx.inject(['webServer'], …)` 子 fiber 注册。
- 设置页吞掉宿主 4xx/5xx 的可读错误消息。

### 新增

- **诊断日志**：挂载行（info）+ 逐操作明细（debug），走宿主 logger；纯日志，
  渲染内容有无 logger 字节一致。
- **DNS 重绑定防护**：绑定回环时路由要求回环 Host 并校验 Origin 与 Host 一致
  （content-type 规则依赖"浏览器把请求视为跨源"这一假设，DNS 重绑定摧毁该假设）。

## [1.0.9] — 2026-09-25

### 修复（适配 DSH 0.1.7）

- 兼容范围不认 0.1.7 预发布（与 1.0.8 同类假阴性，晚一个 minor）：npm 的预发布
  门是按集合、按 `[major, minor, patch]` 元组精确匹配的；补 0.1.7 段并把 0.1.6
  段上界收紧到 `<0.1.7-0` 保持两段不相交。
- `dsh.client.inject` 还在声明 0.1.7 已移除的 `@deepseek-ai/dsh-client-runtime`
  （它是死声明：模块图里不存在的名字被静默跳过）。改为真正提供本客户端所消费
  能力的两个包：`dsh-client-ui-renderer`（`slots` 服务）与
  `dsh-client-ui-settings`（`settings.section` 契约）。
- 提示词 section order 900 与保留槽 FILE_REFERENCE（900）平级——平级不抛错、
  退化为代码单元名排序；移到 950（FILE_REFERENCE 900 与 TOOL_BASH 1000 之间）。
- `host-range-test.mjs` 此前是冻结矩阵，回归守卫只点名 0.1.6-alpha.2，真实宿主
  前进了它依然全绿——新增覆盖 0.1.7 线的矩阵与**实时守卫**（读本机实际安装的
  宿主版本直接断言）。

### 基础设施（1.0.8 之后、本版之前合入，未单独发版）

- 发布改为 OIDC Trusted Publishing（无令牌）：npm 已于 2025-12-09 永久吊销全部
  classic token，granular token 最长 90 天——旧令牌早已是死路。含 provenance
  自动生成、npm ≥ 11.5.1 断言、版本与 tag 一致性守卫。

## [1.0.8] — 2026-09-24

### 修复

- **宿主范围对 0.1.6 预发布的假阴性**：声明的 `>=0.1.5-alpha.1` 读起来无上界，
  实则永远匹配不了 `0.1.6-alpha.2`（预发布门要求比较器与版本共享完全相同的
  `[major, minor, patch]` 元组）。此假阴性在实践中不可见，因为市场发现路径传了
  `includePrerelease: true` 绕过了门——市场说兼容，npm/pnpm 解析说不兼容。
  修复：逐预发布元组显式枚举，每段带上界（`<0.1.6-0` 是承重的：没有它上一段的
  `>=` 链会放行 0.1.3-alpha.0/1）。两种求值模式对所有版本一致。

### 新增

- `host-range-test.mjs`（新套件）：从 package.json 读范围而非复制；双模式断言、
  已装宿主的具名回归守卫、模式一致性、覆盖线无缺口；接入 `npm test`。
- `settings.section` order 26 → 1200（官方区块止于 25，列表槽平级不抛错、只静默
  把渲染顺序交给注册时机）。
- CI 增加 host-range job（semver 7.6.0 / 7.8.5 × 双 OS）。

## [1.0.7] — 2026-09-16

### 修复

- npm 页面的 README 截图裂图：截图改随 npm tarball 一起发布（`docs/screenshot.png`）。

## [1.0.6] — 2026-09-15

### 新增

- 滚动备份（`memory.json.bak`）、**导出 / 导入**（合并语义、按 id 与"标题+内容"
  去重、只增不覆盖）、条目**搜索**与**展开/收起**、双语（中英）包元数据、CI。

## [1.0.5] — 2026-09-15

### 修复

- 存储与路由针对崩溃、竞态与静默数据丢失的加固（原子替换写盘、错误路径收口等）。

## [1.0.4] — 2026-09-13

### 文档 / 元数据（无代码变更）

- 市场从不读 `dsh.compatibility.dsh`：其发现索引从 `engines.dsh` /
  `dsh.engines.dsh` / 宿主 peerDependencies 推导宿主要求，1.0.3 在市场上仍显示
  "宿重要求未声明"。本版把同一已验证范围写入 `dsh.engines.dsh`（市场卡片可见、
  安装前检查生效）。范围内宿主不受影响；范围外老版本成为确认不匹配。

## [1.0.3] — 2026-09-13

### 文档 / 元数据

- 按实际验证过的宿主版本声明兼容范围（`dsh.compatibility.dsh`）：连续 5 个宿主
  版本（0.1.3-alpha.2 → 0.1.5-rc.2）逐个**真实启动验证**（插件加载、组装后的
  系统提示词、插件 HTTP 路由、客户端模块送达）。范围写成逐元组分支，因为
  node-semver 只允许比较器共享完全相同 `[major, minor, patch]` 且自身带预发布
  标签时预发布才满足范围。**故意不设上界**：未来宿主正式版不被"超上限"拒绝。

## [1.0.2] — 2026-09-12

### 文档

- README 补充安装说明。

## [1.0.1] — 2026-09-11

### 文档 / 元数据

- 补充 repository / homepage / bugs 元数据，链接 GitHub 仓库。

## 1.0.0 — 2026-09-11

- 首个发布版本（与 npm 上发布的 1.0.0 一致）：DSH 指令记忆插件——长期指令
  存储、系统提示词注入、设置页管理。
