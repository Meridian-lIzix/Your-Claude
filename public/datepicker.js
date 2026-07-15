'use strict';

(function () {
  const I = (name, size, className) => (window.ChatsIcons ? window.ChatsIcons.ic(name, size || 16, className) : '');
  const WK = ['一', '二', '三', '四', '五', '六', '日'];

  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function fmt(d) { return d ? d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) : ''; }
  function parse(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
    if (!m) return null;
    const d = new Date(+m[1], +m[2] - 1, +m[3]);
    return isNaN(d) ? null : d;
  }
  function dayOf(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
  function cmp(a, b) { return a.getTime() - b.getTime(); }
  function sameMonth(d, y, mo) { return d.getFullYear() === y && d.getMonth() === mo; }

  function mount(host, opts) {
    opts = opts || {};
    let from = parse(opts.from);
    let to = parse(opts.to);
    let active = (from && !to) ? 'to' : 'from';
    const seed = from || new Date();
    let view = new Date(seed.getFullYear(), seed.getMonth(), 1);

    function fieldChip(which, label) {
      const val = which === 'from' ? from : to;
      return '<button class="cc-cal-field' + (active === which ? ' active' : '') + '" ' +
        'data-field="' + which + '" type="button">' +
        '<span>' + label + '</span><b>' + (val ? fmt(val) : '选择') + '</b></button>';
    }

    function render() {
      const y = view.getFullYear(), mo = view.getMonth();
      const today = dayOf(new Date());
      const firstDow = (new Date(y, mo, 1).getDay() + 6) % 7;
      const gridStart = new Date(y, mo, 1 - firstDow);

      let cells = '';
      for (let i = 0; i < 42; i++) {
        const cur = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
        let cls = 'cc-cal-day';
        if (!sameMonth(cur, y, mo)) cls += ' out';
        if (cmp(cur, today) === 0) cls += ' today';
        const isFrom = from && cmp(cur, dayOf(from)) === 0;
        const isTo = to && cmp(cur, dayOf(to)) === 0;
        if (isFrom) cls += ' edge edge-from';
        if (isTo) cls += ' edge edge-to';
        if (isFrom && isTo) cls += ' single';
        if (from && to && cmp(cur, dayOf(from)) > 0 && cmp(cur, dayOf(to)) < 0) cls += ' inrange';
        cells += '<button class="' + cls + '" data-pick="' + fmt(cur) + '" type="button">' + cur.getDate() + '</button>';
      }

      host.innerHTML =
        '<div class="cc-cal">' +
          '<div class="cc-cal-fields">' +
            fieldChip('from', '开始') +
            '<span class="cc-cal-arrow" aria-hidden="true">' + I('arrowRight', 14) + '</span>' +
            fieldChip('to', '结束') +
          '</div>' +
          '<div class="cc-cal-head">' +
            '<button class="cc-cal-nav" data-nav="-1" type="button" aria-label="上个月">' + I('chevronRight', 16, 'cc-ic-mirror') + '</button>' +
            '<span class="cc-cal-title">' + y + ' 年 ' + (mo + 1) + ' 月</span>' +
            '<button class="cc-cal-nav" data-nav="1" type="button" aria-label="下个月">' + I('chevronRight', 16) + '</button>' +
          '</div>' +
          '<div class="cc-cal-wk">' + WK.map((w) => '<span>' + w + '</span>').join('') + '</div>' +
          '<div class="cc-cal-grid">' + cells + '</div>' +
          '<div class="cc-cal-foot">' +
            '<button class="cc-cal-link" data-act="clear" type="button">清除</button>' +
            '<button class="cc-cal-link" data-act="today" type="button">今天</button>' +
            '<button class="cc-cal-apply" data-act="apply" type="button">应用</button>' +
          '</div>' +
        '</div>';
    }

    function pick(d) {
      if (active === 'from') {
        from = d;
        if (to && cmp(from, to) > 0) to = null;
        active = 'to';
      } else {
        if (from && cmp(d, from) < 0) { to = from; from = d; }
        else to = d;
        active = 'from';
      }
      render();
    }

    host.addEventListener('click', (e) => {

      e.stopPropagation();
      const field = e.target.closest('[data-field]');
      if (field) { active = field.dataset.field; render(); return; }

      const nav = e.target.closest('[data-nav]');
      if (nav) { view = new Date(view.getFullYear(), view.getMonth() + (+nav.dataset.nav), 1); render(); return; }

      const day = e.target.closest('[data-pick]');
      if (day) { pick(parse(day.dataset.pick)); return; }

      const act = e.target.closest('[data-act]');
      if (act) {
        if (act.dataset.act === 'clear') { from = null; to = null; active = 'from'; render(); }
        else if (act.dataset.act === 'today') {
          const t = new Date();
          view = new Date(t.getFullYear(), t.getMonth(), 1);
          render();
        } else if (act.dataset.act === 'apply') {
          if (opts.onApply) opts.onApply(fmt(from), fmt(to));
        }
      }
    });

    render();
    return { getRange() { return { from: fmt(from), to: fmt(to) }; } };
  }

  window.ChatsRangeCal = { mount };
})();
