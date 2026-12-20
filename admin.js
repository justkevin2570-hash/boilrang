'use strict';
/*
 * Admin page: set the password once, then look after the shared task list:
 * new default tasks from an app update (put in or skip), proposals left from before, deleting and restoring tasks,
 * and removing records written by mistake. Teachers add and edit tasks themselves; every change is kept.
 */
(function () {
  const { h, append, clear, api } = WT;
  const view = document.getElementById('view');
  const logoutBtn = document.getElementById('logout');
  const KEY = 'wt.admin.token';
  const WEAK = 'wt.admin.weak';
  let token = sessionStorage.getItem(KEY) || '';

  const call = (path, opts = {}) => api(path, { ...opts, token }).catch((e) => {
    if (e.status === 401) { token = ''; sessionStorage.removeItem(KEY); }
    throw e;
  });

  function login(configured) {
    clear(view);
    logoutBtn.hidden = true;
    const pw = h('input', { class: 'input', type: 'password', autocomplete: configured ? 'current-password' : 'new-password', placeholder: '비밀번호' });
    const pw2 = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', placeholder: '비밀번호 한 번 더', style: 'margin-top:10px' });
    const err = h('p', { class: 'err', role: 'alert' });
    const go = async () => {
      err.textContent = '';
      if (!configured && pw.value !== pw2.value) { err.textContent = '두 비밀번호가 다릅니다.'; return; }
      try {
        const out = await api(configured ? '/api/admin/login' : '/api/admin/setup', { method: 'POST', body: { password: pw.value } });
        token = out.token;
        sessionStorage.setItem(KEY, token);
        if (out.weak) sessionStorage.setItem(WEAK, '1'); else sessionStorage.removeItem(WEAK);
        main();
      } catch (e) { err.textContent = e.message; }
    };
    [pw, pw2].forEach((x) => x.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); }));
    append(view, h('section', { class: 'pick', style: 'max-width:420px' },
      h('h1', {}, configured ? '관리' : '관리 비밀번호 정하기'),
      !configured && h('p', { class: 'crit' }, '10자 이상 · 처음 한 번만 정합니다'),
      pw, !configured && pw2, err,
      h('div', { class: 'foot', style: 'margin-top:20px' }, h('button', { type: 'button', class: 'btn btn-p', onclick: go }, configured ? '들어가기' : '정하기'))));
    pw.focus();
  }

  function passwordDialog() {
    const dlg = h('dialog', { class: 'dialog dialog-small', 'aria-label': '비밀번호 바꾸기' });
    const close = () => { dlg.close(); dlg.remove(); };
    const field = (label, auto) => h('input', { class: 'input', type: 'password', autocomplete: auto, 'aria-label': label, placeholder: label });
    const cur = field('지금 비밀번호', 'current-password');
    const pw = field('새 비밀번호', 'new-password');
    const pw2 = field('새 비밀번호 한 번 더', 'new-password');
    const err = h('p', { class: 'err', role: 'alert' });
    const go = async () => {
      err.textContent = '';
      if (pw.value !== pw2.value) { err.textContent = '두 새 비밀번호가 다릅니다.'; return; }
      try {
        await call('/api/admin/password', { method: 'POST', body: { password: cur.value, newPassword: pw.value } });
        sessionStorage.removeItem(WEAK);
        close();
        WT.banner('관리 비밀번호를 바꿨습니다.', 'success');
        main();
      } catch (e) { err.textContent = e.message; }
    };
    [cur, pw, pw2].forEach((x) => x.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); }));
    append(dlg, h('h2', {}, '비밀번호 바꾸기'), h('p', { class: 'meta' }, '서버 PC에서만 바꿀 수 있습니다 · 새 비밀번호는 10자 이상'),
      cur, pw, pw2, err,
      h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'btn', onclick: close }, '취소'), h('button', { type: 'button', class: 'btn btn-p', onclick: go }, '바꾸기')));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
    cur.focus();
  }

  const act = async (fn, msg) => {
    try { await fn(); if (msg) WT.banner(msg, 'success'); main(); } catch (e) { WT.banner(e.message, 'error'); }
  };
  const section = (title, note, ...body) => h('section', { class: 'adm-sec' }, h('h2', {}, title, note && h('span', { class: 'adm-note' }, note)), body);

  async function main() {
    let data, props, recs;
    try {
      [data, props, recs] = await Promise.all([call('/api/admin/tasks'), call('/api/admin/proposals'), api('/api/records')]);
    } catch (e) {
      if (e.status === 401) return start();
      WT.banner(e.message, 'error');
      return;
    }
    clear(view);
    logoutBtn.hidden = false;
    const box = h('section', { class: 'ideas adm' },
      h('div', { class: 'page-hd' }, h('h1', { class: 'page-h' }, '관리'),
        h('button', { type: 'button', class: 'btn', onclick: passwordDialog }, '비밀번호 바꾸기')),
      h('p', { class: 'page-sub' }, '업무는 선생님들이 직접 추가하고 고칩니다. 바뀐 내용은 모두 남아서 업무마다 되돌릴 수 있습니다.'));
    if (sessionStorage.getItem(WEAK)) {
      append(box, h('p', { class: 'adm-weak', role: 'status' }, '관리 비밀번호가 10자보다 짧습니다. 서버 PC에서 ‘비밀번호 바꾸기’로 더 길게 바꿔 주세요.'));
    }

    // New default tasks from an app update.
    if (data.offers.length) {
      append(box, section('새 기본 업무', `${data.offers.length}개 · 앱 업데이트로 온 기본 목록입니다. 학교 목록에 넣을지 고르세요.`,
        data.offers.map((o) => h('div', { class: 'prop' },
          WT.proposalBody({ ...o, status: 'open' }),
          h('div', { class: 'votes' },
            h('button', { type: 'button', class: 'btn btn-small btn-acc', disabled: o.targetMissing, onclick: () => act(() => call(`/api/admin/offers/${o.id}`, { method: 'POST', body: { action: 'apply' } }), `'${o.task.name}'을(를) 목록에 넣었습니다.`) }, '넣기'),
            h('button', { type: 'button', class: 'btn btn-small', onclick: () => act(() => call(`/api/admin/offers/${o.id}`, { method: 'POST', body: { action: 'skip' } })) }, '넘기기'))))));
    }

    // Proposals left from before teachers could edit the list.
    if (props.proposals.length) {
      append(box, section('남아 있는 의견', '예전 의견 기능으로 올라온 것입니다. 등록하거나 반려해 주세요.',
        props.proposals.map((p) => {
          const reason = h('input', { class: 'input', placeholder: '메모(선택)', maxlength: '300', style: 'margin-top:8px' });
          const decide = (action) => act(() => call(`/api/admin/proposals/${p.id}/decision`, { method: 'POST', body: { action, reason: reason.value.trim() } }), '반영했습니다.');
          return h('div', { class: 'prop' },
            h('div', {}, WT.proposalBody(p), reason),
            h('div', { class: 'votes' },
              h('button', { type: 'button', class: 'btn btn-small btn-acc', disabled: p.targetMissing, onclick: () => decide('approve') }, '등록'),
              p.status === 'open' && h('button', { type: 'button', class: 'btn btn-small', onclick: () => decide('hold') }, '보류'),
              h('button', { type: 'button', class: 'btn btn-small btn-danger', onclick: () => decide('reject') }, '반려')));
        })));
    }

    // The task list.
    const q = h('input', { class: 'input search', type: 'search', placeholder: '업무 이름으로 찾기', 'aria-label': '업무 찾기' });
    const list = h('div');
    const tasks = WT.sortTasks(data.tasks);
    function drawTasks() {
      clear(list);
      const w = q.value.trim();
      for (const c of WT.CATS) {
        const items = tasks.filter((t) => t.category === c.name && (!w || t.name.includes(w)));
        if (!items.length) continue;
        append(list, h('div', { class: 'cat-group' }, h('h3', {}, h('span', { class: `dot ${c.cls}`, 'aria-hidden': 'true' }), c.name),
          items.map((t) => h('div', { class: 'all-row' },
            h('a', { class: 'all-name', href: `/#/task/${t.id}` }, t.name),
            h('span', { class: 'all-meta' }, [`보통 ${WT.periodText(t)}`, t.records ? `기록 ${t.records}개` : '', t.changedAt ? `${WT.fmtDate(t.changedAt)} ${t.changedBy || ''}`.trim() : ''].filter(Boolean).join(' · ')),
            h('button', { type: 'button', class: 'btn btn-small', onclick: () => WT.taskHistoryDialog(t) }, '변경 기록'),
            h('button', { type: 'button', class: 'btn btn-small btn-danger', onclick: async () => {
              if (!(await WT.askConfirm(`'${t.name}'을(를) 목록에서 지울까요?${t.records ? ` 기록 ${t.records}개는 그대로 남고,` : ''} 아래 '지운 업무'에서 되살릴 수 있습니다.`, { ok: '지우기', danger: true }))) return;
              act(() => call(`/api/admin/tasks/${t.id}`, { method: 'DELETE' }), `'${t.name}'을(를) 지웠습니다.`);
            } }, '지우기')))));
      }
      if (!list.children.length) append(list, h('p', { class: 'empty' }, '찾는 업무가 없습니다.'));
    }
    q.addEventListener('input', drawTasks);
    drawTasks();
    append(box, section('업무 목록', `${tasks.length}개`, q, list));

    if (data.deleted.length) {
      append(box, section('지운 업무', '', h('ul', { class: 'plain' }, data.deleted.map((t) => h('li', { class: 'history-item adm-row' },
        h('span', { class: 'history-name' }, t.name),
        h('span', { class: 'muted' }, `${WT.fmtDate(t.deletedAt)} 지움${t.records ? ` · 기록 ${t.records}개` : ''}`),
        h('button', { type: 'button', class: 'btn btn-small', onclick: () => act(() => call(`/api/admin/tasks/${t.id}/restore`, { method: 'POST', body: {} }), `'${t.name}'을(를) 되살렸습니다.`) }, '되살리기'))))));
    }

    // Records, newest year first: only for removing something written by mistake.
    const names = new Map([...data.tasks, ...data.deleted].map((t) => [t.id, t.name]));
    const years = [...new Set(recs.records.map((r) => r.year))].sort((a, b) => b - a);
    const recBox = section('기록', '잘못 만든 기록을 지울 때만 씁니다.');
    if (!years.length) append(recBox, h('p', { class: 'empty' }, '기록이 없습니다.'));
    for (const y of years) {
      append(recBox, h('div', { class: 'history' }, h('h3', {}, String(y)), h('ul', { class: 'plain' },
        recs.records.filter((r) => r.year === y).sort((a, b) => (names.get(a.taskId) || '').localeCompare(names.get(b.taskId) || '', 'ko')).map((r) => {
          const name = names.get(r.taskId) || '(목록에서 지운 업무)';
          return h('li', { class: 'history-item adm-row' },
            h('a', { href: `/#/task/${r.taskId}/0/${r.year}`, class: 'history-name' }, name),
            h('span', { class: 'muted' }, [r.owner, r.done ? '완료' : '진행 중', r.files.length ? `파일 ${r.files.length}` : ''].filter(Boolean).join(' · ')),
            h('button', { type: 'button', class: 'btn btn-small btn-danger', onclick: async () => {
              if (!(await WT.askConfirm(`${name} · ${y} 기록을 파일까지 모두 지울까요? 되돌릴 수 없습니다.`, { ok: '지우기', danger: true }))) return;
              act(() => call(`/api/admin/records/${r.taskId}/${r.year}`, { method: 'DELETE' }));
            } }, '지우기'));
        }))));
    }
    append(box, recBox);
    if (data.history.length) append(box, section('최근 변경', '', h('ul', { class: 'plain' }, data.history.map(WT.historyItem))));
    append(view, box);
  }

  logoutBtn.addEventListener('click', async () => {
    try { await call('/api/admin/logout', { method: 'POST', body: {} }); } catch { /* already out */ }
    token = '';
    sessionStorage.removeItem(KEY);
    start();
  });

  async function start() {
    try {
      const cfg = await api('/api/config');
      document.getElementById('ver').textContent = cfg.version && cfg.version !== 'dev' ? cfg.version : '';
      const st = await api('/api/admin/status');
      if (!st.configured || !token) return login(st.configured);
      main();
    } catch (e) { WT.banner(e.message, 'error'); }
  }
  start();
})();
