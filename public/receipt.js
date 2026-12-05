'use strict';

(function () {
  const CC = () => window.ChatsCharts || {};
  const APP = () => window.ChatsApp || {};
  const I = (name, size) => (window.ChatsIcons ? window.ChatsIcons.ic(name, size || 16) : '');

  function esc(s) {
    if (APP().esc) return APP().esc(s);
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function toast(msg) { if (APP().toast) APP().toast(msg); }
  function fmtNum(n) { return (CC().fmtNum ? CC().fmtNum(n) : String(Math.round(+n || 0))); }
  function fmtUsd(n) { return (CC().fmtUsd ? CC().fmtUsd(n) : '$' + (+n || 0).toFixed(4)); }

  function grp(n) {
    n = Math.round(+n || 0);
    return n.toLocaleString('en-US');
  }

  function p2(x) { return String(x).padStart(2, '0'); }

  function fmtDur(ms) {
    const s = Math.round(Math.max(0, +ms || 0) / 1000);
    if (s < 60) return s + 's';
    const m = Math.floor(s / 60);
    if (m < 60) return m + 'm';
    const h = Math.floor(m / 60);
    if (h < 24) return h + 'h ' + p2(m % 60) + 'm';
    const dd = Math.floor(h / 24);
    return dd + 'd ' + (h % 24) + 'h';
  }

  function localStamp(d) {
    return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) +
      ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds());
  }
  function compactDate(d) {
    return '' + d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate());
  }
  function compactTime(d) {
    return '' + p2(d.getHours()) + p2(d.getMinutes()) + p2(d.getSeconds());
  }
  function isoDate(d) {
    return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
  }

  function hashId(id) {
    let h = 0x811c9dc5;
    const s = String(id || '');
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h >>> 0;
  }
  function hex6(id) {
    const h = hashId(id);
    return (h >>> 0).toString(16).toUpperCase().padStart(8, '0').slice(-6);
  }
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function reduceMotion() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  let current = null;
  let printing = false;
  let conversationRequest = null;
  let conversationRequestId = 0;

  function cancel(clearHud) {
    const pending = !!conversationRequest;
    conversationRequestId++;
    if (conversationRequest) conversationRequest.abort();
    conversationRequest = null;
    if (clearHud || pending) {
      current = null;
      const hud = document.getElementById('convHud');
      if (hud) hud.innerHTML = '';
    }
    return pending;
  }

  async function onConversation(meta) {
    const hud = document.getElementById('convHud');
    if (!hud) return;
    const requestId = ++conversationRequestId;
    if (conversationRequest) conversationRequest.abort();
    const controller = new AbortController();
    conversationRequest = controller;
    current = null;
    hud.innerHTML = hudShell('<div class="rcpt-loading">正在结算本次对话用量…</div>');

    let data;
    try {
      const r = await fetch('/api/conversation-cost?project=' +
        encodeURIComponent(meta.project) + '&id=' + encodeURIComponent(meta.id), {
        signal: controller.signal,
      });
      if (!r.ok) throw new Error('cost ' + r.status);
      data = await r.json();
      if (requestId !== conversationRequestId) return;
      if (data.currency && CC().setCurrency) CC().setCurrency(data.currency);
    } catch (e) {
      if (e.name === 'AbortError' || requestId !== conversationRequestId) return;
      hud.innerHTML = hudShell('<div class="rcpt-loading">用量数据暂不可用</div>');
      return;
    } finally {
      if (conversationRequest === controller) conversationRequest = null;
    }
    if (requestId !== conversationRequestId) return;
    current = data;
    renderHud(hud, data);
  }

  function hudShell(inner) {
    return '<div class="rcpt-hud">' +
      '<div class="rcpt-head">' +
        '<span class="rcpt-spark" aria-hidden="true">' + I('sparkles', 17) + '</span>' +
        '<span class="rcpt-title">本次对话消耗</span>' +
      '</div>' + inner + '</div>';
  }

  function chip(label, value, mod) {
    return '<div class="rcpt-chip' + (mod ? ' ' + mod : '') + '">' +
      '<span class="rcpt-cl">' + esc(label) + '</span>' +
      '<span class="rcpt-cv">' + value + '</span></div>';
  }

  function renderHud(hud, d) {
    const t = d.tokens || {};
    const cat = CC().CATEGORY || {};
    const lab = (k, fb) => (cat[k] && cat[k].label) || fb;
    const dur = (d.createdAt && d.updatedAt) ? (Date.parse(d.updatedAt) - Date.parse(d.createdAt)) : 0;
    const denom = (t.input || 0) + (t.cacheRead || 0) + (t.cacheWrite || 0);
    const hit = denom > 0 ? (t.cacheRead || 0) / denom : 0;

    const grid =
      chip(lab('input', '输入'), fmtNum(t.input)) +
      chip(lab('output', '输出'), fmtNum(t.output)) +
      chip(lab('cacheRead', '缓存读取'), fmtNum(t.cacheRead)) +
      chip(lab('cacheWrite', '缓存写入'), fmtNum(t.cacheWrite)) +
      chip('缓存命中率', (hit * 100).toFixed(1) + '%') +
      chip('合计 Token', fmtNum(t.total), 'is-total') +
      chip('理论消费', '<span class="rcpt-usd">' + esc(fmtUsd(d.cost)) + '</span>', 'is-cost') +
      chip('峰值上下文', fmtNum(d.peakContext)) +
      chip('请求数', grp(d.requests)) +
      chip('平均响应', (Number(d.avgResponseSec) || 0).toFixed(1) + 's') +
      chip('时间跨度', fmtDur(dur)) +
      chip('模型', '<span class="rcpt-model" data-tip="' + esc(d.model) + '">' + esc(d.model) + '</span>', 'is-model');

    hud.innerHTML = hudShell(
      '<div class="rcpt-grid">' + grid + '</div>' +
      '<div class="rcpt-actions">' +
        '<button class="rcpt-print-btn" type="button">打印账单</button>' +
        '<button class="rcpt-full-btn" type="button">' +
          '<span class="rcpt-pico" aria-hidden="true">' + I('arrowRight', 16) + '</span>完整对话</button>' +
      '</div>'
    );
    const btn = hud.querySelector('.rcpt-print-btn');
    if (btn) btn.addEventListener('click', () => onPrint(btn));
    const fullBtn = hud.querySelector('.rcpt-full-btn');
    if (fullBtn) fullBtn.addEventListener('click', () => {
      if (window.ChatsApp && window.ChatsApp.setFullPreview) window.ChatsApp.setFullPreview(true);
    });
  }

  async function onPrint(btn) {
    if (printing || !current) return;
    printing = true;
    if (btn) { btn.disabled = true; btn.classList.add('is-busy'); }

    try {
      const now = new Date();
      const d = current;
      const idHex = hex6(d.id);
      const mark = receiptBrand();
      const receiptId = mark.code + '_' + compactDate(now) + '_' + compactTime(now) + '_' + idHex;
      const filename = ((APP().provider && APP().provider.receiptPrefix) || 'ClaudeCode-Receipt-') + String(d.id || '').slice(0, 8) +
        '-' + compactDate(now) + '-' + compactTime(now) + '.png';

      const canvas = buildReceiptCanvas(d, now, receiptId, mark);

      await playPrintAnimation(canvas);

      try {
        const dataUrl = canvas.toDataURL('image/png');
        const r = await fetch('/api/save-receipt', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ dataUrl: dataUrl, filename: filename }),
        });
        const j = await r.json().catch(() => ({}));
        if (r.ok && j && j.ok) {
          const base = String(j.path || filename).split(/[\\/]/).pop();
          toast('账单已保存到桌面 · ' + base);
        } else {
          toast('账单保存失败：' + ((j && j.error) || ('HTTP ' + r.status)));
        }
      } catch (e) {
        toast('账单保存失败：' + (e && e.message ? e.message : '网络错误'));
      }
    } finally {
      printing = false;
      if (btn) { btn.disabled = false; btn.classList.remove('is-busy'); }
    }
  }

  function receiptBrand() {
    const p = APP().provider || {};
    const grok = p.id === 'grok';
    const agy = p.id === 'agy';
    return {
      grok: grok,
      agy: agy,
      store: p.receiptStore || (grok ? 'GROK' : 'CLAUDE CODE'),
      vendor: p.receiptVendor || (grok ? 'xAI' : 'ANTHROPIC'),
      code: p.receiptCode || (grok ? 'GK' : 'CC'),
      machine: p.receiptMachine || (grok ? 'GROK · THERMAL' : 'CLAUDE CODE · THERMAL'),
    };
  }

  function buildReceiptCanvas(d, now, receiptId, mark) {
    const DPR = 2;
    const W = 380;
    const PAD = 26;
    const innerL = PAD, innerR = W - PAD;
    const t = d.tokens || {};
    const cb = d.costBreakdown || {};
    const cost = Number(d.cost || (cb && cb.total) || 0);
    const currency = String(d.currency || (CC().currency ? CC().currency() : '$') || '$');

    const PAPER = 'oklch(0.966 0.010 88)';
    const INK = 'oklch(0.20 0.006 60)';
    const FAINT = 'oklch(0.44 0.006 60)';
    const MONO = '"Anthropic Mono", ui-monospace, "Cascadia Code", "Consolas", monospace';

    const measure = document.createElement('canvas').getContext('2d');

    const ZIG = 9;
    let y = ZIG + 20;

    function layout(ctx, draw) {
      y = ZIG + 18;

      const logoW = mark && mark.agy ? 68 : mark && mark.grok ? 84 : 96;
      const logoH = mark && mark.agy ? logoW : mark && mark.grok ? logoW * 33 / 35 : logoW * 0.72;
      const lcy = y + logoH / 2;
      if (draw) {
        if (mark && mark.agy) drawGeminiMark(ctx, W / 2, lcy, logoW, INK);
        else if (mark && mark.grok) drawGrokMark(ctx, W / 2, lcy, logoW, INK);
        else drawCrabLogo(ctx, W / 2, lcy, logoW, logoH, INK);
      }
      y += logoH + (mark && mark.agy ? 34 : 14);

      if (draw) {
        ctx.fillStyle = INK;
        ctx.textAlign = 'center';
        drawSpaced(ctx, (mark && mark.store) || 'CLAUDE CODE', W / 2, y, '700 22px ' + MONO, 3);
      }
      y += 24;
      if (draw) {
        ctx.fillStyle = FAINT;
        ctx.font = '12px ' + MONO;
        ctx.textAlign = 'center';
        ctx.fillText('THANK YOU FOR CODING', W / 2, y);
      }
      y += 22;

      line(ctx, draw, 'RECEIPT #:', receiptId, INK, FAINT, MONO, innerL, innerR);
      line(ctx, draw, 'DATE:', localStamp(now), INK, FAINT, MONO, innerL, innerR);
      y += 6;
      divider(ctx, draw, innerL, innerR, INK);

      line(ctx, draw, 'PROVIDER:', (mark && mark.vendor) || 'ANTHROPIC', INK, FAINT, MONO, innerL, innerR);
      line(ctx, draw, 'MODEL:', String(d.model || 'unknown'), INK, FAINT, MONO, innerL, innerR);
      line(ctx, draw, 'CONTEXT USED:', grp(d.peakContext), INK, FAINT, MONO, innerL, innerR);
      y += 4;
      divider(ctx, draw, innerL, innerR, INK);

      rowLR(ctx, draw, 'ITEM', 'TOKENS', INK, MONO, '700 12px', innerL, innerR);
      y += 3;
      rowLR(ctx, draw, 'Input Tokens', grp(t.input), INK, MONO, '13px', innerL, innerR);
      rowLR(ctx, draw, 'Output Tokens', grp(t.output), INK, MONO, '13px', innerL, innerR);
      rowLR(ctx, draw, 'Cache Read Tokens', grp(t.cacheRead), INK, MONO, '13px', innerL, innerR);
      rowLR(ctx, draw, 'Cache Write Tokens', grp(t.cacheWrite), INK, MONO, '13px', innerL, innerR);
      y += 4;
      divider(ctx, draw, innerL, innerR, INK);

      rowLR(ctx, draw, 'TOTAL', grp(t.total) + ' TOKENS', INK, MONO, '700 14px', innerL, innerR);
      y += 4;
      divider(ctx, draw, innerL, innerR, INK);

      if (draw) {
        ctx.fillStyle = INK;
        ctx.textAlign = 'left';
        ctx.font = '700 12px ' + MONO;
        ctx.fillText('COST ESTIMATE', innerL, y);
      }
      y += 18;
      line(ctx, draw, 'PRICE:', currency + cost.toFixed(6), INK, FAINT, MONO, innerL, innerR);
      line(ctx, draw, 'PRICE DATE:', String(d.model || 'unknown') + '  ' + isoDate(now),
        INK, FAINT, MONO, innerL, innerR);
      y += 6;
      divider(ctx, draw, innerL, innerR, INK);

      if (draw) {
        ctx.fillStyle = FAINT;
        ctx.font = '11px ' + MONO;
        ctx.textAlign = 'center';
        ctx.fillText('SNAPSHOT ONLY. TAX NOT INCLUDED.', W / 2, y);
      }
      y += 22;

      const bcH = 46;
      if (draw) drawBarcode(ctx, d.id, innerL, innerR, y, bcH, INK);
      y += bcH + 16;
      if (draw) {
        ctx.fillStyle = INK;
        ctx.font = '11px ' + MONO;
        ctx.textAlign = 'center';
        ctx.fillText(receiptId, W / 2, y);
      }
      y += 16 + ZIG;
    }

    function line(ctx, draw, label, value, ink, faint, mono, L, R) {
      if (draw) {
        ctx.textAlign = 'left'; ctx.fillStyle = faint; ctx.font = '12px ' + mono;
        ctx.fillText(label, L, y);
        ctx.textAlign = 'right'; ctx.fillStyle = ink; ctx.font = '12px ' + mono;

        fitRight(ctx, value, R, L + ctx.measureText(label).width + 8, '12px ' + mono);
      }
      y += 17;
    }
    function rowLR(ctx, draw, left, right, ink, mono, fontSize, L, R) {
      if (draw) {
        ctx.fillStyle = ink;
        ctx.textAlign = 'left'; ctx.font = fontSize + ' ' + mono; ctx.fillText(left, L, y);
        ctx.textAlign = 'right'; ctx.font = fontSize + ' ' + mono; ctx.fillText(right, R, y);
      }
      y += 19;
    }
    function divider(ctx, draw, L, R, ink) {
      if (draw) {
        ctx.save();
        ctx.strokeStyle = ink; ctx.globalAlpha = 0.85; ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath(); ctx.moveTo(L, y); ctx.lineTo(R, y); ctx.stroke();
        ctx.restore();
      }
      y += 12;
    }

    function fitRight(ctx, text, right, minLeft, baseFont) {
      const avail = right - minLeft;
      let size = parseInt(baseFont, 10) || 12;
      ctx.font = baseFont;
      let str = String(text);
      while (ctx.measureText(str).width > avail && size > 8) {
        size -= 1;
        ctx.font = baseFont.replace(/\d+px/, size + 'px');
      }

      if (ctx.measureText(str).width > avail) {
        while (str.length > 4 && ctx.measureText(str + '…').width > avail) str = str.slice(0, -1);
        str += '…';
      }
      ctx.fillText(str, right, y);
    }

    layout(measure, false);
    const totalH = Math.ceil(y);

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(totalH * DPR);
    const ctx = canvas.getContext('2d');
    ctx.scale(DPR, DPR);
    ctx.imageSmoothingEnabled = true;
    ctx.textBaseline = 'alphabetic';

    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, W, totalH);

    drawTorn(ctx, W, totalH, ZIG, PAPER);

    layout(ctx, true);

    canvas._cssW = W;
    canvas._cssH = totalH;
    return canvas;
  }

  function drawSpaced(ctx, text, cx, y, font, spacing) {
    ctx.font = font;
    const chars = String(text).split('');
    let total = 0;
    for (const c of chars) total += ctx.measureText(c).width + spacing;
    total -= spacing;
    let x = cx - total / 2;
    const prev = ctx.textAlign;
    ctx.textAlign = 'left';
    for (const c of chars) {
      ctx.fillText(c, x, y);
      x += ctx.measureText(c).width + spacing;
    }
    ctx.textAlign = prev;
  }

  function drawGeminiMark(ctx, cx, cy, boxW, ink) {
    const vb = 28;
    const scale = boxW / vb;
    const paths = [
      'M14 28C14 26.0633 13.6267 24.2433 12.88 22.54C12.1567 20.8367 11.165 19.355 9.905 18.095C8.645 16.835 7.16333 15.8433 5.46 15.12C3.75667 14.3733 1.93667 14 0 14C1.93667 14 3.75667 13.6383 5.46 12.915C7.16333 12.1683 8.645 11.165 9.905 9.905C11.165 8.645 12.1567 7.16333 12.88 5.46C13.6267 3.75667 14 1.93667 14 0C14 1.93667 14.3617 3.75667 15.085 5.46C15.8317 7.16333 16.835 8.645 18.095 9.905C19.355 11.165 20.8367 12.1683 22.54 12.915C24.2433 13.6383 26.0633 14 28 14C26.0633 14 24.2433 14.3733 22.54 15.12C20.8367 15.8433 19.355 16.835 18.095 18.095C16.835 19.355 15.8317 20.8367 15.085 22.54C14.3617 24.2433 14 26.0633 14 28Z',
    ];
    ctx.save();
    ctx.translate(cx - (vb * scale) / 2, cy - (vb * scale) / 2);
    ctx.scale(scale, scale);
    ctx.fillStyle = ink;
    for (let i = 0; i < paths.length; i++) ctx.fill(new Path2D(paths[i]));
    ctx.restore();
  }

  function drawGrokMark(ctx, cx, cy, boxW, ink) {
    const vbW = 35;
    const vbH = 33;
    const scale = boxW / vbW;
    const paths = [
      'M13.2371 21.0407L24.3186 12.8506C24.8619 12.4491 25.6384 12.6057 25.8973 13.2294C27.2597 16.5185 26.651 20.4712 23.9403 23.1851C21.2297 25.8989 17.4581 26.4941 14.0108 25.1386L10.2449 26.8843C15.6463 30.5806 22.2053 29.6665 26.304 25.5601C29.5551 22.3051 30.562 17.8683 29.6205 13.8673L29.629 13.8758C28.2637 7.99809 29.9647 5.64871 33.449 0.844576C33.5314 0.730667 33.6139 0.616757 33.6964 0.5L29.1113 5.09055V5.07631L13.2343 21.0436',
      'M10.9503 23.0313C7.07343 19.3235 7.74185 13.5853 11.0498 10.2763C13.4959 7.82722 17.5036 6.82767 21.0021 8.2971L24.7595 6.55998C24.0826 6.07017 23.215 5.54334 22.2195 5.17313C17.7198 3.31926 12.3326 4.24192 8.67479 7.90126C5.15635 11.4239 4.0499 16.8403 5.94992 21.4622C7.36924 24.9165 5.04257 27.3598 2.69884 29.826C1.86829 30.7002 1.0349 31.5745 0.36364 32.5L10.9474 23.0341',
    ];
    ctx.save();
    ctx.translate(cx - (vbW * scale) / 2, cy - (vbH * scale) / 2);
    ctx.scale(scale, scale);
    ctx.fillStyle = ink;
    for (let i = 0; i < paths.length; i++) ctx.fill(new Path2D(paths[i]));
    ctx.restore();
  }

  function drawCrabLogo(ctx, cx, cy, logoW, logoH, ink) {
    const Q = {
      ' ': 0, '█': 15,
      '▌': 10, '▐': 5, '▀': 12, '▄': 3,
      '▘': 8, '▝': 4, '▖': 2, '▗': 1,
      '▛': 14, '▜': 13, '▙': 11, '▟': 7,
      '▚': 9, '▞': 6,
    };
    const rows = [
      { s: '▐▛███▜▌', off: 1 },
      { s: '▝▜█████▛▘', off: 0 },
      { s: '▘▘ ▝▝', off: 2 },
    ];
    const qw = logoW / 18, qh = logoH / 6;
    const x0 = cx - 9 * qw, y0 = cy - 3 * qh;
    const ov = 0.6;
    ctx.save();
    ctx.fillStyle = ink;
    for (let r = 0; r < rows.length; r++) {
      const chars = Array.from(rows[r].s);
      for (let c = 0; c < chars.length; c++) {
        const m = Q[chars[c]] || 0;
        const bx = x0 + (rows[r].off + c) * 2 * qw;
        const by = y0 + r * 2 * qh;
        if (m & 8) ctx.fillRect(bx, by, qw + ov, qh + ov);
        if (m & 4) ctx.fillRect(bx + qw, by, qw + ov, qh + ov);
        if (m & 2) ctx.fillRect(bx, by + qh, qw + ov, qh + ov);
        if (m & 1) ctx.fillRect(bx + qw, by + qh, qw + ov, qh + ov);
      }
    }
    ctx.restore();
  }

  function drawBarcode(ctx, id, L, R, top, h, ink) {
    const rnd = mulberry32(hashId(id) ^ 0x9e3779b9);
    const width = R - L;
    ctx.save();
    ctx.fillStyle = ink;
    let x = L;
    const target = 50;

    const bars = [];
    for (let i = 0; i < target; i++) {
      const w = 1 + Math.floor(rnd() * 4);
      const gap = 1 + Math.floor(rnd() * 3);
      bars.push([w, gap]);
    }
    const seqW = bars.reduce((a, b) => a + b[0] + b[1], 0);
    const scale = width / seqW;
    for (const [w, gap] of bars) {
      const bw = w * scale;
      ctx.fillRect(x, top, bw, h);
      x += bw + gap * scale;
    }
    ctx.restore();
  }

  function drawTorn(ctx, W, H, zig, paper) {

    ctx.save();
    ctx.fillStyle = paper;
    const teeth = Math.ceil(W / (zig * 2));

    ctx.strokeStyle = 'oklch(0.20 0.006 60 / 0.10)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i <= teeth; i++) {
      const x = i * zig * 2;
      if (i === 0) ctx.moveTo(x, zig);
      ctx.lineTo(x + zig, 0);
      ctx.lineTo(x + zig * 2, zig);
    }
    ctx.stroke();

    ctx.beginPath();
    for (let i = 0; i <= teeth; i++) {
      const x = i * zig * 2;
      if (i === 0) ctx.moveTo(x, H - zig);
      ctx.lineTo(x + zig, H);
      ctx.lineTo(x + zig * 2, H - zig);
    }
    ctx.stroke();
    ctx.restore();
  }

  function playPrintAnimation(canvas) {
    return new Promise((resolve) => {
      const stage = document.getElementById('receiptStage');
      if (!stage) { resolve(); return; }

      const sourceW = canvas._cssW || 380;
      const sourceH = canvas._cssH || 600;
      const cssW = Math.min(sourceW, Math.max(240, window.innerWidth - 32));
      const cssH = sourceH * (cssW / sourceW);
      const img = canvas.toDataURL('image/png');

      stage.setAttribute('aria-hidden', 'false');
      stage.classList.add('is-open');
      stage.innerHTML =
        '<div class="rcpt-backdrop"></div>' +
        '<div class="rcpt-machine">' +
          '<div class="rcpt-printer">' +
            '<div class="rcpt-printer-top">' +
              '<span class="rcpt-led"></span>' +
              '<span class="rcpt-pbrand">' + esc(receiptBrand().machine).replace(/ /g, '&nbsp;') + '</span>' +
            '</div>' +
            '<div class="rcpt-slot"><span class="rcpt-slot-lip"></span></div>' +
          '</div>' +
          '<div class="rcpt-paper-window">' +
            '<img class="rcpt-paper" alt="' + esc((APP().provider && APP().provider.receiptAlt) || 'Claude Code 账单') + '" ' +
              'style="width:' + cssW + 'px" src="' + img + '" />' +
          '</div>' +
        '</div>';

      const paper = stage.querySelector('.rcpt-paper');
      const windowEl = stage.querySelector('.rcpt-paper-window');

      windowEl.style.width = cssW + 'px';
      windowEl.style.height = cssH + 'px';

      const reduce = reduceMotion();

      requestAnimationFrame(() => stage.classList.add('is-visible'));

      if (reduce || !paper.animate) {

        paper.style.transform = 'translateY(0)';
        windowEl.style.height = cssH + 'px';
        hold();
        return;
      }

      const steps = [
        { transform: 'translateY(' + (-cssH) + 'px)', offset: 0 },
        { transform: 'translateY(' + (-cssH * 0.62) + 'px)', offset: 0.22 },
        { transform: 'translateY(' + (-cssH * 0.61) + 'px)', offset: 0.30 },
        { transform: 'translateY(' + (-cssH * 0.32) + 'px)', offset: 0.55 },
        { transform: 'translateY(' + (-cssH * 0.31) + 'px)', offset: 0.63 },
        { transform: 'translateY(' + (-cssH * 0.08) + 'px)', offset: 0.86 },
        { transform: 'translateY(0px)', offset: 1 },
      ];
      const anim = paper.animate(steps, {
        duration: 2100,
        easing: 'linear',
        fill: 'forwards',
      });

      const machine = stage.querySelector('.rcpt-printer');
      if (machine && machine.animate) {
        machine.animate(
          [{ transform: 'translateY(0)' }, { transform: 'translateY(-1.2px)' },
           { transform: 'translateY(0.6px)' }, { transform: 'translateY(0)' }],
          { duration: 180, iterations: 11, easing: 'ease-in-out' });
      }
      anim.onfinish = hold;
      anim.oncancel = hold;

      let held = false;
      function hold() {
        if (held) return; held = true;

        setTimeout(() => {
          stage.classList.add('is-leaving');
          stage.classList.remove('is-visible');
          setTimeout(() => {
            stage.classList.remove('is-open', 'is-leaving');
            stage.setAttribute('aria-hidden', 'true');
            stage.innerHTML = '';
            resolve();
          }, 480);
        }, 3000);
      }
    });
  }

  window.ChatsReceipt = { onConversation: onConversation, cancel: cancel };
})();
