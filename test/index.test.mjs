import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import vm from 'node:vm';

import { apply, BUILTIN_MODEL_TOKEN_QUOTA, cycleAt } from '../index.js';

const exec = { agent: { id: 'agent-1' }, signal: new AbortController().signal };

function shanghaiDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const pick = type => parts.find(part => part.type === type)?.value ?? '';
  return `${pick('year')}-${pick('month')}-${pick('day')}`;
}

function statePath(home) {
  return path.join(home, 'storages', 'zhuque-detect', 'state.json');
}

async function readState(home) {
  return JSON.parse(await fs.readFile(statePath(home), 'utf8'));
}

async function writeState(home, state) {
  await fs.mkdir(path.dirname(statePath(home)), { recursive: true });
  await fs.writeFile(statePath(home), JSON.stringify(state, null, 2), 'utf8');
}

async function withHome(fn) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'zhuque-detect-test-'));
  const oldHome = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  try {
    return await fn(home);
  } finally {
    if (oldHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = oldHome;
    await fs.rm(home, { recursive: true, force: true });
  }
}

async function withKey(value, fn) {
  const old = process.env.MAKERS_MODELS_KEY;
  if (value === undefined) delete process.env.MAKERS_MODELS_KEY;
  else process.env.MAKERS_MODELS_KEY = value;
  try {
    return await fn();
  } finally {
    if (old === undefined) delete process.env.MAKERS_MODELS_KEY;
    else process.env.MAKERS_MODELS_KEY = old;
  }
}

function fakeCredentials({ value, info = {} } = {}) {
  let stored = value;
  const calls = [];
  return {
    calls,
    async resolve(ref) {
      return stored ? { value: stored, source: 'file' } : undefined;
    },
    async describe(ref) {
      if (typeof info === 'function') return info(ref, stored);
      if (!stored) return { configured: false, writable: true };
      return { configured: true, writable: true, source: 'file', masked: 'MAKE…abcd', ...info };
    },
    async set(ref, next) {
      calls.push({ action: 'set', ref, value: next });
      stored = next;
    },
  };
}

function createHarness({ config = {}, credentials, fileSystem, cwd = 'G:\\workSpaces\\AI\\微信小说' } = {}) {
  let tool;
  let route;
  const warnings = [];
  const ctx = {
    tools: {
      register(definition) {
        tool = definition;
        return () => {};
      },
    },
    fs: fileSystem ?? {
      async resolve(rel) { return rel; },
      async stat() { return { type: 'file' }; },
      async readText() { return '正文内容'; },
    },
    workingDirectory: {
      async ensure() { return cwd; },
    },
    get(service) {
      return service === 'credentials' ? credentials : undefined;
    },
    inject(names, callback) {
      if (!names.includes('webServer')) return;
      callback({
        webServer: {
          register(definition) {
            route = definition;
            return () => {};
          },
        },
        effect(fn) { return fn(); },
      });
    },
    logger: { warn(message) { warnings.push(String(message)); } },
  };
  apply(ctx, config);
  assert.ok(tool, 'tool should be registered');
  assert.ok(route, 'settings route should be registered');
  return { tool, route, warnings };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function successBody(overrides = {}) {
  return {
    status: 'success',
    softmax_confidence: 0.81,
    ratio_confidence: 0.25,
    labels_ratio: { 0: 0.7, 1: 0.2, 2: 0.1 },
    segment_labels: [
      { text: '第一段', label: 1, conf: 0.81, order: 1, position: [0, 3] },
      { text: '第二段', label: 2, conf: 0.52, order: 2, position: [4, 7] },
    ],
    usage: { total_tokens: 50 },
    makers_models_usage: { total_tokens: 30 },
    ...overrides,
  };
}

function createResponse() {
  return {
    statusCode: 200,
    headers: {},
    chunks: [],
    writableEnded: false,
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    end(chunk) {
      if (chunk !== undefined) this.chunks.push(Buffer.from(chunk));
      this.writableEnded = true;
    },
    get json() {
      return JSON.parse(Buffer.concat(this.chunks).toString('utf8'));
    },
  };
}

async function callSettings(route, {
  method = 'GET',
  body,
  peer = { id: 'owner', principal: { kind: 'owner' } },
} = {}) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body), 'utf8')]);
  req.method = method;
  req.url = '/api/zhuque-detect/settings';
  req.headers = body === undefined ? {} : { 'content-type': 'application/json' };
  const res = createResponse();
  await route.handler(req, res, peer);
  return { status: res.statusCode, body: res.json, headers: res.headers };
}

test('registers zhuque_detect with the expected parameters and a settings route', async () => {
  await withHome(async () => {
    const { tool, route } = createHarness();
    assert.equal(tool.name, 'zhuque_detect');
    assert.deepEqual(Object.keys(tool.parameters.properties).sort(), ['is_merge', 'line', 'path', 'text']);
    assert.equal(tool.parameters.additionalProperties, false);
    assert.ok(tool.output.schema.required.includes('token_usage'));
    assert.ok(!tool.output.schema.required.includes('daily'));
    assert.equal(tool.output.schema.properties.daily, undefined);
    assert.deepEqual(
      Object.keys(tool.output.schema.properties.token_usage.properties).sort(),
      ['cycle_end', 'cycle_start', 'next_reset', 'quota', 'remaining', 'reset_day', 'used'],
    );
    assert.equal(route.kind, 'prefix');
    assert.equal(route.path, '/api/zhuque-detect');
    assert.equal(typeof route.handler, 'function');
  });
});

test('sends inline text with detailed per-segment output and records token usage', async () => {
  await withHome(async home => {
    const oldFetch = globalThis.fetch;
    let captured;
    globalThis.fetch = async (url, init) => {
      captured = { url, init };
      return jsonResponse(successBody());
    };
    try {
      const credentials = fakeCredentials({ value: 'test-key' });
      const { tool } = createHarness({ credentials });
      const result = await tool.execute({ text: '第一段\n第二段' }, exec);
      assert.equal(captured.url, 'https://ai-gateway.edgeone.link/v1/providers/zhuque-text/classify');
      assert.equal(captured.init.method, 'POST');
      assert.equal(captured.init.headers.Authorization, 'Bearer test-key');
      assert.deepEqual(JSON.parse(captured.init.body), { text: '第一段\n第二段', is_merge: false });
      assert.equal(result.ok, true);
      assert.equal(result.source, 'text（内联文本）');
      assert.equal(result.chars, 7);
      assert.equal(result.is_merge, false);
      assert.equal(result.softmax_confidence, 0.81);
      assert.equal(result.ratio_confidence, 0.25);
      assert.equal(result.risk_band, '较高');
      assert.match(result.summary, /共 2 段：疑似 AI 1 段、AI 生成 1 段、人工 0 段/);
      assert.deepEqual(result.labels_ratio, { human: 0.7, ai: 0.2, suspected_ai: 0.1 });
      assert.deepEqual(result.segment_counts, { human: 0, ai: 1, suspected_ai: 1, other: 0 });
      assert.equal(result.segments_total, 2);
      assert.equal(result.segments[0].labelName, 'AI 生成');
      assert.equal(result.segments[0].text, '第一段');
      assert.equal(result.segments[0].chars, 3);
      assert.deepEqual(result.segments[0].position, [0, 3]);
      assert.equal(result.top_segments[0].order, 1);
      assert.equal(result.top_segments[1].order, 2);
      assert.equal(result.makers_total_tokens, 30);
      assert.equal(result.model_total_tokens, 50);
      assert.equal(result.daily, undefined);
      const expectedCycle = cycleAt(new Date(), 1);
      assert.deepEqual(result.token_usage, {
        cycle_start: expectedCycle.start,
        cycle_end: expectedCycle.end,
        next_reset: expectedCycle.nextReset,
        reset_day: 1,
        quota: BUILTIN_MODEL_TOKEN_QUOTA,
        used: 30,
        remaining: BUILTIN_MODEL_TOKEN_QUOTA - 30,
      });
      assert.ok(!Number.isNaN(Date.parse(result.checked_at)));
      const saved = await readState(home);
      assert.equal(saved.version, 3);
      assert.equal(saved.dailyLimit, undefined);
      assert.equal(saved.usage, undefined);
      assert.equal(saved.resetDay, 1);
      assert.equal(saved.tokenUsage.cycleStart, expectedCycle.start);
      assert.equal(saved.tokenUsage.makers, 30);
      const rendered = tool.output.render({}, result);
      assert.match(rendered[0].text, /朱雀文本检测报告/);
      assert.match(rendered[0].text, /【逐段明细】/);
      assert.match(rendered[0].text, /第一段/);
      assert.ok(!rendered[0].text.includes('每日额度'));
      assert.ok(!rendered[0].text.includes('今日已用'));
      assert.match(rendered[0].text, /本周期累计（仅本插件成功调用）：已用 30 \/ 500,000 token（0\.01%），剩余 499,970/);
      assert.ok(!rendered[0].text.includes('成功检测'));
      assert.match(rendered[0].text, /每月 1 日，北京时间/);
      assert.match(rendered[0].text, /不是鉴定结论/);
    } finally {
      globalThis.fetch = oldFetch;
    }
  });
});

test('reads a workspace-relative chapter file and sends its content', async () => {
  await withHome(async () => {
    const oldFetch = globalThis.fetch;
    let sent;
    globalThis.fetch = async (_url, init) => {
      sent = JSON.parse(init.body);
      return jsonResponse({ status: 'success', softmax_confidence: 0.12, ratio_confidence: 0.05, labels_ratio: { 0: 0.9, 1: 0.05, 2: 0.05 } });
    };
    try {
      await withKey('env-key', async () => {
        const { tool } = createHarness({
          fileSystem: {
            async resolve(rel) { return `resolved:${rel}`; },
            async stat() { return { type: 'file' }; },
            async readText() { return '\uFEFF第一章 正文'; },
          },
        });
        const result = await tool.execute({ path: '书/示例书/正文/第1章.md' }, exec);
        assert.equal(sent.text, '第一章 正文');
        assert.equal(sent.is_merge, false);
        assert.equal(result.source, 'file:书/示例书/正文/第1章.md');
        assert.equal(result.chars, 6);
        assert.equal(result.segments_total, 0);
        assert.equal(result.risk_band, '低');
        assert.deepEqual(result.top_segments, []);
        assert.equal(result.token_usage.used, 0);
      });
    } finally {
      globalThis.fetch = oldFetch;
    }
  });
});

test('extracts only the requested 1-based physical line from a file', async () => {
  await withHome(async () => {
    const oldFetch = globalThis.fetch;
    const sentTexts = [];
    globalThis.fetch = async (_url, init) => {
      sentTexts.push(JSON.parse(init.body).text);
      return jsonResponse({ status: 'success', softmax_confidence: 0.12, ratio_confidence: 0.05, labels_ratio: { 0: 0.9, 1: 0.05, 2: 0.05 } });
    };
    try {
      await withKey('env-key', async () => {
        const { tool } = createHarness({
          fileSystem: {
            async resolve(rel) { return `resolved:${rel}`; },
            async stat() { return { type: 'file' }; },
            async readText() { return '\uFEFF第一行\r\n第二行\r\n第三行\r\n'; },
          },
        });
        const second = await tool.execute({ path: '章节.txt', line: 2 }, exec);
        assert.equal(second.source, 'file:章节.txt#L2');
        assert.equal(second.chars, 3);
        const third = await tool.execute({ path: '章节.txt', line: 3 }, exec);
        assert.equal(third.source, 'file:章节.txt#L3');
        assert.equal(third.chars, 3);
        assert.deepEqual(sentTexts, ['第二行', '第三行']);
        assert.equal(second.is_merge, false);
      });
    } finally {
      globalThis.fetch = oldFetch;
    }
  });
});

test('rejects an out-of-range or blank selected line before calling the API', async () => {
  await withHome(async () => {
    const oldFetch = globalThis.fetch;
    let called = false;
    globalThis.fetch = async () => {
      called = true;
      return jsonResponse({});
    };
    try {
      await withKey(undefined, async () => {
        const { tool } = createHarness({
          fileSystem: {
            async resolve(rel) { return rel; },
            async stat() { return { type: 'file' }; },
            async readText() { return '第一行\n   \n第三行'; },
          },
        });
        await assert.rejects(
          () => tool.execute({ path: '章节.txt', line: 4 }, exec),
          error => error.message.includes('只有 3 行') && error.message.includes('第 4 行'),
        );
        await assert.rejects(
          () => tool.execute({ path: '章节.txt', line: 2 }, exec),
          error => error.message.includes('第 2 行是空行'),
        );
        assert.equal(called, false);
      });
    } finally {
      globalThis.fetch = oldFetch;
    }
  });
});

test('rejects invalid line values and line combined with inline text', async () => {
  await withHome(async () => {
    const { tool } = createHarness();
    await assert.rejects(
      () => tool.execute({ text: '一段文字', line: 1 }, exec),
      error => error.message.includes('line 只能与 path 一起使用'),
    );
    for (const invalid of [0, -1, 1.5, '2']) {
      await assert.rejects(
        () => tool.execute({ path: '章节.txt', line: invalid }, exec),
        error => error.message.includes('大于等于 1 的整数'),
        `expected invalid line rejection for ${String(invalid)}`,
      );
    }
  });
});

test('missing key does not call fetch or create state', async () => {
  await withHome(async home => {
    const oldFetch = globalThis.fetch;
    let called = false;
    globalThis.fetch = async () => {
      called = true;
      return jsonResponse({});
    };
    try {
      await withKey(undefined, async () => {
        const { tool } = createHarness({ credentials: fakeCredentials({ value: undefined }) });
        await assert.rejects(
          () => tool.execute({ text: '一段文字' }, exec),
          error => error.message.includes('MAKERS_MODELS_KEY') && error.message.includes('DSH 设置'),
        );
        assert.equal(called, false);
        await assert.rejects(() => fs.access(statePath(home)));
      });
    } finally {
      globalThis.fetch = oldFetch;
    }
  });
});

test('rejects absolute paths and traversal outside the workspace', async () => {
  await withHome(async () => {
    const { tool } = createHarness();
    for (const bad of ['C:\\Windows\\win.ini', '/etc/passwd', '../secret.txt', 'a/../../secret.txt']) {
      await assert.rejects(
        () => tool.execute({ path: bad }, exec),
        error => error.message.includes('工作区'),
        `expected rejection for ${bad}`,
      );
    }
  });
});

test('HTTP failure redacts the key and leaves state untouched', async () => {
  await withHome(async home => {
    const oldFetch = globalThis.fetch;
    globalThis.fetch = async () => jsonResponse({ error: { message: 'invalid token secret-key-123' } }, 401);
    try {
      await withKey('secret-key-123', async () => {
        const { tool } = createHarness();
        await assert.rejects(
          () => tool.execute({ text: '一段文字' }, exec),
          error => error.message.includes('HTTP 401')
            && error.message.includes('invalid token [redacted]')
            && !error.message.includes('secret-key-123'),
        );
        await assert.rejects(() => fs.access(statePath(home)));
      });
    } finally {
      globalThis.fetch = oldFetch;
    }
  });
});

test('refuses oversized text instead of silently truncating it and does not create state', async () => {
  await withHome(async home => {
    const { tool } = createHarness({ config: { maxChars: 5 } });
    await assert.rejects(
      () => tool.execute({ text: '123456' }, exec),
      error => error.message.includes('超过本工具上限 5'),
    );
    await assert.rejects(() => fs.access(statePath(home)));
  });
});

test('settings GET reports masked key state and cycle token usage without exposing a key', async () => {
  await withHome(async () => {
    const credentials = fakeCredentials({ value: 'super-secret-key', info: { masked: 'supe…-key' } });
    const { route } = createHarness({ credentials });
    const answer = await callSettings(route);
    assert.equal(answer.status, 200);
    assert.equal(answer.body.ok, true);
    assert.equal(answer.body.dailyLimit, undefined);
    assert.equal(answer.body.usage, undefined);
    assert.equal(answer.body.resetDay, 1);
    const expectedCycle = cycleAt(new Date(), 1);
    assert.deepEqual(answer.body.tokenUsage, {
      cycleStart: expectedCycle.start,
      cycleEnd: expectedCycle.end,
      nextReset: expectedCycle.nextReset,
      resetDay: 1,
      quota: BUILTIN_MODEL_TOKEN_QUOTA,
      used: 0,
      remaining: BUILTIN_MODEL_TOKEN_QUOTA,
    });
    assert.equal(answer.body.apiKey.ref, 'MAKERS_MODELS_KEY');
    assert.equal(answer.body.apiKey.configured, true);
    assert.equal(answer.body.apiKey.masked, 'supe…-key');
    assert.equal(answer.body.apiKey.source, 'file');
    assert.ok(!JSON.stringify(answer.body).includes('super-secret-key'));

    const unauthorized = await callSettings(route, { peer: null });
    assert.equal(unauthorized.status, 401);
  });
});

test('settings route rejects non-owner peers without exposing or changing anything', async () => {
  await withHome(async home => {
    const credentials = fakeCredentials({ value: 'owner-secret-key' });
    const { route } = createHarness({ credentials });
    for (const peer of [
      { id: 'other', principal: { kind: 'guest' } },
      { id: 'missing-principal' },
    ]) {
      const get = await callSettings(route, { peer });
      assert.equal(get.status, 403);
      assert.equal(get.body.ok, false);
      assert.match(get.body.error, /所有者/);
      assert.ok(!JSON.stringify(get.body).includes('owner-secret-key'));

      const post = await callSettings(route, {
        method: 'POST',
        body: { resetDay: 27, apiKey: 'attacker-key' },
        peer,
      });
      assert.equal(post.status, 403);
      assert.equal(post.body.ok, false);
      assert.match(post.body.error, /所有者/);
    }
    assert.equal(credentials.calls.length, 0);
    await assert.rejects(() => fs.access(statePath(home)));
  });
});

test('settings POST saves a new key through credentials and updates the reset day', async () => {
  await withHome(async home => {
    const credentials = fakeCredentials({ value: undefined });
    const { route } = createHarness({ credentials });
    const answer = await callSettings(route, {
      method: 'POST',
      body: { resetDay: 27, apiKey: '  new-secret-key  ' },
    });
    assert.equal(answer.status, 200);
    assert.equal(answer.body.resetDay, 27);
    assert.deepEqual(answer.body.saved, { apiKey: true, resetDay: true, tokenUsed: false });
    assert.equal(answer.body.apiKey.configured, true);
    assert.equal(credentials.calls.length, 1);
    assert.deepEqual(credentials.calls[0], { action: 'set', ref: 'MAKERS_MODELS_KEY', value: 'new-secret-key' });
    assert.ok(!JSON.stringify(answer.body).includes('new-secret-key'));
    const state = await readState(home);
    assert.equal(state.version, 3);
    assert.equal(state.resetDay, 27);
    assert.equal(state.dailyLimit, undefined);
    assert.equal(state.usage, undefined);
    assert.equal(state.tokenUsage.cycleStart, cycleAt(new Date(), 27).start);

    const resetOnly = await callSettings(route, { method: 'POST', body: { resetDay: 15 } });
    assert.equal(resetOnly.status, 200);
    assert.deepEqual(resetOnly.body.saved, { apiKey: false, resetDay: true, tokenUsed: false });
    assert.equal(resetOnly.body.resetDay, 15);
    assert.equal(resetOnly.body.tokenUsage.resetDay, 15);
    assert.equal(credentials.calls.length, 1);
  });
});

test('settings POST validates inputs before writing anything', async () => {
  await withHome(async home => {
    const credentials = fakeCredentials({ value: undefined });
    const { route } = createHarness({ credentials });
    const badKey = await callSettings(route, { method: 'POST', body: { apiKey: 'bad key' } });
    assert.equal(badKey.status, 400);
    assert.match(badKey.body.error, /ASCII/);
    assert.equal(credentials.calls.length, 0);

    for (const badResetDay of [0, 32, 1.5, '5', null]) {
      const badReset = await callSettings(route, {
        method: 'POST',
        body: { resetDay: badResetDay, apiKey: 'ok-key' },
      });
      assert.equal(badReset.status, 400);
      assert.match(badReset.body.error, /1 到 31/);
      assert.equal(credentials.calls.length, 0);
    }
    for (const badTokenUsed of [-1, 1.5, '12', null, 9007199254740992]) {
      const badTokens = await callSettings(route, {
        method: 'POST',
        body: { tokenUsed: badTokenUsed, apiKey: 'ok-key' },
      });
      assert.equal(badTokens.status, 400);
      assert.match(badTokens.body.error, /非负整数/);
      assert.equal(credentials.calls.length, 0);
    }
    await assert.rejects(() => fs.access(statePath(home)));

    const legacyLimit = await callSettings(route, { method: 'POST', body: { dailyLimit: 5 } });
    assert.equal(legacyLimit.status, 400);
    assert.match(legacyLimit.body.error, /没有可保存的更改/);
    assert.equal(credentials.calls.length, 0);

    const empty = await callSettings(route, { method: 'POST', body: { apiKey: '   ' } });
    assert.equal(empty.status, 400);
    assert.match(empty.body.error, /没有可保存的更改/);
  });
});

test('cycleAt computes monthly token cycles in Asia/Shanghai and clamps short months', () => {
  assert.deepEqual(cycleAt(new Date('2027-01-01T12:00:00+08:00'), 27), {
    start: '2026-12-27',
    end: '2027-01-26',
    nextReset: '2027-01-27',
  });
  assert.deepEqual(cycleAt(new Date('2027-01-26T23:59:59+08:00'), 27), {
    start: '2026-12-27',
    end: '2027-01-26',
    nextReset: '2027-01-27',
  });
  assert.deepEqual(cycleAt(new Date('2027-01-27T00:00:00+08:00'), 27), {
    start: '2027-01-27',
    end: '2027-02-26',
    nextReset: '2027-02-27',
  });
  // 重置日 31 在小月自动落到当月最后一天
  assert.deepEqual(cycleAt(new Date('2027-02-27T12:00:00+08:00'), 31), {
    start: '2027-01-31',
    end: '2027-02-27',
    nextReset: '2027-02-28',
  });
  assert.deepEqual(cycleAt(new Date('2027-02-28T12:00:00+08:00'), 31), {
    start: '2027-02-28',
    end: '2027-03-30',
    nextReset: '2027-03-31',
  });
  // UTC 跨年但上海已是 1 月 1 日；1 号重置时从当天开始新周期
  assert.deepEqual(cycleAt(new Date('2026-12-31T16:30:00Z'), 15), {
    start: '2026-12-15',
    end: '2027-01-14',
    nextReset: '2027-01-15',
  });
  assert.deepEqual(cycleAt(new Date('2027-01-15T00:00:00+08:00'), 15), {
    start: '2027-01-15',
    end: '2027-02-14',
    nextReset: '2027-02-15',
  });
  assert.deepEqual(cycleAt(new Date('2027-01-15T00:00:00+08:00'), 1), {
    start: '2027-01-01',
    end: '2027-01-31',
    nextReset: '2027-02-01',
  });
});

test('accumulates makers tokens across successful calls and ignores failed calls', async () => {
  await withHome(async home => {
    const oldFetch = globalThis.fetch;
    let request = 0;
    globalThis.fetch = async () => {
      request += 1;
      if (request === 1) {
        return jsonResponse(successBody({ makers_models_usage: { total_tokens: 30 }, usage: { total_tokens: 50 } }));
      }
      if (request === 2) {
        return jsonResponse(successBody({ makers_models_usage: { total_tokens: 70 }, usage: { total_tokens: 90 } }));
      }
      if (request === 3) return jsonResponse({ error: { message: 'upstream down' } }, 500);
      return jsonResponse(successBody({ makers_models_usage: undefined, usage: undefined }));
    };
    try {
      await withKey('test-key', async () => {
        const { tool } = createHarness();
        const first = await tool.execute({ text: '第一次' }, exec);
        assert.equal(first.token_usage.used, 30);

        const second = await tool.execute({ text: '第二次' }, exec);
        assert.equal(second.token_usage.used, 100);
        assert.equal(second.token_usage.remaining, BUILTIN_MODEL_TOKEN_QUOTA - 100);

        await assert.rejects(() => tool.execute({ text: '第三次' }, exec), /HTTP 500/);

        // 响应没有 makers_models_usage 时 token 不变
        const fourth = await tool.execute({ text: '第四次' }, exec);
        assert.equal(fourth.token_usage.used, 100);

        const state = await readState(home);
        assert.equal(state.usage, undefined);
        assert.equal(state.dailyLimit, undefined);
        assert.equal(state.tokenUsage.makers, 100);
        assert.equal(state.tokenUsage.calls, undefined);
        assert.match(tool.output.render({}, second)[0].text, /已用 100 \/ 500,000 token（0\.02%），剩余 499,900/);
      });
    } finally {
      globalThis.fetch = oldFetch;
    }
  });
});

test('migrates legacy state and resets accumulated tokens when the cycle changes', async () => {
  await withHome(async home => {
    const now = new Date();
    const cycle = cycleAt(now, 1);
    await writeState(home, {
      version: 1,
      dailyLimit: 20,
      usage: { date: shanghaiDate(now), count: 3 },
    });
    const oldFetch = globalThis.fetch;
    globalThis.fetch = async () => jsonResponse(successBody({ makers_models_usage: { total_tokens: 12 } }));
    try {
      await withKey('test-key', async () => {
        const { tool } = createHarness();
        const migrated = await tool.execute({ text: '旧状态升级' }, exec);
        assert.equal(migrated.token_usage.used, 12);
        assert.equal(migrated.token_usage.reset_day, 1);
        assert.equal(migrated.token_usage.cycle_start, cycle.start);
        let state = await readState(home);
        assert.equal(state.version, 3);
        assert.equal(state.dailyLimit, undefined);
        assert.equal(state.usage, undefined);
        assert.equal(state.resetDay, 1);
        assert.equal(state.tokenUsage.cycleStart, cycle.start);
        assert.equal(state.tokenUsage.makers, 12);
        assert.equal(state.tokenUsage.calls, undefined);

        await writeState(home, {
          version: 2,
          dailyLimit: 20,
          resetDay: 1,
          usage: { date: shanghaiDate(now), count: 0 },
          tokenUsage: { cycleStart: '2000-01-01', makers: 999, calls: 7 },
        });
        const rolled = await tool.execute({ text: '新周期' }, exec);
        assert.equal(rolled.token_usage.used, 12);
        assert.equal(rolled.token_usage.cycle_start, cycle.start);
        state = await readState(home);
        assert.equal(state.version, 3);
        assert.equal(state.dailyLimit, undefined);
        assert.equal(state.usage, undefined);
        assert.equal(state.tokenUsage.makers, 12);
        assert.equal(state.tokenUsage.cycleStart, cycle.start);
        assert.equal(state.tokenUsage.calls, undefined);
      });
    } finally {
      globalThis.fetch = oldFetch;
    }
  });
});

test('manual token calibration overrides cycle usage and later detections accumulate on top', async () => {
  await withHome(async home => {
    const oldFetch = globalThis.fetch;
    globalThis.fetch = async () => jsonResponse(successBody({ makers_models_usage: { total_tokens: 30 } }));
    try {
      await withKey('test-key', async () => {
        const { tool, route } = createHarness();
        const calibrated = await callSettings(route, { method: 'POST', body: { tokenUsed: 345208 } });
        assert.equal(calibrated.status, 200);
        assert.equal(calibrated.body.tokenUsage.used, 345208);
        assert.equal(calibrated.body.tokenUsage.remaining, BUILTIN_MODEL_TOKEN_QUOTA - 345208);
        assert.deepEqual(calibrated.body.saved, { apiKey: false, resetDay: false, tokenUsed: true });
        let state = await readState(home);
        assert.equal(state.tokenUsage.makers, 345208);
        assert.equal(state.tokenUsage.calls, undefined);

        const detected = await tool.execute({ text: '校准后检测' }, exec);
        assert.equal(detected.token_usage.used, 345238);
        assert.equal(detected.token_usage.remaining, BUILTIN_MODEL_TOKEN_QUOTA - 345238);
        const rendered = tool.output.render({}, detected)[0].text;
        assert.match(rendered, /已用 345,238 \/ 500,000 token（69\.05%），剩余 154,762/);
        assert.ok(!rendered.includes('成功检测'));

        const recalibrated = await callSettings(route, {
          method: 'POST',
          body: { resetDay: 27, tokenUsed: 500 },
        });
        assert.equal(recalibrated.status, 200);
        assert.equal(recalibrated.body.tokenUsage.used, 500);
        assert.equal(recalibrated.body.tokenUsage.resetDay, 27);
        assert.equal(recalibrated.body.tokenUsage.cycleStart, cycleAt(new Date(), 27).start);
        assert.deepEqual(recalibrated.body.saved, { apiKey: false, resetDay: true, tokenUsed: true });
        state = await readState(home);
        assert.equal(state.tokenUsage.makers, 500);

        const zeroed = await callSettings(route, { method: 'POST', body: { tokenUsed: 0 } });
        assert.equal(zeroed.status, 200);
        assert.equal(zeroed.body.tokenUsage.used, 0);
        assert.equal(zeroed.body.tokenUsage.remaining, BUILTIN_MODEL_TOKEN_QUOTA);
        state = await readState(home);
        assert.equal(state.tokenUsage.makers, 0);
      });
    } finally {
      globalThis.fetch = oldFetch;
    }
  });
});

test('settings POST saves the monthly reset day and reports the new cycle', async () => {
  await withHome(async home => {
    const credentials = fakeCredentials({ value: undefined });
    const { route } = createHarness({ credentials });
    const answer = await callSettings(route, { method: 'POST', body: { resetDay: 27 } });
    assert.equal(answer.status, 200);
    assert.equal(answer.body.resetDay, 27);
    assert.equal(answer.body.tokenUsage.resetDay, 27);
    assert.deepEqual(answer.body.saved, { apiKey: false, resetDay: true, tokenUsed: false });
    const expected = cycleAt(new Date(), 27);
    assert.equal(answer.body.tokenUsage.cycleStart, expected.start);
    assert.equal(answer.body.tokenUsage.cycleEnd, expected.end);
    assert.equal(answer.body.tokenUsage.nextReset, expected.nextReset);
    assert.equal(answer.body.tokenUsage.quota, BUILTIN_MODEL_TOKEN_QUOTA);
    const state = await readState(home);
    assert.equal(state.resetDay, 27);
    assert.equal(state.tokenUsage.cycleStart, expected.start);
    assert.equal(credentials.calls.length, 0);
  });
});

test('changing the reset day keeps tokens only when the old cycle start falls in the new cycle', async () => {
  await withHome(async home => {
    const now = new Date();
    const today = shanghaiDate(now);
    const dayOfMonth = Number(today.slice(8, 10));
    const { route } = createHarness();

    // 保留：旧重置日 = 今天（旧周期起点是今天），新周期起点早于或等于今天
    const keepOldDay = dayOfMonth;
    const keepNewDay = dayOfMonth === 1 ? 2 : dayOfMonth - 1;
    await writeState(home, {
      version: 3,
      resetDay: keepOldDay,
      tokenUsage: { cycleStart: cycleAt(now, keepOldDay).start, makers: 123 },
    });
    const kept = await callSettings(route, { method: 'POST', body: { resetDay: keepNewDay } });
    assert.equal(kept.status, 200);
    assert.equal(kept.body.tokenUsage.used, 123);
    assert.equal(kept.body.tokenUsage.cycleStart, cycleAt(now, keepNewDay).start);

    // 清零：新周期起点晚于旧周期起点
    const clearNewDay = dayOfMonth;
    const clearOldDay = dayOfMonth === 1 ? 31 : dayOfMonth - 1;
    await writeState(home, {
      version: 3,
      resetDay: clearOldDay,
      tokenUsage: { cycleStart: cycleAt(now, clearOldDay).start, makers: 456 },
    });
    const cleared = await callSettings(route, { method: 'POST', body: { resetDay: clearNewDay } });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.body.tokenUsage.used, 0);
    assert.equal(cleared.body.tokenUsage.cycleStart, cycleAt(now, clearNewDay).start);
  });
});

test('configured resetDay seeds new state and appears in the settings payload', async () => {
  await withHome(async () => {
    const { route } = createHarness({ config: { resetDay: 27 } });
    const answer = await callSettings(route);
    assert.equal(answer.status, 200);
    assert.equal(answer.body.resetDay, 27);
    assert.equal(answer.body.tokenUsage.resetDay, 27);
    const expected = cycleAt(new Date(), 27);
    assert.equal(answer.body.tokenUsage.cycleStart, expected.start);
    assert.equal(answer.body.tokenUsage.cycleEnd, expected.end);
    assert.equal(answer.body.tokenUsage.nextReset, expected.nextReset);
  });
});

test('client module registers the settings page and its icon', async () => {
  const source = await fs.readFile(new URL('../client.js', import.meta.url), 'utf8');
  let boot;
  vm.runInNewContext(source, {
    window: { __ModuleLoader__: { load(definition) { boot = definition; } } },
  });
  assert.equal(boot.id, 'dsh-zhuque-detect');
  const React = {
    createElement() { return null; },
    useCallback(fn) { return fn; },
    useEffect() {},
    useState(value) { return [value, () => {}]; },
  };
  const plugin = boot.factory(name => {
    assert.equal(name, 'react');
    return React;
  });
  assert.equal(Array.from(plugin.inject).join(','), 'slots,locale');
  const registered = [];
  let dictionaries;
  const pluginCtx = {
    locale: {
      bind: ns => key => key,
      register(ns, registeredDictionaries) {
        dictionaries = registeredDictionaries;
        assert.equal(ns, 'zhuque.detect');
        assert.ok(registeredDictionaries.zh && registeredDictionaries.en);
        assert.deepEqual(Object.keys(registeredDictionaries.zh).sort(), Object.keys(registeredDictionaries.en).sort());
        return () => {};
      },
    },
    effect(fn) { return fn(); },
    slots: {
      inject(_name, callback) { return callback(); },
      register(options, component) {
        registered.push({ options, component });
        return () => {};
      },
    },
  };
  plugin.apply(pluginCtx);
  assert.deepEqual(registered.map(entry => entry.options.name).sort(), ['settings.section', 'settings.section.icon']);
  for (const entry of registered) {
    assert.equal(entry.options.id, 'zhuque-detect');
    assert.equal(typeof entry.component, 'function');
  }
  assert.match(dictionaries.zh.resetDayHint, /套餐周期/);
  assert.match(dictionaries.en.resetDayHint, /plan cycle/);
  assert.match(dictionaries.zh.tokenHeading, /本周期累计用量/);
  assert.match(dictionaries.en.tokenHeading, /Token usage this cycle/);
  assert.match(dictionaries.zh.tokenCalibrateLabel, /手动校准/);
  assert.match(dictionaries.en.tokenCalibrateLabel, /Calibrate/);
  assert.equal(dictionaries.zh.tokenCallsNote, undefined);
  assert.equal(dictionaries.en.tokenCallsNote, undefined);
  for (const removed of ['usageHeading', 'limitHeading', 'limitLabel', 'limitHint', 'invalidLimit', 'savedDailyLimit', 'cycleHeading']) {
    assert.equal(dictionaries.zh[removed], undefined, `zh.${removed} should be removed`);
    assert.equal(dictionaries.en[removed], undefined, `en.${removed} should be removed`);
  }
});
