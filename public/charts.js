'use strict';

(function () {
  const NS = 'http://www.w3.org/2000/svg';

  const PALETTE = ['oklch(0.66 0.105 45)', 'oklch(0.53 0.006 60)', 'oklch(0.83 0.060 52)', 'oklch(0.35 0.006 60)', 'oklch(0.74 0.088 48)', 'oklch(0.62 0.006 60)', 'oklch(0.56 0.105 42)', 'oklch(0.82 0.006 60)'];
  const CATEGORY = {
    input:      { label: '输入',     color: 'oklch(0.53 0.006 60)' },
    output:     { label: '输出',     color: 'oklch(0.66 0.105 45)' },
    cacheRead:  { label: '缓存读取', color: 'oklch(0.82 0.006 60)' },
    cacheWrite: { label: '缓存写入', color: 'oklch(0.83 0.060 52)' },
  };
  const MONO = ['#171717', '#525252', '#8a8a8a', '#d4d4d4', '#262626', '#737373', '#a3a3a3', '#e6e6e6'];
  const MONO_CATEGORY = {
    input:      { label: '输入',     color: '#171717' },
    output:     { label: '输出',     color: '#737373' },
    cacheRead:  { label: '缓存读取', color: '#a3a3a3' },
    cacheWrite: { label: '缓存写入', color: '#d4d4d4' },
  };
  const GOOGLE = ['#4285F4', '#34A853', '#FBBC04', '#EA4335', '#1A73E8', '#188038', '#E37400', '#9334E6'];
  const GOOGLE_CATEGORY = {
    input:      { label: '输入',     color: '#4285F4' },
    output:     { label: '输出',     color: '#34A853' },
    cacheRead:  { label: '缓存读取', color: '#FBBC04' },
    cacheWrite: { label: '缓存写入', color: '#EA4335' },
  };
  const INK = 'oklch(0.44 0.006 60)', FAINT = 'oklch(0.53 0.006 60)', GRID = 'oklch(0.89 0.006 60)';
  const NUM = 'var(--num)';
  let CURRENCY = '$';

  function grokTheme() {
    return document.documentElement.dataset.provider === 'grok';
  }
  function agyTheme() {
    return document.documentElement.dataset.provider === 'agy';
  }
  function themePalette() {
    return agyTheme() ? GOOGLE : grokTheme() ? MONO : PALETTE;
  }
  function themeCategory() {
    return agyTheme() ? GOOGLE_CATEGORY : grokTheme() ? MONO_CATEGORY : CATEGORY;
  }
  function swatch(i) {
    const palette = themePalette();
    return palette[i % palette.length];
  }
  function ink() { return agyTheme() ? '#1F1F1F' : grokTheme() ? '#171717' : 'oklch(0.20 0.006 60)'; }
  function faint() { return agyTheme() ? '#5F6368' : grokTheme() ? '#737373' : FAINT; }
  function grid() { return agyTheme() ? '#E8EDF5' : grokTheme() ? '#ececec' : GRID; }
  function track() { return agyTheme() ? '#E9EEF6' : grokTheme() ? '#eeeeee' : 'oklch(0.92 0.006 60)'; }
  function labelInk() { return agyTheme() ? '#444746' : grokTheme() ? '#525252' : INK; }
  function gaugeColor(v) {
    if (agyTheme()) return v > 0.85 ? '#EA4335' : v > 0.6 ? '#F9AB00' : '#1A73E8';
    if (grokTheme()) return v > 0.85 ? '#171717' : v > 0.6 ? '#525252' : '#8a8a8a';
    return v > 0.85 ? 'oklch(0.47 0.095 40)' : v > 0.6 ? 'oklch(0.56 0.105 42)' : 'oklch(0.66 0.105 45)';
  }

  function el(tag, attrs, kids) {
    const n = document.createElementNS(NS, tag);
    if (attrs) for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (kids) for (const c of [].concat(kids)) if (c) n.appendChild(typeof c === 'string' ? txt(c) : c);
    return n;
  }
  function txt(s) { return document.createTextNode(s); }

  function ensureTip() {
    let t = document.getElementById('cc-tip');
    if (!t) {
      t = document.createElement('div');
      t.id = 'cc-tip';
      t.className = 'cc-tip';
      t.setAttribute('aria-hidden', 'true');
      document.body.appendChild(t);
    }
    return t;
  }

  function placeTip(t, x, y) {
    const r = t.getBoundingClientRect();
    const gap = 18;
    let nx = x - r.width / 2;
    let ny = y - r.height - gap;
    nx = Math.max(6, Math.min(nx, window.innerWidth - r.width - 6));
    if (ny < 6) ny = y + gap;
    t.style.left = nx + 'px';
    t.style.top = ny + 'px';
  }

  function showTip(hit, x, y) {
    const t = ensureTip();
    if (!hit) { t.classList.remove('show'); return; }
    const col = hit.getAttribute('data-tipc');
    t.innerHTML = '';
    if (col) { const i = document.createElement('i'); i.style.background = col; t.appendChild(i); }
    const sp = document.createElement('span');
    sp.textContent = hit.getAttribute('data-tip');
    t.appendChild(sp);
    t.classList.add('show');
    placeTip(t, x, y);
  }

  function hideTip() {
    ensureTip().classList.remove('show');
  }

  function bindTips(svg) {
    svg.addEventListener('pointermove', (e) => {
      const hit = e.target.closest ? e.target.closest('[data-tip]') : null;
      showTip(hit, e.clientX, e.clientY);
    });
    svg.addEventListener('pointerleave', hideTip);
    return svg;
  }

  function bindDocumentTips(root) {
    const node = root || document;
    node.addEventListener('pointermove', (e) => {
      const hit = e.target.closest ? e.target.closest('[data-tip]') : null;
      const buttonTip = hit && hit.closest('button, a.nav-btn, [role="button"]');
      showTip(buttonTip ? null : hit, e.clientX, e.clientY);
    });
    node.addEventListener('pointerleave', hideTip);
    node.addEventListener('pointerdown', hideTip);
  }

  function fmtNum(n) {
    n = +n || 0;
    const a = Math.abs(n);
    if (a >= 1e9) return (n / 1e9).toFixed(a >= 1e10 ? 0 : 1) + 'B';
    if (a >= 1e6) return (n / 1e6).toFixed(a >= 1e7 ? 0 : 1) + 'M';
    if (a >= 1e3) return (n / 1e3).toFixed(a >= 1e4 ? 0 : 1) + 'K';
    return String(Math.round(n));
  }
  function fmtUsd(n) {
    n = +n || 0;
    if (Math.abs(n) >= 100) return CURRENCY + n.toFixed(2);
    if (Math.abs(n) >= 1) return CURRENCY + n.toFixed(3);
    return CURRENCY + n.toFixed(4);
  }

  function setCurrency(symbol) {
    CURRENCY = String(symbol || '$').trim() || '$';
  }

  function currency() {
    return CURRENCY;
  }

  function donut(opts) {
    const size = opts.size || 200;
    const th = opts.thickness || 24;
    const r = (size - th) / 2 - 2;
    const cx = size / 2, cy = size / 2;
    const C = 2 * Math.PI * r;
    const segs = (opts.segments || []).filter((s) => s.value > 0);
    const total = segs.reduce((a, s) => a + s.value, 0) || 1;
    const svg = el('svg', { viewBox: `0 0 ${size} ${size}`, class: 'cc-donut', width: size, height: size });

    svg.appendChild(el('circle', { cx, cy, r, fill: 'none', stroke: track(), 'stroke-width': th }));
    let off = 0;
    segs.forEach((s, i) => {
      const frac = s.value / total;
      const dash = frac * C;
      const col = s.color || swatch(i);
      const c = el('circle', {
        cx, cy, r, fill: 'none',
        stroke: col,
        'stroke-width': th, 'stroke-linecap': 'butt',
        'stroke-dasharray': `${dash} ${C - dash}`,
        'stroke-dashoffset': -off,
        transform: `rotate(-90 ${cx} ${cy})`,
        'data-tip': `${s.label}: ${fmtNum(s.value)} (${(frac * 100).toFixed(1)}%)`,
        'data-tipc': col,
      });
      svg.appendChild(c);
      off += dash;
    });
    bindTips(svg);
    if (opts.center) {
      svg.appendChild(el('text', { x: cx, y: cy - 2, 'text-anchor': 'middle', fill: ink(),
        'font-size': size * 0.16, 'font-weight': 700, 'font-family': NUM }, opts.center.value));
      if (opts.center.label)
        svg.appendChild(el('text', { x: cx, y: cy + size * 0.12, 'text-anchor': 'middle', fill: labelInk(),
          'font-size': size * 0.075, 'font-family': 'inherit' }, opts.center.label));
    }
    return svg;
  }

  function lineArea(opts) {
    const W = 760, H = opts.height || 240;
    const padL = 64, padR = 16, padT = 16, padB = 32;
    const iw = W - padL - padR, ih = H - padT - padB;
    const series = opts.series || [];
    const labels = opts.labels || [];
    const n = Math.max(1, (labels.length || (series[0] && series[0].values.length) || 1));
    let max = 0;
    series.forEach((s) => s.values.forEach((v) => { if (v > max) max = v; }));
    max = max || 1;
    const yFormat = opts.yFormat || fmtNum;
    const X = (i) => padL + (n <= 1 ? iw / 2 : (i / (n - 1)) * iw);
    const Y = (v) => padT + ih - (v / max) * ih;

    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'cc-line', preserveAspectRatio: 'xMidYMid meet', width: '100%' });

    const ticks = 4;
    for (let t = 0; t <= ticks; t++) {
      const v = (max / ticks) * t;
      const y = Y(v);
      svg.appendChild(el('line', { x1: padL, y1: y, x2: W - padR, y2: y, stroke: grid(), 'stroke-width': 1 }));
      svg.appendChild(el('text', { x: padL - 8, y: y + 4, 'text-anchor': 'end', fill: faint(), 'font-size': 12, 'font-weight': 600, 'font-family': NUM }, yFormat(v)));
    }

    const step = Math.ceil(n / 7);
    labels.forEach((lb, i) => {
      if (i % step !== 0 && i !== n - 1) return;
      svg.appendChild(el('text', { x: X(i), y: H - 8, 'text-anchor': 'middle', fill: faint(), 'font-size': 12, 'font-weight': 600, 'font-family': NUM }, lb));
    });

    series.forEach((s, si) => {
      const col = s.color || swatch(si);
      const pts = s.values.map((v, i) => [X(i), Y(v)]);
      const d = linePath(pts, opts.smooth !== false);
      if (opts.area !== false) {
        const area = d + ` L ${X(n - 1)} ${padT + ih} L ${X(0)} ${padT + ih} Z`;
        svg.appendChild(el('path', { d: area, fill: col, 'fill-opacity': 0.08, stroke: 'none' }));
      }
      svg.appendChild(el('path', { d, fill: 'none', stroke: col, 'stroke-width': 2.2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
      if (n > 90) return;
      pts.forEach((p, i) => {
        const dot = el('circle', {
          cx: p[0], cy: p[1], r: 2.6, fill: col,
          'data-tip': `${s.name} · ${labels[i] || i}: ${yFormat(s.values[i])}`,
          'data-tipc': col,
        });
        svg.appendChild(dot);
        const hit = dot.cloneNode(false);
        hit.setAttribute('fill', 'transparent');
        hit.setAttribute('stroke', 'transparent');
        hit.setAttribute('stroke-width', '4');
        hit.setAttribute('vector-effect', 'non-scaling-stroke');
        hit.setAttribute('pointer-events', 'all');
        svg.appendChild(hit);
      });
    });
    bindTips(svg);
    return svg;
  }

  function linePath(pts, smooth) {
    if (!pts.length) return '';
    if (!smooth || pts.length < 3) return 'M ' + pts.map((p) => p.join(' ')).join(' L ');
    let d = `M ${pts[0][0]} ${pts[0][1]}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i], p1 = pts[i + 1];
      const cx = (p0[0] + p1[0]) / 2;
      d += ` C ${cx} ${p0[1]} ${cx} ${p1[1]} ${p1[0]} ${p1[1]}`;
    }
    return d;
  }

  function bars(opts) {
    const W = 760, H = opts.height || 220;
    const padL = Math.max(40, Number(opts.padLeft) || 52), padR = 16, padT = 14, padB = 28;
    const iw = W - padL - padR, ih = H - padT - padB;
    const labels = opts.labels || [];
    const groups = opts.groups || [];
    const n = labels.length || 1;
    const stacked = !!opts.stacked;
    let max = 0;
    if (stacked) labels.forEach((_, i) => { let s = 0; groups.forEach((g) => s += g.values[i] || 0); if (s > max) max = s; });
    else groups.forEach((g) => g.values.forEach((v) => { if (v > max) max = v; }));
    max = max || 1;
    const yFormat = opts.yFormat || fmtNum;
    const labelStep = Math.max(1, parseInt(opts.labelStep, 10) || 1);
    const slot = iw / n;
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'cc-bars', preserveAspectRatio: 'xMidYMid meet', width: '100%' });
    const ticks = 4;
    for (let t = 0; t <= ticks; t++) {
      const v = (max / ticks) * t, y = padT + ih - (v / max) * ih;
      svg.appendChild(el('line', { x1: padL, y1: y, x2: W - padR, y2: y, stroke: grid(), 'stroke-width': 1 }));
      svg.appendChild(el('text', { x: padL - 8, y: y + 4, 'text-anchor': 'end', fill: faint(), 'font-size': 12, 'font-weight': 600, 'font-family': NUM }, yFormat(v)));
    }
    labels.forEach((lb, i) => {
      const cx = padL + slot * i + slot / 2;
      if (i % labelStep === 0 || i === n - 1) {
      svg.appendChild(el('text', { x: cx, y: H - 8, 'text-anchor': 'middle', fill: faint(), 'font-size': 12, 'font-weight': 600, 'font-family': NUM }, lb));
      }
      if (stacked) {
        let acc = 0;
        groups.forEach((g, gi) => {
          const v = g.values[i] || 0; if (v <= 0) return;
          const bh = (v / max) * ih;
          const y = padT + ih - acc - bh;
          const bw = Math.min(34, slot * 0.6);
          const col = g.color || swatch(gi);
          const rect = el('rect', { x: cx - bw / 2, y, width: bw, height: bh, rx: 3, fill: col,
            'data-tip': `${g.name} · ${lb}: ${yFormat(v)}`, 'data-tipc': col });
          svg.appendChild(rect);
          acc += bh;
        });
      } else {
        const bw = Math.min(28, (slot * 0.7) / groups.length);
        groups.forEach((g, gi) => {
          const v = g.values[i] || 0;
          const bh = (v / max) * ih;
          const x = cx - (groups.length * bw) / 2 + gi * bw;
          const col = g.color || swatch(gi);
          const rect = el('rect', { x, y: padT + ih - bh, width: bw - 2, height: bh, rx: 3, fill: col,
            'data-tip': `${g.name} · ${lb}: ${yFormat(v)}`, 'data-tipc': col });
          svg.appendChild(rect);
        });
      }
    });
    bindTips(svg);
    return svg;
  }

  function gauge(opts) {
    const size = opts.size || 180;
    const cx = size / 2, cy = size / 2;
    const r = size / 2 - 16;
    const th = 14;
    const v = Math.max(0, Math.min(1, opts.value || 0));
    const start = 135, sweep = 270;
    const col = opts.color || gaugeColor(v);
    const svg = el('svg', { viewBox: `0 0 ${size} ${size}`, class: 'cc-gauge', width: size, height: size });
    svg.appendChild(arc(cx, cy, r, start, start + sweep, th, track()));
    if (v > 0) svg.appendChild(arc(cx, cy, r, start, start + sweep * v, th, col, true));
    svg.appendChild(el('text', { x: cx, y: cy - 2, 'text-anchor': 'middle', fill: ink(), 'font-size': size * 0.2, 'font-weight': 700, 'font-family': NUM }, (v * 100).toFixed(v < 0.1 ? 1 : 0) + '%'));
    if (opts.label) svg.appendChild(el('text', { x: cx, y: cy + size * 0.16, 'text-anchor': 'middle', fill: labelInk(), 'font-size': size * 0.085, 'font-family': 'inherit' }, opts.label));
    return svg;
  }
  function polar(cx, cy, r, deg) {
    const a = (deg - 90) * Math.PI / 180;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  }
  function arc(cx, cy, r, a0, a1, th, color, round) {
    const p0 = polar(cx, cy, r, a0), p1 = polar(cx, cy, r, a1);
    const large = (a1 - a0) % 360 > 180 ? 1 : 0;
    const d = `M ${p0[0]} ${p0[1]} A ${r} ${r} 0 ${large} 1 ${p1[0]} ${p1[1]}`;
    return el('path', { d, fill: 'none', stroke: color, 'stroke-width': th, 'stroke-linecap': round ? 'round' : 'butt' });
  }

  function legend(items) {
    const wrap = document.createElement('div');
    wrap.className = 'cc-legend';
    items.forEach((it) => {
      const s = document.createElement('span');
      s.className = 'cc-leg';
      s.innerHTML = `<i style="background:${it.color}"></i>${it.label}` + (it.value != null ? `<b>${it.value}</b>` : '');
      wrap.appendChild(s);
    });
    return wrap;
  }

  window.ChatsCharts = { donut, lineArea, bars, gauge, legend, fmtNum, fmtUsd, setCurrency, currency, bindDocumentTips, PALETTE, CATEGORY, themePalette, themeCategory };
  bindDocumentTips(document);
})();
