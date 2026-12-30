# AGENTS.md

本文件给在此仓库工作的 AI 代理与开发者提供项目指引。项目是一个可直接在本地加载的 DSH 插件：`dsh-zhuque-detect`（纯 JavaScript、ESM、无第三方运行依赖、无构建步骤），由 Host 端工具与 Web 端设置页两部分组成。

## 常用命令

在仓库根目录执行：

```powershell
node --check index.js
node --check client.js
node --test test/*.test.mjs   # 或 npm test
```

- 修改后先跑语法检查与全部测试；提交结果前确认 `test/*.test.mjs` 全绿（当前 17 项）。
- 测试必须保持离线：用临时 `DSH_HOME`、假的 `fetch` 与假的 credentials，不得真正调用朱雀接口或消耗 Makers 额度。
- 没有 lint、类型检查、打包或编译步骤；`index.js` 直接作为 ESM 运行，`client.js` 由 DSH Web 的 `window.__ModuleLoader__` 加载。

## 目录与职责

| 文件 | 作用 |
| --- | --- |
| `index.js` | Host 端插件入口：配置解析、`zhuque_detect` 工具、朱雀 API 调用、每日额度存储、设置 API 路由、报告归一化与渲染。 |
| `client.js` | Web 设置页（设置 → 朱雀检测）：通过 `window.__ModuleLoader__.load` 注册，React 由 loader 注入；内嵌中英文文案、CSS、设置读写与校验。 |
| `cordis.patch.yml` | DSH bundle patch：插入插件 `zhuque-detect`，配置默认 `apiKeyEnv` 与 `dailyLimit`。 |
| `locale/zh.json`、`locale/en.json` | 插件管理页的元数据标题与描述（不是设置页文案；设置页文案在 `client.js` 内联字典里）。 |
| `test/index.test.mjs` | 全部单元测试（Node 内置 test runner）。测试通过 `node:vm` 加载 `client.js`，不经过浏览器。 |
| `README.md` | 面向用户的使用说明、参数、配置、隐私说明。 |
| `COMPATIBILITY.md` | 面向用户的 DSH 版本对应、支持范围与安装说明；每个版本线的 README「兼容性」节需与本文件当前版本行一致。 |
| `LICENSE` | MIT 许可证（Copyright 2026 Zhan-Xi）。 |
| `package.json` | npm 与 DSH 清单：`type: module`，导出 `.`、`./client`、`./package.json`、`./locale/*.json`、`./icon`；`files` 是白名单。 |
| `icon.svg` | 插件图标。 |

## 架构与数据流

### 1. Host 入口（`index.js`）

`apply(ctx, rawConfig)` 做四件事：

1. `resolveConfig(rawConfig)` 校验并填充配置：
   - `endpoint`：默认 `https://ai-gateway.edgeone.link/v1/providers/zhuque-text/classify`；必须 HTTPS，仅本机回环（`localhost` / `127.0.0.1` / `::1`）允许 HTTP。
   - `apiKeyEnv`：凭据引用名，默认 `MAKERS_MODELS_KEY`；不匹配 `^[A-Za-z_][A-Za-z0-9_]*$` 时回退到默认值。
   - `timeoutMs`：默认 `60000`，夹在 `1000–300000`。
   - `maxChars`：默认 `60000`，最大 `500000`；超过时拒绝而不是截断。
   - `dailyLimit`：仅作为首次创建状态文件时的默认上限，默认 `20`，合法范围 `0–1000`。
2. 注册工具 `zhuque_detect`：
   - 参数：`text` 与 `path` 必须且只能给一个；`line` 只能配合 `path`（从 1 开始的物理行号）；`is_merge` 默认 `false`。
   - 执行顺序：`readSource` → `maxChars` 检查 → `readApiKey` → `usageStore.reserve()` → `callZhuque` → `normalizeResult`/`render`。
   - `callZhuque` 抛出的任何错误（网络失败、超时、取消、HTTP 非 2xx、非 JSON 或响应缺少有效字段）都会经 `usageStore.release()` 返还次数并重新抛出；输入错误、缺 Key、超长文本发生在 `reserve()` 之前，不消耗次数。
3. 通过 `ctx.inject(['webServer'], ...)` 可选挂载设置 API 前缀 `/api/zhuque-detect`。
4. 通过 `ctx.get('credentials')` 可选使用 DSH 凭据服务；不存在时退回环境变量，Key 来源与掩码状态由 `credentialStatus` 提供。

`readSource` 的约束：

- `path` 必须是当前会话工作区内的相对路径；拒绝绝对路径、盘符路径、UNC、`..` 越界和含 NUL 的路径；再经 `workingDirectory.ensure` + `fs.resolve` 解析读取。
- 读取后去掉 BOM；`line` 按 `\r\n`、`\r`、`\n` 统一切行，文件末尾的换行不算额外一行；空行、越界、非正整数行号都会报错。
- 全文模式不裁剪文件内容，超过 `maxChars` 交给上层拒绝。

`callZhuque` 与结果：

- `POST` JSON `{ text, is_merge }`，`Authorization: Bearer <key>`；合并调用方 `exec.signal` 与超时信号。
- 响应须是 JSON 对象；`status` 若存在必须为 `success`；`softmax_confidence` 须为有限数字。
- 所有接口错误文本都要经 `redact(..., apiKey)`，不能把 Key 泄漏到错误消息里。
- `normalizeResult`：`labels_ratio` 的 `'0'/'1'/'2'` 映射为 `human` / `ai` / `suspected_ai`；`segment_labels` 转为 `segments`（文本摘要最多 120 字，`chars` 按完整段落码点计数，`position` 仅在为两个整数时保留）；`segments` 最多保留 200 段，但 `segments_total` 与 `segment_counts` 统计全部原始段；`top_segments` 从全部段中按 `conf` 降序取前 5；`risk_band` 阈值（经验值、非官方）：`>=0.85 高`、`>=0.50 较高`、`>=0.20 中等`、其余 `低`。
- `output.schema` 是严格的（`additionalProperties: false`）。给结果新增字段时，同步更新 schema、`normalizeResult`、`renderResult`、README 与测试。
- `renderResult` 是文本报告：逐段明细最多展开 60 段（`RENDER_SEGMENT_LIMIT`），并明确说明被省略的段数和结构化结果上限。

### 2. 每日额度与状态文件

- 状态目录：`$DSH_HOME/storages/zhuque-detect/state.json`（未设 `DSH_HOME` 时为 `~/.dsh/...`）。内容为 `{ version: 1, dailyLimit, usage: { date, count } }`，不含 API Key。
- 日期按 `Asia/Shanghai` 自然日计算（`todayInShanghai`）；跨日读取时 `count` 归零。
- 所有读写通过模块内 promise 队列串行化；写入使用临时文件 + `rename` 原子替换。
- `reserve()` 在调用朱雀前先占用一次；失败调用靠 `release(date)` 返还（只有 `usage.date === date` 时才减，避免跨日误扣）。
- `dailyLimit === 0` 表示不限制，`remaining` 为 `-1`；其余情况 `remaining = max(0, limit - count)`。
- 状态文件缺失时用 `resolveConfig` 的 `defaultDailyLimit`；文件存在但不是合法 JSON 时报错而非静默重置。
- 超限错误带 `code = 'ZHUQUE_DAILY_LIMIT_REACHED'`，消息提示去 DSH 设置 → 朱雀检测调整。

### 3. 设置 API 与凭据

- 处理器只接受路径 `/api/zhuque-detect/settings`（忽略末尾斜杠）；仅 `peer.principal.kind === 'owner'` 可访问：`peer` 为空返回 401，非 owner 返回 403（不读写凭据与状态文件），其他方法返回 405，`Cache-Control: no-store`。
- `GET` 返回 `{ ok, dailyLimit, usage, apiKey: { ref, configured, writable, source?, masked? } }`，绝不返回完整 Key。
- `POST` 请求体上限 32KB，只接受 `dailyLimit`（0–1000 的整数）和/或非空 `apiKey`；全部通过校验后才写入，否则什么都不写并返回 400。`apiKey` 留空/纯空白视为保留原 Key；若两项都没有可保存内容返回 400。
- Key 规则（服务端与客户端各校验一次）：去掉首尾空白后非空、只含可见 ASCII（`\x21-\x7E`）、不能像 `NAME=` 赋值或带首尾引号。保存走 `credentials.set(ref, value)`；没有凭据服务时抛 503。
- 读取时优先 `credentials.resolve(ref)`，缺失再读 `process.env[ref]`；含非法字符的 Key 在发请求前就报错。
- 如果调整 Key 规则或额度规则，必须同时改 `index.js` 与 `client.js` 的内联文案/校验，并补测试。

### 4. Web 设置页（`client.js`）

- 加载方式不是 ESM，而是 `window.__ModuleLoader__.load({ id: 'dsh-zhuque-detect', factory(require) { ... } })`；`factory` 只 `require('react')`，返回 `{ inject: ['slots', 'locale'], apply }`。
- 在 `apply` 内注册 locale 命名空间 `zhuque.detect`，以及两个 slot：`settings.section` 与 `settings.section.icon`，`id` 都是 `zhuque-detect`，`order: 85`。
- 内联字典 `zh` 与 `en` 的键集合必须完全一致（测试会断言）；新增文案要两边都加。界面全部通过 `t(key)` / `format(t, key, values)` 取文案。
- 页面逻辑：加载时 `GET /api/zhuque-detect/settings`（`credentials: 'same-origin'`）；提交时 `POST` JSON；成功后用返回数据刷新，清空 Key 输入与显示状态。额度进度条在不限次时隐藏；用量 ≥80% 变 warn 色、≥100% 变 error 色。
- 样式类以 `zq-` 为前缀，颜色/背景使用 DSH 主题变量 `--dsw-alias-*`，不要硬编码主题色。移动端在 `480px` 以下放大触控目标。
- 测试用 `node:vm` + 假 React 执行 `client.js`，因此文件顶层不能依赖只在浏览器存在、而测试上下文没有的全局对象。

## DSH 升级兼容检查点

升级 DSH 或适配新的 DSH 版本线时，逐项核对下面这些公共接口；完整支持说明由 `COMPATIBILITY.md` 面向用户维护，发布规则见本地 `PUBLISHING.md` 10.5。

- Host：`ctx.tools.register`（含严格 `output.schema` 与 `render`）、`ctx.fs.resolve` / `stat` / `readText`、`ctx.workingDirectory.ensure`、`ctx.credentials.resolve` / `describe` / `set`、`ctx.webServer.register({ kind: 'prefix' })`、`peer.principal.kind === 'owner'`、可选的 `ctx.logger.warn`。
- Client：`dsh.client.platform: web`、`settings.section` / `settings.section.icon` 两个插槽、`ctx.slots.inject` / `register`、`ctx.locale.register(NS, { zh, en })` / `bind`、主题变量 `--dsw-alias-*`。
- 版本准入：`engines.dsh` 存在时 DSH 只检查它；DSH 按 `includePrerelease` 规则匹配范围。新 DSH 版本线先实测，再决定发布新插件版本线（如 `0.3.x`）或扩展联合范围。
- 每次调整 `engines.dsh` 或适配新 DSH 后，更新 `README.md`、`COMPATIBILITY.md`，并重新跑语法检查与全部测试。

## 通用约定与坑

- 代码风格：2 空格缩进、单引号、分号；Host 端用 ESM `import/export`，客户端文件用 `window.__ModuleLoader__.load` 包装。不要引入构建工具或第三方依赖（如确需，先更新 `package.json` 的 `files`/`exports` 并验证测试）。
- 面向用户的文档、错误消息和界面以中文为主（设置页另有英文版本）；新增错误消息时要具体说明如何修复（例如提示去设置页改上限）。
- 外部副作用必须隔离在测试之外：`test/index.test.mjs` 通过 `withHome()` 临时 `DSH_HOME`、`withKey()`/`fakeCredentials()` 和替换 `globalThis.fetch` 实现；新增测试沿用 `withHome`，结束后会清理临时目录。
- 当前实际包名是 `dsh-zhuque-detect`，许可证为 MIT，`package.json` 已声明 `repository`、`homepage`、`bugs`、`engines.dsh` 等元数据且不含 `private`。不要擅自发布 npm 或改包名，除非用户明确要求。
- 选择「用朱雀检测」的用户会消耗真实 Makers 额度并把所选文本发到腾讯云网关；任何测试或代理操作都不要在未获用户要求时触发真实检测。
- 不要在仓库里写入真实 API Key、`.env`、`.credentials.yaml` 或 `state.json`；`files` 白名单、`.gitignore` 与 README 都要求排除这些文件。
- `PUBLISHING.md` 仅是本地发布笔记，已被 `.gitignore` 忽略，不要提交进仓库。
- 修改工具参数、输出字段、配置项或设置页行为后，同步更新 `README.md`（及必要的 `locale/*.json` 描述），否则文档会与实现不一致。
- 修改 `engines.dsh`、适配新 DSH 版本线或调整版本号时，同步更新 `package.json`、`README.md` 顶部与「兼容性」节、`COMPATIBILITY.md` 的当前版本行和支持范围；每条 DSH 版本线的 README 只声明该版本实际支持的 DSH 范围。
