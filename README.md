<p align="center">
  <img src="icon.svg" alt="dsh-zhuque-detect" width="72" height="72">
</p>

<h1 align="center">dsh-zhuque-detect</h1>

<p align="center">
  <strong>在 DeepSeek Harness 里直接调用腾讯云 EdgeOne Makers 的朱雀文本模型</strong><br>
  逐段报告 · 对话内调用 · 本周期 token 累计与校准 · API Key 只存 DSH 凭据
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-green.svg" alt="MIT License"></a>
  <img src="https://img.shields.io/badge/DSH-%5E0.4.0--rc.1-4D6BFE.svg" alt="DSH ^0.4.0-rc.1">
  <!-- npm 发布后可加：<a href="https://www.npmjs.com/package/dsh-zhuque-detect"><img src="https://img.shields.io/npm/v/dsh-zhuque-detect.svg" alt="npm"></a> -->
  <!-- 接入 CI 后可加：<a href="https://github.com/Zhan-Xi/dsh-zhuque-detect/actions"><img src="https://github.com/Zhan-Xi/dsh-zhuque-detect/actions/workflows/ci.yml/badge.svg" alt="CI"></a> -->
</p>

> **第三方插件声明**：本插件是第三方封装，非腾讯云或 DeepSeek 官方插件。每次检测都会把所选文本发送到腾讯云网关 `ai-gateway.edgeone.link`，并消耗你自己的 EdgeOne Makers 额度；检测结果是模型给出的概率判断，不是鉴定结论或法律证据。

> **当前版本支持的 DSH**：本版为 `dsh-zhuque-detect` `0.3.x`（当前 `0.3.0`），支持 DSH `^0.4.0-rc.1`（DSH 0.4.x 线），已在 `0.4.0-rc.2` 上验证；不声明支持 DSH 0.5 及以上。完整版本对应与兼容性说明见 [COMPATIBILITY.md](COMPATIBILITY.md)。

## 主要功能

`dsh-zhuque-detect` 是 DeepSeek Harness（DSH）插件，把腾讯云 EdgeOne Makers 的朱雀文本模型（`@makers/zhuque-text`）带进对话和工作区：

- **作用**：在对话里检测一段文字、一个工作区文件的全部内容，或其中指定的一行；
- **设置页（设置 → 朱雀检测）**：管理自己的 Makers API Key、每月 token 重置日，随时查看本周期累计 token 用量与进度，并可手动校准当前已用 Token。

## 界面预览

![设置 → 朱雀检测](assets/screenshots/settings.png?v=0.3.0)

_设置 → 朱雀检测：本周期累计 token 用量、每月重置日、手动校准与 API Key 设置。_

## 快速开始

### 环境要求

- DSH `^0.4.0-rc.1`（DSH 0.4.x 线，已在 `0.4.0-rc.2` 上验证）
- 带 Web 设置页的 DSH 环境（插件声明 `dsh.client.platform: web`）
- 自己的 EdgeOne Makers API Key（不是腾讯云 SecretId / SecretKey）
- 能访问 `ai-gateway.edgeone.link`

### 安装

在 DSH 的 **插件 → 添加插件** 中输入 `dsh-zhuque-detect@0.3.0`；也可以从 GitHub 仓库安装。当前 `0.3.x` 版本线只声明支持 DSH 0.4.x；其他 DSH 版本线请按 [兼容性表](COMPATIBILITY.md) 安装对应插件版本。

命令行示例（`web` 为 profile 名，按你的环境替换）：

```sh
# 从 npm 安装（npm 暂不可用时，可先使用下面的 GitHub 方式）
dsh plugin --profile web add dsh-zhuque-detect@0.3.0

# 直接从 GitHub 安装
dsh plugin --profile web add github:Zhan-Xi/dsh-zhuque-detect
```

> Desktop 应用请在应用内插件页安装，不要只看命令行装到 `web` profile 的结果。

安装后在插件页启用（如出现启用按钮），刷新或重开设置页即可看到 **设置 → 朱雀检测**。

### 配置 API Key

1. 打开 EdgeOne 控制台 → Makers → Models → API Key，创建 Makers API Key：[创建入口](https://console.cloud.tencent.com/edgeone/makers?tab=models&subTab=apikey)。
2. 打开 DSH 左下角 **设置 → 朱雀检测**，在 **API Key** 中粘贴并保存。Key 只写入 DSH 凭据，页面只显示掩码与来源。
3. 按需调整 **每月重置日**（按 Makers 控制台的套餐周期填写，见下文），并按需在「手动校准本周期已用 Token」里填入控制台当前已用值；保存后立即生效，无需重启 DSH。

Key 输入框留空表示保留现有 Key；粘贴新值表示替换。

### 装完后第一句试试

> 用朱雀检测 `chapters/chapter-01.md`

> 帮我把这段话用朱雀检测一下：“……”

> 用朱雀检测 `drafts/章节.txt` 第 7 行

`path` 必须是当前工作区内的相对路径；`line` 只能与 `path` 一起使用，并从 1 开始计数。

## 使用示例

| 场景          | 你可以这样说                                  | 实际发送给朱雀的内容                       |
| ------------- | --------------------------------------------- | ------------------------------------------ |
| 检测一段文字  | 用朱雀检测一下这段文字：“……”                  | 这段文字                                   |
| 检测整个文件  | 用朱雀检测 `chapters/chapter-01.md`           | 文件全文（去掉 BOM）                       |
| 只检测第 7 行 | 用朱雀检测 `drafts/章节.txt` 第 7 行          | 仅第 7 个物理行                            |
| 合并段落      | 用朱雀检测 `chapters/chapter-01.md`，合并段落 | 全文，`is_merge: true`（逐段明细可能很少） |

`zhuque_detect` 参数：

| 参数       | 说明                                                                                                                                                           |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `text`     | 待检测文字，与 `path` 二选一。                                                                                                                                 |
| `path`     | 当前工作区内的相对路径，与 `text` 二选一；只读。拒绝绝对路径、盘符路径、UNC、`..` 越界和含 NUL 的路径。                                                        |
| `line`     | 可选，仅与 `path` 一起使用：从 1 开始的物理行号。只读取该行并单独发送；兼容 `CRLF` / `CR` / `LF`，文件末尾换行不算额外一行。空行、越界、非正整数行号都会报错。 |
| `is_merge` | 是否合并段落，默认 `false`；设为 `true` 更接近官方默认的合并结果，逐段明细可能很少。                                                                           |

## 检测结果

工具默认 `is_merge=false`，尽量取回逐段结果。下面是**模拟数据**生成的报告示例（实际输出以接口返回与你的 DSH 环境为准）：

```text
朱雀文本检测报告
来源：file:chapters/chapter-01.md ｜ 字符数：1842 ｜ 分段数：12 ｜ 检测时间：2026/12/29 10:30:00（北京时间）

【整体】
- softmax_confidence：0.8137（81.37%，0–1，越高越可能被模型判为风险内容）
- ratio_confidence：0.2475（24.75%，整体疑似风险内容占比）
- 参考分档：较高（经验阈值，非官方）
- 三类占比：人工 71.20% / AI 生成 19.30% / 疑似 AI 9.50%
- 摘要：参考分档：较高（经验阈值，非官方）；共 12 段：疑似 AI 2 段、AI 生成 1 段、人工 9 段；整体三类占比：疑似 AI 9.50%、AI 生成 19.30%、人工 71.20%。

【最需关注的段落（按段内置信度从高到低）】
- #4 疑似 AI · conf 0.8732 · …
- #9 疑似 AI · conf 0.6410 · …
- #2 AI 生成 · conf 0.5903 · …

【逐段明细】（显示 12 / 共 12 段，此处仅节选 3 段）
- #1 人工（Human） · conf 0.9120 · 156 字 · 原文位置 0–156
- #2 AI 生成 · conf 0.5903 · 92 字 · 原文位置 157–248
- #4 疑似 AI · conf 0.8732 · 118 字 · 原文位置 331–448

【本次用量与额度】
- 本次扣减 Makers 免费额度 token：128
- 朱雀模型自身统计 token：96
- 本周期累计（仅本插件成功调用）：已用 1,280 / 500,000 token（0.26%），剩余 498,720
- 额度周期：2026-12-27 ~ 2027-01-26，下次重置 2027-01-27（每月 27 日，北京时间；可在 DSH 设置 → 朱雀检测 修改重置日）

说明：以上是模型给出的概率判断，不是鉴定结论或法律证据；短文本、专业文本和人工润色过的文本都可能误判。
```

返回字段：

- `softmax_confidence`、`ratio_confidence`：整体风险分与整体疑似风险内容占比；
- `labels_ratio`：人工 / AI 生成 / 疑似 AI 三类整体占比；
- `segment_counts`、`segments_total`：全部原始段的三类段数统计；
- `segments`：逐段明细（`order`、`label`、`labelName`、`conf`、最多 120 字的 `text` 摘要、按完整段落码点计数的 `chars`，以及可用时的 `position`）；
- `top_segments`：从全部段落中按 `conf` 降序取前 5 段；
- `makers_total_tokens`、`model_total_tokens`：接口返回时的本次 token 用量（前者是本次实际扣减的 Makers 免费额度 token，核算额度以它为准；后者是接口的 `usage.total_tokens`，官方文档说明为本次调用的字符数）；
- `token_usage`：本插件本地累计的本周期 token 用量，含 `cycle_start` / `cycle_end` / `next_reset`（周期起止与下次重置日，`YYYY-MM-DD`）、`reset_day`（每月重置日）、`quota`（内置模型免费额度，按官方文档为 `500000`）、`used`（本周期累计已用）、`remaining`（剩余估算，最小为 0）；
- `risk_band`：按 `softmax_confidence` 给出的经验参考分档（非官方阈值）：

| 参考分档 | `softmax_confidence`  |
| -------- | --------------------- |
| 高       | `>= 0.85`             |
| 较高     | `>= 0.50` 且 `< 0.85` |
| 中等     | `>= 0.20` 且 `< 0.50` |
| 低       | `< 0.20`              |

> 为控制上下文体积，结构化结果最多保留 200 段，文本报告最多展开 60 段；超过时会明确提示，不会悄悄当成全部段落。检测结果只在本次工具返回中出现，不写入书稿或小说工程账本。

## 设置页

- **本周期累计用量**：按响应里的 `makers_models_usage.total_tokens` 本地累计本周期已用 token，显示已用 / `500,000`、百分比、进度条和周期起止日期；只覆盖通过本插件的成功调用，不是账号级实时余额。
- **手动校准本周期已用 Token**：在「本周期累计用量」卡片里填入 Makers 控制台「模型用量数据总览」显示的已用 Token（例如 `345,208`），点击「保存设置」后本周期累计直接改为该值；之后本插件成功检测会在此基础上继续累加，进入下一周期自动清零。适合首次启用插件时把控制台已有用量录入，或发现本地累计与控制台不一致时校正。
- **API Key**：显示是否已配置、掩码预览和来源（DSH 凭据文件 / 环境变量 / `.env` 文件）；完整 Key 不写入配置文件，也不会回显到页面或对话里。
- **每月重置日**（与手动校准同在「本周期累计用量」卡片内）：`1–31` 的整数，默认 `1`；按北京时间每月该日 `00:00` 切换 token 累计周期，小月没有该日时取当月最后一天。按 Makers 控制台「模型用量数据总览」里的当前套餐周期填写：例如控制台显示 `2026/12/27 ~ 2027/01/27`，重置日填 `27`。
- 页面只在打开时读取状态；页面打开后发生的检测，关闭并重开设置页即可看到最新累计用量。

## 本周期累计 token 与每月重置日

- **不再按次数限制**：插件已移除「每日使用次数上限」与「今日使用情况」等按次数统计的功能。检测不再预占或返还次数，调用成功后只按 token 计入本周期累计；失败请求不会写入累计。
- **额度口径**：腾讯云文档写明，朱雀模型（`@makers/zhuque-text`）的调用计入 Makers 平台内置模型每月 **50 万 token** 的免费额度；模型用量可在 Makers 控制台「概览 → 模型用量数据总览 → 内置模型」查看。官方目前没有公开查询套餐额度或剩余 token 的 API，所以插件无法自动读取你的套餐重置日期，需要你在设置页手动填写「每月重置日」。
- **累计来源**：每次成功检测后，把响应里的 `makers_models_usage.total_tokens` 累加到本周期；该字段被官方文档标明为「本次调用实际扣减的 Makers 免费额度 token 数，核算免费额度请以此字段为准」。
- **只统计本插件**：累计只包含通过本插件、且成功完成的检测；接口报错、超时、取消、参数错误等不计数。同一账号在其他设备、其他客户端或本插件之外产生的用量不会计入，因此这里显示的是**本插件的估算值**，实际额度以 Makers 控制台为准。
- **手动校准**：设置页的「手动校准本周期已用 Token」可以将本周期累计直接设为任意非负整数（保存为 `tokenUsed`，接口校验必须是非负安全整数），用于录入控制台已有用量或修正偏差；校验只接受非负整数。校准后的值同样只属于当前周期，进入下一周期自动清零。
- **周期重置**：按北京时间（`Asia/Shanghai`）在每月重置日的 `00:00` 切换周期；重置日遇到小月自动取当月最后一天（例如 31 日 → 2 月最后一天）。进入新周期时累计 token 清零。
- **修改重置日**：如果原来的累计周期起点落在新周期范围内（例如刚开新周期、把重置日从 1 日改成当月的 27 日），已累计的 token 会保留并归入新周期；否则清零重新累计。
- **状态保存**：状态文件位于 `$DSH_HOME/storages/zhuque-detect/state.json`（未设置 `DSH_HOME` 时为 `~/.dsh/storages/zhuque-detect/state.json`），只保存 `version`、`resetDay` 与 `tokenUsage`（`cycleStart`、`makers`），不包含 Key；旧版状态文件中的 `dailyLimit`、`usage`、`calls` 等字段会被忽略并在下次保存时清除，升级前的历史调用不会回补。删除状态文件会清空本周期累计并回到配置里的默认重置日。

## 配置参考（`cordis.patch.yml`）

| 字段         | 默认值                                                              | 说明                                                                                                       |
| ------------ | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `apiKeyEnv`  | `MAKERS_MODELS_KEY`                                                 | 凭据引用名。设置页读写这个引用；通常不需要改。非法值回退到默认值。                                         |
| `resetDay`   | `1`                                                                 | 首次创建状态文件（或状态文件中的重置日无效）时使用的默认每月 token 重置日（`1–31`）；之后以设置页保存的值为准。 |
| `endpoint`   | `https://ai-gateway.edgeone.link/v1/providers/zhuque-text/classify` | 需要走自有代理时覆盖；必须为 HTTPS（本机回环地址可用 HTTP）。                                              |
| `timeoutMs`  | `60000`                                                             | 单次调用超时，范围 `1000–300000`。                                                                         |
| `maxChars`   | `60000`                                                             | 单次最多发送的字符数，上限 `500000`；超过会拒绝而不是悄悄截断。                                            |

## 安全、隐私与边界

- **文本外发**：所选文本会发送到腾讯云网关 `ai-gateway.edgeone.link`，并消耗你自己的 Makers 额度；敏感正文请自行判断是否适合外发。
- **Key 只存 DSH 凭据**：保存 Key 需要 DSH 提供凭据服务（没有凭据服务时保存返回 503）。完整 Key 不写入配置文件、状态文件，也不会出现在设置接口响应、错误消息或对话里；接口报错文本会用 Key 做脱敏。
- **只支持文本检测**：图片检测请使用朱雀官网。
- **概率判断不是鉴定结论**：`AI 生成 0%` 也不等于“不会被判为 AI”；请结合 `ratio_confidence`、三类占比与逐段明细一起看。短文本、专业文本和人工润色过的文本都可能误判。
- **只返回结果，不改稿**：检测只读取工作区文件，不修改任何文件，也不写小说工程账本。
- **停用 / 卸载不会自动清理**：插件不会自动删除 DSH 凭据中的 `MAKERS_MODELS_KEY`，也不会删除 `state.json`；如需清理请手动处理。

## 常见问题

**Q：提示未找到朱雀 API Key（凭据名 `MAKERS_MODELS_KEY`）？**
到 DSH **设置 → 朱雀检测** 粘贴并保存 Key；或按你的 DSH 环境在凭据 / 环境变量中提供该引用。不要把 Key 直接发到对话里。

**Q：接口返回 HTTP 401 / 403？**
通常是 Key 无效、已过期、账号不能使用 Makers 内置模型，或填成了腾讯云 SecretId / SecretKey。请重新创建 Makers API Key 并在设置页保存；报错里的 Key 已被脱敏。

**Q：设置页返回 401 或 403？**
401 表示需要已登录的 DSH 会话；403 表示只有宿主所有者可以访问朱雀检测设置。请使用宿主所有者会话打开设置页。

**Q：检测失败了会扣 token 用量吗？**
不会。只有成功完成的检测才把返回的 `makers_models_usage.total_tokens` 计入本周期累计；失败调用不写入状态。

**Q：设置页显示的累计用量没有变化？**
设置页在打开时读取状态；页面打开后发生的检测，关闭并重开设置页即可看到最新累计用量。

**Q：本周期累计用量和 Makers 控制台对不上？**
累计只统计通过本插件成功完成的检测，其他设备或客户端用同一个 Key 产生的用量不会计入，所以可能小于控制台数字。控制台数据本身也有约 3 小时延迟；请以 Makers 控制台为准，并核对设置页的「每月重置日」是否与控制台的套餐周期一致。

**Q：怎么知道每月重置日填几号？**
打开 Makers 控制台首页 → 「模型用量数据总览」→ 内置模型，把鼠标移到「累计用量」旁的 ⓘ 或天数上，弹窗会显示「当前套餐周期」（例如 `2026/12/27 ~ 2027/01/27`）；把周期起点的日期（例子中是 `27`）填进设置页的「每月重置日」并保存即可。

**Q：为什么只看到很少的段落，或者没有逐段明细？**
`is_merge=true` 时接口通常只返回合并结果；改为 `is_merge=false`（默认）可获取更完整的逐段明细。上游未返回分段时，报告也会明确说明。

**Q：文本太大 / 超过上限？**
默认单次最多 60000 字符，超过会直接拒绝而不会截断；请拆分后分批检测，或在插件配置里调大 `maxChars`（最大 500000）。

**Q：指定行号报错？**
`line` 只能与 `path` 一起使用，必须是从 1 开始的整数；空行、越界行号，以及与 `text` 同用，都会报错。`line` 按物理行计数，兼容 `CRLF` / `CR` / `LF` 换行。

**Q：`AI 生成 0%` 是代表不会被判为 AI 吗？**
不是。检测结果是概率判断，`softmax_confidence`、`ratio_confidence`、三类占比和逐段明细需要一起看；本工具不承诺任何“通过率”。

## 兼容性

**本版（插件 `0.3.x`，当前 `0.3.0`）支持的 DSH：`^0.4.0-rc.1`（DSH 0.4.x 线），已在 `0.4.0-rc.2` 上验证。**

| 插件版本线 | 当前版本 | 支持的 DSH    | `engines.dsh`    | 已验证 DSH     | 安装示例                                                        |
| ---------- | -------- | ------------ | ---------------- | -------------- | --------------------------------------------------------------- |
| `0.3.x`    | `0.3.0`  | DSH 0.4.x    | `^0.4.0-rc.1`    | `0.4.0-rc.2`   | `dsh plugin --profile <profile> add dsh-zhuque-detect@0.3.0`     |

- 本版不声明支持 DSH 0.5 及以上；DSH 0.4.x 之外的版本需要安装对应的插件版本线。每个版本的 README 顶部都会写明该版本支持的 DSH 范围，完整版本对应见 [COMPATIBILITY.md](COMPATIBILITY.md)。
- DSH 安装或更新时会检查 `engines.dsh`；不匹配时会拒绝，不会自动回退到旧版本。
- 附带 Web 设置页（`dsh.client.platform: web`），适用于带 Web GUI 的 DSH 环境。
- 纯 JavaScript、ESM，零第三方运行依赖，无构建步骤。
- 仅支持文本检测；不提供图片检测。

## 开发与验证

```powershell
node --check index.js
node --check client.js
node --test test/*.test.mjs
```

测试使用模拟接口响应、临时 `DSH_HOME` 和假的 credentials，不会发送正文、不会改动真实的累计状态文件，也不会消耗 Makers 额度；当前共 22 项测试。

| 文件                  | 作用                                                                                                       |
| --------------------- | ---------------------------------------------------------------------------------------------------------- |
| `index.js`            | Host 端插件入口：配置解析、`zhuque_detect` 工具、朱雀 API 调用、周期 token 累计存储、设置 API、报告归一化与渲染。 |
| `client.js`           | Web 设置页（设置 → 朱雀检测）：注册 locale 与设置分区，处理设置读写与校验。                                |
| `cordis.patch.yml`    | DSH bundle patch：插入插件 `zhuque-detect`，配置默认 `apiKeyEnv` 与 `resetDay`。                             |
| `locale/*.json`       | 插件管理页的中英文标题与描述。                                                                             |
| `COMPATIBILITY.md`    | 面向用户的 DSH 版本对应、支持范围与安装说明。                                                              |
| `test/index.test.mjs` | 单元测试（Node 内置 test runner）。                                                                        |
| `icon.svg`、`LICENSE` | 图标与 MIT 许可证。                                                                                        |

核心调用链：

```text
读取来源 → 检查 maxChars → 读取 API Key → 调用朱雀
  → 成功：累加本周期 token 用量并归一化结果、渲染
  → 失败：抛出错误，不写入状态
```

`zhuque_detect` 的 `execute` 顺序保证了输入错误、缺 Key 和超长文本不会调用朱雀接口；`callZhuque` 抛出的任何错误都会直接抛出且不写入状态，只有成功调用才会累加本周期 token 用量。

## 贡献

欢迎提交 Issue 和 Pull Request。修改后请先运行上面的语法检查与测试；请勿在仓库或测试里写入真实 API Key、`.env`、`.credentials.yaml` 或 `state.json`，也不要在测试中调用真实朱雀接口。

## 许可证与声明

本项目基于 [MIT License](LICENSE) 开源。

本插件是第三方封装，与腾讯云、EdgeOne Makers、朱雀及 DeepSeek 官方均无隶属或背书关系；“腾讯云”“EdgeOne”“Makers”“朱雀”“DeepSeek Harness”等名称和商标归各自权利人所有。检测结果仅作为辅助参考，不构成鉴定结论、法律证据或任何平台检测结果的保证。
