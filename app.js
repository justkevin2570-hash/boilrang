'use strict';
/*
 * Teacher page. Screens (hash routes):
 *   #/pick                 choose my tasks
 *   #/home/<taskId>        last year around today + one task's last record
 *   #/note/<taskId>/<year> every year's record of a task
 *   #/doing/<taskId>/<year> write this year's record step by step
 *   #/ideas                proposals and votes for the shared task list
 * Records are shared on the school server. Only "my tasks", my name and a random voter id stay in this browser.
 */
(function () {
  const { h, append, clear, api, catClass, CATS } = WT;
  const LS_MINE = 'wt.mine.v1';
  const LS_NAME = 'wt.name';
  const LS_VOTER = 'wt.voter';
  const DAY = 24 * 60 * 60 * 1000;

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
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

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
  const mine = () => lsGet(LS_MINE, []).filter((id) => state.byId.has(id));
  const setMine = (ids) => lsSet(LS_MINE, ids);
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
  const pastRecord = (taskId) => recordsOf(taskId).find((r) => r.year < thisYear()) || null;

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
    const body = { rev: r.rev, owner: r.owner || '', handoff: r.handoff || '', done: !!r.done, steps: r.steps };
    try {
      const out = await api(`/api/records/${encodeURIComponent(r.taskId)}/${r.year}`, { method: 'PUT', body });
      putRecord(out.record);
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

  function renderTop(activeId) {
    const nav = clear(document.getElementById('mine'));
    for (const id of mine()) {
      const t = state.byId.get(id);
      append(nav, h('a', { href: `#/home/${id}`, class: `dot ${catClass(t.category)}${id === activeId ? ' on' : ''}` }, t.name));
    }
  }

  /* ---------- screens ---------- */

  function screenPick() {
    renderTop();
    const chosen = new Set(mine());
    const first = chosen.size === 0;
    const q = h('input', { class: 'input', type: 'search', placeholder: '찾기', 'aria-label': '업무 찾기' });
    const groups = h('div');
    const count = h('span', { class: 'muted' });
    const go = h('button', { type: 'button', class: 'btn btn-p' }, first ? '시작' : '저장');
    const sync = () => { count.textContent = `${chosen.size}개`; go.disabled = chosen.size === 0; };
    function draw() {
      clear(groups);
      const word = q.value.trim();
      for (const c of CATS) {
        const list = state.tasks.filter((t) => t.category === c.name && (!word || t.name.includes(word)));
        if (!list.length) continue;
        append(groups, h('div', { class: 'g' }, c.name), h('div', { class: 'chips' }, list.map((t) => {
          const b = h('button', { type: 'button', class: `chip ${c.cls}${chosen.has(t.id) ? ' on' : ''}`, 'aria-pressed': String(chosen.has(t.id)) }, t.name);
          b.addEventListener('click', () => {
            if (chosen.has(t.id)) chosen.delete(t.id); else chosen.add(t.id);
            b.classList.toggle('on');
            b.setAttribute('aria-pressed', String(chosen.has(t.id)));
            sync();
          });
          return b;
        })));
      }
      append(groups, h('div', { class: 'g' }, '목록에 없으면'),
        h('div', { class: 'chips' }, h('button', { type: 'button', class: 'chip add', onclick: () => proposeDialog(null, word) }, '+ 새 업무 제안')));
    }
    q.addEventListener('input', draw);
    go.addEventListener('click', () => {
      // Keep the order of the task list (school year order).
      setMine(state.tasks.filter((t) => chosen.has(t.id)).map((t) => t.id));
      location.hash = '#/home';
    });
    draw();
    sync();
    append(view, h('section', { class: 'pick' }, h('h1', {}, '맡은 업무'), q, groups, h('div', { class: 'foot' }, count, go)));
    if (first) q.focus();
  }

  /** Rows for "작년 이맘때": my tasks' starts and ends last year, two weeks back to three weeks ahead. */
  function aroundRows(ids) {
    const t0 = today();
    const from = WT.ymd(shiftYear(addDays(t0, -14), -1));
    const to = WT.ymd(shiftYear(addDays(t0, 21), -1));
    const now = WT.ymd(shiftYear(t0, -1));
    const rows = [];
    for (const id of ids) {
      const r = recordOf(id, thisYear() - 1);
      if (!r) continue;
      const s = recSpan(r);
      if (s.start && s.start >= from && s.start <= to) rows.push({ date: s.start, id, kind: '시작' });
      if (s.end && s.end !== s.start && s.end >= from && s.end <= to) rows.push({ date: s.end, id, kind: '끝' });
    }
    rows.sort((a, b) => a.date.localeCompare(b.date));
    return { rows, from, to, now };
  }

  function screenHome(selId) {
    const ids = mine();
    if (!ids.length) { location.hash = '#/pick'; return; }
    const y = thisYear();
    const { rows, from, to, now } = aroundRows(ids);
    const going = ids.filter((id) => { const r = recordOf(id, y); return r && !r.done; });
    const m = today().getMonth() + 1;
    const next = (m % 12) + 1;
    // Tasks with no record last year whose usual months are now: shown from the shared plan.
    const plan = ids.filter((id) => !recordOf(id, y - 1) && !recordOf(id, y)).filter((id) => {
      const ms = WT.monthsOf(state.byId.get(id).startMonth, state.byId.get(id).endMonth);
      return ms.includes(m) || ms[0] === next;
    });
    if (!selId || !ids.includes(selId)) selId = going[0] || (rows.find((r) => r.date >= now) || rows[rows.length - 1] || {}).id || plan[0] || ids[0];
    renderTop(selId);

    const row = (id, d, kind) => {
      const t = state.byId.get(id);
      return h('a', { href: `#/home/${id}`, class: `row${id === selId ? ' sel' : ''}` },
        h('span', { class: 'd' }, d), h('span', { class: `dot ${catClass(t.category)}` }, t.name), h('span', { class: 'k' }, kind));
    };
    const left = h('section', { class: 'left' });
    if (going.length) {
      append(left, h('h2', {}, '올해 진행 중'), h('div', { class: 'range' }, `${y}`),
        going.map((id) => { const r = recordOf(id, y); const done = r.steps.filter((s) => s.done).length; return row(id, mdSp(recSpan(r).start), `${done} / ${r.steps.length}`); }));
      append(left, h('div', { style: 'height:22px' }));
    }
    append(left, h('h2', {}, '작년 이맘때'), h('p', { class: 'range' }, `${from.replace(/-/g, '. ').replace(/\. 0/g, '. ')} – ${to.replace(/-/g, '. ').replace(/\. 0/g, '. ')}`));
    let placed = false;
    for (const r of rows) {
      if (!placed && r.date > now) { append(left, h('div', { class: 'today' }, '오늘')); placed = true; }
      append(left, row(r.id, md(r.date), r.kind));
    }
    if (!rows.length) append(left, h('p', { class: 'empty' }, '작년 기록 없음'));
    else if (!placed) append(left, h('div', { class: 'today' }, '오늘'));
    if (plan.length) {
      append(left, h('div', { class: 'sub-h' }, '이맘때 하는 업무'),
        plan.map((id) => { const t = state.byId.get(id); return row(id, `${t.startMonth}월`, t.startMonth === next ? '다음 달' : ''); }));
    }

    append(view, h('div', { class: 'home' }, left, taskPanel(selId)));
  }

  function stepsTable(steps) {
    return h('div', { class: 'steps' }, steps.map((s) => h('div', { class: 'st' },
      h('span', {}, s.name), h('span', { class: 'dt' }, s.dt), h('span', { class: 'm' }, s.memo || ''))));
  }

  function taskPanel(id) {
    const t = state.byId.get(id);
    const y = thisYear();
    const cur = recordOf(id, y);
    const past = pastRecord(id);
    let action;
    if (!cur) action = h('button', { type: 'button', class: 'btn btn-p', onclick: () => startRecord(id) }, '시작');
    else action = h('a', { class: 'btn btn-p', href: `#/doing/${id}/${y}`, style: 'text-decoration:none' }, cur.done ? '올해 기록' : '이어서');
    const head = h('div', { class: 'hd' },
      h('div', {}, h('h1', {}, t.name), h('p', { class: 'meta' }, past ? recMeta(past, { withYear: true }) : `기록 없음 · 보통 ${WT.periodText(t)}`)),
      h('div', { class: 'acts' }, h('a', { class: 'link', href: `#/note/${id}` }, '노트'), action));
    const panel = h('section', { class: 'right' }, head);
    if (past) {
      append(panel, stepsTable(past.steps.map((s) => ({ name: s.name, dt: span(s.start, s.end), memo: s.memo }))));
      if (past.handoff) append(panel, h('p', { class: 'note-line' }, h('span', { class: 'muted' }, '남긴 말'), past.handoff));
    } else {
      append(panel, stepsTable(t.steps.map((s) => ({ name: s.name, dt: s.days ? `약 ${s.days}일` : '', memo: '' }))));
      if (t.notes) append(panel, h('p', { class: 'desc' }, t.notes));
    }
    return panel;
  }

  async function startRecord(id) {
    const t = state.byId.get(id);
    const y = thisYear();
    const steps = t.steps.map((s, i) => ({ name: s.name, start: i === 0 ? todayYmd() : '', end: '', memo: '', done: false }));
    if (!steps.length) steps.push({ name: t.name, start: todayYmd(), end: '', memo: '', done: false });
    try {
      await saveRecord({ taskId: id, year: y, owner: lsGet(LS_NAME, ''), handoff: '', done: false, steps });
      location.hash = `#/doing/${id}/${y}`;
    } catch (e) {
      WT.banner(e.message, 'error');
    }
  }

  function screenNote(id, year) {
    const t = state.byId.get(id);
    if (!t && !recordsOf(id).length) { location.hash = '#/home'; return; }
    renderTop(id);
    const name = t ? t.name : '(목록에서 지운 업무)';
    const cls = t ? catClass(t.category) : 'cat-gray';
    const recs = recordsOf(id);
    let r = recs.find((x) => x.year === year);
    if (!r) r = pastRecord(id) || recs[0] || null;
    const box = h('section', { class: 'note' },
      h('a', { class: 'back', href: `#/home/${id}` }, '← 처음'),
      h('div', { class: 'hd' }, h('h1', { class: `dot ${cls}` }, name),
        h('div', { class: 'acts' },
          t && h('button', { type: 'button', class: 'link', onclick: () => proposeDialog(t) }, '고치기 제안'),
          r && h('a', { class: 'link', href: `#/doing/${id}/${r.year}` }, '기록 고치기'),
          h('button', { type: 'button', class: 'link', onclick: () => window.print() }, '출력'))));
    if (t && t.notes) append(box, h('p', { class: 'desc' }, t.notes));
    if (!r) {
      append(box, h('p', { class: 'meta', style: 'margin-top:22px' }, `아직 기록이 없습니다 · 보통 ${t ? WT.periodText(t) : ''}`));
      if (t) append(box, stepsTable(t.steps.map((s) => ({ name: s.name, dt: s.days ? `약 ${s.days}일` : '', memo: '' }))));
      append(view, box);
      return;
    }
    append(box, h('nav', { class: 'years', 'aria-label': '학년도' }, recs.map((x) => h('a', { href: `#/note/${id}/${x.year}`, class: x === r ? 'on' : '' }, String(x.year)))));
    append(box, h('p', { class: 'meta' }, recMeta(r) || '날짜 없음'));
    append(box, stepsTable(r.steps.map((s) => ({ name: s.name, dt: span(s.start, s.end), memo: s.memo }))));
    append(box, h('div', { class: 'cols' },
      h('div', {}, h('h3', {}, '파일'), r.files.length
        ? h('ul', {}, r.files.map((f) => h('li', {}, h('a', { href: `/api/files/${f.id}` }, f.name))))
        : h('p', { class: 'item muted' }, '없음')),
      h('div', {}, h('h3', {}, '남긴 말'), h('p', { class: `item${r.handoff ? '' : ' muted'}` }, r.handoff || '없음'))));
    append(view, box);
  }

  function screenDoing(id, year) {
    const t = state.byId.get(id);
    const r0 = recordOf(id, year);
    if (!r0) {
      if (t && year === thisYear()) { startRecord(id); return; }
      location.hash = `#/note/${id}`;
      return;
    }
    renderTop(id);
    // Work on a copy; every change is saved right away.
    const r = JSON.parse(JSON.stringify(r0));
    const prev = recordsOf(id).find((x) => x.year < year) || null;
    const prevStep = (name) => (prev ? prev.steps.find((s) => s.name === name) : null);
    let open = r.done ? -1 : r.steps.findIndex((s) => !s.done);
    const main = h('section', { class: 'main' });
    const side = h('aside', { class: 'side' });

    async function commit(after) {
      try {
        const saved = await saveRecord(r);
        Object.assign(r, JSON.parse(JSON.stringify(saved)));
        if (after) after();
        draw();
      } catch (e) {
        WT.banner(e.message, 'error');
      }
    }
    function complete(i) {
      const s = r.steps[i];
      s.done = true;
      if (!s.end) s.end = todayYmd();
      if (!s.start) s.start = (i > 0 && r.steps[i - 1].end) || s.end;
      if (s.start > s.end) s.start = s.end;
      const nextOpen = r.steps.findIndex((x) => !x.done);
      if (nextOpen >= 0 && !r.steps[nextOpen].start) r.steps[nextOpen].start = s.end;
      open = nextOpen;
      commit(() => { if (nextOpen < 0 && !r.done) finishDialog(t, r, commit); });
    }
    function undo(i) {
      r.steps[i].done = false;
      r.steps[i].end = '';
      r.done = false;
      open = i;
      commit();
    }

    function editor(i) {
      const s = r.steps[i];
      const st = h('input', { class: 'input', type: 'date', value: s.start || '' });
      const en = h('input', { class: 'input', type: 'date', value: s.end || '' });
      const memo = h('textarea', { class: 'ta', rows: '2', style: 'min-height:56px', placeholder: '메모' });
      memo.value = s.memo || '';
      const read = () => { s.start = st.value; s.end = en.value; s.memo = memo.value.trim(); };
      const remove = h('button', { type: 'button', class: 'link', onclick: async () => {
        if (!(await WT.askConfirm(`'${s.name}' 단계를 지울까요?`, { ok: '지우기', danger: true }))) return;
        r.steps.splice(i, 1);
        open = -1;
        commit();
      } }, '단계 지우기');
      const bar = h('div', { class: 'bar' }, r.steps.length > 1 && remove, h('span', { class: 'sp' }),
        h('button', { type: 'button', class: 'btn', onclick: () => { read(); commit(); } }, '저장'),
        !s.done && h('button', { type: 'button', class: 'btn btn-p', onclick: () => { read(); complete(i); } }, '완료'));
      return h('div', { class: 'ed' },
        h('label', {}, '시작', st), h('label', {}, '끝', en),
        h('label', { class: 'full' }, memo), bar);
    }

    function draw() {
      clear(main);
      const doneN = r.steps.filter((s) => s.done).length;
      append(main, h('div', { class: 'hd' },
        h('h1', { class: `dot ${t ? catClass(t.category) : 'cat-gray'}` }, `${t ? t.name : '(목록에서 지운 업무)'} · ${year}`),
        h('span', { class: 'prog' }, `${doneN} / ${r.steps.length}`)));
      r.steps.forEach((s, i) => {
        const p = prevStep(s.name);
        const ck = h('button', { type: 'button', class: 'ck', 'aria-label': s.done ? `${s.name} 완료 취소` : `${s.name} 완료`, onclick: (e) => { e.stopPropagation(); if (s.done) undo(i); else complete(i); } });
        const rowEl = h('div', { class: 'ds-row', onclick: () => { open = open === i ? -1 : i; draw(); } },
          ck,
          h('div', {},
            h('div', { class: 'nm' }, s.name),
            p && !s.done && h('div', { class: 'prev' }, [`${prev.year === year - 1 ? '작년' : prev.year} ${span(p.start, p.end)}`, p.memo].filter((x) => x && x.trim()).join(' · ')),
            s.memo && open !== i && h('div', { class: 'my' }, s.memo)),
          h('span', { class: 'r' }, s.done ? span(s.start, s.end) : s.start ? `${md(s.start)} –` : ''));
        append(main, h('div', { class: `ds${s.done ? ' done' : ''}` }, rowEl, open === i && editor(i)));
      });
      const addIn = h('input', { class: 'input', placeholder: '단계 추가', 'aria-label': '추가할 단계 이름', style: 'max-width:280px' });
      const add = () => {
        const name = addIn.value.trim();
        if (!name) return;
        if (r.steps.some((s) => s.name === name)) { WT.banner('같은 이름의 단계가 이미 있습니다.', 'error'); return; }
        r.steps.push({ name, start: '', end: '', memo: '', done: false });
        r.done = false;
        commit();
      };
      addIn.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) add(); });
      append(main, h('div', { class: 'addstep noprint' }, addIn, h('button', { type: 'button', class: 'btn', onclick: add }, '추가')));
      if (doneN === r.steps.length) {
        append(main, h('div', { class: 'finished' },
          r.done ? h('span', { class: 'muted' }, `완료 · ${recMeta(r)}`) : null,
          h('button', { type: 'button', class: r.done ? 'link' : 'btn btn-p', onclick: () => finishDialog(t, r, commit) }, r.done ? '남긴 말 고치기' : '마무리')));
      }
      drawSide();
    }

    function drawSide() {
      clear(side);
      const pick = h('input', { type: 'file', multiple: true, hidden: true });
      pick.addEventListener('change', async () => {
        for (const f of pick.files) {
          if (f.size > 20 * 1024 * 1024) { WT.banner(`${f.name}: 20MB 이하 파일만 올릴 수 있습니다.`, 'error'); continue; }
          try {
            const out = await api(`/api/records/${encodeURIComponent(id)}/${year}/files?name=${encodeURIComponent(f.name)}`, { method: 'POST', raw: f });
            putRecord(out.record);
            r.files = out.record.files;
            r.rev = out.record.rev;
          } catch (e) {
            WT.banner(`${f.name}: ${e.message}`, 'error');
          }
        }
        drawSide();
      });
      append(side, h('h3', {}, '파일'),
        h('ul', {}, r.files.map((f) => h('li', {},
          h('a', { href: `/api/files/${f.id}`, title: f.name }, f.name),
          h('button', { type: 'button', class: 'x', 'aria-label': `${f.name} 지우기`, onclick: async () => {
            if (!(await WT.askConfirm(`'${f.name}' 파일을 지울까요?`, { ok: '지우기', danger: true }))) return;
            try {
              const out = await api(`/api/records/${encodeURIComponent(id)}/${year}/files/${f.id}`, { method: 'DELETE' });
              putRecord(out.record);
              r.files = out.record.files;
              r.rev = out.record.rev;
              drawSide();
            } catch (e) { WT.banner(e.message, 'error'); }
          } }, '×')))),
        h('button', { type: 'button', class: 'link', onclick: () => pick.click() }, '+ 파일'), pick);
      if (prev && prev.files.length) {
        append(side, h('h3', {}, `${prev.year === year - 1 ? '작년' : prev.year} 파일`),
          h('ul', {}, prev.files.map((f) => h('li', {}, h('a', { href: `/api/files/${f.id}`, title: f.name }, f.name)))));
      }
    }

    draw();
    append(view, h('div', { class: 'doing' }, main, side));
  }

  function finishDialog(t, r, commit) {
    const s = recSpan({ ...r, done: true });
    const ta = h('textarea', { class: 'ta', placeholder: '다음 담당자에게', 'aria-label': '다음 담당자에게' });
    ta.value = r.handoff || '';
    const who = h('input', { class: 'input', placeholder: '이름', 'aria-label': '이름', value: r.owner || lsGet(LS_NAME, '') });
    const dlg = h('dialog', { class: 'dialog' });
    const close = () => { dlg.close(); dlg.remove(); };
    append(dlg,
      h('h2', {}, `${t ? t.name : '업무'} 완료`),
      h('p', { class: 'meta' }, [s.start && span(s.start, s.end, mdSp), s.days && `${s.days}일`].filter(Boolean).join(' · ')),
      ta, who,
      h('div', { class: 'dialog-actions' },
        h('button', { type: 'button', class: 'btn', onclick: close }, '닫기'),
        h('button', { type: 'button', class: 'btn btn-p', onclick: () => {
          r.handoff = ta.value.trim();
          r.owner = who.value.trim();
          r.done = true;
          if (r.owner) lsSet(LS_NAME, r.owner);
          close();
          commit(() => WT.banner('저장했습니다. 내년 담당자가 이 기록을 봅니다.', 'success'));
        } }, '저장')));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
    ta.focus();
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
    renderTop();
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

  /* ---------- find ---------- */

  function findDialog() {
    const q = h('input', { class: 'input', type: 'search', placeholder: '업무 이름', 'aria-label': '업무 이름' });
    const list = h('ul', { class: 'found' });
    const dlg = h('dialog', { class: 'dialog' });
    const close = () => { dlg.close(); dlg.remove(); };
    const draw = () => {
      clear(list);
      const w = q.value.trim();
      const hits = state.tasks.filter((t) => !w || t.name.includes(w) || t.category.includes(w));
      append(list, hits.map((t) => h('li', {}, h('a', { href: `#/note/${t.id}`, onclick: close },
        h('span', { class: `dot ${catClass(t.category)}` }, t.name), h('span', { class: 'muted' }, WT.periodText(t))))));
      if (!hits.length) append(list, h('li', { class: 'empty' }, '없음'));
    };
    q.addEventListener('input', draw);
    q.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { const a = list.querySelector('a'); if (a) a.click(); } });
    append(dlg, h('h2', {}, '찾기'), q, list, h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'btn', onclick: close }, '닫기')));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
    draw();
    q.focus();
  }
  document.getElementById('findBtn').addEventListener('click', findDialog);

  /* ---------- router ---------- */

  function render() {
    clear(view);
    window.scrollTo(0, 0);
    const [, screen, a, b] = (location.hash || '#/home').split('/');
    const year = Number(b) || thisYear();
    if (screen === 'pick') return screenPick();
    if (screen === 'note') return screenNote(a, Number(b) || 0);
    if (screen === 'doing') return screenDoing(a, year);
    if (screen === 'ideas') return screenIdeas();
    return screenHome(a);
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
