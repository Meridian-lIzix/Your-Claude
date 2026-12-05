'use strict';

(function () {
  const KEY = 'chats-provider';
  const PROVIDERS = {
    claude: {
      id: 'claude',
      name: 'Claude Code',
      product: 'Your Claude',
      logo: '/claude-logo.jpg',
      alt: 'Claude',
      assistant: 'Claude',
      sideSubtitle: '对话历史可视化',
      emptyHtml: '左侧列表中的每条记录都是一次 Claude Code 会话。<br/>点击即可在此处查看完整的对话历史。',
      dashSub: '所有 Claude Code 对话的 Token 用量与消费总览',
      usageSub: 'Anthropic 官方额度与本地对话统计',
      quotaHint: '请检查 Claude OAuth 凭证或网络连接',
      receiptPrefix: 'ClaudeCode-Receipt-',
      receiptAlt: 'Claude Code 账单',
      receiptStore: 'CLAUDE CODE',
      receiptVendor: 'ANTHROPIC',
      receiptCode: 'CC',
      receiptMachine: 'CLAUDE CODE · THERMAL',
      factory: 'Claude',
      title: 'Your Claude',
      identityLabel: '本地 Claude 账户信息',
    },
    grok: {
      id: 'grok',
      name: 'Grok',
      product: 'Your Grok',
      logo: '/grok-logo.png',
      alt: 'Grok',
      assistant: 'Grok',
      sideSubtitle: 'Grok Build 对话历史',
      emptyHtml: '左侧列表中的每条记录都是一次 Grok Build 会话。<br/>点击即可在此处查看完整的对话历史。',
      dashSub: '所有 Grok Build 对话的 Token 用量与消费总览',
      usageSub: 'Grok 本地会话统计',
      quotaHint: '本机没有 Grok 官方额度文件，下面仍是本地会话统计',
      receiptPrefix: 'Grok-Receipt-',
      receiptAlt: 'Grok 账单',
      receiptStore: 'GROK',
      receiptVendor: 'xAI',
      receiptCode: 'GK',
      receiptMachine: 'GROK · THERMAL',
      factory: 'Grok',
      title: 'Your Grok',
      identityLabel: '本地 Grok 账户信息',
    },
    agy: {
      id: 'agy',
      name: 'Gemini (AGY)',
      product: 'Your Gemini',
      logo: '/gemini-logo.svg?v=20261127-agy2',
      alt: 'Gemini',
      assistant: 'Gemini',
      sideSubtitle: 'Antigravity 对话历史',
      emptyHtml: '左侧列表中的每条记录都是一次 Antigravity (Gemini) 会话。<br/>点击即可在此处查看完整的对话历史。',
      dashSub: '所有 Antigravity (Gemini) 对话的 Token 用量与消费总览',
      usageSub: 'Antigravity 本地会话统计',
      quotaHint: '本机没有 Gemini / AGY 官方额度文件，下面仍是本地会话统计',
      receiptPrefix: 'Gemini-AGY-Receipt-',
      receiptAlt: 'Gemini (AGY) 账单',
      receiptStore: 'GEMINI · AGY',
      receiptVendor: 'GOOGLE',
      receiptCode: 'GM',
      receiptMachine: 'GEMINI · THERMAL',
      factory: 'Gemini',
      title: 'Your Gemini',
      identityLabel: '本地 Gemini (AGY) 账户信息',
    },
  };

  function currentId() {
    const saved = localStorage.getItem(KEY);
    return PROVIDERS[saved] ? saved : 'claude';
  }

  function apply(id) {
    const provider = PROVIDERS[id] || PROVIDERS.claude;
    document.documentElement.dataset.provider = provider.id;
    document.title = provider.title;
    const logo = document.getElementById('brandLogo');
    if (logo) {
      logo.src = provider.logo;
      logo.alt = provider.alt;
    }
    const name = document.getElementById('brandName');
    if (name) name.textContent = provider.product;
    const title = document.getElementById('sideTitle');
    if (title) title.textContent = provider.name;
    const subtitle = document.getElementById('sideSubtitle');
    if (subtitle) subtitle.textContent = provider.sideSubtitle;
    const empty = document.getElementById('emptyCopy');
    if (empty) empty.innerHTML = provider.emptyHtml;
    const home = document.getElementById('brandHome');
    if (home) home.setAttribute('aria-label', provider.product);
    document.querySelectorAll('#providerMenu [data-provider]').forEach((button) => {
      button.setAttribute('aria-checked', button.dataset.provider === provider.id ? 'true' : 'false');
    });
    window.ChatsApp.provider = provider;
    window.ChatsApp.providerId = provider.id;
  }

  const origFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    try {
      const raw = typeof input === 'string' ? input : (input && input.url);
      if (raw && raw.indexOf('/api/') === 0) {
        const url = new URL(raw, location.origin);
        if (!url.searchParams.has('provider')) url.searchParams.set('provider', currentId());
        const next = url.pathname + url.search;
        if (typeof input === 'string') input = next;
        else input = new Request(next, input);
      }
    } catch (_) {}
    return origFetch(input, init);
  };

  function setOpen(open) {
    const menu = document.getElementById('providerMenu');
    const button = document.getElementById('providerLogoBtn');
    if (!menu || !button) return;
    menu.hidden = !open;
    button.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  window.ChatsApp = window.ChatsApp || {};
  window.ChatsApp.providers = PROVIDERS;
  window.ChatsApp.providerId = currentId();
  window.ChatsApp.setProvider = function (id) {
    if (!PROVIDERS[id] || id === currentId()) {
      setOpen(false);
      return;
    }
    localStorage.setItem(KEY, id);
    apply(id);
    setOpen(false);
    window.dispatchEvent(new CustomEvent('chats-provider-change', { detail: id }));
  };

  apply(currentId());

  const button = document.getElementById('providerLogoBtn');
  if (button) {
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const menu = document.getElementById('providerMenu');
      setOpen(menu && menu.hidden);
    });
  }
  document.querySelectorAll('#providerMenu [data-provider]').forEach((item) => {
    item.addEventListener('click', () => window.ChatsApp.setProvider(item.dataset.provider));
  });
  document.addEventListener('click', (event) => {
    const menu = document.getElementById('providerMenu');
    if (!menu || menu.hidden) return;
    if (event.target.closest('#providerMenu') || event.target.closest('#providerLogoBtn')) return;
    setOpen(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') setOpen(false);
  });
})();
