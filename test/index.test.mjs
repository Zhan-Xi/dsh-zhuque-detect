import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import vm from 'node:vm';

import { apply } from '../index.js';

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
    assert.equal(route.kind, 'prefix');
    assert.equal(route.path, '/api/zhuque-detect');
    assert.equal(typeof route.handler, 'function');
  });
});

test('sends inline text with detailed per-segment output and counts one successful use', async () => {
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
      assert.equal(result.daily.used, 1);
      assert.equal(result.daily.limit, 20);
      assert.equal(result.daily.remaining, 19);
      assert.equal(result.daily.unlimited, false);
      assert.equal(result.daily.date, shanghaiDate());
      assert.ok(!Number.isNaN(Date.parse(result.checked_at)));
      const saved = await readState(home);
      assert.equal(saved.dailyLimit, 20);
      assert.equal(saved.usage.count, 1);
      assert.equal(saved.usage.date, shanghaiDate());
      const rendered = tool.output.render({}, result);
      assert.match(rendered[0].text, /朱雀文本检测报告/);
      assert.match(rendered[0].text, /【逐段明细】/);
      assert.match(rendered[0].text, /第一段/);
      assert.match(rendered[0].text, /今日已用 1 \/ 20 次，剩余 19 次/);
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
        assert.equal(result.daily.used, 1);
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
        assert.equal(second.daily.used, 1);
        const third = await tool.execute({ path: '章节.txt', line: 3 }, exec);
        assert.equal(third.source, 'file:章节.txt#L3');
        assert.equal(third.chars, 3);
        assert.equal(third.daily.used, 2);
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

test('missing key does not call fetch or consume the daily quota', async () => {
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

test('HTTP failure redacts the key and returns the reserved daily use', async () => {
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
        const state = await readState(home);
        assert.equal(state.usage.count, 0);
      });
    } finally {
      globalThis.fetch = oldFetch;
    }
  });
});

test('enforces the daily limit and refuses before calling fetch when exhausted', async () => {
  await withHome(async home => {
    await writeState(home, { version: 1, dailyLimit: 1, usage: { date: shanghaiDate(), count: 0 } });
    const oldFetch = globalThis.fetch;
    let fetchCount = 0;
    globalThis.fetch = async () => {
      fetchCount += 1;
      return jsonResponse(successBody());
    };
    try {
      await withKey('test-key', async () => {
        const { tool } = createHarness();
        const first = await tool.execute({ text: '第一次' }, exec);
        assert.equal(first.daily.used, 1);
        assert.equal(first.daily.remaining, 0);
        await assert.rejects(
          () => tool.execute({ text: '第二次' }, exec),
          error => error.message.includes('今日朱雀检测次数已用完')
            && error.message.includes('1/1')
            && error.message.includes('DSH 设置 → 朱雀检测'),
        );
        assert.equal(fetchCount, 1);
        const state = await readState(home);
        assert.equal(state.usage.count, 1);
      });
    } finally {
      globalThis.fetch = oldFetch;
    }
  });
});

test('resets the count on a new Asia/Shanghai day and supports unlimited mode', async () => {
  await withHome(async home => {
    await writeState(home, { version: 1, dailyLimit: 1, usage: { date: '2000-01-01', count: 99 } });
    const oldFetch = globalThis.fetch;
    globalThis.fetch = async () => jsonResponse(successBody());
    try {
      await withKey('test-key', async () => {
        const { tool } = createHarness();
        const result = await tool.execute({ text: '新的一天' }, exec);
        assert.equal(result.daily.date, shanghaiDate());
        assert.equal(result.daily.used, 1);
        assert.equal(result.daily.remaining, 0);
        await writeState(home, { version: 1, dailyLimit: 0, usage: { date: shanghaiDate(), count: 5 } });
        const { tool: unlimitedTool } = createHarness();
        const unlimited = await unlimitedTool.execute({ text: '不限制' }, exec);
        assert.equal(unlimited.daily.unlimited, true);
        assert.equal(unlimited.daily.used, 6);
        assert.equal(unlimited.daily.remaining, -1);
        assert.match(unlimitedTool.output.render({}, unlimited)[0].text, /不限制次数/);
      });
    } finally {
      globalThis.fetch = oldFetch;
    }
  });
});

test('refuses oversized text instead of silently truncating it and does not consume quota', async () => {
  await withHome(async home => {
    const { tool } = createHarness({ config: { maxChars: 5 } });
    await assert.rejects(
      () => tool.execute({ text: '123456' }, exec),
      error => error.message.includes('超过本工具上限 5'),
    );
    await assert.rejects(() => fs.access(statePath(home)));
  });
});

test('settings GET reports masked key state and today usage without exposing a key', async () => {
  await withHome(async () => {
    const credentials = fakeCredentials({ value: 'super-secret-key', info: { masked: 'supe…-key' } });
    const { route } = createHarness({ credentials });
    const answer = await callSettings(route);
    assert.equal(answer.status, 200);
    assert.equal(answer.body.ok, true);
    assert.equal(answer.body.dailyLimit, 20);
    assert.equal(answer.body.usage.date, shanghaiDate());
    assert.equal(answer.body.usage.used, 0);
    assert.equal(answer.body.usage.remaining, 20);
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
        body: { dailyLimit: 1, apiKey: 'attacker-key' },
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

test('settings POST saves a new key through credentials and updates the daily limit', async () => {
  await withHome(async home => {
    const credentials = fakeCredentials({ value: undefined });
    const { route } = createHarness({ credentials });
    const answer = await callSettings(route, {
      method: 'POST',
      body: { dailyLimit: 5, apiKey: '  new-secret-key  ' },
    });
    assert.equal(answer.status, 200);
    assert.equal(answer.body.dailyLimit, 5);
    assert.equal(answer.body.usage.limit, 5);
    assert.deepEqual(answer.body.saved, { apiKey: true, dailyLimit: true });
    assert.equal(answer.body.apiKey.configured, true);
    assert.equal(credentials.calls.length, 1);
    assert.deepEqual(credentials.calls[0], { action: 'set', ref: 'MAKERS_MODELS_KEY', value: 'new-secret-key' });
    assert.ok(!JSON.stringify(answer.body).includes('new-secret-key'));
    const state = await readState(home);
    assert.equal(state.dailyLimit, 5);
    assert.equal(state.usage.count, 0);

    const limitOnly = await callSettings(route, { method: 'POST', body: { dailyLimit: 0 } });
    assert.equal(limitOnly.status, 200);
    assert.deepEqual(limitOnly.body.saved, { apiKey: false, dailyLimit: true });
    assert.equal(limitOnly.body.usage.unlimited, true);
    assert.equal(credentials.calls.length, 1);
  });
});

test('settings POST validates inputs before writing anything', async () => {
  await withHome(async () => {
    const credentials = fakeCredentials({ value: undefined });
    const { route } = createHarness({ credentials });
    const badLimit = await callSettings(route, { method: 'POST', body: { dailyLimit: 1001, apiKey: 'ok-key' } });
    assert.equal(badLimit.status, 400);
    assert.match(badLimit.body.error, /0 到 1000/);
    assert.equal(credentials.calls.length, 0);

    const badKey = await callSettings(route, { method: 'POST', body: { dailyLimit: 5, apiKey: 'bad key' } });
    assert.equal(badKey.status, 400);
    assert.match(badKey.body.error, /ASCII/);
    assert.equal(credentials.calls.length, 0);

    const empty = await callSettings(route, { method: 'POST', body: { apiKey: '   ' } });
    assert.equal(empty.status, 400);
    assert.match(empty.body.error, /没有可保存的更改/);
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
  const pluginCtx = {
    locale: {
      bind: ns => key => key,
      register(ns, dictionaries) {
        assert.equal(ns, 'zhuque.detect');
        assert.ok(dictionaries.zh && dictionaries.en);
        assert.deepEqual(Object.keys(dictionaries.zh).sort(), Object.keys(dictionaries.en).sort());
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
});
