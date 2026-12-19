'use strict';
/*
 * Teacher page. Screens (hash routes):
 *   #/home                             my tasks: now · soon · done this year · later
 *   #/task/<taskId>[/<cmpYear>[/<editYear>]]
 *                                      one task on one page: the record being written (this year by default)
 *                                      step by step beside an older year's record (the newest older one by default)
 *   #/year[/<year>[/all]]              timeline of a school year (March to February): my tasks, or every task
 *   #/all                              every task: open one, put it in or take it out of my tasks
 *   #/ideas                            proposals and votes for the shared task list
 * Old routes (#/pick, #/note, #/doing, #/home/<id>) lead to the new ones.
 * Records are shared on the school server. Only "my tasks", my name and a random voter id stay in this browser.
 */
(function () {
  const { h, append, clear, api, catClass, CATS } = WT;
  const LS_MINE = 'wt.mine.v1';
  const LS_NAME = 'wt.name';
  const LS_VOTER = 'wt.voter';
  const DAY = 24 * 60 * 60 * 1000;
  const WEEKDAY = '일월화수목금토';

  const state = { cfg: null, tasks: [], byId: new Map(), records: [], ideas: null };
  const view = document.getElementById('view');

  /* ---------- dates ---------- */

  // ?today=2026-12-19 lets the page be checked as if it were another day.
  const todayParam = WT.parseYmd(new URLSearchParams(location.search).get('today') || '');
  const today = () => { const d = todayParam ? new Date(todayParam) : new Date(); d.setHours(0, 0, 0, 0); return d; };
  const thisYear = () => WT.schoolYearOf(today());
  const todayYmd = () => WT.ymd(today());
  const md = (s) => { const d = WT.parseYmd(s); return d ? `${d.getMonth() + 1}.${d.getDate()}` : ''; };
  const mdSp = (s) => { const d = WT.parseYmd(s); return d ? `${d.getMonth() + 1}. ${d.getDate()}` : ''; };
  const span = (a, b, f = md) => (a && b && a !== b ? `${f(a)} – ${f(b)}` : f(a || b));
  const daysBetween = (a, b) => Math.round((WT.parseYmd(b) - WT.parseYmd(a)) / DAY) + 1;
  const shiftYear = (d, n) => { const x = new Date(d); x.setFullYear(x.getFullYear() + n); if (x.getDate() !== d.getDate()) x.setDate(0); return x; };
  const todayLong = () => { const d = today(); return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 (${WEEKDAY[d.getDay()]})`; };

  /** First start and last end of a record, and how many days it took. */
  function recSpan(r) {
    const starts = r.steps.map((s) => s.start).filter(Boolean).sort();
    const ends = r.steps.map((s) => s.end || s.start).filter(Boolean).sort();
    const start = starts[0] || '';
    const end = r.done ? ends[ends.length - 1] || '' : '';
    return { start, end, days: start && end ? daysBetween(start, end) : 0 };
  }
  function recMeta(r, { withYear = false } = {}) {
    const s = recSpan(r);
    const parts = [];
    if (withYear) parts.push(String(r.year));
    if (s.start) parts.push(s.end ? span(s.start, s.end, mdSp) : `${mdSp(s.start)} –`);
    if (s.days) parts.push(`${s.days}일`);
    if (!r.done) parts.push('진행 중');
    if (r.owner) parts.push(r.owner);
    return parts.join(' · ');
  }

  /* ---------- local (this browser only) ---------- */

  const lsGet = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
  const myName = () => String(lsGet(LS_NAME, '') || '').slice(0, 30);
  const byQ = () => (myName() ? `&by=${encodeURIComponent(myName())}` : '');
  const mine = () => lsGet(LS_MINE, []).filter((id) => state.byId.has(id));
  // Keep the order of the task list (school year order).
  const setMine = (ids) => lsSet(LS_MINE, state.tasks.filter((t) => ids.includes(t.id)).map((t) => t.id));
  const isMine = (id) => mine().includes(id);
  function toggleMine(id) {
    const ids = mine();
    setMine(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
    return isMine(id);
  }
  function voterId() {
    let v = lsGet(LS_VOTER, '');
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(v)) {
      const b = new Uint8Array(16);
      crypto.getRandomValues(b);
      v = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
      lsSet(LS_VOTER, v);
    }
    return v;
  }

  /* ---------- data ---------- */

  const recordOf = (taskId, year) => state.records.find((r) => r.taskId === taskId && r.year === year);
  const recordsOf = (taskId) => state.records.filter((r) => r.taskId === taskId).sort((a, b) => b.year - a.year);
  /** The record to learn from: last year's, or the newest older one. */
  const pastRecord = (taskId, before = thisYear()) => recordsOf(taskId).find((r) => r.year < before) || null;

  async function loadAll() {
    const [cfg, tasks, recs] = await Promise.all([api('/api/config'), api('/api/tasks'), api('/api/records')]);
    state.cfg = cfg;
    state.tasks = WT.sortTasks(tasks.tasks);
    state.byId = new Map(state.tasks.map((t) => [t.id, t]));
    state.records = recs.records;
  }
  async function loadRecords() {
    state.records = (await api('/api/records')).records;
  }
  function putRecord(rec) {
    const i = state.records.findIndex((r) => r.taskId === rec.taskId && r.year === rec.year);
    if (i >= 0) state.records[i] = rec; else state.records.push(rec);
  }
  async function saveRecord(r) {
    const body = { rev: r.rev, owner: r.owner || '', handoff: r.handoff || '', done: !!r.done, steps: r.steps, by: myName() };
    try {
      const out = await api(`/api/records/${encodeURIComponent(r.taskId)}/${r.year}`, { method: 'PUT', body });
      putRecord(out.record);
      showSaved();
      return out.record;
    } catch (e) {
      if (e.status === 409) {
        await loadRecords();
        render();
      }
      throw e;
    }
  }
  async function refreshIdeaCount() {
    try {
      state.ideas = await api(`/api/proposals?voter=${encodeURIComponent(voterId())}`);
      const n = state.ideas.proposals.filter((p) => p.status === 'open' && !p.myVote).length;
      document.getElementById('ideaCount').textContent = n ? String(n) : '';
    } catch { /* the count is optional */ }
  }

  /* ---------- top bar ---------- */

  let savedTimer = null;
  function showSaved() {
    const el = document.getElementById('saved');
    el.textContent = '저장됨';
    clearTimeout(savedTimer);
    savedTimer = setTimeout(() => { el.textContent = ''; }, 4000);
  }
  function renderTop(active) {
    for (const a of document.querySelectorAll('[data-nav]')) {
      const on = a.dataset.nav === active;
      a.classList.toggle('on', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    }
  }

  const dot = (category) => h('span', { class: `dot ${catClass(category)}`, 'aria-hidden': 'true' });
  const taskName = (id) => (state.byId.get(id) || {}).name || '(목록에서 지운 업무)';

  /* ---------- 내 업무 ---------- */

  /**
   * Is this task coming up soon? From the newest older record's start shifted to this year
   * (two weeks back to a month ahead), or with no record, from the usual months.
   */
  function soonInfo(id) {
    const t = state.byId.get(id);
    const past = pastRecord(id);
    const ps = past && recSpan({ ...past, done: true });
    if (ps && ps.start) {
      const start = shiftYear(WT.parseYmd(ps.start), thisYear() - past.year);
      const diff = Math.round((start - today()) / DAY);
      if (diff < -14 || diff > 30) return null;
      const yr = past.year === thisYear() - 1 ? '작년' : `${past.year}년`;
      const took = ps.days ? `에 시작해 ${ps.days}일 걸렸어요` : '에 시작했어요';
      return {
        order: diff,
        when: diff > 0 ? `${diff}일 뒤` : diff === 0 ? '오늘' : '지금쯤',
        hint: `${yr}엔 ${md(ps.start)}${took}${past.owner ? ` (${past.owner})` : ''}.`,
      };
    }
    if (past) return null;
    const m = today().getMonth() + 1;
    const ms = WT.monthsOf(t.startMonth, t.endMonth);
    if (ms.includes(m)) return { order: 0, when: '이번 달', hint: `기록 없음 · 보통 ${WT.periodText(t)}` };
    if (ms[0] === (m % 12) + 1) return { order: 20, when: '다음 달', hint: `기록 없음 · 보통 ${WT.periodText(t)}` };
    return null;
  }

  function taskRow(id, side, sub, extra = '') {
    const t = state.byId.get(id);
    return h('a', { href: `#/task/${id}`, class: `trow${extra}` },
      h('span', { class: 'trow-name' }, dot(t.category), t.name),
      h('span', { class: 'trow-side' }, side),
      sub && h('span', { class: 'trow-sub' }, sub));
  }

  function screenHome() {
    renderTop('home');
    const ids = mine();
    const box = h('section', { class: 'wrap narrow' },
      h('h1', { class: 'page-h' }, '내 업무'),
      h('p', { class: 'page-sub' }, `${todayLong()} · 작년 이맘때 기록을 바탕으로 정리했어요.`));
    append(view, box);
    if (!ids.length) {
      append(box, h('div', { class: 'first' },
        h('p', {}, '처음 오셨네요. 맡은 업무를 먼저 골라 주세요. 고른 업무는 이 브라우저에 기억됩니다.'),
        h('a', { class: 'btn btn-p btn-big', href: '#/all' }, '맡은 업무 고르기')));
      return;
    }
    const y = thisYear();
    const now = [], soon = [], done = [], later = [];
    for (const id of ids) {
      const cur = recordOf(id, y);
      if (cur && cur.done) done.push(id);
      else if (cur) now.push(id);
      else {
        const s = soonInfo(id);
        if (s) soon.push({ id, ...s }); else later.push(id);
      }
    }
    soon.sort((a, b) => a.order - b.order);

    const group = (title, note, rows, empty) => h('section', { class: 'group' },
      h('h2', {}, title, note && h('span', { class: 'group-note' }, note)),
      rows.length ? rows : h('p', { class: 'muted' }, empty));

    append(box, group('지금 할 일', now.length ? String(now.length) : '', now.map((id) => {
      const r = recordOf(id, y);
      const i = r.steps.findIndex((s) => !s.done);
      const doneN = r.steps.filter((s) => s.done).length;
      let sub;
      if (i < 0) sub = '모든 단계를 끝냈어요 · 남길 말을 적으면 마무리됩니다';
      else {
        const p = pastRecord(id);
        const ps = p && p.steps.find((s) => s.name === r.steps[i].name);
        const pe = ps && (ps.end || ps.start);
        sub = [h('span', {}, '다음 단계 '), h('b', {}, r.steps[i].name), pe ? ` · ${p.year === y - 1 ? '작년' : `${p.year}년`}엔 ${md(pe)}에 끝냄` : ''];
      }
      return taskRow(id, `${doneN} / ${r.steps.length} 단계`, sub);
    }), '진행 중인 업무가 없어요.'));

    append(box, group('곧 다가올 일', '작년 날짜 기준', soon.map((s) => taskRow(s.id, h('span', { class: 'when' }, s.when), s.hint)), '한 달 안에 시작할 업무가 없어요.'));

    if (done.length) {
      append(box, group('올해 끝냄', '', done.map((id) => {
        const s = recSpan(recordOf(id, y));
        return taskRow(id, `${span(s.start, s.end)} · 마무리함`, null, ' quiet');
      }), ''));
    }
    if (later.length) {
      append(box, group('나중에 할 일', '', later.map((id) => {
        const t = state.byId.get(id);
        return taskRow(id, `보통 ${WT.periodText(t)}`, null, ' quiet');
      }), ''));
    }
    append(box, h('p', { class: 'muted small' }, '맡은 업무가 바뀌었나요? ', h('a', { href: '#/all', class: 'link' }, '전체 업무에서 넣고 빼기')));
  }

  /* ---------- 업무 페이지 ---------- */

  function screenTask(id, cmpYear, editYear) {
    const t = state.byId.get(id);
    const recs = recordsOf(id);
    if (!t && !recs.length) { location.replace('#/home'); return; }
    renderTop(isMine(id) ? 'home' : 'all');
    const y = thisYear();
    if (!editYear || editYear > y) editYear = y;
    const name = t ? t.name : '(목록에서 지운 업무)';
    const cat = t ? t.category : '기타';
    const older = recs.filter((r) => r.year < editYear);
    const past = older.find((r) => r.year === cmpYear) || older[0] || null;
    const yearWord = (yr) => (yr === editYear - 1 ? '작년' : `${yr}년`);
    const route = (cmp, ed) => `#/task/${id}${cmp || ed !== y ? `/${cmp || 0}` : ''}${ed !== y ? `/${ed}` : ''}`;

    const box = h('section', { class: 'wrap task' });
    append(view, box);
    let open = -1;          // the step whose dates and memo are open for editing
    let wrapOpen = false;   // the handoff box of a finished record

    // Head: back, name, quiet actions.
    const back = h('a', { class: 'back noprint', href: '#/home' }, '← 내 업무');
    const acts = h('div', { class: 'acts noprint' });
    function drawActs() {
      clear(acts);
      if (t && !isMine(id)) append(acts, h('button', { type: 'button', class: 'btn', onclick: () => { toggleMine(id); renderTop('home'); drawActs(); WT.banner(`'${name}'을(를) 내 업무에 넣었습니다.`, 'success'); } }, '내 업무에 넣기'));
      if (recordOf(id, editYear)) append(acts, h('button', { type: 'button', class: 'btn', onclick: () => historyDialog(id, editYear, () => { drawActs(); draw(); }) }, '변경 기록'));
      append(acts, h('button', { type: 'button', class: 'btn', onclick: () => window.print() }, '출력'));
      if (t) append(acts, h('button', { type: 'button', class: 'btn', onclick: () => proposeDialog(t) }, '업무 고치기 제안'));
    }
    drawActs();
    append(box, back, h('div', { class: 'task-hd' },
      h('div', { class: 'task-title' },
        h('p', { class: 'task-cat' }, dot(cat), h('span', {}, t ? `${cat} · 보통 ${WT.periodText(t)}` : cat)),
        h('h1', {}, name),
        t && t.notes && h('p', { class: 'task-desc' }, t.notes)),
      acts));
    const body = h('div', { class: 'task-body' });
    append(box, body);

    function draw() {
      clear(body);
      drawActs();
      const r0 = recordOf(id, editYear);
      if (!r0) { drawEmpty(); return; }
      // Work on a copy; every change is saved right away.
      const r = JSON.parse(JSON.stringify(r0));
      drawRecord(r);
    }

    async function commit(r, after) {
      try {
        const saved = await saveRecord(r);
        if (after) after(saved);
        draw();
      } catch (e) {
        WT.banner(e.message, 'error');
      }
    }

    function actionBar(...children) { return h('div', { class: 'actbar' }, children); }

    function drawEmpty() {
      const ps = past && recSpan({ ...past, done: true });
      if (editYear === y && t) {
        append(body, actionBar(
          h('button', { type: 'button', class: 'btn btn-p btn-big', onclick: () => startRecord(id) }, '올해 기록 시작'),
          h('span', {}, ps && ps.start ? `${yearWord(past.year)}엔 ${md(ps.start)}에 시작했어요. 단계는 업무 목록대로 가져옵니다.` : '이전 기록이 없어요. 업무 목록의 단계로 시작합니다.')));
      } else {
        append(body, actionBar(h('span', {}, `${editYear}학년도 기록이 없습니다.`)));
      }
      const names = t ? t.steps.map((s) => s.name) : [];
      append(body, stepTable(names, null));
      append(body, extras(null));
    }

    function drawRecord(r) {
      const doneN = r.steps.filter((s) => s.done).length;
      const next = r.steps.findIndex((s) => !s.done);
      const all = next < 0;

      function complete(i) {
        const s = r.steps[i];
        s.done = true;
        if (!s.end) s.end = todayYmd();
        if (!s.start) s.start = (i > 0 && r.steps[i - 1].end) || s.end;
        if (s.start > s.end) s.start = s.end;
        const n = r.steps.findIndex((x) => !x.done);
        if (n >= 0 && !r.steps[n].start) r.steps[n].start = s.end;
        if (open === i) open = -1;
        if (n < 0 && !r.done) wrapOpen = true;
        commit(r);
      }
      function undo(i) {
        r.steps[i].done = false;
        r.steps[i].end = '';
        r.done = false;
        commit(r);
      }

      if (!all) {
        append(body, actionBar(
          h('button', { type: 'button', class: 'btn btn-p btn-big', onclick: () => complete(next) }, `‘${r.steps[next].name}’ 끝냄`),
          h('span', {}, `${doneN} / ${r.steps.length} 단계 끝냄 · 누르면 오늘(${md(todayYmd())}) 날짜로 끝냄 표시`)));
      } else if (!r.done) {
        append(body, actionBar(h('strong', {}, '모든 단계를 끝냈어요.'), h('span', {}, '아래에 다음 담당자에게 남길 말을 적으면 마무리됩니다.')));
      } else {
        append(body, actionBar(
          h('strong', { class: 'ok' }, editYear === y ? '올해 마무리함' : '마무리함'),
          h('span', {}, `${recMeta(r)} · 다음 담당자가 이 기록을 봅니다.`),
          !wrapOpen && h('button', { type: 'button', class: 'link noprint', onclick: () => { wrapOpen = true; draw(); } }, '남긴 말 고치기')));
      }

      append(body, stepTable(r.steps.map((s) => s.name), { r, complete, undo }));

      if (all && (!r.done || wrapOpen)) append(body, wrapBox(r));
      append(body, extras(r));
    }

    /** The steps, this record beside the older one. `cur` is null before the record starts. */
    function stepTable(names, cur) {
      const pastStep = (n) => (past ? past.steps.find((s) => s.name === n) : null);
      const extraPast = past ? past.steps.filter((s) => !names.includes(s.name)) : [];
      const sel = h('select', { class: 'select select-small', 'aria-label': '나란히 볼 해' },
        older.map((x) => h('option', { value: String(x.year), selected: x === past }, `${x.year}`)));
      sel.addEventListener('change', () => { location.hash = route(Number(sel.value), editYear); });
      const head = h('div', { class: 'srow shead' },
        h('span', {}, '단계'),
        h('span', { class: 'shead-past' }, past ? [h('span', {}, '이전 기록'), older.length > 1 ? sel : h('span', {}, `${past.year}`),
          h('a', { class: 'link small noprint', href: route(0, past.year) }, '이 해 기록 고치기')] : '이전 기록 없음'),
        h('span', {}, editYear === y ? `올해 ${y}` : [`${editYear} 기록 고치는 중 · `, h('a', { class: 'link small', href: route(0, y) }, '올해로 돌아가기')]));
      const table = h('div', { class: 'stable', role: 'table', 'aria-label': '단계' }, head);

      names.forEach((n, i) => {
        const p = pastStep(n);
        const pastCell = h('div', { class: 'sc-past', 'data-label': past ? yearWord(past.year) : '이전' },
          h('div', {}, p ? span(p.start, p.end) || '날짜 없음' : '—'),
          p && p.memo && h('div', { class: 'pmemo' }, `“${p.memo}”`));
        let curCell;
        let isNext = false;
        if (!cur) curCell = h('div', { class: 'sc-cur muted', 'data-label': '올해' }, '시작 전');
        else {
          const s = cur.r.steps[i];
          isNext = !s.done && cur.r.steps.findIndex((x) => !x.done) === i;
          const ck = h('button', { type: 'button', class: `ck${s.done ? ' on' : ''}${isNext ? ' next' : ''}`, 'aria-label': s.done ? `${s.name} 끝냄 취소` : `${s.name} 끝냄`, 'aria-pressed': String(s.done),
            onclick: () => (s.done ? cur.undo(i) : cur.complete(i)) });
          const dateText = s.done ? span(s.start, s.end) : s.start ? `${md(s.start)} – 진행 중` : '아직';
          const edBtn = h('button', { type: 'button', class: `sdate${s.done ? '' : s.start ? ' going' : ' muted'}`, title: '날짜 · 메모 고치기', onclick: () => { open = open === i ? -1 : i; draw(); } }, dateText);
          curCell = h('div', { class: 'sc-cur', 'data-label': editYear === y ? '올해' : String(editYear) },
            h('div', { class: 'sc-line' }, ck, edBtn),
            s.memo && open !== i && h('div', { class: 'smemo' }, s.memo),
            open !== i && (s.done || isNext || s.memo) && h('button', { type: 'button', class: 'link small sc-more noprint', onclick: () => { open = i; draw(); } }, s.memo ? '메모 고치기' : '+ 메모'),
            open === i && editor(cur.r, i));
        }
        append(table, h('div', { class: `srow${isNext ? ' now' : ''}${cur && cur.r.steps[i].done ? ' done' : ''}`, role: 'row' },
          h('div', { class: 'sc-name' }, n), pastCell, curCell));
      });
      for (const p of extraPast) {
        append(table, h('div', { class: 'srow gone', role: 'row' },
          h('div', { class: 'sc-name' }, p.name),
          h('div', { class: 'sc-past', 'data-label': yearWord(past.year) }, h('div', {}, span(p.start, p.end) || '날짜 없음'), p.memo && h('div', { class: 'pmemo' }, `“${p.memo}”`)),
          h('div', { class: 'sc-cur muted', 'data-label': '올해' }, cur
            ? h('button', { type: 'button', class: 'link small noprint', onclick: () => { cur.r.steps.push({ name: p.name, start: '', end: '', memo: '', done: false }); cur.r.done = false; commit(cur.r); } }, '올해에도 이 단계 넣기')
            : '이번 단계 목록에 없음')));
      }
      const wrap = h('div', { class: 'stable-box' }, table);
      if (cur) append(wrap, addStep(cur.r));
      return wrap;
    }

    function editor(r, i) {
      const s = r.steps[i];
      const st = h('input', { class: 'input', type: 'date', value: s.start || '' });
      const en = h('input', { class: 'input', type: 'date', value: s.end || '' });
      const memo = h('textarea', { class: 'ta', rows: '2', placeholder: '이 단계에서 있었던 일, 다음에 참고할 점', 'aria-label': `${s.name} 메모` });
      memo.value = s.memo || '';
      const saveIf = () => {
        const next = { start: st.value, end: en.value, memo: memo.value.trim() };
        if (next.start === (s.start || '') && next.end === (s.end || '') && next.memo === (s.memo || '')) return false;
        if (next.start && next.end && next.start > next.end) { WT.banner('끝난 날이 시작한 날보다 앞입니다.', 'error'); return false; }
        Object.assign(s, next);
        if (s.end && !s.done) s.done = true;
        if (!s.end && s.done) { s.done = false; r.done = false; }
        return true;
      };
      st.addEventListener('change', () => { if (saveIf()) commit(r); });
      en.addEventListener('change', () => { if (saveIf()) commit(r); });
      const close = () => { open = -1; if (saveIf()) commit(r); else draw(); };
      const remove = r.steps.length > 1 && h('button', { type: 'button', class: 'link danger', onclick: async () => {
        if (!(await WT.askConfirm(`'${s.name}' 단계를 지울까요?`, { ok: '지우기', danger: true }))) return;
        r.steps.splice(i, 1);
        open = -1;
        if (r.steps.length && r.steps.every((x) => x.done) && !r.done) wrapOpen = true;
        commit(r);
      } }, '단계 지우기');
      const ed = h('div', { class: 'ed' },
        h('label', {}, '시작한 날', st), h('label', {}, '끝난 날', en),
        h('label', { class: 'full' }, '메모', memo),
        h('div', { class: 'ed-bar' }, remove, h('span', { class: 'sp' }), h('button', { type: 'button', class: 'btn', onclick: close }, '닫기')));
      memo.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
      setTimeout(() => (s.done || s.start ? memo : st).focus(), 0);
      return ed;
    }

    function addStep(r) {
      const addIn = h('input', { class: 'input', placeholder: '빠진 단계가 있으면 이름을 적고 추가', 'aria-label': '추가할 단계 이름' });
      const add = () => {
        const n = addIn.value.trim();
        if (!n) return;
        if (r.steps.some((s) => s.name === n)) { WT.banner('같은 이름의 단계가 이미 있습니다.', 'error'); return; }
        r.steps.push({ name: n, start: '', end: '', memo: '', done: false });
        r.done = false;
        commit(r);
      };
      addIn.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) add(); });
      return h('div', { class: 'addstep noprint' }, addIn, h('button', { type: 'button', class: 'btn', onclick: add }, '단계 추가'));
    }

    function wrapBox(r) {
      const ta = h('textarea', { class: 'ta', placeholder: '예: 인쇄실 예약은 2주 전에 해 두세요.', 'aria-label': '다음 담당자에게 남길 말' });
      ta.value = r.handoff || '';
      const who = h('input', { class: 'input', placeholder: '이름(선택)', 'aria-label': '내 이름', value: r.owner || lsGet(LS_NAME, '') });
      const save = h('button', { type: 'button', class: 'btn btn-p btn-big', onclick: () => {
        const first = !r.done;
        r.handoff = ta.value.trim();
        r.owner = who.value.trim();
        r.done = true;
        if (r.owner) lsSet(LS_NAME, r.owner);
        wrapOpen = false;
        commit(r, () => WT.banner(first ? '마무리했습니다. 다음 담당자가 이 기록을 봅니다.' : '남긴 말을 고쳤습니다.', 'success'));
      } }, r.done ? '남긴 말 저장' : '마무리 저장');
      setTimeout(() => ta.focus(), 0);
      return h('section', { class: 'wrapbox noprint' },
        h('h2', {}, '마무리: 다음 담당자에게 남길 말'),
        ta,
        h('div', { class: 'wrapbox-bar' }, who, h('span', { class: 'sp' }),
          r.done && h('button', { type: 'button', class: 'btn', onclick: () => { wrapOpen = false; draw(); } }, '닫기'), save));
    }

    /** Files of both years and the words left for the next person. */
    function extras(r) {
      const fileList = h('ul', { class: 'files' });
      if (past) for (const f of past.files) append(fileList, h('li', {}, h('span', { class: 'fy' }, String(past.year)), h('a', { href: `/api/files/${f.id}`, title: f.name }, f.name)));
      if (r) {
        for (const f of r.files) {
          append(fileList, h('li', {}, h('span', { class: 'fy' }, String(r.year)), h('a', { href: `/api/files/${f.id}`, title: f.name }, f.name),
            h('button', { type: 'button', class: 'x noprint', 'aria-label': `${f.name} 지우기`, onclick: async () => {
              if (!(await WT.askConfirm(`'${f.name}' 파일을 지울까요?`, { ok: '지우기', danger: true }))) return;
              try {
                const out = await api(`/api/records/${encodeURIComponent(id)}/${r.year}/files/${f.id}?x=1${byQ()}`, { method: 'DELETE' });
                putRecord(out.record);
                showSaved();
                draw();
              } catch (e) { WT.banner(e.message, 'error'); }
            } }, '×')));
        }
      }
      if (!fileList.children.length) append(fileList, h('li', { class: 'muted' }, '없음'));
      const filesBox = h('section', {}, h('h2', { class: 'sub-h' }, '파일'), fileList);
      if (r) {
        const pick = h('input', { type: 'file', multiple: true, hidden: true });
        pick.addEventListener('change', async () => {
          for (const f of pick.files) {
            if (f.size > 20 * 1024 * 1024) { WT.banner(`${f.name}: 20MB 이하 파일만 올릴 수 있습니다.`, 'error'); continue; }
            try {
              const out = await api(`/api/records/${encodeURIComponent(id)}/${r.year}/files?name=${encodeURIComponent(f.name)}${byQ()}`, { method: 'POST', raw: f });
              putRecord(out.record);
              showSaved();
            } catch (e) {
              WT.banner(`${f.name}: ${e.message}`, 'error');
            }
          }
          draw();
        });
        append(filesBox, h('button', { type: 'button', class: 'btn noprint', onclick: () => pick.click() }, `+ ${editYear === y ? '올해' : editYear} 파일 올리기`), pick);
      }
      const words = h('section', {},
        h('h2', { class: 'sub-h' }, past ? `${yearWord(past.year)} 담당자가 남긴 말` : '이전 담당자가 남긴 말'),
        h('p', { class: `handoff${past && past.handoff ? '' : ' muted'}` }, (past && past.handoff) || '없음'));
      if (r && r.done && r.handoff) append(words, h('h2', { class: 'sub-h' }, '내가 남긴 말'), h('p', { class: 'handoff' }, r.handoff));
      return h('div', { class: 'extras' }, filesBox, words);
    }

    draw();
  }

  async function startRecord(id) {
    const t = state.byId.get(id);
    const y = thisYear();
    const steps = t.steps.map((s, i) => ({ name: s.name, start: i === 0 ? todayYmd() : '', end: '', memo: '', done: false }));
    if (!steps.length) steps.push({ name: t.name, start: todayYmd(), end: '', memo: '', done: false });
    try {
      await saveRecord({ taskId: id, year: y, owner: lsGet(LS_NAME, ''), handoff: '', done: false, steps });
      if (!isMine(id)) toggleMine(id);
      render();
    } catch (e) {
      WT.banner(e.message, 'error');
    }
  }

  /* ---------- 변경 기록 ---------- */

  const at = (ms) => { const d = new Date(ms); return `${d.getMonth() + 1}.${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

  /** What changed from one saved version to the next, in a few words. */
  function describeChange(prev, cur, all = []) {
    if (cur.before) return '이력을 남기기 전의 기록';
    if (!prev) return '기록 시작';
    if (cur.restoredFrom) { const v = all.find((x) => x.rev === cur.restoredFrom); return v ? `${at(v.at)} 상태로 되돌림` : '예전 상태로 되돌림'; }
    if (cur.file) return { add: '파일 올림', delete: '파일 지움', restore: '파일 되살림' }[cur.file.action] + `: ${cur.file.name}`;
    const out = [];
    const before = new Map(prev.steps.map((x) => [x.name, x]));
    const after = new Map(cur.steps.map((x) => [x.name, x]));
    for (const s of cur.steps) {
      const p = before.get(s.name);
      if (!p) { out.push(`단계 추가 ‘${s.name}’`); continue; }
      if (s.done !== p.done) out.push(s.done ? `‘${s.name}’ 끝냄` : `‘${s.name}’ 끝냄 취소`);
      else if (s.start !== p.start || s.end !== p.end) out.push(`‘${s.name}’ 날짜 고침`);
      if (s.memo !== p.memo) out.push(`‘${s.name}’ 메모 ${s.memo ? '고침' : '지움'}`);
    }
    for (const p of prev.steps) if (!after.has(p.name)) out.push(`단계 지움 ‘${p.name}’`);
    if (cur.done !== prev.done) out.push(cur.done ? '마무리' : '마무리 취소');
    else if (cur.handoff !== prev.handoff) out.push('남긴 말 고침');
    if (cur.owner !== prev.owner && !(cur.done && !prev.done)) out.push('이름 고침');
    if (!out.length) return '바뀐 내용 없음';
    return out.length > 3 ? `${out.slice(0, 3).join(', ')} 외 ${out.length - 3}건` : out.join(', ');
  }

  async function historyDialog(id, year, after) {
    let data;
    try {
      data = await api(`/api/records/${encodeURIComponent(id)}/${year}/history`);
    } catch (e) { WT.banner(e.message, 'error'); return; }
    const dlg = h('dialog', { class: 'dialog dialog-wide', 'aria-label': '변경 기록' });
    const close = () => { dlg.close(); dlg.remove(); };
    const done = (rec, msg) => { putRecord(rec); showSaved(); close(); after(); WT.banner(msg, 'success'); };
    const vs = data.versions; // newest first
    const list = h('ol', { class: 'hist' }, vs.map((v, i) => {
      const prev = vs[i + 1] || null;
      const restore = i > 0 && !v.file && h('button', { type: 'button', class: 'btn btn-small', onclick: async () => {
        if (!(await WT.askConfirm(`${at(v.at)} 상태로 되돌릴까요? 지금 상태도 변경 기록에 남아서 다시 되돌릴 수 있습니다.`, { ok: '되돌리기' }))) return;
        try {
          const cur = recordOf(id, year);
          const out = await api(`/api/records/${encodeURIComponent(id)}/${year}/restore`, { method: 'POST', body: { rev: cur.rev, to: v.rev, by: myName() } });
          done(out.record, `${at(v.at)} 상태로 되돌렸습니다.`);
        } catch (e) {
          if (e.status === 409) { close(); await loadRecords(); render(); }
          WT.banner(e.message, 'error');
        }
      } }, '이 상태로 되돌리기');
      return h('li', { class: i === 0 ? 'now' : '' },
        h('span', { class: 'hist-at' }, at(v.at)),
        h('span', { class: 'hist-what' }, describeChange(prev, v, vs), h('span', { class: 'hist-by' }, ` · ${v.by || '이름 없음'}`)),
        i === 0 ? h('span', { class: 'hist-tag' }, '지금') : restore || h('span'));
    }));
    append(dlg, h('h2', {}, '변경 기록'),
      h('p', { class: 'meta' }, `${taskName(id)} · ${year} · 최근 100번의 변경. 이름은 이 브라우저에서 마무리할 때 적은 이름입니다.`),
      list);
    if (data.trash.length) {
      append(dlg, h('h3', { class: 'sub-h hist-trash-h' }, '지운 파일'),
        h('ul', { class: 'files' }, data.trash.slice().reverse().map((f) => h('li', {},
          h('span', { class: 'hist-at' }, at(f.deletedAt)), h('span', { class: 'hist-file' }, f.name),
          h('button', { type: 'button', class: 'btn btn-small', onclick: async () => {
            try {
              const out = await api(`/api/records/${encodeURIComponent(id)}/${year}/files/${f.id}/restore`, { method: 'POST', body: { by: myName() } });
              done(out.record, `'${f.name}' 파일을 되살렸습니다.`);
            } catch (e) { WT.banner(e.message, 'error'); }
          } }, '되살리기')))));
    }
    append(dlg, h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'btn', onclick: close }, '닫기')));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
  }

  /* ---------- 타임라인 ---------- */

  function screenYear(year, showAll) {
    renderTop('year');
    const y = year || thisYear();
    const ids = showAll ? state.tasks.map((t) => t.id) : mine();
    const yearStart = new Date(y, 2, 1);
    const yearEnd = new Date(y + 1, 2, 1);
    const total = yearEnd - yearStart;
    const pos = (d) => Math.min(1, Math.max(0, (d - yearStart) / total));
    const pct = (x) => `${(x * 100).toFixed(2)}%`;
    const route = (yy, all) => `#/year/${yy}${all ? '/all' : ''}`;

    const box = h('section', { class: 'wrap year' });
    append(view, box);
    append(box, h('div', { class: 'year-hd' },
      h('div', {}, h('h1', { class: 'page-h' }, `${y}학년도 타임라인`),
        h('p', { class: 'page-sub' }, `${y}년 3월 – ${y + 1}년 2월 · 연한 막대는 ${y - 1}학년도 실제 날짜, 진한 막대는 ${y}학년도 기록입니다.`)),
      h('div', { class: 'acts noprint' },
        h('a', { class: 'btn', href: route(y - 1, showAll), 'aria-label': `${y - 1}학년도` }, `← ${y - 1}`),
        y !== thisYear() && h('a', { class: 'btn', href: route(thisYear(), showAll) }, '올해'),
        h('a', { class: 'btn', href: route(y + 1, showAll), 'aria-label': `${y + 1}학년도` }, `${y + 1} →`),
        h('a', { class: 'btn', href: route(y, !showAll) }, showAll ? '내 업무만' : '모든 업무'),
        h('button', { type: 'button', class: 'btn', onclick: () => window.print() }, '출력'))));
    if (!ids.length) {
      append(box, h('div', { class: 'first' }, h('p', {}, '맡은 업무를 고르면 여기에 한 해가 그려집니다.'), h('a', { class: 'btn btn-p btn-big', href: '#/all' }, '맡은 업무 고르기')));
      return;
    }

    /** A record's span as dates; an unfinished one runs to today (if today is in that year) or to its last date. */
    function spanOf(r, shift) {
      const days = r.steps.flatMap((s) => [s.start, s.end]).filter(Boolean).sort();
      if (!days.length) return null;
      let a = WT.parseYmd(days[0]);
      let b = WT.parseYmd(days[days.length - 1]);
      if (!r.done && WT.schoolYearOf(today()) === r.year && today() > b) b = today();
      if (shift) { a = shiftYear(a, shift); b = shiftYear(b, shift); }
      return { a, b: new Date(b.getFullYear(), b.getMonth(), b.getDate() + 1) };
    }

    const rows = ids.map((id) => {
      const t = state.byId.get(id);
      const cur = recordOf(id, y);
      const past = pastRecord(id, y);
      const bars = [];
      if (past) {
        const sp = spanOf({ ...past, done: true }, y - past.year);
        if (sp) bars.push({ lane: 'past', ...sp, label: `${past.year}학년도 ${span(WT.ymd(shiftYear(sp.a, past.year - y)), WT.ymd(shiftYear(new Date(sp.b - DAY), past.year - y)))}` });
      }
      if (cur) {
        const sp = spanOf(cur, 0);
        if (sp) bars.push({ lane: cur.done ? 'cur' : 'cur going', ...sp, label: `${y}학년도 ${span(WT.ymd(sp.a), WT.ymd(new Date(sp.b - DAY)))}${cur.done ? '' : ' · 진행 중'}` });
      }
      if (!bars.length) {
        const ms = WT.monthsOf(t.startMonth, t.endMonth);
        const yy = (m) => (m >= 3 ? y : y + 1);
        const a = new Date(yy(ms[0]), ms[0] - 1, 1);
        const last = ms[ms.length - 1];
        bars.push({ lane: 'plan', a, b: new Date(yy(last), last, 1), label: `기록 없음 · 보통 ${WT.periodText(t)}` });
      }
      const order = Math.min(...bars.map((b) => +b.a));
      return { id, t, bars, order };
    }).sort((p, q) => p.order - q.order);

    const months = WT.SCHOOL_MONTHS.map((m) => {
      const d = new Date(m >= 3 ? y : y + 1, m - 1, 1);
      return h('span', { class: 'tl-m', style: `left:${pct(pos(d))}` }, `${m}월`);
    });
    const grid = WT.SCHOOL_MONTHS.map((m) => h('span', { class: 'tl-grid', style: `left:${pct(pos(new Date(m >= 3 ? y : y + 1, m - 1, 1)))}` }));
    const t0 = today();
    const todayLine = t0 >= yearStart && t0 < yearEnd ? h('span', { class: 'tl-today', style: `left:${pct(pos(t0))}`, title: `오늘 ${md(todayYmd())}` }) : null;

    const table = h('div', { class: 'tl', role: 'list', 'aria-label': `${y}학년도 업무` },
      h('div', { class: 'tl-row tl-head', 'aria-hidden': 'true' }, h('span'), h('div', { class: 'tl-track' }, months)));
    for (const r of rows) {
      append(table, h('a', { class: 'tl-row', href: `#/task/${r.id}`, role: 'listitem', 'aria-label': `${r.t.name}: ${r.bars.map((b) => b.label).join(', ')}` },
        h('span', { class: 'tl-name' }, dot(r.t.category), r.t.name),
        h('div', { class: `tl-track ${catClass(r.t.category)}` }, grid.map((g) => g.cloneNode()), todayLine && todayLine.cloneNode(),
          r.bars.map((b) => h('span', { class: `tl-bar ${b.lane}`, style: `left:${pct(pos(b.a))};width:${pct(Math.max(0.004, pos(b.b) - pos(b.a)))}`, title: b.label })))));
    }
    const tlBox = h('div', { class: 'tl-box' }, table);
    // On a narrow screen the chart scrolls sideways: start with today in view.
    if (todayLine) requestAnimationFrame(() => { if (tlBox.scrollWidth > tlBox.clientWidth) tlBox.scrollLeft = Math.max(0, table.scrollWidth * pos(t0) - tlBox.clientWidth / 2); });
    append(box, tlBox,
      h('ul', { class: 'tl-legend', 'aria-label': '막대 안내' },
        h('li', {}, h('span', { class: 'tl-key past' }), `${y - 1}학년도 실제(같은 날짜로 옮겨 그림)`),
        h('li', {}, h('span', { class: 'tl-key cur' }), `${y}학년도 기록`),
        h('li', {}, h('span', { class: 'tl-key plan' }), '기록 없음: 업무 목록의 보통 기간'),
        todayLine && h('li', {}, h('span', { class: 'tl-key today' }), '오늘')));
  }

  /* ---------- 전체 업무 ---------- */

  function screenAll() {
    renderTop('all');
    const first = mine().length === 0;
    const q = h('input', { class: 'input search', type: 'search', placeholder: '업무 이름으로 찾기', 'aria-label': '업무 찾기' });
    const list = h('div');
    const foot = h('div', { class: 'all-foot' });
    function drawFoot() {
      clear(foot);
      const n = mine().length;
      append(foot, h('span', { class: 'muted' }, `내 업무 ${n}개`), n ? h('a', { class: 'btn btn-p', href: '#/home' }, '내 업무 보기') : null);
    }
    function draw() {
      clear(list);
      const w = q.value.trim();
      let any = false;
      for (const c of CATS) {
        const items = state.tasks.filter((t) => t.category === c.name && (!w || t.name.includes(w)));
        if (!items.length) continue;
        any = true;
        append(list, h('section', { class: 'cat-group' },
          h('h2', {}, dot(c.name), c.name),
          items.map((t) => {
            const btn = h('button', { type: 'button', class: 'btn mine-btn' });
            const paint = () => {
              const on = isMine(t.id);
              btn.textContent = on ? '내 업무 ✓' : '내 업무에 넣기';
              btn.classList.toggle('btn-p', on);
              btn.setAttribute('aria-pressed', String(on));
              btn.setAttribute('aria-label', `${t.name} ${on ? '내 업무에서 빼기' : '내 업무에 넣기'}`);
            };
            btn.addEventListener('click', () => { toggleMine(t.id); paint(); drawFoot(); });
            paint();
            const n = recordsOf(t.id).length;
            return h('div', { class: 'all-row' },
              h('a', { href: `#/task/${t.id}`, class: 'all-name' }, t.name),
              h('span', { class: 'all-meta' }, `보통 ${WT.periodText(t)}${n ? ` · 기록 ${n}개` : ''}`),
              btn);
          })));
      }
      if (!any) append(list, h('p', { class: 'empty' }, '찾는 업무가 없습니다.'));
      append(list, h('p', { class: 'muted small' }, '목록에 없는 업무인가요? ',
        h('button', { type: 'button', class: 'link', onclick: () => proposeDialog(null, q.value.trim()) }, '새 업무 제안')));
    }
    q.addEventListener('input', draw);
    draw();
    drawFoot();
    append(view, h('section', { class: 'wrap narrow' },
      h('h1', { class: 'page-h' }, first ? '맡은 업무 고르기' : '전체 업무'),
      h('p', { class: 'page-sub' }, first
        ? '올해 맡은 업무 옆의 ‘내 업무에 넣기’를 누르세요. 이 브라우저에 기억됩니다.'
        : '이름을 누르면 해마다의 기록을 봅니다. 맡은 업무는 오른쪽 버튼으로 넣고 뺍니다.'),
      q, list, foot));
    if (first) q.focus();
  }

  /* ---------- proposals ---------- */

  function proposeDialog(task, nameHint = '') {
    const edit = !!task;
    const t = task || { name: nameHint, category: CATS[0].name, startMonth: today().getMonth() + 1, endMonth: today().getMonth() + 1, notes: '', steps: [] };
    const name = h('input', { class: 'input', value: t.name, maxlength: '100' });
    const cat = h('select', { class: 'select' }, (state.cfg.categories || CATS.map((c) => c.name)).map((c) => h('option', { value: c, selected: c === t.category }, c)));
    const monthSel = (v) => h('select', { class: 'select' }, WT.SCHOOL_MONTHS.map((m) => h('option', { value: String(m), selected: m === v }, `${m}월`)));
    const sm = monthSel(t.startMonth);
    const em = monthSel(t.endMonth);
    const notes = h('textarea', { class: 'ta', rows: '3', maxlength: '1000' });
    notes.value = t.notes || '';
    const steps = h('textarea', { class: 'ta', rows: '5', placeholder: '한 줄에 한 단계\n예: 성적 입력 확인 | 3' });
    steps.value = WT.stepsToText(t.steps);
    const who = h('input', { class: 'input', value: lsGet(LS_NAME, ''), maxlength: '30' });
    const err = h('p', { class: 'err', role: 'alert' });
    const dlg = h('dialog', { class: 'dialog dialog-wide' });
    const close = () => { dlg.close(); dlg.remove(); };
    async function submit() {
      err.textContent = '';
      let body;
      try {
        body = {
          type: edit ? 'edit' : 'new', targetId: edit ? task.id : undefined, proposer: who.value.trim(),
          task: { name: name.value.trim(), category: cat.value, startMonth: Number(sm.value), endMonth: Number(em.value), notes: notes.value.trim(), steps: WT.textToSteps(steps.value) },
        };
        if (edit && WT.sameTask(task, body.task)) throw new Error('바뀐 내용이 없습니다.');
        await api('/api/proposals', { method: 'POST', body });
      } catch (e) {
        err.textContent = e.message;
        return;
      }
      if (body.proposer) lsSet(LS_NAME, body.proposer);
      close();
      await refreshIdeaCount();
      WT.banner('의견을 올렸습니다. 선생님들의 투표 뒤 관리자가 등록합니다.', 'success');
      if (location.hash.startsWith('#/ideas')) render();
    }
    append(dlg,
      h('h2', {}, edit ? '고치기 제안' : '새 업무 제안'),
      h('label', { class: 'field' }, '업무 이름', name),
      h('label', { class: 'field' }, '분류', cat),
      h('div', { class: 'field' }, '기간', h('div', { class: 'two' }, sm, h('span', {}, '~'), em)),
      h('label', { class: 'field' }, '설명', notes),
      h('label', { class: 'field' }, '단계', steps),
      h('label', { class: 'field' }, '이름(선택)', who),
      err,
      h('div', { class: 'dialog-actions' },
        h('button', { type: 'button', class: 'btn', onclick: close }, '닫기'),
        h('button', { type: 'button', class: 'btn btn-p', onclick: submit }, '올리기')));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
    (edit ? notes : name).focus();
  }

  async function screenIdeas() {
    renderTop('ideas');
    const box = h('section', { class: 'ideas' },
      h('div', { class: 'hd' }, h('h1', {}, '의견'), h('button', { type: 'button', class: 'btn', onclick: () => proposeDialog(null) }, '새 업무 제안')),
      h('p', { class: 'crit' }, WT.criteriaText(state.cfg)));
    append(view, box);
    await refreshIdeaCount();
    const data = state.ideas || { proposals: [], history: [] };
    if (!data.proposals.length) append(box, h('p', { class: 'empty' }, '올라온 의견이 없습니다.'));
    for (const p of data.proposals) {
      const vote = async (v) => {
        try {
          await api(`/api/proposals/${p.id}/vote`, { method: 'POST', body: { voter: voterId(), vote: v } });
          render();
        } catch (e) { WT.banner(e.message, 'error'); }
      };
      const open = p.status === 'open';
      append(box, h('div', { class: 'prop' }, WT.proposalBody(p, state.cfg),
        h('div', { class: 'votes' }, open
          ? [h('button', { type: 'button', class: `btn btn-small${p.myVote === 'up' ? ' on' : ''}`, onclick: () => vote('up') }, '찬성'),
            h('button', { type: 'button', class: `btn btn-small${p.myVote === 'down' ? ' on' : ''}`, onclick: () => vote('down') }, '반대')]
          : h('span', { class: 'muted' }, WT.STATUS_LABEL[p.status]))));
    }
    if (data.history.length) append(box, h('div', { class: 'history' }, h('h3', {}, '최근 결정'), h('ul', { class: 'plain' }, data.history.map(WT.historyItem))));
  }

  /* ---------- router ---------- */

  /** Old addresses (bookmarks) lead to the new screens. */
  function oldRoute(screen, a, b) {
    if (screen === 'pick') return '#/all';
    if (screen === 'note') return a ? `#/task/${a}${Number(b) ? `/${Number(b)}` : ''}` : '#/home';
    if (screen === 'doing') return a ? (Number(b) && Number(b) !== thisYear() ? `#/task/${a}/0/${Number(b)}` : `#/task/${a}`) : '#/home';
    if (screen === 'home' && a) return '#/home';
    return null;
  }

  function render() {
    clear(view);
    window.scrollTo(0, 0);
    const [, screen, a, b, c] = (location.hash || '#/home').split('/');
    const moved = oldRoute(screen, a, b);
    if (moved) { location.replace(moved); return; }
    if (screen === 'task') return screenTask(decodeURIComponent(a || ''), Number(b) || 0, Number(c) || 0);
    if (screen === 'year') return screenYear(Number(a) || 0, b === 'all');
    if (screen === 'all') return screenAll();
    if (screen === 'ideas') return screenIdeas();
    return screenHome();
  }

  window.addEventListener('hashchange', async () => {
    WT.banner('');
    try { await loadRecords(); } catch (e) { WT.banner(e.message, 'error'); }
    render();
  });

  (async () => {
    try {
      await loadAll();
    } catch (e) {
      WT.banner(e.message, 'error');
      return;
    }
    render();
    refreshIdeaCount();
  })();
})();
