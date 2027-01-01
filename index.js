import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const name = 'dsh-zhuque-detect';
export const inject = ['tools', 'fs', 'workingDirectory'];

const DEFAULT_ENDPOINT = 'https://ai-gateway.edgeone.link/v1/providers/zhuque-text/classify';
const DEFAULT_API_KEY_ENV = 'MAKERS_MODELS_KEY';
const DEFAULT_RESET_DAY = 1;
const MIN_RESET_DAY = 1;
const MAX_RESET_DAY = 31;
export const BUILTIN_MODEL_TOKEN_QUOTA = 500000;
const STATE_VERSION = 3;
const TIME_ZONE = 'Asia/Shanghai';
const MAX_SEGMENTS = 200;
const EXCERPT_CHARS = 120;
const RENDER_SEGMENT_LIMIT = 60;
const TOP_SEGMENTS = 5;
const ROUTE_PREFIX = '/api/zhuque-detect';

const LABEL_NAMES = Object.freeze({
  0: '人工（Human）',
  1: 'AI 生成',
  2: '疑似 AI',
});

function getService(ctx, serviceName) {
  try {
    return typeof ctx.get === 'function' ? ctx.get(serviceName) : undefined;
  } catch {
    return undefined;
  }
}

function validResetDay(value) {
  return Number.isInteger(value) && value >= MIN_RESET_DAY && value <= MAX_RESET_DAY;
}

function resolveConfig(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const endpoint = typeof input.endpoint === 'string' && input.endpoint.trim()
    ? input.endpoint.trim()
    : DEFAULT_ENDPOINT;
  let parsed;
  try {
    parsed = new URL(endpoint);
  } catch {
    throw new Error(`zhuque-detect 的 endpoint 不是合法 URL：${endpoint}`);
  }
  const loopback = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(parsed.hostname);
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && loopback)) {
    throw new Error('zhuque-detect 的 endpoint 必须使用 HTTPS（本机回环地址可用 HTTP）');
  }
  const apiKeyEnv = typeof input.apiKeyEnv === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(input.apiKeyEnv)
    ? input.apiKeyEnv
    : DEFAULT_API_KEY_ENV;
  const timeoutMs = Number.isFinite(input.timeoutMs) && input.timeoutMs >= 1000
    ? Math.min(Math.floor(input.timeoutMs), 300000)
    : 60000;
  const maxChars = Number.isFinite(input.maxChars) && input.maxChars >= 1
    ? Math.min(Math.floor(input.maxChars), 500000)
    : 60000;
  const defaultResetDay = validResetDay(input.resetDay)
    ? input.resetDay
    : DEFAULT_RESET_DAY;
  return { endpoint: parsed.toString(), apiKeyEnv, timeoutMs, maxChars, defaultResetDay };
}

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function formatPercent(value) {
  return `${(value * 100).toFixed(2)}%`;
}

function redact(text, secret) {
  const value = String(text ?? '');
  return secret ? value.split(secret).join('[redacted]') : value;
}

function errorDetail(data, raw) {
  if (data && typeof data === 'object') {
    const candidates = [
      data.message,
      data.msg,
      data.detail,
      typeof data.error === 'string' ? data.error : data.error?.message,
    ];
    const hit = candidates.find(item => typeof item === 'string' && item.trim());
    if (hit) return hit.trim();
  }
  return String(raw ?? '').replace(/\s+/g, ' ').trim() || '（无错误详情）';
}

function validateApiKeyValue(raw) {
  const value = String(raw ?? '').trim();
  if (value === '') throw new Error('API Key 不能为空。');
  if (!/^[\x21-\x7E]+$/.test(value)) {
    throw new Error('API Key 只能包含可见 ASCII 字符，不能含空格、换行或非 ASCII 字符，请检查是否复制完整。');
  }
  if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(value) || /^(['"]).*\1$/.test(value)) {
    throw new Error('API Key 看起来带了变量名或引号；请只粘贴 Key 本身。');
  }
  return value;
}

async function readApiKey(ctx, ref) {
  let raw;
  const credentials = getService(ctx, 'credentials');
  if (credentials && typeof credentials.resolve === 'function') {
    const hit = await credentials.resolve(ref);
    if (hit && typeof hit.value === 'string') raw = hit.value;
  }
  if (!raw) raw = process.env[ref];
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new Error(
      `未找到朱雀 API Key（凭据名 ${ref}）。请到 DSH 设置 → 朱雀检测 填入并保存 Key，`
      + '或到 EdgeOne 控制台 → Makers → Models → API Key 创建后写入 DSH 凭据。不要把 Key 发到对话里。',
    );
  }
  const value = raw.trim();
  if (!/^[\x21-\x7E]+$/.test(value)) {
    throw new Error(`凭据 ${ref} 含有 HTTP 请求头不允许的字符（空格、换行或非 ASCII），请在设置页重新保存 Key。`);
  }
  return value;
}

async function credentialStatus(ctx, ref) {
  const credentials = getService(ctx, 'credentials');
  if (credentials && typeof credentials.describe === 'function') {
    const info = await credentials.describe(ref);
    const view = {
      ref,
      configured: info?.configured === true,
      writable: info?.writable === true,
    };
    if (typeof info?.source === 'string' && info.source) view.source = info.source;
    if (typeof info?.masked === 'string' && info.masked) view.masked = info.masked;
    return view;
  }
  const fromEnv = typeof process.env[ref] === 'string' && process.env[ref].trim() !== '';
  return { ref, configured: fromEnv, writable: false, ...(fromEnv ? { source: 'env' } : {}) };
}

async function storeApiKey(ctx, ref, value) {
  const credentials = getService(ctx, 'credentials');
  if (!credentials || typeof credentials.set !== 'function') {
    const error = new Error('当前 DSH 没有可用的凭据服务，无法保存 API Key。');
    error.statusCode = 503;
    throw error;
  }
  await credentials.set(ref, value);
}

function shanghaiDateParts(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const pick = type => parts.find(part => part.type === type)?.value ?? '';
  return { year: Number(pick('year')), month: Number(pick('month')), day: Number(pick('day')) };
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

function dateKey(year, month, day) {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function effectiveResetDay(year, month, resetDay) {
  return Math.min(resetDay, daysInMonth(year, month));
}

function addMonth(year, month, delta) {
  const index = year * 12 + (month - 1) + delta;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

function addDays(dayKey, delta) {
  const [year, month, day] = dayKey.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + delta));
  return dateKey(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

// 计算某一时刻所属的 token 用量周期：从「每月重置日 00:00（北京时间）」开始，
// 到下个月重置日前一天结束。小月没有该日时自动取当月最后一天（如 31 日 → 2 月末）。
export function cycleAt(now, resetDay) {
  const dayValue = validResetDay(resetDay) ? resetDay : DEFAULT_RESET_DAY;
  const { year, month, day } = shanghaiDateParts(now);
  let startYear = year;
  let startMonth = month;
  if (day < effectiveResetDay(year, month, dayValue)) {
    const previous = addMonth(year, month, -1);
    startYear = previous.year;
    startMonth = previous.month;
  }
  const startDay = effectiveResetDay(startYear, startMonth, dayValue);
  const start = dateKey(startYear, startMonth, startDay);
  const next = addMonth(startYear, startMonth, 1);
  const nextReset = dateKey(next.year, next.month, effectiveResetDay(next.year, next.month, dayValue));
  return { start, end: addDays(nextReset, -1), nextReset };
}

function defaultState(now, config) {
  const resetDay = config.defaultResetDay;
  const cycle = cycleAt(now, resetDay);
  return {
    version: STATE_VERSION,
    resetDay,
    tokenUsage: { cycleStart: cycle.start, makers: 0 },
  };
}

function tokenView(state, now) {
  const cycle = cycleAt(now, state.resetDay);
  const quota = BUILTIN_MODEL_TOKEN_QUOTA;
  return {
    cycleStart: cycle.start,
    cycleEnd: cycle.end,
    nextReset: cycle.nextReset,
    resetDay: state.resetDay,
    quota,
    used: state.tokenUsage.makers,
    remaining: Math.max(0, quota - state.tokenUsage.makers),
  };
}

function emptyTokenView(now, resetDay) {
  const cycle = cycleAt(now, resetDay);
  const quota = BUILTIN_MODEL_TOKEN_QUOTA;
  return {
    cycleStart: cycle.start,
    cycleEnd: cycle.end,
    nextReset: cycle.nextReset,
    resetDay,
    quota,
    used: 0,
    remaining: quota,
  };
}

function toolTokenUsage(view) {
  return {
    cycle_start: view.cycleStart,
    cycle_end: view.cycleEnd,
    next_reset: view.nextReset,
    reset_day: view.resetDay,
    quota: view.quota,
    used: view.used,
    remaining: view.remaining,
  };
}

function statusFromState(state, now) {
  return {
    resetDay: state.resetDay,
    tokenUsage: tokenView(state, now),
  };
}

function createUsageStore(config) {
  const dshHome = process.env.DSH_HOME?.trim() || path.join(os.homedir(), '.dsh');
  const stateFile = path.resolve(dshHome, 'storages', 'zhuque-detect', 'state.json');
  let queue = Promise.resolve();

  function withLock(task) {
    const run = queue.then(task, task);
    queue = run.then(() => undefined, () => undefined);
    return run;
  }

  async function loadState(now = new Date()) {
    let rawText;
    try {
      rawText = await fs.readFile(stateFile, 'utf8');
    } catch (error) {
      if (error?.code === 'ENOENT') return defaultState(now, config);
      const wrapped = new Error(`读取朱雀检测状态文件失败：${error.message}`);
      wrapped.statusCode = 500;
      throw wrapped;
    }
    let raw;
    try {
      raw = JSON.parse(rawText);
    } catch {
      const error = new Error(`朱雀检测状态文件不是合法 JSON：${stateFile}`);
      error.statusCode = 500;
      throw error;
    }
    const resetDay = validResetDay(raw?.resetDay) ? raw.resetDay : config.defaultResetDay;
    const cycle = cycleAt(now, resetDay);
    const previousTokens = raw?.tokenUsage && typeof raw.tokenUsage === 'object' ? raw.tokenUsage : {};
    const sameCycle = previousTokens.cycleStart === cycle.start;
    const previousMakers = Number.isInteger(previousTokens.makers) && previousTokens.makers >= 0 ? previousTokens.makers : 0;
    return {
      version: STATE_VERSION,
      resetDay,
      tokenUsage: {
        cycleStart: cycle.start,
        makers: sameCycle ? previousMakers : 0,
      },
    };
  }

  async function saveState(state) {
    try {
      await fs.mkdir(path.dirname(stateFile), { recursive: true });
      const temporary = `${stateFile}.${process.pid}.${Date.now()}.tmp`;
      await fs.writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
      try {
        await fs.rename(temporary, stateFile);
      } catch (error) {
        await fs.rm(temporary, { force: true }).catch(() => {});
        throw error;
      }
    } catch (error) {
      const wrapped = new Error(`保存朱雀检测状态文件失败：${error.message}`);
      wrapped.statusCode = 500;
      throw wrapped;
    }
  }

  async function getStatus() {
    return withLock(async () => {
      const now = new Date();
      const state = await loadState(now);
      return statusFromState(state, now);
    });
  }

  async function updateSettings(patch = {}) {
    if (patch.resetDay !== undefined && !validResetDay(patch.resetDay)) {
      const error = new Error(`每月重置日必须是 ${MIN_RESET_DAY} 到 ${MAX_RESET_DAY} 之间的整数。`);
      error.statusCode = 400;
      throw error;
    }
    if (patch.tokenUsed !== undefined && !(Number.isSafeInteger(patch.tokenUsed) && patch.tokenUsed >= 0)) {
      const error = new Error('本周期已用 Token 必须是非负整数。');
      error.statusCode = 400;
      throw error;
    }
    return withLock(async () => {
      const now = new Date();
      const state = await loadState(now);
      if (patch.resetDay !== undefined) {
        const previousCycleStart = state.tokenUsage.cycleStart;
        state.resetDay = patch.resetDay;
        const nextCycle = cycleAt(now, state.resetDay);
        // 修改重置日时：原累计区间若完整落在新周期内则保留，否则视为进入新周期清零。
        if (typeof previousCycleStart === 'string'
          && previousCycleStart >= nextCycle.start
          && previousCycleStart <= nextCycle.end) {
          state.tokenUsage.cycleStart = nextCycle.start;
        } else {
          state.tokenUsage = { cycleStart: nextCycle.start, makers: 0 };
        }
      }
      if (patch.tokenUsed !== undefined) {
        state.tokenUsage.makers = patch.tokenUsed;
      }
      await saveState(state);
      return statusFromState(state, now);
    });
  }

  async function recordUsage(makersTotalTokens) {
    return withLock(async () => {
      const now = new Date();
      const state = await loadState(now);
      if (Number.isFinite(makersTotalTokens) && makersTotalTokens > 0) {
        state.tokenUsage.makers += makersTotalTokens;
      }
      await saveState(state);
      return tokenView(state, now);
    });
  }

  return { stateFile, getStatus, updateSettings, recordUsage };
}

function excerpt(value, limit = EXCERPT_CHARS) {
  const normalized = String(value ?? '').replace(/\s+/g, ' ').trim();
  const chars = Array.from(normalized);
  if (chars.length <= limit) return normalized;
  return `${chars.slice(0, limit).join('')}…`;
}

function riskBand(score) {
  if (score >= 0.85) return '高';
  if (score >= 0.50) return '较高';
  if (score >= 0.20) return '中等';
  return '低';
}

function buildSummary({ riskBandValue, labelsRatio, segmentCounts, segmentsTotal }) {
  const parts = [`参考分档：${riskBandValue}（经验阈值，非官方）`];
  if (segmentsTotal > 0) {
    const other = segmentCounts.other > 0 ? `、其他 ${segmentCounts.other} 段` : '';
    parts.push(`共 ${segmentsTotal} 段：疑似 AI ${segmentCounts.suspected_ai} 段、AI 生成 ${segmentCounts.ai} 段、人工 ${segmentCounts.human} 段${other}`);
  } else {
    parts.push('接口未返回分段明细');
  }
  parts.push(`整体三类占比：疑似 AI ${formatPercent(labelsRatio.suspected_ai)}、AI 生成 ${formatPercent(labelsRatio.ai)}、人工 ${formatPercent(labelsRatio.human)}`);
  return `${parts.join('；')}。`;
}

function normalizeResult(data, meta) {
  const labels = data.labels_ratio && typeof data.labels_ratio === 'object' ? data.labels_ratio : {};
  const labelsRatio = {
    human: finiteNumber(labels['0']),
    ai: finiteNumber(labels['1']),
    suspected_ai: finiteNumber(labels['2']),
  };
  const rawSegments = Array.isArray(data.segment_labels) ? data.segment_labels : [];
  const segmentCounts = { human: 0, ai: 0, suspected_ai: 0, other: 0 };
  const allSegments = rawSegments.map((item, index) => {
    const seg = item && typeof item === 'object' ? item : {};
    const label = Number.isInteger(seg.label) ? seg.label : -1;
    if (label === 0) segmentCounts.human += 1;
    else if (label === 1) segmentCounts.ai += 1;
    else if (label === 2) segmentCounts.suspected_ai += 1;
    else segmentCounts.other += 1;
    const rawText = typeof seg.text === 'string' ? seg.text : '';
    const row = {
      order: Number.isInteger(seg.order) ? seg.order : index + 1,
      label,
      labelName: LABEL_NAMES[label] ?? `未知（${label}）`,
      conf: finiteNumber(seg.conf),
      text: excerpt(rawText),
      chars: Array.from(rawText).length,
    };
    if (Array.isArray(seg.position) && seg.position.length === 2 && seg.position.every(Number.isInteger)) {
      row.position = seg.position;
    }
    return row;
  });
  const segments = allSegments.slice(0, MAX_SEGMENTS);
  const topSegments = [...allSegments]
    .sort((left, right) => right.conf - left.conf || left.order - right.order)
    .slice(0, TOP_SEGMENTS)
    .map(seg => ({ order: seg.order, labelName: seg.labelName, conf: seg.conf, text: seg.text }));
  const band = riskBand(data.softmax_confidence);
  const summary = buildSummary({
    riskBandValue: band,
    labelsRatio,
    segmentCounts,
    segmentsTotal: rawSegments.length,
  });
  const tokens = extractUsageTokens(data);
  const result = {
    ok: true,
    source: meta.source,
    chars: meta.chars,
    is_merge: meta.isMerge,
    checked_at: meta.checkedAt,
    risk_band: band,
    summary,
    softmax_confidence: data.softmax_confidence,
    ratio_confidence: finiteNumber(data.ratio_confidence),
    labels_ratio: labelsRatio,
    segment_counts: segmentCounts,
    segments,
    segments_total: rawSegments.length,
    top_segments: topSegments,
    token_usage: toolTokenUsage(meta.tokenUsage),
  };
  if (tokens.makers !== undefined) {
    result.makers_total_tokens = tokens.makers;
  }
  if (tokens.model !== undefined) {
    result.model_total_tokens = tokens.model;
  }
  return result;
}

function extractUsageTokens(data) {
  const makers = data.makers_models_usage?.total_tokens;
  const model = data.usage?.total_tokens;
  return {
    makers: typeof makers === 'number' && Number.isFinite(makers) ? makers : undefined,
    model: typeof model === 'number' && Number.isFinite(model) ? model : undefined,
  };
}

function formatInteger(value) {
  return Number(value).toLocaleString('en-US');
}

function formatShanghaiTime(iso) {
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function renderResult(_args, value) {
  const lines = [
    '朱雀文本检测报告',
    `来源：${value.source} ｜ 字符数：${value.chars} ｜ 分段数：${value.segments_total} ｜ 检测时间：${formatShanghaiTime(value.checked_at)}（北京时间）`,
    '',
    '【整体】',
    `- softmax_confidence：${value.softmax_confidence.toFixed(4)}（${formatPercent(value.softmax_confidence)}，0–1，越高越可能被模型判为风险内容）`,
    `- ratio_confidence：${value.ratio_confidence.toFixed(4)}（${formatPercent(value.ratio_confidence)}，整体疑似风险内容占比）`,
    `- 参考分档：${value.risk_band}（经验阈值，非官方）`,
    `- 三类占比：人工 ${formatPercent(value.labels_ratio.human)} / AI 生成 ${formatPercent(value.labels_ratio.ai)} / 疑似 AI ${formatPercent(value.labels_ratio.suspected_ai)}`,
    `- 摘要：${value.summary}`,
  ];
  if (value.top_segments.length > 0) {
    lines.push('', '【最需关注的段落（按段内置信度从高到低）】');
    for (const seg of value.top_segments) {
      lines.push(`- #${seg.order} ${seg.labelName} · conf ${seg.conf.toFixed(4)} · ${seg.text || '（无文本摘要）'}`);
    }
  }
  if (value.segments.length > 0) {
    const shown = Math.min(value.segments.length, RENDER_SEGMENT_LIMIT);
    lines.push('', `【逐段明细】（显示 ${shown} / 共 ${value.segments_total} 段）`);
    for (const seg of value.segments.slice(0, RENDER_SEGMENT_LIMIT)) {
      const position = Array.isArray(seg.position) ? ` · 原文位置 ${seg.position[0]}–${seg.position[1]}` : '';
      lines.push(`- #${seg.order} ${seg.labelName} · conf ${seg.conf.toFixed(4)} · ${seg.chars} 字${position}`);
      if (seg.text) lines.push(`  “${seg.text}”`);
    }
    if (value.segments_total > RENDER_SEGMENT_LIMIT) {
      lines.push(`- 其余 ${value.segments_total - RENDER_SEGMENT_LIMIT} 段见结构化结果（最多保留 ${MAX_SEGMENTS} 段）。`);
    }
  } else if (value.is_merge) {
    lines.push('', '【逐段明细】未返回（is_merge=true 时通常只给合并结果；传 is_merge=false 可查看逐段明细）。');
  }
  if (value.segments_total > value.segments.length) {
    lines.push(`注：结构化结果仅保留前 ${MAX_SEGMENTS} 段，共 ${value.segments_total} 段。`);
  }
  lines.push('', '【本次用量与额度】');
  if (value.makers_total_tokens !== undefined) {
    lines.push(`- 本次扣减 Makers 免费额度 token：${value.makers_total_tokens}`);
  }
  if (value.model_total_tokens !== undefined) {
    lines.push(`- 朱雀模型自身统计 token：${value.model_total_tokens}`);
  }
  if (value.token_usage) {
    const tokens = value.token_usage;
    const ratio = tokens.quota > 0 ? tokens.used / tokens.quota : 0;
    lines.push(`- 本周期累计（仅本插件成功调用）：已用 ${formatInteger(tokens.used)} / ${formatInteger(tokens.quota)} token（${formatPercent(ratio)}），剩余 ${formatInteger(tokens.remaining)}`);
    lines.push(`- 额度周期：${tokens.cycle_start} ~ ${tokens.cycle_end}，下次重置 ${tokens.next_reset}（每月 ${tokens.reset_day} 日，北京时间；可在 DSH 设置 → 朱雀检测 修改重置日）`);
  }
  lines.push('', '说明：以上是模型给出的概率判断，不是鉴定结论或法律证据；短文本、专业文本和人工润色过的文本都可能误判。');
  return [{ type: 'text', text: lines.join('\n') }];
}

function splitPhysicalLines(text) {
  const normalized = String(text).replace(/\r\n?/g, '\n');
  if (normalized === '') return [];
  const lines = normalized.split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

async function readSource(ctx, exec, args) {
  const hasText = typeof args.text === 'string';
  const hasPath = typeof args.path === 'string';
  if (hasText === hasPath) {
    throw new Error('text 与 path 必须且只能提供一个：传 text 检测一段文字，或传工作区相对路径 path 检测一个文本文件。');
  }
  if (args.line !== undefined && hasText) {
    throw new Error('line 只能与 path 一起使用，不能和 text 同时传入。');
  }
  if (hasText) {
    if (args.text.trim() === '') throw new Error('text 不能为空。');
    return { text: args.text, source: 'text（内联文本）' };
  }
  let lineNumber;
  if (args.line !== undefined) {
    if (!Number.isInteger(args.line) || args.line < 1) {
      throw new Error('line 必须是大于等于 1 的整数（行号从 1 开始计数）。');
    }
    lineNumber = args.line;
  }
  const input = args.path.trim();
  if (!input) throw new Error('path 不能为空。');
  if (input.includes('\0')) throw new Error('path 含有非法字符。');
  let normalized = input.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized) || normalized.startsWith('//')) {
    throw new Error('path 必须是当前工作区内的相对路径，不能是绝对路径或网络路径。');
  }
  normalized = path.posix.normalize(normalized);
  if (normalized === '.' || normalized === '..' || normalized.startsWith('../')) {
    throw new Error('path 不能跳出当前工作区。');
  }
  if (exec.agent === undefined) {
    throw new Error('按 path 检测需要在一个 Agent 会话的工作区内执行。');
  }
  const cwd = await ctx.workingDirectory.ensure(exec.agent, exec.signal);
  const target = await ctx.fs.resolve(normalized, { cwd, signal: exec.signal });
  const info = await ctx.fs.stat(target, exec.signal);
  if (info === undefined) throw new Error(`找不到文件：${normalized}`);
  if (info.type !== 'file') throw new Error(`不是普通文件：${normalized}`);
  const rawText = String(await ctx.fs.readText(target, exec.signal)).replace(/^\uFEFF/, '');
  if (lineNumber === undefined) {
    return { text: rawText, source: `file:${normalized}` };
  }
  const lines = splitPhysicalLines(rawText);
  if (lineNumber > lines.length) {
    throw new Error(`文件 ${normalized} 只有 ${lines.length} 行，找不到第 ${lineNumber} 行。`);
  }
  const selected = lines[lineNumber - 1];
  if (selected.trim() === '') {
    throw new Error(`第 ${lineNumber} 行是空行（或只有空白），没有可检测的文字。`);
  }
  return { text: selected, source: `file:${normalized}#L${lineNumber}` };
}

async function callZhuque(config, apiKey, text, isMerge, signal) {
  const timeout = AbortSignal.timeout(config.timeoutMs);
  const requestSignal = typeof AbortSignal.any === 'function'
    ? AbortSignal.any([signal, timeout].filter(Boolean))
    : timeout;
  let response;
  let raw;
  try {
    response = await fetch(config.endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ text, is_merge: isMerge }),
      signal: requestSignal,
    });
    raw = await response.text();
  } catch (error) {
    if (signal?.aborted) throw new Error('朱雀检测已取消。');
    if (timeout.aborted) throw new Error(`朱雀检测请求超时（${config.timeoutMs}ms）。`);
    const cause = error?.cause?.code || error?.message || String(error);
    throw new Error(`无法连接朱雀检测接口：${redact(cause, apiKey)}`);
  }

  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    data = undefined;
  }
  if (!response.ok) {
    const hint = response.status === 401 || response.status === 403
      ? '（请到 DSH 设置 → 朱雀检测 检查 API Key 是否正确、仍然有效，以及该账号是否可使用 Makers 内置模型）'
      : '';
    const detail = redact(errorDetail(data, raw), apiKey).slice(0, 600);
    throw new Error(`朱雀检测接口返回 HTTP ${response.status}${hint}：${detail}`);
  }
  if (data === undefined) {
    throw new Error(`朱雀检测接口返回的不是 JSON：${redact(raw, apiKey).replace(/\s+/g, ' ').slice(0, 300)}`);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('朱雀检测接口返回了无法识别的 JSON 结构。');
  }
  if (data.status !== undefined && data.status !== 'success') {
    throw new Error(`朱雀检测未成功（status=${String(data.status)}）：${redact(errorDetail(data, ''), apiKey).slice(0, 600)}`);
  }
  if (typeof data.softmax_confidence !== 'number' || !Number.isFinite(data.softmax_confidence)) {
    throw new Error(`朱雀检测响应缺少有效的 softmax_confidence：${redact(errorDetail(data, ''), apiKey).slice(0, 300)}`);
  }
  return data;
}

function sendJson(res, statusCode, payload) {
  if (res.writableEnded) return;
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

function httpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > 32 * 1024) throw httpError(413, '请求体过大。');
    chunks.push(buffer);
  }
  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw httpError(400, '请求体不是合法 JSON。');
  }
}

async function settingsPayload(ctx, config, usageStore) {
  const status = await usageStore.getStatus();
  return {
    ok: true,
    resetDay: status.resetDay,
    tokenUsage: status.tokenUsage,
    apiKey: await credentialStatus(ctx, config.apiKeyEnv),
  };
}

function createSettingsHandler(ctx, config, usageStore) {
  return async function settingsHandler(req, res, peer) {
    try {
      if (!peer) {
        sendJson(res, 401, { ok: false, error: '需要已登录的 DSH 会话。' });
        return;
      }
      if (peer.principal?.kind !== 'owner') {
        sendJson(res, 403, { ok: false, error: '仅宿主所有者可以访问朱雀检测设置。' });
        return;
      }
      let pathname;
      try {
        pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
      } catch {
        sendJson(res, 400, { ok: false, error: '请求地址无效。' });
        return;
      }
      if (pathname.replace(/\/+$/, '') !== `${ROUTE_PREFIX}/settings`) {
        sendJson(res, 404, { ok: false, error: '未找到端点。' });
        return;
      }
      if (req.method === 'GET') {
        sendJson(res, 200, await settingsPayload(ctx, config, usageStore));
        return;
      }
      if (req.method === 'POST') {
        const body = await readJsonBody(req);
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          throw httpError(400, '请求体必须是 JSON 对象。');
        }
        let nextResetDay;
        if (body.resetDay !== undefined) {
          if (!validResetDay(body.resetDay)) {
            throw httpError(400, `每月重置日必须是 ${MIN_RESET_DAY} 到 ${MAX_RESET_DAY} 之间的整数。`);
          }
          nextResetDay = body.resetDay;
        }
        let nextTokenUsed;
        if (body.tokenUsed !== undefined) {
          if (!(Number.isSafeInteger(body.tokenUsed) && body.tokenUsed >= 0)) {
            throw httpError(400, '本周期已用 Token 必须是非负整数。');
          }
          nextTokenUsed = body.tokenUsed;
        }
        let nextKey;
        if (body.apiKey !== undefined) {
          if (typeof body.apiKey !== 'string') throw httpError(400, 'API Key 必须是字符串。');
          if (body.apiKey.trim() !== '') {
            try {
              nextKey = validateApiKeyValue(body.apiKey);
            } catch (error) {
              throw httpError(400, error.message);
            }
          }
        }
        if (nextResetDay === undefined && nextTokenUsed === undefined && nextKey === undefined) {
          throw httpError(400, '没有可保存的更改：请填写新的 API Key、修改每月重置日或本周期已用 Token。');
        }
        let apiKeySaved = false;
        if (nextKey !== undefined) {
          await storeApiKey(ctx, config.apiKeyEnv, nextKey);
          apiKeySaved = true;
        }
        let resetDaySaved = false;
        let tokenUsedSaved = false;
        if (nextResetDay !== undefined) {
          resetDaySaved = true;
        }
        if (nextTokenUsed !== undefined) {
          tokenUsedSaved = true;
        }
        if (nextResetDay !== undefined || nextTokenUsed !== undefined) {
          await usageStore.updateSettings({ resetDay: nextResetDay, tokenUsed: nextTokenUsed });
        }
        sendJson(res, 200, {
          ...(await settingsPayload(ctx, config, usageStore)),
          saved: { apiKey: apiKeySaved, resetDay: resetDaySaved, tokenUsed: tokenUsedSaved },
        });
        return;
      }
      res.setHeader('Allow', 'GET, POST');
      sendJson(res, 405, { ok: false, error: '只支持 GET 和 POST。' });
    } catch (error) {
      const statusCode = Number.isInteger(error?.statusCode) ? error.statusCode : 500;
      sendJson(res, statusCode, { ok: false, error: redact(error?.message || '设置服务发生未知错误。', '') });
    }
  };
}

export function apply(ctx, rawConfig = {}) {
  const config = resolveConfig(rawConfig);
  const usageStore = createUsageStore(config);

  ctx.tools.register({
    name: 'zhuque_detect',
    description: '用腾讯朱雀（EdgeOne Makers @makers/zhuque-text）检测文本的 AI 生成倾向，返回详细报告。'
      + '传 text 检测一段文字，或传 path（当前工作区相对路径，如章节 .txt/.md 文件）检测文件，二者只能给一个；传 path 时可再加 line（从 1 开始的行号）只抽取该行检测。'
      + '默认 is_merge=false，返回整体分 softmax_confidence、ratio_confidence、参考分档、摘要、人工/AI/疑似AI 三类占比、逐段明细（含标签、段内置信度、文本摘要、字数、原文位置）和本周期累计 token 用量；is_merge=true 时通常只保留合并结果。'
      + '本周期累计 token 按本插件成功调用返回的 makers_models_usage.total_tokens 本地累加，按设置页的「每月重置日」在北京时间切换周期，仅覆盖本插件的调用。'
      + '调用会把所选文本发送到腾讯云网关并消耗 Makers 额度；结果是概率判断，不是鉴定证据，不要把它表述为“通过率”或保证能过检测。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        text: {
          type: 'string',
          description: '待检测文本，与 path 二选一。适合用户已在对话里给出的一段文字。',
        },
        path: {
          type: 'string',
          description: '当前工作区内文本文件的相对路径（如 书/某书/正文/第1章.md），与 text 二选一。只读取文件，不修改内容。',
        },
        line: {
          type: 'integer',
          description: '可选，仅与 path 一起使用：要检测的物理行号（从 1 开始计数）。只抽取该行文字送给朱雀；省略则检测整个文件，空行和越界行会报错。',
        },
        is_merge: {
          type: 'boolean',
          description: '是否合并段落，默认 false（逐段明细更完整）。设为 true 时返回合并后的结果，可能只保留一段合并文本。',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: [
          'ok',
          'source',
          'chars',
          'is_merge',
          'checked_at',
          'risk_band',
          'summary',
          'softmax_confidence',
          'ratio_confidence',
          'labels_ratio',
          'segment_counts',
          'segments',
          'segments_total',
          'top_segments',
          'token_usage',
        ],
        properties: {
          ok: { type: 'boolean' },
          source: { type: 'string' },
          chars: { type: 'integer' },
          is_merge: { type: 'boolean' },
          checked_at: { type: 'string' },
          risk_band: { type: 'string' },
          summary: { type: 'string' },
          softmax_confidence: { type: 'number' },
          ratio_confidence: { type: 'number' },
          labels_ratio: {
            type: 'object',
            additionalProperties: false,
            required: ['human', 'ai', 'suspected_ai'],
            properties: {
              human: { type: 'number' },
              ai: { type: 'number' },
              suspected_ai: { type: 'number' },
            },
          },
          segment_counts: {
            type: 'object',
            additionalProperties: false,
            required: ['human', 'ai', 'suspected_ai', 'other'],
            properties: {
              human: { type: 'integer' },
              ai: { type: 'integer' },
              suspected_ai: { type: 'integer' },
              other: { type: 'integer' },
            },
          },
          segments: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['order', 'label', 'labelName', 'conf', 'text', 'chars'],
              properties: {
                order: { type: 'integer' },
                label: { type: 'integer' },
                labelName: { type: 'string' },
                conf: { type: 'number' },
                text: { type: 'string' },
                chars: { type: 'integer' },
                position: { type: 'array', items: { type: 'integer' } },
              },
            },
          },
          segments_total: { type: 'integer' },
          top_segments: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['order', 'labelName', 'conf', 'text'],
              properties: {
                order: { type: 'integer' },
                labelName: { type: 'string' },
                conf: { type: 'number' },
                text: { type: 'string' },
              },
            },
          },
          token_usage: {
            type: 'object',
            additionalProperties: false,
            required: ['cycle_start', 'cycle_end', 'next_reset', 'reset_day', 'quota', 'used', 'remaining'],
            properties: {
              cycle_start: { type: 'string' },
              cycle_end: { type: 'string' },
              next_reset: { type: 'string' },
              reset_day: { type: 'integer' },
              quota: { type: 'integer' },
              used: { type: 'integer' },
              remaining: { type: 'integer' },
            },
          },
          makers_total_tokens: { type: 'integer' },
          model_total_tokens: { type: 'integer' },
        },
      },
      render: renderResult,
    },
    async execute(args, exec) {
      const { text, source } = await readSource(ctx, exec, args);
      const chars = Array.from(text).length;
      if (chars > config.maxChars) {
        throw new Error(`待检测文本 ${chars} 字符，超过本工具上限 ${config.maxChars} 字符。请拆分后分批检测，或调大插件配置 maxChars。`);
      }
      const apiKey = await readApiKey(ctx, config.apiKeyEnv);
      const isMerge = args.is_merge === true;
      const data = await callZhuque(config, apiKey, text, isMerge, exec.signal);
      const tokens = extractUsageTokens(data);
      let tokenUsage;
      try {
        tokenUsage = await usageStore.recordUsage(tokens.makers);
      } catch (error) {
        try {
          ctx.logger?.warn?.(`[zhuque-detect] 记录本周期累计 token 用量失败：${error?.message ?? error}`);
        } catch {
          // Logging must never replace the detection result.
        }
        try {
          tokenUsage = (await usageStore.getStatus()).tokenUsage;
        } catch {
          tokenUsage = emptyTokenView(new Date(), config.defaultResetDay);
        }
      }
      return normalizeResult(data, {
        source,
        chars,
        isMerge,
        checkedAt: new Date().toISOString(),
        tokenUsage,
      });
    },
  });

  if (typeof ctx.inject === 'function') {
    ctx.inject(['webServer'], (webCtx) => {
      webCtx.effect(() => webCtx.webServer.register({
        kind: 'prefix',
        path: ROUTE_PREFIX,
        handler: createSettingsHandler(ctx, config, usageStore),
      }), 'zhuque-detect: settings API');
    });
  }
}
