'use strict';
/* Shared helpers for index.html and admin.html (no build step, no libraries). */
(function () {
  const CATS = [
    { name: '교무·학사', cls: 'cat-blue' },
    { name: '생활지도', cls: 'cat-orange' },
    { name: '안전·보건', cls: 'cat-green' },
    { name: '진로진학', cls: 'cat-purple' },
    { name: '교육과정', cls: 'cat-teal' },
    { name: '행정·예산', cls: 'cat-yellow' },
    { name: '기타', cls: 'cat-gray' },
  ];
  /** School year order: March first, February last. */
  const SCHOOL_MONTHS = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2];
  const ACTION_LABEL = { approve: '등록', reject: '반려', hold: '보류', reopen: '재검토', deleteRecord: '기록 삭제' };
  const STATUS_LABEL = { open: '투표 중', hold: '보류', rejected: '반려', approved: '등록됨' };

  const catClass = (name) => (CATS.find((c) => c.name === name) || CATS[CATS.length - 1]).cls;

  /** Small DOM builder: h('div', {class: 'x', onclick: fn}, 'text', child). Text is never parsed as HTML. */
  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, String(v));
    }
    append(el, children);
    return el;
  }
  function append(el, ...children) {
    for (const c of children.flat(Infinity)) {
      if (c === null || c === undefined || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }
  const clear = (el) => { el.replaceChildren(); return el; };

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  /** JSON request. `raw` sends a file as is (uploads). */
  async function api(path, { method = 'GET', body, token, raw } = {}) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (raw !== undefined) headers['Content-Type'] = 'application/octet-stream';
    if (token) headers['X-Admin-Token'] = token;
    let res;
    try {
      res = await fetch(path, { method, headers, body: raw !== undefined ? raw : body === undefined ? undefined : JSON.stringify(body), cache: 'no-store' });
    } catch {
      throw Object.assign(new Error('서버에 연결할 수 없습니다. 보일랑 서버가 켜져 있는지 확인해 주세요.'), { status: 0 });
    }
    let data = null;
    try { data = await res.json(); } catch { /* not json */ }
    if (!res.ok) throw Object.assign(new Error((data && data.error) || `요청이 처리되지 않았습니다(${res.status}).`), { status: res.status });
    return data;
  }

  /** Months a task covers, in order. 12~1 wraps: [12, 1]. */
  function monthsOf(start, end) {
    const out = [];
    let m = start;
    for (let i = 0; i < 12; i++) {
      out.push(m);
      if (m === end) break;
      m = (m % 12) + 1;
    }
    return out;
  }
  const schoolIndex = (m) => SCHOOL_MONTHS.indexOf(m);
  const periodText = (t) => (t.startMonth === t.endMonth ? `${t.startMonth}월` : `${t.startMonth}~${t.endMonth}월`);
  /** 학년도: March 2026 to February 2027 is 2026학년도. */
  const schoolYearOf = (d) => (d.getMonth() + 1 >= 3 ? d.getFullYear() : d.getFullYear() - 1);
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const fmtDate = (ms) => ymd(new Date(ms));
  const fmtDateTime = (ms) => { const d = new Date(ms); return `${ymd(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const parseYmd = (s) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
    if (!m) return null;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return d.getMonth() === Number(m[2]) - 1 ? d : null;
  };
  const sortTasks = (list) => [...list].sort((a, b) => schoolIndex(a.startMonth) - schoolIndex(b.startMonth) || schoolIndex(a.endMonth) - schoolIndex(b.endMonth) || a.name.localeCompare(b.name, 'ko'));

  const stepsToText = (steps) => (steps || []).map((s) => (s.days ? `${s.name} | ${s.days}` : s.name)).join('\n');
  /** One step per line: "단계 이름" or "단계 이름 | 일수". Throws with a Korean message naming the line. */
  function textToSteps(text) {
    const out = [];
    (text || '').split(/\r?\n/).forEach((line, i) => {
      if (!line.trim()) return;
      const [name, days = '0', ...rest] = line.split('|').map((x) => x.trim());
      if (!name || rest.length) throw new Error(`단계 ${i + 1}번째 줄을 확인해 주세요. 예: 성적 입력 확인 | 3`);
      if (!/^\d+$/.test(days)) throw new Error(`단계 ${i + 1}번째 줄의 일수는 숫자로 적어 주세요. 예: 성적 입력 확인 | 3`);
      out.push({ name, days: Number(days) });
    });
    return out;
  }
  const stepsLabel = (steps) => (steps && steps.length ? steps.map((s) => `${s.name}(${s.days}일)`).join(' / ') : '없음');

  /** Field by field changes between two tasks: [{label, from, to}]. */
  function diffSummary(before, after) {
    if (!before) return [];
    const rows = [
      ['업무 이름', before.name, after.name],
      ['분류', before.category, after.category],
      ['기간', periodText(before), periodText(after)],
      ['설명', before.notes || '(없음)', after.notes || '(없음)'],
      ['단계', stepsLabel(before.steps), stepsLabel(after.steps)],
    ];
    return rows.filter((r) => r[1] !== r[2]).map(([label, from, to]) => ({ label, from, to }));
  }

  function sameTask(a, b) {
    const pick = (t) => JSON.stringify([t.name, t.category, t.startMonth, t.endMonth, t.notes || '', (t.steps || []).map((s) => [s.name, s.days])]);
    return pick(a) === pick(b);
  }

  /* ---------- banner (top of page) ---------- */
  let bannerTimer = null;
  function banner(message, kind = 'info') {
    const el = document.getElementById('banner');
    if (!el) return;
    clearTimeout(bannerTimer);
    clear(el);
    if (!message) { el.hidden = true; return; }
    el.hidden = false;
    el.className = `banner banner-${kind}`;
    el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    append(el, [h('span', { class: 'banner-text' }, message), h('button', { type: 'button', class: 'btn btn-small btn-plain', onclick: () => banner('') }, '닫기')]);
    if (kind === 'success') bannerTimer = setTimeout(() => banner(''), 12000);
    el.scrollIntoView({ block: 'nearest' });
  }

  /* ---------- in-page confirm (no window.confirm) ---------- */
  function askConfirm(message, { ok = '확인', cancel = '취소', danger = false } = {}) {
    return new Promise((resolve) => {
      const dlg = h('dialog', { class: 'dialog dialog-small', 'aria-label': '확인' });
      const done = (v) => { dlg.close(); dlg.remove(); resolve(v); };
      append(dlg, [
        h('p', { class: 'confirm-text' }, message),
        h('div', { class: 'dialog-actions' },
          h('button', { type: 'button', class: 'btn', onclick: () => done(false) }, cancel),
          h('button', { type: 'button', class: `btn ${danger ? 'btn-danger' : 'btn-primary'}`, onclick: () => done(true) }, ok)),
      ]);
      dlg.addEventListener('cancel', (e) => { e.preventDefault(); done(false); });
      document.body.append(dlg);
      dlg.showModal();
    });
  }

  function legend(extra) {
    return h('ul', { class: 'legend', 'aria-label': '분류 색 안내' },
      CATS.map((c) => h('li', {}, h('span', { class: `swatch ${c.cls}`, 'aria-hidden': 'true' }), c.name)),
      extra || []);
  }

  /* ---------- proposal card body (used by teachers and admin) ---------- */
  function proposalBody(p, cfg) {
    const pct = Math.round(p.pct * 1000) / 10;
    const head = h('div', { class: 'prop-head' },
      h('span', { class: `badge ${p.type === 'new' ? 'badge-new' : 'badge-edit'}` }, p.type === 'new' ? '새 업무' : '수정'),
      p.recommended && h('span', { class: 'badge badge-rec' }, '★ 추천'),
      p.status !== 'open' && h('span', { class: `badge badge-${p.status}` }, STATUS_LABEL[p.status] || p.status),
      h('strong', { class: 'prop-title' }, p.type === 'edit' && p.before ? p.before.name : p.task.name));

    let changes;
    if (p.type === 'new') {
      const t = p.task;
      changes = h('dl', { class: 'diff' },
        h('dt', {}, '분류 · 기간'), h('dd', {}, h('span', { class: `chip-dot ${catClass(t.category)}`, 'aria-hidden': 'true' }), `${t.category} · ${periodText(t)}`),
        t.notes && [h('dt', {}, '설명'), h('dd', {}, t.notes)],
        h('dt', {}, '단계'), h('dd', {}, stepsLabel(t.steps)));
    } else if (p.targetMissing) {
      changes = h('p', { class: 'warn' }, '고칠 대상 업무가 목록에 없습니다.');
    } else {
      const d = diffSummary(p.before, p.task);
      changes = d.length
        ? h('dl', { class: 'diff' }, d.map((r) => [h('dt', {}, r.label), h('dd', {}, h('span', { class: 'from' }, r.from), h('span', { class: 'arrow', 'aria-label': '에서' }, ' → '), h('span', { class: 'to' }, r.to))]))
        : h('p', { class: 'muted' }, '지금 목록과 같은 내용입니다(이미 반영되었을 수 있음).');
    }

    const meta = h('p', { class: 'prop-meta' },
      `찬성 ${p.up} · 반대 ${p.down} · 찬성률 ${p.total ? pct + '%' : '-'} · 올린 지 ${p.ageDays}일`,
      p.proposer ? ` · ${p.proposer}` : '');
    let need = null;
    if (!p.recommended && cfg && (p.status === 'open' || p.status === 'hold')) {
      const parts = [];
      if (p.total < cfg.minVotes) parts.push(`투표 ${cfg.minVotes - p.total}명 더`);
      if (!p.total || p.up < cfg.approvalRatio * p.total - 1e-9) parts.push(`찬성률 ${Math.round(cfg.approvalRatio * 100)}% 이상`);
      if (p.ageDays < cfg.minDays) parts.push(`${cfg.minDays - p.ageDays}일 더`);
      if (parts.length) need = h('p', { class: 'prop-need' }, `추천까지: ${parts.join(' · ')}`);
    }
    const reason = p.reason ? h('p', { class: 'prop-reason' }, `관리자 메모: ${p.reason}`) : null;
    return h('div', { class: 'prop-body' }, head, changes, meta, need, reason);
  }

  function historyItem(x) {
    return h('li', { class: 'history-item' },
      h('span', { class: `badge badge-act-${x.action}` }, ACTION_LABEL[x.action] || x.action),
      h('span', { class: 'history-name' }, x.name),
      h('span', { class: 'muted' }, ` ${fmtDateTime(x.at)}`),
      x.reason && h('span', { class: 'history-reason' }, ` · 사유: ${x.reason}`));
  }

  function criteriaText(cfg) {
    return `투표 ${cfg.minVotes}명 이상 · 찬성 ${Math.round(cfg.approvalRatio * 100)}% 이상 · ${cfg.minDays}일 이상이면 추천 · 등록은 관리자가 결정`;
  }

  window.WT = {
    CATS, SCHOOL_MONTHS, ACTION_LABEL, STATUS_LABEL, catClass, h, append, clear, esc, api, monthsOf, schoolIndex, periodText,
    schoolYearOf, ymd, fmtDate, fmtDateTime, parseYmd, sortTasks, stepsToText, textToSteps,
    diffSummary, sameTask, banner, askConfirm, legend, proposalBody, historyItem, criteriaText,
  };
})();
