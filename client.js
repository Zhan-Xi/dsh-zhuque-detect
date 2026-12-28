window.__ModuleLoader__.load({
  id: 'dsh-zhuque-detect',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useState } = React;

    const NS = 'zhuque.detect';
    const API_URL = '/api/zhuque-detect/settings';
    const MAX_DAILY_LIMIT = 1000;

    const zh = {
      title: '朱雀检测',
      intro: '用腾讯云 EdgeOne Makers 的朱雀文本模型检测 AI 生成倾向。API Key 只写入 DSH 凭据，不会写进配置文件，也不会在设置页回显完整值。',
      loading: '正在读取设置…',
      loadError: '读取设置失败：{message}',
      retry: '重试',
      usageHeading: '今日使用情况',
      dateNote: '{date} · 北京时间自然日',
      usageUnlimited: '今日已用 {used} 次（不限制次数）',
      usageLimited: '今日已用 {used} / {limit} 次，剩余 {remaining} 次',
      usageHint: '只统计成功完成的检测；输入错误、Key 无效或接口失败时自动返还次数。',
      keyHeading: 'API Key',
      keyConfigured: '已配置 Key',
      keyMissing: '尚未配置 Key',
      keyMasked: '已保存：{masked}（来源：{source}）',
      keySource: '来源：{source}',
      sourceFile: 'DSH 凭据文件',
      sourceEnv: '环境变量',
      sourceDotEnv: '.env 文件',
      keyInputLabel: '新的 API Key',
      keyPlaceholder: '留空表示不修改；粘贴新 Key 可替换',
      showKey: '显示',
      hideKey: '隐藏',
      keyHint: '这里用的是 Makers API Key，不是腾讯云 SecretId / SecretKey。',
      keyLink: '到 EdgeOne 控制台创建 API Key',
      limitHeading: '使用额度',
      limitLabel: '每日使用次数上限',
      limitUnit: '次 / 天',
      limitHint: '0 表示不限制，最多 1000。按北京时间自然日重置；保存后立即生效。',
      save: '保存设置',
      saving: '保存中…',
      savedLimit: '设置已保存，每日次数上限已更新。',
      savedBoth: '设置已保存，API Key 和每日次数上限已更新。',
      noChanges: '没有需要保存的更改。',
      invalidLimit: '每日使用次数必须是 0 到 1000 之间的整数。',
      invalidKey: 'API Key 只能包含可见 ASCII 字符，不能有空格或换行，也不要带引号或变量名。',
      saveFailed: '保存失败：{message}',
      privacyNote: '每次检测会把所选文本发送到腾讯云网关并消耗 Makers 额度；结果为概率判断，不是鉴定结论。',
    };

    const en = {
      title: 'Zhuque detection',
      intro: 'Checks AI-writing likelihood with Tencent EdgeOne Makers Zhuque text model. The API key is written only to DSH credentials; it never enters plugin config or appears in full on this page.',
      loading: 'Loading settings…',
      loadError: 'Could not load settings: {message}',
      retry: 'Retry',
      usageHeading: 'Today’s usage',
      dateNote: '{date} · Asia/Shanghai calendar day',
      usageUnlimited: '{used} checks used today (unlimited)',
      usageLimited: '{used} / {limit} checks used today, {remaining} remaining',
      usageHint: 'Only successful checks count. Invalid input, a bad key, or an API failure returns the reserved check automatically.',
      keyHeading: 'API key',
      keyConfigured: 'Key configured',
      keyMissing: 'Key not configured',
      keyMasked: 'Saved: {masked} (source: {source})',
      keySource: 'Source: {source}',
      sourceFile: 'DSH credential file',
      sourceEnv: 'environment variable',
      sourceDotEnv: '.env file',
      keyInputLabel: 'New API key',
      keyPlaceholder: 'Leave blank to keep it; paste a new key to replace it',
      showKey: 'Show',
      hideKey: 'Hide',
      keyHint: 'Use a Makers API key, not a Tencent Cloud SecretId / SecretKey.',
      keyLink: 'Create an API key in the EdgeOne console',
      limitHeading: 'Usage quota',
      limitLabel: 'Daily check limit',
      limitUnit: 'checks / day',
      limitHint: '0 means unlimited; maximum 1000. Resets each Asia/Shanghai calendar day and applies immediately after saving.',
      save: 'Save settings',
      saving: 'Saving…',
      savedLimit: 'Saved. The daily limit has been updated.',
      savedBoth: 'Saved. The API key and daily limit have been updated.',
      noChanges: 'There are no changes to save.',
      invalidLimit: 'The daily limit must be a whole number from 0 to 1000.',
      invalidKey: 'The API key must be visible ASCII without spaces, line breaks, quotes, or a variable name.',
      saveFailed: 'Save failed: {message}',
      privacyNote: 'Each check sends the selected text to Tencent Cloud and uses Makers quota. The result is a model estimate, not proof.',
    };

    function format(t, key, values) {
      let text = String(t(key));
      if (values) {
        for (const [name, value] of Object.entries(values)) {
          text = text.split(`{${name}}`).join(String(value));
        }
      }
      return text;
    }

    function sourceLabel(t, source) {
      if (source === 'file') return t('sourceFile');
      if (source === 'env') return t('sourceEnv');
      if (typeof source === 'string' && source.endsWith('-env')) return t('sourceDotEnv');
      return source || 'DSH';
    }

    async function apiJson(method, body) {
      const response = await fetch(API_URL, {
        method,
        credentials: 'same-origin',
        headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      let payload;
      try {
        payload = await response.json();
      } catch {
        throw new Error(`HTTP ${response.status}`);
      }
      if (!response.ok || payload?.ok === false) {
        throw new Error(payload?.error || `HTTP ${response.status}`);
      }
      return payload;
    }

    const CSS = `
      .zq-root { display: flex; flex-direction: column; gap: 16px; padding: 4px 0 24px; color: var(--dsw-alias-label-primary); font-size: 14px; line-height: 1.5; }
      .zq-root * { box-sizing: border-box; }
      .zq-head { display: flex; flex-direction: column; gap: 6px; }
      .zq-title { margin: 0; font-size: 20px; line-height: 1.35; font-weight: 600; }
      .zq-desc { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 1.6; }
      .zq-card { display: flex; flex-direction: column; gap: 10px; padding: 16px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; background: var(--dsw-alias-bg-layer-1); }
      .zq-card-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
      .zq-card h3 { margin: 0; font-size: 14px; line-height: 1.4; font-weight: 600; }
      .zq-chip { padding: 2px 8px; border-radius: 999px; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); font-size: 12px; white-space: nowrap; }
      .zq-usage-line { font-size: 16px; line-height: 1.45; font-weight: 600; font-variant-numeric: tabular-nums; }
      .zq-bar { height: 8px; overflow: hidden; border-radius: 999px; background: var(--dsw-alias-bg-layer-2); }
      .zq-bar-fill { height: 100%; border-radius: inherit; transition: width .2s ease; }
      .zq-label { margin-top: 2px; font-size: 13px; font-weight: 500; }
      .zq-input { width: 100%; min-height: 36px; padding: 7px 10px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; outline: none; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font: inherit; font-size: 14px; line-height: 1.4; }
      .zq-input::placeholder { color: var(--dsw-alias-label-secondary); opacity: .78; }
      .zq-input:focus-visible { border-color: var(--dsw-alias-brand-primary); box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-brand-primary) 22%, transparent); }
      .zq-input:disabled { opacity: .6; cursor: not-allowed; }
      .zq-key-row, .zq-limit-row { display: flex; align-items: center; gap: 8px; }
      .zq-limit-input { max-width: 160px; font-variant-numeric: tabular-nums; }
      .zq-unit { color: var(--dsw-alias-label-secondary); font-size: 13px; }
      .zq-hint { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.6; }
      .zq-link { color: var(--dsw-alias-brand-primary); text-decoration: underline; text-underline-offset: 2px; border-radius: 2px; }
      .zq-link:hover { opacity: .8; }
      .zq-link:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
      .zq-status-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 13px; }
      .zq-dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; }
      .zq-dot-on { background: var(--dsw-alias-state-success-primary); }
      .zq-dot-off { background: var(--dsw-alias-state-error-primary); }
      .zq-muted { color: var(--dsw-alias-label-secondary); font-size: 12px; }
      .zq-actions { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
      .zq-privacy { flex: 1 1 260px; }
      .zq-btn { display: inline-flex; align-items: center; justify-content: center; min-height: 34px; padding: 6px 14px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; font-weight: 500; line-height: 1.4; white-space: nowrap; cursor: pointer; }
      .zq-btn:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2); }
      .zq-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
      .zq-btn:disabled { opacity: .55; cursor: not-allowed; }
      .zq-btn-primary { border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-brand-primary); }
      .zq-btn-primary:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, var(--dsw-alias-bg-layer-1)); }
      .zq-btn-ghost { flex: 0 0 auto; }
      .zq-inline-notice { flex: 1 1 260px; font-size: 13px; line-height: 1.5; }
      .zq-notice-success { color: var(--dsw-alias-state-success-primary); }
      .zq-notice-error { color: var(--dsw-alias-state-error-primary); }
      .zq-notice-info { color: var(--dsw-alias-label-secondary); }
      .zq-error { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; color: var(--dsw-alias-state-error-primary); font-size: 13px; }
      @media (max-width: 480px) {
        .zq-card { padding: 14px; }
        .zq-key-row { flex-wrap: wrap; }
        .zq-input { min-height: 44px; font-size: 16px; }
        .zq-btn, .zq-btn-ghost { min-height: 44px; }
      }
    `;

    function SettingsIcon({ size = 16 }) {
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.8,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
      },
        h('circle', { cx: 10.5, cy: 10.5, r: 6.5 }),
        h('path', { d: 'M15.5 15.5 21 21' }),
        h('path', { d: 'M7.5 9.5h6M7.5 12.5h4' }),
      );
    }

    function apply(ctx) {
      const t = ctx.locale.bind(NS);
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'zhuque-detect: locale');

      function SettingsPage() {
        const [data, setData] = useState(null);
        const [loading, setLoading] = useState(true);
        const [loadError, setLoadError] = useState('');
        const [limitInput, setLimitInput] = useState('');
        const [keyInput, setKeyInput] = useState('');
        const [showKey, setShowKey] = useState(false);
        const [saving, setSaving] = useState(false);
        const [notice, setNotice] = useState(null);

        const refresh = useCallback(async () => {
          setLoading(true);
          setLoadError('');
          try {
            const payload = await apiJson('GET');
            setData(payload);
            setLimitInput(String(payload.dailyLimit));
            setNotice(null);
          } catch (error) {
            setLoadError(error?.message || String(error));
          } finally {
            setLoading(false);
          }
        }, []);

        useEffect(() => {
          refresh();
        }, [refresh]);

        async function onSubmit(event) {
          event.preventDefault();
          if (saving) return;
          const trimmedLimit = String(limitInput).trim();
          const limit = trimmedLimit === '' ? Number.NaN : Number(trimmedLimit);
          if (!Number.isInteger(limit) || limit < 0 || limit > MAX_DAILY_LIMIT) {
            setNotice({ kind: 'error', text: t('invalidLimit') });
            return;
          }
          const key = keyInput.trim();
          if (key !== '' && (!/^[\x21-\x7E]+$/.test(key) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(key) || /^(['"]).*\1$/.test(key))) {
            setNotice({ kind: 'error', text: t('invalidKey') });
            return;
          }
          if (key === '' && limit === data.dailyLimit) {
            setNotice({ kind: 'info', text: t('noChanges') });
            return;
          }
          setSaving(true);
          setNotice(null);
          try {
            const body = { dailyLimit: limit };
            if (key !== '') body.apiKey = key;
            const payload = await apiJson('POST', body);
            setData(payload);
            setLimitInput(String(payload.dailyLimit));
            setKeyInput('');
            setShowKey(false);
            setNotice({ kind: 'success', text: t(key !== '' ? 'savedBoth' : 'savedLimit') });
          } catch (error) {
            setNotice({ kind: 'error', text: format(t, 'saveFailed', { message: error?.message || String(error) }) });
          } finally {
            setSaving(false);
          }
        }

        if (loading && !data) {
          return h('div', { className: 'zq-root' }, h('style', null, CSS), h('div', { className: 'zq-muted' }, t('loading')));
        }
        if (!data) {
          return h('div', { className: 'zq-root' },
            h('style', null, CSS),
            h('div', { className: 'zq-error', role: 'alert' },
              h('span', null, format(t, 'loadError', { message: loadError || '—' })),
              h('button', { type: 'button', className: 'zq-btn', onClick: refresh }, t('retry')),
            ),
          );
        }

        const usage = data.usage;
        const usagePercent = usage.unlimited ? 0 : Math.min(100, usage.limit > 0 ? (usage.used / usage.limit) * 100 : 0);
        const barColor = usagePercent >= 100
          ? 'var(--dsw-alias-state-error-primary)'
          : usagePercent >= 80
            ? 'var(--dsw-alias-state-warn-primary)'
            : 'var(--dsw-alias-brand-primary)';
        const usageLine = usage.unlimited
          ? format(t, 'usageUnlimited', { used: usage.used })
          : format(t, 'usageLimited', { used: usage.used, limit: usage.limit, remaining: usage.remaining });
        const apiKey = data.apiKey;
        const keyDetail = apiKey.configured
          ? (apiKey.masked
            ? format(t, 'keyMasked', { masked: apiKey.masked, source: sourceLabel(t, apiKey.source) })
            : format(t, 'keySource', { source: sourceLabel(t, apiKey.source) }))
          : '';

        return h('div', { className: 'zq-root' },
          h('style', null, CSS),
          h('div', { className: 'zq-head' },
            h('h2', { className: 'zq-title' }, t('title')),
            h('p', { className: 'zq-desc' }, t('intro')),
          ),
          h('section', { className: 'zq-card' },
            h('div', { className: 'zq-card-head' },
              h('h3', null, t('usageHeading')),
              h('span', { className: 'zq-chip' }, format(t, 'dateNote', { date: usage.date })),
            ),
            h('div', { className: 'zq-usage-line' }, usageLine),
            !usage.unlimited && h('div', {
              className: 'zq-bar',
              role: 'progressbar',
              'aria-label': t('usageHeading'),
              'aria-valuemin': 0,
              'aria-valuemax': Math.max(usage.limit, usage.used),
              'aria-valuenow': usage.used,
              'aria-valuetext': usageLine,
            }, h('div', { className: 'zq-bar-fill', style: { width: `${usagePercent}%`, backgroundColor: barColor } })),
            h('p', { className: 'zq-hint' }, t('usageHint')),
          ),
          h('form', { className: 'zq-form', onSubmit, noValidate: true },
            h('div', { style: { display: 'flex', flexDirection: 'column', gap: '16px' } },
              h('section', { className: 'zq-card' },
                h('h3', null, t('keyHeading')),
                h('div', { className: 'zq-status-row' },
                  h('span', { className: `zq-dot ${apiKey.configured ? 'zq-dot-on' : 'zq-dot-off'}`, 'aria-hidden': 'true' }),
                  h('span', null, apiKey.configured ? t('keyConfigured') : t('keyMissing')),
                  keyDetail && h('span', { className: 'zq-muted' }, keyDetail),
                ),
                h('label', { className: 'zq-label', htmlFor: 'zq-api-key' }, t('keyInputLabel')),
                h('div', { className: 'zq-key-row' },
                  h('input', {
                    id: 'zq-api-key',
                    className: 'zq-input',
                    type: showKey ? 'text' : 'password',
                    value: keyInput,
                    placeholder: t('keyPlaceholder'),
                    autoComplete: 'new-password',
                    spellCheck: false,
                    autoCapitalize: 'off',
                    disabled: saving,
                    onChange: event => {
                      setKeyInput(event.target.value);
                      setNotice(null);
                    },
                  }),
                  h('button', {
                    type: 'button',
                    className: 'zq-btn zq-btn-ghost',
                    disabled: saving || keyInput === '',
                    'aria-label': showKey ? t('hideKey') : t('showKey'),
                    onClick: () => setShowKey(value => !value),
                  }, showKey ? t('hideKey') : t('showKey')),
                ),
                h('p', { className: 'zq-hint' },
                  t('keyHint'),
                  ' ',
                  h('a', {
                    className: 'zq-link',
                    href: 'https://console.cloud.tencent.com/edgeone/makers?tab=models&subTab=apikey',
                    target: '_blank',
                    rel: 'noopener noreferrer',
                  }, t('keyLink')),
                ),
              ),
              h('section', { className: 'zq-card' },
                h('h3', null, t('limitHeading')),
                h('label', { className: 'zq-label', htmlFor: 'zq-daily-limit' }, t('limitLabel')),
                h('div', { className: 'zq-limit-row' },
                  h('input', {
                    id: 'zq-daily-limit',
                    className: 'zq-input zq-limit-input',
                    type: 'number',
                    min: 0,
                    max: MAX_DAILY_LIMIT,
                    step: 1,
                    inputMode: 'numeric',
                    value: limitInput,
                    disabled: saving,
                    onChange: event => {
                      setLimitInput(event.target.value);
                      setNotice(null);
                    },
                  }),
                  h('span', { className: 'zq-unit' }, t('limitUnit')),
                ),
                h('p', { className: 'zq-hint' }, t('limitHint')),
              ),
            ),
            h('div', { className: 'zq-actions', style: { marginTop: '14px' } },
              h('button', { type: 'submit', className: 'zq-btn zq-btn-primary', disabled: saving }, saving ? t('saving') : t('save')),
              h('span', { className: 'zq-hint zq-privacy' }, t('privacyNote')),
            ),
            notice && h('div', {
              className: `zq-inline-notice zq-notice-${notice.kind}`,
              role: notice.kind === 'error' ? 'alert' : 'status',
              style: { marginTop: '8px' },
            }, notice.text),
          ),
        );
      }

      ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: 'zhuque-detect',
        order: 85,
        label: () => t('title'),
        locale: NS,
      }, SettingsPage));

      ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
        name: 'settings.section.icon',
        id: 'zhuque-detect',
        order: 85,
        label: () => t('title'),
        locale: NS,
      }, SettingsIcon));
    }

    return { inject: ['slots', 'locale'], apply };
  },
});
