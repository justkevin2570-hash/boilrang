'use strict';
/*
 * Teacher page. Screens (hash routes):
 *   #/home                             my tasks: now · soon · done this year · later
 *   #/task/<taskId>[/<cmpYear>[/<editYear>]]
 *                                      one task on one page: the record being written (this year by default)
 *                                      step by step beside an older year's record (the newest older one by default)
 *   #/month[/<YYYY-MM>]                month calendar: the steps of my tasks (this year's, or guessed from the older record)
 *                                      and the school's events, the first view of the timeline
 *   #/year[/<year>[/all]]              timeline of a school year (March to February): my tasks, or every task
 *   #/all                              every task: open one, put it in or take it out of my tasks, add a new one
 * Old routes (#/pick, #/note, #/doing, #/home/<id>, #/ideas) lead to the new ones.
 * Tasks and records are shared on the school server: anyone may add or edit a task, every change is kept.
 * Only "my tasks" and my name stay in this browser.
 */
(function () {
  const { h, append, clear, api, catClass, CATS } = WT;
  const LS_MINE = 'wt.mine.v1';
  const LS_NAME = 'wt.name';
  const DAY = 24 * 60 * 60 * 1000;
  const WEEKDAY = '일월화수목금토';

  const state = { cfg: null, tasks: [], byId: new Map(), records: [], events: [] };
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
  /** The same weekday n years later (or earlier): schools move a yearly job to the same day of the week, not the same date. */
  function toYear(d, n) {
    const x = shiftYear(d, n);
    return n ? new Date(x.getFullYear(), x.getMonth(), x.getDate() + ((d.getDay() - x.getDay() + 10) % 7) - 3) : x;
  }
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

  /* ---------- data ---------- */

  const recordOf = (taskId, year) => state.records.find((r) => r.taskId === taskId && r.year === year);
  const recordsOf = (taskId) => state.records.filter((r) => r.taskId === taskId).sort((a, b) => b.year - a.year);
  /** The record to learn from: last year's, or the newest older one. */
  const pastRecord = (taskId, before = thisYear()) => recordsOf(taskId).find((r) => r.year < before) || null;

  async function loadAll() {
    const [cfg, tasks, recs, evs] = await Promise.all([api('/api/config'), api('/api/tasks'), api('/api/records'), api('/api/events')]);
    state.cfg = cfg;
    setTasks(tasks.tasks);
    state.records = recs.records;
    state.events = evs.events;
  }
  function setTasks(list) {
    state.tasks = WT.sortTasks(list);
    state.byId = new Map(state.tasks.map((t) => [t.id, t]));
  }
  async function loadTasks() {
    setTasks((await api('/api/tasks')).tasks);
  }
  async function loadRecords() {
    state.records = (await api('/api/records')).records;
  }
  async function loadEvents() {
    state.events = (await api('/api/events')).events;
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
  /** Mark a step done today; the next open step starts there. True when no step is left. */
  function finishStep(r, i) {
    const s = r.steps[i];
    s.done = true;
    if (!s.end) s.end = todayYmd();
    if (!s.start) s.start = (i > 0 && r.steps[i - 1].end) || s.end;
    if (s.start > s.end) s.start = s.end;
    const n = r.steps.findIndex((x) => !x.done);
    if (n >= 0 && !r.steps[n].start) r.steps[n].start = s.end;
    return n < 0;
  }
  function reopenStep(r, i) {
    r.steps[i].done = false;
    r.steps[i].end = '';
    r.done = false;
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
      const start = toYear(WT.parseYmd(ps.start), thisYear() - past.year);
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
      if (t) append(acts, h('button', { type: 'button', class: 'btn', onclick: () => taskDialog(t) }, '업무 고치기'));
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
        const last = finishStep(r, i);
        if (open === i) open = -1;
        if (last && !r.done) wrapOpen = true;
        commit(r);
      }
      function undo(i) {
        reopenStep(r, i);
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

  const LS_RANGE = 'wt.tl.range';
  const LS_CLOSED = 'wt.tl.closed';
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const mdOf = (d) => `${d.getMonth() + 1}.${d.getDate()}`;
  const dayDiff = (a, b) => Math.round((b - a) / DAY);

  /** How long a step usually takes: the older record's same step, else the task's own estimate. */
  function stepDays(t, past, name, i) {
    const p = past && past.steps.find((s) => s.name === name);
    if (p && p.start) return Math.max(1, daysBetween(p.start, p.end || p.start));
    const ts = t.steps.find((s) => s.name === name) || t.steps[i];
    return Math.max(1, (ts && ts.days) || 3);
  }

  /**
   * What one task's row shows in a school year: bar pieces, a thin line for the older record
   * shifted to this year, and a short label. Pieces: fin (all done), done, going (done up to today),
   * left (not done yet, placed where it should fall), hatch (not started: expected or usual time).
   */
  function tlRow(id, y) {
    const t = state.byId.get(id);
    const t0 = today();
    const isNow = y === thisYear();
    const cur = recordOf(id, y);
    const past = pastRecord(id, y);
    const out = { id, t, segs: [], past: null, label: '', strong: false, side: '', sub: '', steps: null };
    let pastSpan = null;
    if (past) {
      const ps = recSpan({ ...past, done: true });
      if (ps.start) {
        const sh = y - past.year;
        const a = toYear(WT.parseYmd(ps.start), sh);
        const b = new Date(Math.max(a, toYear(WT.parseYmd(ps.end || ps.start), sh)));
        pastSpan = { a, b: addDays(b, 1), year: past.year, start: ps.start, end: ps.end, days: ps.days };
        out.past = pastSpan;
      }
    }
    const yr = pastSpan && (pastSpan.year === y - 1 ? '작년' : `${pastSpan.year}년`);
    if (cur) {
      const going = !cur.done;
      const proj = going && isNow;
      let cursor = null;
      cur.steps.forEach((s, i) => {
        let a = WT.parseYmd(s.start);
        let b = WT.parseYmd(s.end);
        const est = stepDays(t, past, s.name, i);
        if (s.done) {
          a = a || b || cursor; b = b || a;
          if (!a) return;
          out.segs.push({ kind: going ? 'done' : 'fin', a, b: addDays(b, 1), i, name: s.name, title: `${s.name} · 끝냄` });
          cursor = addDays(b, 1);
        } else if (a) {
          const end = b || (proj ? new Date(Math.max(t0, addDays(a, est - 1))) : a);
          const stop = addDays(end, 1);
          const split = proj ? Math.min(1, Math.max(0, (addDays(t0, 1) - a) / (stop - a))) : 1;
          out.segs.push({ kind: 'going', a, b: stop, split, i, name: s.name, title: `${s.name} · 하는 중` });
          cursor = stop;
        } else if (proj) {
          a = cursor && cursor > t0 ? cursor : addDays(t0, 1);
          const stop = addDays(a, est);
          out.segs.push({ kind: 'left', a, b: stop, i, name: s.name, title: `${s.name} · 남음(예상)` });
          cursor = stop;
        }
      });
      const n = cur.steps.length;
      const done = cur.steps.filter((s) => s.done).length;
      if (out.segs.length) {
        out.steps = cur.steps.map((s) => (s.done ? 2 : s.start ? 1 : 0));
        if (going) {
          out.strong = true;
          out.label = out.side = `${done} / ${n} 단계`;
          const now = cur.steps.find((s) => !s.done);
          out.sub = [now && `지금: ${now.name}`, pastSpan && pastSpan.end && `${yr}엔 ${md(pastSpan.end)}에 끝냄`].filter(Boolean).join(' · ');
        } else {
          const s = recSpan(cur);
          out.label = span(s.start, s.end);
          out.side = '끝냄';
          out.sub = `${out.label}${s.days ? ` · ${s.days}일` : ''}`;
        }
        return out;
      }
    }
    if (pastSpan) {
      const diff = dayDiff(t0, pastSpan.a);
      out.segs.push({ kind: 'hatch', a: pastSpan.a, b: pastSpan.b, title: `${yr} 날짜로 짐작` });
      const pastText = `${yr}엔 ${span(pastSpan.start, pastSpan.end)}${pastSpan.days ? ` · ${pastSpan.days}일 걸림` : ''}`;
      if (y < thisYear()) { out.label = out.side = '기록 없음'; }
      else if (y > thisYear() || diff > 14) { out.label = `${mdOf(pastSpan.a)}쯤 시작 예상`; out.side = `${mdOf(pastSpan.a)}쯤`; }
      else if (diff > 0) { out.label = `${diff}일 뒤 시작 예상`; out.side = `${diff}일 뒤`; }
      else if (pastSpan.b > t0) { out.label = out.side = '지금쯤 시작'; }
      else { out.label = `${yr}엔 ${span(pastSpan.start, pastSpan.end)}`; out.side = '기록 없음'; }
      out.sub = pastText;
      return out;
    }
    const ms = WT.monthsOf(t.startMonth, t.endMonth);
    const yy = (m) => (m >= 3 ? y : y + 1);
    const last = ms[ms.length - 1];
    out.segs.push({ kind: 'hatch', a: new Date(yy(ms[0]), ms[0] - 1, 1), b: new Date(yy(last), last, 1), title: '날짜 기록 없음' });
    out.label = out.side = `보통 ${WT.periodText(t)}`;
    out.sub = '아직 날짜 기록 없음';
    return out;
  }

  function screenYear(year, showAll) {
    renderTop('year');
    const y = year || thisYear();
    const ids = showAll ? state.tasks.map((t) => t.id) : mine();
    const yd = (m, d) => new Date(m >= 3 ? y : y + 1, m - 1, d);
    const yearStart = yd(3, 1);
    const yearEnd = new Date(y + 1, 2, 1);
    const term2 = yd(8, 16);
    const t0 = today();
    const todayIn = t0 >= yearStart && t0 < yearEnd;
    const focus = todayIn ? t0 : yearStart;
    const inTerm2 = focus >= term2;
    let range = lsGet(LS_RANGE, 'month');
    if (!['year', 'term', 'two'].includes(range)) range = 'year';
    let S = yearStart;
    let E = yearEnd;
    if (range === 'term') [S, E] = inTerm2 ? [term2, yearEnd] : [yearStart, term2];
    if (range === 'two') {
      S = addDays(focus, -30);
      if (S < yearStart) S = yearStart;
      E = addDays(S, 61);
      if (E > yearEnd) { E = yearEnd; S = addDays(E, -61); }
    }
    const pos = (d) => (d - S) / (E - S);
    const C = (x) => Math.min(1, Math.max(0, x));
    const pct = (x) => `${(x * 100).toFixed(3)}%`;
    const vis = (a, b) => pos(b) > 0 && pos(a) < 1;
    const route = (yy, all) => `#/year/${yy}${all ? '/all' : ''}`;
    const setRange = (r) => { lsSet(LS_RANGE, r); render(); };
    const seg = (label, on, onclick, extra = {}) => h('button', { type: 'button', 'aria-pressed': String(on), onclick, ...extra }, label);

    const box = h('section', { class: 'wrap year' });
    append(view, box);
    append(box, h('div', { class: 'tl-hd' },
      h('div', { class: 'tl-yr' },
        h('a', { class: 'icon-btn noprint', href: route(y - 1, showAll), 'aria-label': `${y - 1}학년도` }, WT.icon('left', 18)),
        h('h1', {}, `${y}학년도`),
        h('a', { class: 'icon-btn noprint', href: route(y + 1, showAll), 'aria-label': `${y + 1}학년도` }, WT.icon('right', 18))),
      h('div', { class: 'seg noprint', role: 'group', 'aria-label': '보는 범위' },
        seg('한 달', false, () => { lsSet(LS_RANGE, 'month'); location.hash = '#/month'; }),
        seg('1년', range === 'year', () => setRange('year')),
        seg(inTerm2 ? '2학기' : '1학기', range === 'term', () => setRange('term')),
        seg('두 달', range === 'two', () => setRange('two'))),
      h('button', { type: 'button', class: 'btn noprint', onclick: () => { lsSet(LS_RANGE, 'two'); if (y === thisYear()) render(); else location.hash = route(thisYear(), showAll); } }, '오늘'),
      h('span', { class: 'sp' }),
      h('div', { class: 'seg noprint', role: 'group', 'aria-label': '보기' },
        h('a', { href: route(y, false), 'aria-current': showAll ? null : 'true', class: showAll ? '' : 'on' }, '내 업무'),
        h('a', { href: route(y, true), 'aria-current': showAll ? 'true' : null, class: showAll ? 'on' : '' }, '모든 업무')),
      h('button', { type: 'button', class: 'icon-btn noprint', 'aria-label': '출력', onclick: () => window.print() }, WT.icon('print', 18)),
      h('button', { type: 'button', class: 'btn btn-p noprint', onclick: () => taskDialog(null) }, WT.icon('plus', 15), '업무 추가')));
    if (!ids.length) {
      append(box, h('div', { class: 'first' }, h('p', {}, '맡은 업무를 고르면 여기에 한 해가 그려집니다.'), h('a', { class: 'btn btn-p btn-big', href: '#/all' }, '맡은 업무 고르기')));
      return;
    }

    const rows = ids.map((id) => tlRow(id, y)).map((r) => ({ ...r, a0: new Date(Math.min(...r.segs.map((s) => +s.a))), b0: new Date(Math.max(...r.segs.map((s) => +s.b))) }));
    rows.sort((p, q) => p.a0 - q.a0);
    const closed = new Set(lsGet(LS_CLOSED, []));
    const split = range === 'two';

    // Axis: term bands, month or week ticks, today.
    const axis = h('div', { class: 'tl-axis' });
    for (const [name, a, b] of [['1학기', yearStart, term2], ['2학기', term2, yearEnd]]) {
      if (vis(a, b)) append(axis, h('span', { class: 'tl-term', style: `left:calc(${pct(C(pos(a)))} + 1px);width:calc(${pct(C(pos(b)) - C(pos(a)))} - 2px)` }, name));
    }
    const shades = [];
    WT.SCHOOL_MONTHS.forEach((m, i) => {
      const a = yd(m, 1);
      const b = new Date(a.getFullYear(), a.getMonth() + 1, 1);
      if (!vis(a, b)) return;
      if (i % 2) shades.push(h('span', { class: 'tl-shade', style: `left:${pct(C(pos(a)))};width:${pct(C(pos(b)) - C(pos(a)))}` }));
      if (!split && pos(a) >= 0 && pos(a) < 0.99) append(axis, h('span', { class: 'tl-tick', style: `left:${pct(pos(a))}` }, `${m}월`));
    });
    if (split) {
      let d = addDays(S, (8 - S.getDay()) % 7); // Mondays
      for (; d < E; d = addDays(d, 7)) {
        if (pos(d) > 0.97) continue;
        const first = d.getDate() <= 7;
        append(axis, h('span', { class: `tl-tick${first ? ' strong' : ''}`, style: `left:${pct(pos(d))}` }, first ? `${d.getMonth() + 1}월 ${d.getDate()}일` : String(d.getDate())));
      }
    }
    const tx = todayIn && t0 >= S && t0 < E ? pct(pos(t0) + 0.5 / dayDiff(S, E)) : null;
    if (tx) append(axis, h('span', { class: 'tl-pill', style: `left:${tx}` }, `오늘 ${mdOf(t0)}`));

    const bg = h('div', { class: 'tl-bg', 'aria-hidden': 'true' }, shades, tx && h('span', { class: 'tl-today', style: `left:${tx}` }));
    const chart = h('div', { class: split ? 'tl split' : 'tl' }, bg, h('div', { class: 'tl-row tl-head' }, h('span'), axis));

    function bar(r) {
      const parts = [];
      if (r.past && vis(r.past.a, r.past.b)) {
        const a = C(pos(r.past.a)); const b = C(pos(r.past.b));
        parts.push(h('span', { class: 'tl-past', title: `${r.past.year}학년도 ${span(r.past.start, r.past.end)}`, style: `left:${pct(a)};width:${pct(b - a)}` }));
      }
      const steps = r.segs.filter((s) => s.kind !== 'hatch');
      r.segs.forEach((s) => {
        if (!vis(s.a, s.b)) return;
        const a = C(pos(s.a)); const b = C(pos(s.b));
        const k = steps.indexOf(s);
        const style = [`left:${pct(a)}`, `width:calc(${pct(b - a)}${split || s.kind === 'hatch' ? ' - 2px' : ''})`];
        if (s.kind === 'going') style.push(`--sp:${(s.split * 100).toFixed(1)}%`);
        const cls = ['tl-seg', s.kind];
        if (!split && s.kind !== 'hatch') {
          if (k === 0) cls.push('s-first');
          if (k === steps.length - 1) cls.push('s-last');
        }
        parts.push(h('span', { class: cls.join(' '), title: s.title, style: style.join(';') }, split && s.name ? s.name : ''));
      });
      if (vis(r.a0, r.b0)) {
        const right = C(pos(r.b0)) > 0.84;
        parts.push(h('span', { class: `tl-lab${r.strong ? ' strong' : ''}`, style: right ? `right:calc(${pct(1 - C(pos(r.a0)))} + 8px)` : `left:calc(${pct(C(pos(r.b0)))} + 6px)` }, r.label));
      }
      return parts;
    }

    const cards = h('div', { class: 'tl-cards' });
    for (const c of CATS) {
      const items = rows.filter((r) => r.t.category === c.name);
      if (!items.length) continue;
      const open = !closed.has(c.name);
      const mini = open ? [] : items.filter((r) => vis(r.a0, r.b0)).map((r) => {
        const a = C(pos(r.a0)); const b = C(pos(r.b0));
        return h('span', { class: `tl-mini${r.steps ? '' : ' none'}`, style: `left:${pct(a)};width:calc(${pct(b - a)} - 2px)` });
      });
      append(chart, h('div', { class: 'tl-row tl-grp' },
        h('button', { type: 'button', class: 'tl-grp-btn', 'aria-expanded': String(open), onclick: () => {
          if (open) closed.add(c.name); else closed.delete(c.name);
          lsSet(LS_CLOSED, [...closed]); render();
        } }, WT.icon('right', 14), dot(c.name), c.name, h('span', { class: 'tl-count' }, `${items.length}개`)),
        h('div', { class: 'tl-track' }, mini)));
      if (open) {
        for (const r of items) {
          append(chart, h('a', { class: 'tl-row tl-task', href: `#/task/${r.id}`, 'aria-label': `${r.t.name}: ${r.label}` },
            h('span', { class: `tl-name${r.strong ? ' strong' : r.steps ? '' : ' quiet'}` }, r.t.name),
            h('div', { class: 'tl-track' }, bar(r))));
        }
        append(chart, h('div', { class: 'tl-row tl-addrow noprint' },
          h('button', { type: 'button', class: 'tl-add', onclick: () => taskDialog(null, { category: c.name }) }, `+ ${c.name} 업무 추가`), h('span')));
      }
    }

    // Phone: one card list by the month each task starts; months before this one fold away.
    const nowKey = todayIn ? t0.getFullYear() * 12 + t0.getMonth() : -1;
    const byMonth = new Map();
    for (const r of rows) {
      // A task under way (or expected around now) belongs to this month, the rest to the month they start.
      const now = todayIn && (r.strong || (r.a0 <= t0 && r.b0 > t0));
      const key = now ? nowKey : r.a0.getFullYear() * 12 + r.a0.getMonth();
      if (!byMonth.has(key)) byMonth.set(key, []);
      byMonth.get(key).push(r);
    }
    const monthCard = (key, list) => h('section', { class: 'tl-month' },
      h('h2', {}, `${(key % 12) + 1}월`, key === nowKey && h('span', { class: 'tl-now' }, '지금')),
      list.map((r) => h('a', { class: `tl-card ${catClass(r.t.category)}`, href: `#/task/${r.id}` },
        h('span', { class: 'tl-card-hd' }, dot(r.t.category), h('b', {}, r.t.name), h('span', { class: 'tl-card-side' }, r.side)),
        h('span', { class: 'tl-card-bar', 'aria-hidden': 'true' }, r.steps
          ? r.steps.map((v) => h('span', { class: v === 2 ? 'done' : v === 1 ? 'going' : '' }))
          : h('span', { class: 'none' })),
        r.sub && h('span', { class: 'tl-card-sub' }, r.sub))));
    const keys = [...byMonth.keys()].sort((p, q) => p - q);
    const before = keys.filter((k) => k < nowKey);
    if (before.length) {
      const n = before.reduce((s, k) => s + byMonth.get(k).length, 0);
      append(cards, h('details', { class: 'tl-before' },
        h('summary', {}, `${(before[0] % 12) + 1}월 – ${(before[before.length - 1] % 12) + 1}월 · 업무 ${n}개`),
        before.map((k) => monthCard(k, byMonth.get(k)))));
    }
    for (const k of keys.filter((k2) => k2 >= nowKey)) append(cards, monthCard(k, byMonth.get(k)));

    const tlBox = h('div', { class: 'tl-box' }, chart);
    append(box, tlBox, cards,
      h('ul', { class: 'tl-legend', 'aria-label': '막대 안내' },
        h('li', {}, h('span', { class: 'tl-key done' }), '끝낸 단계'),
        h('li', {}, h('span', { class: 'tl-key left' }), '남은 단계(지난 기록 기준 예상)'),
        h('li', {}, h('span', { class: 'tl-key hatch' }), '아직 시작 안 함'),
        h('li', {}, h('span', { class: 'tl-key past' }), '지난 기록(같은 요일로 옮김)'),
        h('li', { class: 'tl-legend-hint' }, '막대를 누르면 업무 페이지로 갑니다')));
    // Step names in the two-month view: hide the ones that do not fit.
    if (split) requestAnimationFrame(() => { for (const el of chart.querySelectorAll('.tl-seg')) if (el.scrollWidth > el.clientWidth + 1) el.textContent = ''; });
  }

  /* ---------- 달력(한 달) ---------- */

  const LS_HIDDEN = 'wt.cal.hidden';
  const WEEK = ['월', '화', '수', '목', '금', '토', '일'];
  const PIECES = 8; // colours .pc-0 … .pc-7 in style.css
  const BUDDY = '<svg viewBox="0 0 92 104" aria-hidden="true"><path d="M10 50a36 36 0 0 1 72 0v36a14 14 0 0 1-14 14H24a14 14 0 0 1-14-14z" fill="#ff4b33"/><path d="M58 17a36 36 0 0 1 24 33v36a14 14 0 0 1-14 14H52c10-20 14-55 6-83z" fill="#dd3520"/><circle cx="31" cy="50" r="17" fill="#fff" stroke="#1c1a14" stroke-width="5"/><circle cx="63" cy="50" r="17" fill="#fff" stroke="#1c1a14" stroke-width="5"/><circle cx="36" cy="51" r="7" fill="#1c1a14"/><circle cx="68" cy="51" r="7" fill="#1c1a14"/><path d="M41 78q6 6 12 0" stroke="#1c1a14" stroke-width="4" stroke-linecap="round" fill="none"/></svg>';
  // Lunar holidays of each year: 설날, 부처님오신날, 추석.
  const LUNAR = {
    2024: ['02-10', '05-15', '09-17'], 2025: ['01-29', '05-05', '10-06'], 2026: ['02-17', '05-24', '09-25'], 2027: ['02-07', '05-13', '09-15'],
    2028: ['01-27', '05-02', '10-03'], 2029: ['02-13', '05-20', '09-22'], 2030: ['02-03', '05-09', '09-12'],
  };
  const holidayCache = new Map();
  /** Public holidays of a year with their substitute days: 'YYYY-MM-DD' -> name. */
  function holidays(y) {
    if (holidayCache.has(y)) return holidayCache.get(y);
    const list = []; // [date, name, when a substitute day follows: '' never, 'w' on any weekend, 's' on a Sunday]
    const on = (md2, name, rule) => list.push([WT.parseYmd(`${y}-${md2}`), name, rule]);
    on('01-01', '새해 첫날', ''); on('03-01', '삼일절', 'w'); on('05-05', '어린이날', 'w'); on('06-06', '현충일', '');
    on('08-15', '광복절', 'w'); on('10-03', '개천절', 'w'); on('10-09', '한글날', 'w'); on('12-25', '성탄절', 'w');
    if (y >= 2026) { on('05-01', '노동절', 'w'); on('07-17', '제헌절', 'w'); }
    if (LUNAR[y]) {
      const [seol, buddha, chu] = LUNAR[y];
      on(buddha, '부처님오신날', 'w');
      for (const [d, name] of [[seol, '설'], [chu, '추석']]) {
        const mid = WT.parseYmd(`${y}-${d}`);
        for (const k of [-1, 0, 1]) list.push([addDays(mid, k), k ? `${name} 연휴` : name === '설' ? '설날' : name, 's']);
      }
    }
    list.sort((p, q) => p[0] - q[0]);
    const map = new Map();
    const extra = [];
    for (const [d, name, rule] of list) {
      const key = WT.ymd(d);
      const wd = d.getDay();
      if (rule && (map.has(key) || wd === 0 || (rule === 'w' && wd === 6))) extra.push(d);
      map.set(key, map.has(key) ? `${map.get(key)} · ${name}` : name);
    }
    for (const d of extra) {
      let x = addDays(d, 1);
      while (x.getDay() === 0 || x.getDay() === 6 || map.has(WT.ymd(x))) x = addDays(x, 1);
      map.set(WT.ymd(x), '대체공휴일');
    }
    holidayCache.set(y, map);
    return map;
  }

  /**
   * The dated steps of a task in the given school years. kind: done, now (under way), left (this year's record, date guessed),
   * plan (no record yet: the older record's steps on the same weekdays).
   */
  function calPieces(id, years) {
    const out = [];
    for (const y of years) {
      const segs = tlRow(id, y).segs.filter((s) => s.kind !== 'hatch');
      const past = pastRecord(id, y);
      if (segs.length) {
        for (const s of segs) out.push({ id, y, i: s.i, name: s.name, a: s.a, b: addDays(s.b, -1), kind: s.kind === 'left' ? 'left' : s.kind === 'going' ? 'now' : 'done' });
      } else if (past && y >= thisYear()) {
        past.steps.forEach((s, i) => {
          if (!s.start && !s.end) return;
          const a = toYear(WT.parseYmd(s.start || s.end), y - past.year);
          out.push({ id, y, i, name: s.name, a, b: new Date(Math.max(a, toYear(WT.parseYmd(s.end || s.start), y - past.year))), kind: 'plan' });
        });
      }
    }
    return out;
  }
  const KIND = { done: '끝냄', now: '하는 중', left: '예상', plan: '작년 기록으로 짐작' };
  const spanD = (a, b) => span(WT.ymd(a), WT.ymd(b));

  let calSel = null;                 // the step in the side card: {id, y, i}
  let calSeen = { month: '', weeks: new Set() }; // cleared weeks already shown, so only a new stamp moves

  function screenMonth(param, { drop = '', focus = '' } = {}) {
    renderTop('year');
    const m0 = /^(\d{4})-(\d{2})$/.exec(param || '');
    const t0 = today();
    const first = m0 && Number(m0[2]) >= 1 && Number(m0[2]) <= 12 ? new Date(Number(m0[1]), Number(m0[2]) - 1, 1) : new Date(t0.getFullYear(), t0.getMonth(), 1);
    const Y = first.getFullYear();
    const M = first.getMonth();
    const last = new Date(Y, M + 1, 0);
    const key = WT.ymd(first).slice(0, 7);
    const route = (n) => `#/month/${WT.ymd(new Date(Y, M + n, 1)).slice(0, 7)}`;
    const redraw = (opts) => { clear(view); screenMonth(key, opts); };
    const from = addDays(first, -((first.getDay() + 6) % 7));
    const to = addDays(last, (7 - last.getDay()) % 7);
    const years = [...new Set([WT.schoolYearOf(from), WT.schoolYearOf(to)])];
    const ids = mine();
    const hidden = new Set(lsGet(LS_HIDDEN, []));
    const color = (id) => `pc-${ids.indexOf(id) % PIECES}`;

    const all = ids.flatMap((id) => calPieces(id, years)).filter((p) => p.a <= to && p.b >= from);
    const shown = all.filter((p) => !hidden.has(p.id)).sort((p, q) => p.a - q.a || q.b - p.b);
    const events = state.events.map((e) => ({ ev: e, name: e.name, a: WT.parseYmd(e.start), b: WT.parseYmd(e.end) }))
      .filter((e) => e.a <= to && e.b >= from).sort((p, q) => p.a - q.a || q.b - p.b);
    const same = (p) => calSel && p.id === calSel.id && p.y === calSel.y && p.i === calSel.i;
    if (!shown.some(same)) {
      const inMonth = shown.filter((p) => p.a <= last && p.b >= first);
      const p = inMonth.find((x) => x.kind === 'now') || inMonth.find((x) => x.kind !== 'done' && x.b >= t0) || inMonth[inMonth.length - 1];
      calSel = p ? { id: p.id, y: p.y, i: p.i } : null;
    }
    const pick = (p) => { calSel = { id: p.id, y: p.y, i: p.i }; redraw({ focus: `p-${p.id}-${p.y}-${p.i}` }); const card = view.querySelector('.cal-card'); if (card && window.innerWidth <= 1040) card.scrollIntoView({ block: 'nearest' }); };
    const pieceAttrs = (p) => ({ type: 'button', 'data-key': `p-${p.id}-${p.y}-${p.i}`, 'aria-pressed': String(!!same(p)), onclick: () => pick(p), title: `${taskName(p.id)} · ${p.name}`, 'aria-label': `${taskName(p.id)} ${p.name}, ${spanD(p.a, p.b)}, ${KIND[p.kind]}` });

    const box = h('section', { class: 'wrap year cal' });
    append(view, box);
    append(box, h('div', { class: 'tl-hd noprint' },
      h('div', { class: 'seg', role: 'group', 'aria-label': '보는 범위' },
        h('button', { type: 'button', 'aria-pressed': 'true' }, '한 달'),
        h('button', { type: 'button', 'aria-pressed': 'false', onclick: () => { lsSet(LS_RANGE, 'year'); location.hash = `#/year/${WT.schoolYearOf(first)}`; } }, '1년')),
      h('span', { class: 'sp' }),
      h('button', { type: 'button', class: 'btn', onclick: () => eventDialog(null, key === todayYmd().slice(0, 7) ? todayYmd() : WT.ymd(first)) }, '학교 일정 넣기'),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': '출력', onclick: () => window.print() }, WT.icon('print', 18)),
      h('button', { type: 'button', class: 'btn btn-p', onclick: () => taskDialog(null) }, WT.icon('plus', 15), '업무 추가')));

    /* side: month, my tasks, the chosen step */
    const side = h('aside', { class: 'cal-side' });
    append(side, h('div', { class: 'cal-mon' },
      h('div', {}, h('span', { class: 'cal-yr' }, `${Y}년`), h('h1', {}, `${M + 1}월`)),
      h('a', { class: 'cal-ar noprint', href: route(-1), 'aria-label': '이전 달' }, WT.icon('left', 20)),
      h('a', { class: 'cal-ar noprint', href: route(1), 'aria-label': '다음 달' }, WT.icon('right', 20))));
    if (key !== todayYmd().slice(0, 7)) append(side, h('a', { class: 'link small noprint', href: '#/month' }, '이번 달로'));
    if (!ids.length) {
      append(side, h('div', { class: 'cal-card' }, h('p', {}, '맡은 업무를 고르면 달력에 단계가 놓입니다.'), h('a', { class: 'btn btn-p btn-big', href: '#/all' }, '맡은 업무 고르기')));
    } else {
      const has = ids.filter((id) => all.some((p) => p.id === id));
      const rest = ids.filter((id) => !has.includes(id));
      append(side, h('div', { class: 'cal-picks noprint' },
        h('p', { class: 'cal-tip' }, has.length ? '업무를 누르면 달력에 놓이거나 빠져요' : '이 달에 날짜가 있는 내 업무가 없어요'),
        has.map((id) => {
          const on = !hidden.has(id);
          return h('button', { type: 'button', class: `cal-pick ${color(id)}`, 'data-key': `t-${id}`, 'aria-pressed': String(on), onclick: () => {
            if (on) hidden.add(id); else hidden.delete(id);
            lsSet(LS_HIDDEN, [...hidden]);
            redraw({ drop: on ? '' : id, focus: `t-${id}` });
          } }, h('span', { class: 'cal-dot', 'aria-hidden': 'true' }, on ? '✓' : '+'), h('span', { class: 'cal-pick-n' }, taskName(id)));
        }),
        rest.length > 0 && h('details', { class: 'cal-rest' }, h('summary', {}, `이 달에 없는 내 업무 ${rest.length}개`),
          rest.map((id) => h('a', { href: `#/task/${id}` }, taskName(id), h('span', {}, recordsOf(id).length ? '' : `날짜 기록 없음 · 보통 ${WT.periodText(state.byId.get(id))}`)))),
        h('a', { class: 'link small', href: '#/all' }, '내 업무 넣고 빼기')));
      const p = shown.find(same);
      if (p) append(side, stepCard(p));
    }

    function stepCard(p) {
      const r = recordOf(p.id, p.y);
      const past = pastRecord(p.id, p.y);
      const ps = past && past.steps.find((s) => s.name === p.name);
      const n = r ? r.steps.length : past.steps.length;
      const mark = async (on) => {
        const copy = JSON.parse(JSON.stringify(recordOf(p.id, p.y)));
        if (on) finishStep(copy, p.i); else reopenStep(copy, p.i);
        try { await saveRecord(copy); } catch (e) { WT.banner(e.message, 'error'); return; }
        redraw({ focus: 'go' });
      };
      const allDone = r && !r.done && r.steps.every((s) => s.done);
      let act = null;
      if (p.y === thisYear()) {
        if (!r) act = h('button', { type: 'button', class: 'cal-go', 'data-key': 'go', onclick: () => startRecord(p.id) }, '올해 기록 시작');
        else if (p.kind === 'done') act = h('button', { type: 'button', class: 'cal-go undo', 'data-key': 'go', onclick: () => mark(false) }, '끝냄 취소');
        else act = h('button', { type: 'button', class: 'cal-go', 'data-key': 'go', onclick: () => mark(true) }, '끝냄');
      }
      return h('section', { class: 'cal-card noprint', 'aria-label': '고른 단계' },
        h('p', { class: 'cal-card-t' }, `${taskName(p.id)} · ${p.i + 1} / ${n}`),
        h('h2', {}, p.name),
        h('p', { class: 'cal-card-d' }, spanD(p.a, p.b), h('span', {}, KIND[p.kind])),
        ps && (ps.start || ps.end) && p.kind !== 'plan' && h('p', { class: 'cal-card-p' }, `${past.year === p.y - 1 ? '작년' : `${past.year}년`} ${span(ps.start, ps.end)}`),
        ps && p.kind === 'plan' && h('p', { class: 'cal-card-p' }, `${past.year === p.y - 1 ? '작년' : `${past.year}년`} ${span(ps.start, ps.end)}을(를) 같은 요일로 옮겼어요`),
        ps && ps.memo && h('p', { class: 'cal-card-p' }, `“${ps.memo}”`),
        act,
        h('a', { class: 'link small', href: `#/task/${p.id}${p.y !== thisYear() && r ? `/0/${p.y}` : ''}` }, allDone ? '모두 끝냈어요. 남길 말 적기' : '업무 페이지 열기'));
    }

    /* the board */
    const board = h('div', { class: 'cal-board' }, h('div', { class: 'cal-heads', 'aria-hidden': 'true' }, WEEK.map((w, i) => h('span', { class: i > 4 ? 'off' : '' }, w))));
    const fresh = calSeen.month !== key;
    const cleared = new Set();
    for (let w0 = from; w0 <= to; w0 = addDays(w0, 7)) {
      const w1 = addDays(w0, 6);
      const lanes = [];
      const place = (x) => {
        if (x.a > w1 || x.b < w0) return null;
        const A = Math.max(0, dayDiff(w0, x.a));
        const B = Math.min(6, dayDiff(w0, x.b));
        let n = 0;
        while (lanes[n] && lanes[n].some((r) => A <= r[1] && B >= r[0])) n++;
        (lanes[n] = lanes[n] || []).push([A, B]);
        return `grid-column:${A + 1} / ${B + 2};grid-row:${n + 2}`;
      };
      const mineIn = shown.filter((p) => p.a <= w1 && p.b >= w0);
      const bars = [
        ...mineIn.map((p) => h('button', { class: `cal-bar ${color(p.id)} ${p.kind}${p.id === drop ? ' drop' : ''}`, style: place(p), ...pieceAttrs(p) }, `${p.kind === 'done' ? '✓ ' : ''}${p.name}`)),
        ...events.filter((e) => e.a <= w1 && e.b >= w0).map((e) => h('button', { type: 'button', class: 'cal-bar school', style: place(e), title: `학교 일정 · ${e.name}`, 'aria-label': `학교 일정 ${e.name}, ${spanD(e.a, e.b)}`, onclick: () => eventDialog(e.ev) }, e.name)),
      ];
      const wk = WT.ymd(w0);
      const clearWeek = mineIn.length > 0 && mineIn.every((p) => p.kind === 'done');
      if (clearWeek) cleared.add(wk);
      append(board, h('div', { class: 'cal-week', style: `--l:${Math.max(3, lanes.length)}` },
        WEEK.map((w, i) => {
          const d = addDays(w0, i);
          const ho = holidays(d.getFullYear()).get(WT.ymd(d));
          const isToday = +d === +t0;
          const cls = ['cal-day', (d.getMonth() !== M) && 'out', (i > 4 || ho) && 'off', isToday && 'today'].filter(Boolean).join(' ');
          return h('div', { class: cls, style: `grid-column:${i + 1}` },
            h('span', { class: `cal-num${ho ? ' red' : ''}` }, String(d.getDate())),
            isToday && h('span', { class: 'sr' }, '오늘'),
            ho && h('span', { class: 'cal-ho', title: ho }, ho),
            i === 6 && clearWeek && h('span', { class: `cal-stamp${!fresh && !calSeen.weeks.has(wk) ? ' new' : ''}` }, '클리어'),
            !isToday && !clearWeek && h('button', { type: 'button', class: 'cal-plus noprint', tabindex: '-1', 'aria-label': `${mdOf(d)} 학교 일정 넣기`, title: '학교 일정 넣기', onclick: () => eventDialog(null, WT.ymd(d)) }, '+'),
            isToday && buddy());
        }), bars));
    }
    append(board, h('p', { class: 'cal-legend' }, h('span', {}, h('i'), '할 일'), h('span', {}, h('i', { class: 'k-plan' }), '지난 기록으로 날짜를 짐작'), h('span', {}, h('i', { class: 'k-done' }), '끝냄'), h('span', {}, h('i', { class: 'k-school' }), '학교 일정')));
    calSeen = { month: key, weeks: cleared };

    /* phone: the same steps and events as a list */
    const list = h('div', { class: 'cal-list' });
    const rows = [...shown.map((p) => ({ p, a: p.a, b: p.b })), ...events.map((e) => ({ e, a: e.a, b: e.b }))].filter((x) => x.a <= last && x.b >= first).sort((x, y2) => x.a - y2.a || x.b - y2.b);
    if (!rows.length) append(list, h('p', { class: 'muted' }, '이 달에 적힌 일정이 없어요.'));
    for (const { p, e, a, b } of rows) {
      const inner = [h('span', { class: 'cal-li-d' }, spanD(a, b)), h('b', {}, `${p && p.kind === 'done' ? '✓ ' : ''}${p ? p.name : e.name}`), h('span', { class: 'cal-li-t' }, p ? taskName(p.id) : '학교 일정')];
      append(list, p ? h('button', { class: `cal-li ${color(p.id)} ${p.kind}`, ...pieceAttrs(p) }, inner) : h('button', { type: 'button', class: 'cal-li school', onclick: () => eventDialog(e.ev) }, inner));
    }

    append(box, h('div', { class: 'cal-body' }, side, board, list));
    if (focus) {
      const el = [...view.querySelectorAll(`[data-key="${focus}"]`)].find((x) => x.offsetParent);
      if (el) el.focus({ preventScroll: true });
    }
  }
  function buddy() {
    const el = h('span', { class: 'cal-me' });
    el.innerHTML = BUDDY; // a fixed drawing, no data in it
    return el;
  }

  /* ---------- 학교 일정 ---------- */

  const reMonth = () => { const y = window.scrollY; render(); window.scrollTo(0, y); };

  /** Add a school event (or many, pasted from the school's calendar sheet), or edit and delete one. */
  function eventDialog(ev, date = '') {
    const dlg = h('dialog', { class: 'dialog', 'aria-label': ev ? '학교 일정 고치기' : '학교 일정 넣기' });
    const close = () => { dlg.close(); dlg.remove(); };
    const name = h('input', { class: 'input', maxlength: '100', value: ev ? ev.name : '', placeholder: '예: 겨울방학식' });
    const st = h('input', { class: 'input', type: 'date', value: ev ? ev.start : date });
    const en = h('input', { class: 'input', type: 'date', value: ev ? ev.end : date });
    const err = h('p', { class: 'err', role: 'alert' });
    st.addEventListener('change', () => { if (!en.value || en.value < st.value) en.value = st.value; });
    const send = async (f) => { err.textContent = ''; try { state.events = (await f()).events; close(); showSaved(); reMonth(); } catch (e) { err.textContent = e.message; } };
    const save = () => {
      const event = { name: name.value.trim(), start: st.value, end: en.value };
      return send(() => (ev ? api(`/api/events/${ev.id}`, { method: 'PUT', body: { event, by: myName() } }) : api('/api/events', { method: 'POST', body: { events: [event], by: myName() } })));
    };
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) save(); });
    append(dlg, h('h2', {}, ev ? '학교 일정 고치기' : '학교 일정 넣기'),
      h('p', { class: 'meta' }, '학교 일정은 모든 선생님의 달력에 회색으로 보입니다.'),
      h('label', { class: 'field' }, '일정 이름', name),
      h('div', { class: 'two' }, h('label', { class: 'field' }, '시작', st), h('span', {}, '–'), h('label', { class: 'field' }, '끝', en)),
      err,
      !ev && h('button', { type: 'button', class: 'link small', onclick: () => { close(); pasteDialog(date); } }, '학교 일정표(시트)를 복사해서 한꺼번에 넣기'),
      h('div', { class: 'dialog-actions' },
        ev && h('button', { type: 'button', class: 'btn btn-danger', onclick: async () => {
          if (await WT.askConfirm(`'${ev.name}' 일정을 지울까요? 모든 선생님의 달력에서 사라집니다.`, { ok: '지우기', danger: true })) send(() => api(`/api/events/${ev.id}?${byQ().slice(1)}`, { method: 'DELETE' }));
        } }, '지우기'),
        h('button', { type: 'button', class: 'btn', onclick: close }, '취소'),
        h('button', { type: 'button', class: 'btn btn-p', onclick: save }, ev ? '저장' : '넣기')));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
    name.focus();
  }

  /** Cells copied from a sheet: tab between cells, quotes around cells that hold line breaks. */
  function parseTsv(text) {
    const rows = [[]];
    const re = /(?:"((?:[^"]|"")*)"|([^\t\n]*))(\t|\n|$)/gy;
    const s = String(text).replace(/\r\n?/g, '\n');
    while (re.lastIndex < s.length) {
      const m = re.exec(s);
      if (!m) break;
      rows[rows.length - 1].push((m[1] !== undefined ? m[1].replace(/""/g, '"') : m[2]).replace(/\s+/g, ' ').trim());
      if (m[3] === '\n') rows.push([]);
    }
    return rows;
  }
  /**
   * School events in a copied month of the school's sheet: a row of day numbers (Monday to Sunday), then rows of events below them.
   * The same words on neighbouring days of one row become one event.
   */
  function sheetEvents(text, year, month) {
    const rows = parseTsv(text);
    const max = new Date(year, month, 0).getDate();
    let c0 = -1;
    for (const r of rows) { const i = r.findIndex((v, k) => WEEK.every((w, j) => (r[k + j] || '') === w)); if (i >= 0) { c0 = i; break; } }
    const dayOf = (v) => { const m = /^(\d{1,2})일?(?:\s*\((.+)\))?$/.exec(v || ''); return m && Number(m[1]) >= 1 && Number(m[1]) <= 31 ? { d: Number(m[1]), note: m[2] || '' } : null; };
    /** A week row: every filled cell of the seven is a day number. Days of the next or last month (another weekday) are left out. */
    const weekAt = (r, c) => {
      const got = WEEK.map((_, j) => ({ v: r[c + j] || '', j })).filter((x) => x.v);
      if (!got.length) return null;
      const days = Array(7).fill(null);
      for (const { v, j } of got) {
        const x = dayOf(v);
        if (!x) return null;
        if (x.d <= max && (new Date(year, month - 1, x.d).getDay() + 6) % 7 === j) days[j] = x;
      }
      return days.some(Boolean) ? days : null;
    };
    if (c0 < 0) for (const r of rows) { for (let c = 0; c < r.length && c0 < 0; c++) { const w = weekAt(r, c); if (w && w.filter(Boolean).length > 1) c0 = c; } if (c0 >= 0) break; }
    if (c0 < 0) return [];
    const out = [];
    const day = (d) => WT.ymd(new Date(year, month - 1, d));
    const add = (name, a, b) => { if (name && name.length <= 100 && !(a === b && holidays(year).has(day(a)) && /휴일|연휴|절$|설날|추석|현충일|한글날|어린이날|성탄|부처님/.test(name))) out.push({ name, start: day(a), end: day(b) }); };
    let days = null;
    for (const r of rows) {
      const w = weekAt(r, c0);
      if (w) { days = w; for (const x of w) if (x && x.note) add(x.note, x.d, x.d); continue; }
      if (!days) continue;
      for (let j = 0; j < 7; j++) {
        const v = r[c0 + j];
        if (!v || !days[j]) continue;
        let k = j;
        while (k < 6 && r[c0 + k + 1] === v && days[k + 1]) k++;
        add(v, days[j].d, days[k].d);
        j = k;
      }
    }
    return out;
  }

  function pasteDialog(date) {
    const dlg = h('dialog', { class: 'dialog dialog-wide', 'aria-label': '일정표 붙여 넣기' });
    const close = () => { dlg.close(); dlg.remove(); };
    const mon = h('input', { class: 'input', type: 'month', value: (date || todayYmd()).slice(0, 7), 'aria-label': '몇 월 일정인가요?' });
    const ta = h('textarea', { class: 'ta', rows: '5', placeholder: '여기에 붙여 넣기(Ctrl+V)', 'aria-label': '붙여 넣는 칸' });
    const out = h('div');
    const err = h('p', { class: 'err', role: 'alert' });
    const go = h('button', { type: 'button', class: 'btn btn-p', disabled: true }, '넣기');
    let items = [];
    const paint = () => { const n = items.filter((x) => x.on).length; go.disabled = !n; go.textContent = n ? `${n}개 넣기` : '넣기'; };
    const read = () => {
      const m = /^(\d{4})-(\d{2})$/.exec(mon.value);
      clear(out);
      items = [];
      if (m && ta.value.trim()) {
        const had = new Set(state.events.map((e) => `${e.name}|${e.start}|${e.end}`));
        items = sheetEvents(ta.value, Number(m[1]), Number(m[2])).filter((e) => !had.has(`${e.name}|${e.start}|${e.end}`)).map((e) => ({ ...e, on: true }));
        append(out, items.length
          ? [h('p', { class: 'field' }, '넣을 일정을 확인하세요. 필요 없는 것은 체크를 풀면 됩니다.'), h('ul', { class: 'cal-paste' }, items.map((x) => {
            const ck = h('input', { type: 'checkbox', checked: true });
            ck.addEventListener('change', () => { x.on = ck.checked; paint(); });
            return h('li', {}, h('label', {}, ck, h('span', { class: 'cal-li-d' }, span(x.start, x.end)), h('span', {}, x.name)));
          }))]
          : h('p', { class: 'warn' }, `${Number(m[2])}월의 새 일정을 찾지 못했습니다. 달이 맞는지, ‘월 화 수 목 금 토 일’ 줄부터 복사했는지 확인해 주세요.`));
      }
      paint();
    };
    ta.addEventListener('input', read);
    mon.addEventListener('change', read);
    go.addEventListener('click', async () => {
      err.textContent = '';
      try {
        const r = await api('/api/events', { method: 'POST', body: { events: items.filter((x) => x.on).map(({ name, start, end }) => ({ name, start, end })), by: myName() } });
        state.events = r.events;
        const to = `#/month/${mon.value}`;
        close();
        if (location.hash === to) reMonth(); else location.hash = to;
        showSaved();
      } catch (e) { err.textContent = e.message; }
    });
    append(dlg, h('h2', {}, '일정표 붙여 넣기'),
      h('p', { class: 'meta' }, '구글 시트나 엑셀의 달력에서 ‘월 화 수 목 금 토 일’ 줄부터 끝까지 끌어 복사(Ctrl+C)한 뒤 붙여 넣으세요. 한 달씩 넣습니다.'),
      h('label', { class: 'field' }, '몇 월 일정인가요?', mon), ta, out, err,
      h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'btn', onclick: close }, '취소'), go));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
    ta.focus();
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
      append(foot, h('span', { class: 'muted' }, `내 업무 ${n}개`), n ? h('a', { class: 'btn', href: '#/home' }, '내 업무 보기') : null);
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
              btn.classList.toggle('on', on);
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
      append(list, h('p', { class: 'muted small all-more' }, '목록에 없는 업무인가요? ',
        h('button', { type: 'button', class: 'link', onclick: () => taskDialog(null, { name: q.value.trim() }) }, '업무 추가')));
    }
    q.addEventListener('input', draw);
    draw();
    drawFoot();
    append(view, h('section', { class: 'wrap narrow' },
      h('div', { class: 'page-hd' },
        h('h1', { class: 'page-h' }, first ? '맡은 업무 고르기' : '전체 업무'),
        h('button', { type: 'button', class: 'btn btn-p', onclick: () => taskDialog(null, { name: q.value.trim() }) }, WT.icon('plus', 15), '업무 추가')),
      h('p', { class: 'page-sub' }, first
        ? '올해 맡은 업무 옆의 ‘내 업무에 넣기’를 누르세요. 이 브라우저에 기억됩니다.'
        : '이름을 누르면 해마다의 기록을 봅니다. 맡은 업무는 오른쪽 버튼으로 넣고 뺍니다.'),
      q, list, foot));
    if (first) q.focus();
  }

  /* ---------- 업무 추가 · 고치기 ---------- */

  const nameKey = (n) => String(n || '').replace(/\s+/g, '').toLowerCase();
  function bigrams(s) { const out = []; for (let i = 0; i < s.length - 1; i++) out.push(s.slice(i, i + 2)); return out; }
  /** Tasks whose names look like this one (the same words, or one inside the other), best first. */
  function similarTasks(name, exceptId) {
    const k = nameKey(name);
    if (k.length < 2) return [];
    const a = bigrams(k);
    return state.tasks.filter((t) => t.id !== exceptId).map((t) => {
      const o = nameKey(t.name);
      let score;
      if (o === k) score = 1;
      else if (o.includes(k) || k.includes(o)) score = 0.9;
      else { const b = bigrams(o); const left = [...b]; let hit = 0; for (const g of a) { const i = left.indexOf(g); if (i >= 0) { hit++; left.splice(i, 1); } } score = (2 * hit) / (a.length + b.length || 1); }
      return { t, score };
    }).filter((x) => x.score >= 0.5).sort((x, y) => y.score - x.score).slice(0, 2).map((x) => x.t);
  }

  /**
   * Add a task (task = null) or edit one. A new task starts small: a name and a category, Enter adds it.
   * "단계 · 시기 · 설명 더 적기" opens the rest; steps can be copied from another task.
   */
  function taskDialog(task, { name: nameHint = '', category = '' } = {}) {
    const edit = !!task;
    const m = today().getMonth() + 1;
    const draft = edit
      ? { ...task, steps: task.steps.map((x) => ({ ...x })) }
      : { name: nameHint, category: CATS.some((c) => c.name === category) ? category : CATS[0].name, startMonth: m, endMonth: m, notes: '', steps: [] };
    let more = edit;
    let undoSteps = null;      // steps before the last copy, for 되돌리기
    let copiedFrom = '';

    const dlg = h('dialog', { class: 'dialog tdlg', 'aria-label': edit ? '업무 고치기' : '업무 추가' });
    const close = () => { dlg.close(); dlg.remove(); };
    const nameIn = h('input', { class: 'tdlg-name', value: draft.name, maxlength: '100', placeholder: '업무 이름', 'aria-label': '업무 이름', autocomplete: 'off' });
    const sim = h('div', { 'aria-live': 'polite' });
    const err = h('p', { class: 'err', role: 'alert' });

    const catBox = h('div', { class: 'chips', role: 'group', 'aria-label': '분류' });
    function drawCats() {
      clear(catBox);
      for (const c of CATS) {
        append(catBox, h('button', { type: 'button', class: `chip ${c.cls}${draft.category === c.name ? ' on' : ''}`, 'aria-pressed': String(draft.category === c.name),
          onclick: () => { draft.category = c.name; drawCats(); } }, h('span', { class: 'chip-dot', 'aria-hidden': 'true' }), c.name));
      }
    }

    function drawSim() {
      clear(sim);
      const found = similarTasks(nameIn.value, edit ? task.id : null);
      if (!found.length) return;
      const t = found[0];
      append(sim, h('div', { class: 'tdlg-sim' },
        h('span', { class: 'tdlg-sim-t' }, '이미 있는 ', h('b', {}, t.name), '와(과) 비슷해요.'),
        h('a', { class: 'link', href: `#/task/${t.id}`, onclick: close }, '그 업무 열기'),
        !edit && t.steps.length > 0 && h('button', { type: 'button', class: 'link', onclick: () => { copySteps(t); if (!more) { more = true; drawMore(); } } }, '단계만 가져오기')));
    }
    nameIn.addEventListener('input', () => { draft.name = nameIn.value; drawSim(); });
    nameIn.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submit(); } });

    function copySteps(src) {
      undoSteps = draft.steps.map((x) => ({ ...x }));
      draft.steps = src.steps.map((x) => ({ name: x.name, days: x.days }));
      copiedFrom = src.name;
      if (more) drawMore();
    }

    const moreBox = h('div', { class: 'tdlg-more' });
    const moreBtn = !edit && h('button', { type: 'button', class: 'tdlg-toggle', 'aria-expanded': 'false', onclick: () => { more = !more; drawMore(); } });
    let menuOpen = false;

    function drawMore() {
      clear(moreBox);
      if (moreBtn) {
        moreBtn.setAttribute('aria-expanded', String(more));
        moreBtn.textContent = more ? '간단히' : '단계 · 시기 · 설명 더 적기';
        moreBtn.classList.toggle('open', more);
      }
      moreBox.hidden = !more;
      if (!more) return;

      const monthSel = (v, label, set) => {
        const sel = h('select', { class: 'select select-inline', 'aria-label': label }, WT.SCHOOL_MONTHS.map((x) => h('option', { value: String(x), selected: x === v }, `${x}월`)));
        sel.addEventListener('change', () => set(Number(sel.value)));
        return sel;
      };
      append(moreBox, h('div', { class: 'tdlg-field' }, h('span', { class: 'tdlg-label' }, '보통 하는 때'),
        h('div', { class: 'tdlg-months' }, monthSel(draft.startMonth, '시작 달', (v) => { draft.startMonth = v; }), '부터', monthSel(draft.endMonth, '끝 달', (v) => { draft.endMonth = v; }), '까지')));

      // Steps
      const sources = state.tasks.filter((t) => t.steps.length && (!edit || t.id !== task.id));
      const simIds = similarTasks(nameIn.value, edit ? task.id : null).map((t) => t.id);
      sources.sort((x, y) => (simIds.includes(y.id) - simIds.includes(x.id)) || ((y.category === draft.category) - (x.category === draft.category)));
      const menu = h('div', { class: 'menu', hidden: !menuOpen, role: 'menu', 'aria-label': '단계를 가져올 업무' },
        sources.map((t) => h('button', { type: 'button', class: 'menu-item', role: 'menuitem', onclick: () => { menuOpen = false; copySteps(t); } },
          h('span', { class: `chip-dot ${WT.catClass(t.category)}`, 'aria-hidden': 'true' }), h('span', { class: 'menu-name' }, t.name), h('span', { class: 'menu-side' }, `단계 ${t.steps.length}개`))));
      const copyBtn = h('button', { type: 'button', class: 'btn btn-small', 'aria-expanded': String(menuOpen), onclick: () => { menuOpen = !menuOpen; drawMore(); } }, '다른 업무에서 단계 가져오기');
      const stepsBox = h('div', { class: 'tdlg-field tdlg-steps' },
        h('div', { class: 'tdlg-steps-hd' }, h('span', { class: 'tdlg-label' }, `단계 ${draft.steps.length}개`), h('span', { class: 'sp' }), h('div', { class: 'menu-wrap' }, copyBtn, menu)));
      if (copiedFrom) {
        append(stepsBox, h('div', { class: 'tdlg-note' }, h('span', {}, `${copiedFrom}에서 단계 ${draft.steps.length}개를 가져왔어요. 고쳐 써도 됩니다.`),
          h('button', { type: 'button', class: 'link', onclick: () => { draft.steps = undoSteps || []; undoSteps = null; copiedFrom = ''; drawMore(); } }, '되돌리기')));
      }
      if (!draft.steps.length) append(stepsBox, h('p', { class: 'muted small' }, '단계가 없으면 업무 이름 하나로 기록합니다. 나중에 적어도 됩니다.'));
      draft.steps.forEach((st, i) => {
        const nm = h('input', { class: 'input', value: st.name, maxlength: '100', placeholder: `${i + 1}번째 단계`, 'aria-label': `${i + 1}번째 단계 이름` });
        nm.addEventListener('input', () => { st.name = nm.value; });
        nm.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); addRow(i + 1); } });
        const days = h('input', { class: 'input days', type: 'number', min: '0', max: '365', inputmode: 'numeric', value: st.days ? String(st.days) : '', placeholder: '0', 'aria-label': `${i + 1}번째 단계 걸리는 날` });
        days.addEventListener('input', () => { st.days = days.value === '' ? 0 : Number(days.value); });
        append(stepsBox, h('div', { class: 'tdlg-step' },
          h('span', { class: 'tdlg-n' }, String(i + 1)), nm, h('span', { class: 'tdlg-days' }, days, '일'),
          h('button', { type: 'button', class: 'icon-btn', 'aria-label': `${st.name || `${i + 1}번째`} 단계 빼기`, onclick: () => { draft.steps.splice(i, 1); drawMore(); } }, WT.icon('x'))));
      });
      function addRow(at) {
        draft.steps.splice(at, 0, { name: '', days: 0 });
        drawMore();
        const inputs = stepsBox.querySelectorAll('.tdlg-step .input:not(.days)');
        if (inputs[at]) inputs[at].focus();
      }
      append(stepsBox, h('button', { type: 'button', class: 'tdlg-add', onclick: () => addRow(draft.steps.length) }, WT.icon('plus'), '단계 추가'));
      append(moreBox, stepsBox);

      const notes = h('textarea', { class: 'ta', rows: '2', maxlength: '1000', placeholder: '이 업무를 처음 맡는 분께 알려 줄 것', 'aria-label': '설명' });
      notes.value = draft.notes || '';
      notes.addEventListener('input', () => { draft.notes = notes.value; });
      append(moreBox, h('label', { class: 'tdlg-field' }, h('span', { class: 'tdlg-label' }, '설명 ', h('span', { class: 'muted' }, '(선택)')), notes));
      const who = h('input', { class: 'input who', value: myName(), maxlength: '30', placeholder: '이름(선택)', 'aria-label': '고친 사람 이름' });
      who.addEventListener('input', () => lsSet(LS_NAME, who.value.trim()));
      append(moreBox, h('label', { class: 'tdlg-field tdlg-who' }, h('span', { class: 'tdlg-label' }, '적는 사람'), who));
    }

    async function submit() {
      err.textContent = '';
      const steps = draft.steps.map((x) => ({ name: String(x.name || '').trim(), days: Number(x.days) || 0 })).filter((x) => x.name);
      const out = { name: nameIn.value.trim(), category: draft.category, startMonth: draft.startMonth, endMonth: draft.endMonth, notes: String(draft.notes || '').trim(), steps };
      if (!out.name) { err.textContent = '업무 이름을 적어 주세요.'; nameIn.focus(); return; }
      const dup = steps.find((x, i) => steps.findIndex((y) => y.name === x.name) !== i);
      if (dup) { err.textContent = `단계 '${dup.name}'이(가) 두 번 들어 있습니다.`; return; }
      if (steps.some((x) => !Number.isInteger(x.days) || x.days < 0 || x.days > 365)) { err.textContent = '걸리는 날은 0~365 사이 숫자로 적어 주세요.'; return; }
      if (edit && WT.sameTask(task, out)) { close(); return; }
      try {
        if (edit) {
          await api(`/api/tasks/${encodeURIComponent(task.id)}`, { method: 'PUT', body: { task: out, rev: task.rev, by: myName() } });
          await loadTasks();
          close();
          showSaved();
          WT.banner(`'${out.name}' 업무를 고쳤습니다. 해마다의 기록은 그대로입니다.`, 'success');
          render();
        } else {
          const res = await api('/api/tasks', { method: 'POST', body: { task: out, by: myName() } });
          await loadTasks();
          if (!isMine(res.task.id)) toggleMine(res.task.id);
          close();
          showSaved();
          WT.banner(`'${out.name}' 업무를 추가하고 내 업무에 넣었습니다.`, 'success');
          if (location.hash === `#/task/${res.task.id}`) render(); else location.hash = `#/task/${res.task.id}`;
        }
      } catch (e) {
        if (e.status === 409) { await loadTasks(); close(); render(); WT.banner(e.message, 'error'); return; }
        err.textContent = e.message;
      }
    }

    const hist = edit && h('button', { type: 'button', class: 'link', onclick: () => WT.taskHistoryDialog(task, { restore: async (v) => {
      await api(`/api/tasks/${encodeURIComponent(task.id)}/restore`, { method: 'POST', body: { rev: task.rev, to: v.rev, by: myName() } });
      await loadTasks();
      close();
      showSaved();
      WT.banner('예전 내용으로 되돌렸습니다.', 'success');
      render();
    } }) }, '이 업무의 변경 기록');

    drawCats();
    drawSim();
    drawMore();
    append(dlg,
      h('div', { class: 'tdlg-hd' }, nameIn, h('button', { type: 'button', class: 'icon-btn', 'aria-label': '닫기', onclick: close }, WT.icon('x'))),
      sim, catBox, moreBox,
      err,
      h('div', { class: 'tdlg-foot' },
        moreBtn || hist,
        h('span', { class: 'sp' }),
        h('button', { type: 'button', class: 'btn', onclick: close }, '취소'),
        h('button', { type: 'button', class: 'btn btn-p', onclick: submit }, edit ? '저장' : '추가')),
      !edit && h('p', { class: 'tdlg-hint' }, '추가하면 내 업무에도 들어가요.'));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
    nameIn.focus();
    if (!edit) nameIn.select();
  }

  /* ---------- router ---------- */

  /** Old addresses (bookmarks) lead to the new screens. */
  function oldRoute(screen, a, b) {
    if (screen === 'pick') return '#/all';
    if (screen === 'note') return a ? `#/task/${a}${Number(b) ? `/${Number(b)}` : ''}` : '#/home';
    if (screen === 'doing') return a ? (Number(b) && Number(b) !== thisYear() ? `#/task/${a}/0/${Number(b)}` : `#/task/${a}`) : '#/home';
    if (screen === 'home' && a) return '#/home';
    if (screen === 'ideas') return '#/all';
    return null;
  }

  function render() {
    clear(view);
    window.scrollTo(0, 0);
    const [, screen, a, b, c] = (location.hash || '#/home').split('/');
    const moved = oldRoute(screen, a, b);
    if (moved) { location.replace(moved); return; }
    if (screen === 'task') return screenTask(decodeURIComponent(a || ''), Number(b) || 0, Number(c) || 0);
    if (screen === 'month' || (screen === 'year' && !a && lsGet(LS_RANGE, 'month') === 'month')) return screenMonth(screen === 'month' ? a : '');
    if (screen === 'year') return screenYear(Number(a) || 0, b === 'all');
    if (screen === 'all') return screenAll();
    return screenHome();
  }

  window.addEventListener('hashchange', async () => {
    WT.banner('');
    try { await Promise.all([loadRecords(), loadEvents()]); } catch (e) { WT.banner(e.message, 'error'); }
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
  })();
})();
