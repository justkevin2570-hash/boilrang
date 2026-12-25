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
  const ACTION_LABEL = {
    approve: '등록', reject: '반려', hold: '보류', reopen: '재검토', deleteRecord: '기록 삭제',
    createTask: '업무 추가', editTask: '업무 고침', deleteTask: '업무 지움', restoreTask: '업무 되살림', seedApply: '기본 업무 넣음', seedSkip: '기본 업무 넘김', addEvent: '학교 일정 넣음', editEvent: '학교 일정 고침', deleteEvent: '학교 일정 지움', adminPassword: '바꿈',
  };
  const STATUS_LABEL = { open: '결정 전', hold: '보류', rejected: '반려', approved: '등록됨' };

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

  /** Line icons, all drawn the same way (24 grid, 1.8 stroke, round ends). Decorative: the button carries the name. */
  const ICONS = {
    x: 'M6 6l12 12M18 6L6 18', plus: 'M12 5v14M5 12h14', left: 'M15 6l-6 6 6 6', right: 'M9 6l6 6-6 6', down: 'M6 9l6 6 6-6',
    print: 'M7 9V4h10v5M7 14h10v6H7zM5 17H4a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-1',
  };
  function icon(name, size = 16) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    for (const [k, v] of Object.entries({ width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'ic' })) svg.setAttribute(k, String(v));
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', ICONS[name] || '');
    svg.append(path);
    return svg;
  }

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
  function proposalBody(p) {
    const head = h('div', { class: 'prop-head' },
      h('span', { class: `badge ${p.type === 'new' ? 'badge-new' : 'badge-edit'}` }, p.type === 'new' ? '새 업무' : '수정'),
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

    const meta = p.createdAt !== undefined && h('p', { class: 'prop-meta' },
      [p.up !== undefined && `찬성 ${p.up} · 반대 ${p.down}`, fmtDate(p.createdAt), p.proposer].filter(Boolean).join(' · '));
    const reason = p.reason ? h('p', { class: 'prop-reason' }, `관리자 메모: ${p.reason}`) : null;
    return h('div', { class: 'prop-body' }, head, changes, meta, reason);
  }

  function historyItem(x) {
    return h('li', { class: 'history-item' },
      h('span', { class: `badge badge-act-${x.action}` }, ACTION_LABEL[x.action] || x.action),
      h('span', { class: 'history-name' }, x.name),
      h('span', { class: 'muted' }, ` ${fmtDateTime(x.at)}`),
      x.by && h('span', { class: 'muted' }, ` · ${x.by}`),
      x.reason && h('span', { class: 'history-reason' }, ` · 사유: ${x.reason}`));
  }

  /* ---------- a task's change history (teachers and admin) ---------- */

  const at = (ms) => { const d = new Date(ms); return `${d.getMonth() + 1}.${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };

  /** What changed in a task from one version to the next, in a few words. */
  function describeTaskChange(prev, cur, all = []) {
    if (cur.action === 'before') return '이력을 남기기 전의 내용';
    if (cur.action === 'create') return '업무 추가';
    if (cur.action === 'restore') { const v = all.find((x) => x.rev === cur.restoredFrom); return v && v.at ? `${at(v.at)} 내용으로 되돌림` : '예전 내용으로 되돌림'; }
    const head = cur.action === 'seed' ? '기본 목록 반영: ' : '';
    if (!prev) return `${head}업무 고침`;
    const parts = diffSummary(prev.task, cur.task).map((d) => d.label);
    return head + (parts.length ? `${parts.join(', ')} 고침` : '바뀐 내용 없음');
  }

  /**
   * The list of a task's versions, newest first. With `restore` (teacher page), any older version can be brought back:
   * restore(version) returns a promise.
   */
  async function taskHistoryDialog(task, { restore } = {}) {
    let data;
    try { data = await api(`/api/tasks/${encodeURIComponent(task.id)}/history`); } catch (e) { banner(e.message, 'error'); return; }
    const dlg = h('dialog', { class: 'dialog dialog-wide', 'aria-label': '업무 변경 기록' });
    const close = () => { dlg.close(); dlg.remove(); };
    const vs = data.versions;
    append(dlg, h('h2', {}, '업무 변경 기록'),
      h('p', { class: 'meta' }, `${task.name} · 최근 50번의 변경. 해마다의 기록은 바뀌지 않습니다.`),
      h('ol', { class: 'hist' }, vs.map((v, i) => h('li', { class: i === 0 ? 'now' : '' },
        h('span', { class: 'hist-at' }, v.at ? at(v.at) : '—'),
        h('span', { class: 'hist-what' }, describeTaskChange(vs[i + 1] || null, v, vs), h('span', { class: 'hist-by' }, ` · ${v.by || '이름 없음'}`)),
        i === 0 ? h('span', { class: 'hist-tag' }, '지금')
          : restore ? h('button', { type: 'button', class: 'btn btn-small', onclick: async () => {
            if (!(await askConfirm(`${v.at ? at(v.at) : '처음'} 내용으로 되돌릴까요? 지금 내용도 기록에 남습니다.`, { ok: '되돌리기' }))) return;
            try { await restore(v); close(); } catch (e) { banner(e.message, 'error'); }
          } }, '이 내용으로 되돌리기') : h('span')))),
      h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'btn', onclick: close }, '닫기')));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
  }

  window.WT = {
    CATS, SCHOOL_MONTHS, ACTION_LABEL, STATUS_LABEL, catClass, h, append, clear, icon, esc, api, monthsOf, schoolIndex, periodText,
    schoolYearOf, ymd, fmtDate, fmtDateTime, parseYmd, sortTasks, stepsToText, textToSteps,
    diffSummary, sameTask, banner, askConfirm, legend, proposalBody, historyItem, at, describeTaskChange, taskHistoryDialog,
  };
})();
