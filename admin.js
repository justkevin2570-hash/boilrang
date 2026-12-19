'use strict';
/* Admin page: set the password once, then decide on proposals and remove wrong records. */
(function () {
  const { h, append, clear, api } = WT;
  const view = document.getElementById('view');
  const logoutBtn = document.getElementById('logout');
  const KEY = 'wt.admin.token';
  let token = sessionStorage.getItem(KEY) || '';
  let cfg = null;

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
        main();
      } catch (e) { err.textContent = e.message; }
    };
    [pw, pw2].forEach((x) => x.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); }));
    append(view, h('section', { class: 'pick', style: 'max-width:420px' },
      h('h1', {}, configured ? '관리' : '관리 비밀번호 정하기'),
      !configured && h('p', { class: 'crit' }, '6자 이상 · 처음 한 번만 정합니다'),
      pw, !configured && pw2, err,
      h('div', { class: 'foot', style: 'margin-top:20px' }, h('button', { type: 'button', class: 'btn btn-p', onclick: go }, configured ? '들어가기' : '정하기'))));
    pw.focus();
  }

  async function main() {
    let data, tasks, recs;
    try {
      [data, tasks, recs] = await Promise.all([call('/api/admin/proposals'), api('/api/tasks'), api('/api/records')]);
    } catch (e) {
      if (e.status === 401) return start();
      WT.banner(e.message, 'error');
      return;
    }
    clear(view);
    logoutBtn.hidden = false;
    const box = h('section', { class: 'ideas' });
    append(box, h('div', { class: 'hd' }, h('h1', {}, '의견')), h('p', { class: 'crit' }, WT.criteriaText(cfg)));
    if (!data.proposals.length) append(box, h('p', { class: 'empty' }, '결정할 의견이 없습니다.'));
    for (const p of data.proposals) {
      const reason = h('input', { class: 'input', placeholder: '메모(선택)', maxlength: '300', style: 'margin-top:8px' });
      const decide = async (action) => {
        if (action === 'approve' && !(await WT.askConfirm(`'${p.task.name}'을(를) ${p.type === 'new' ? '목록에 등록' : '이대로 고칠'}까요?`, { ok: '등록' }))) return;
        try {
          await call(`/api/admin/proposals/${p.id}/decision`, { method: 'POST', body: { action, reason: reason.value.trim() } });
          WT.banner('반영했습니다.', 'success');
          main();
        } catch (e) { WT.banner(e.message, 'error'); }
      };
      const acts = {
        open: [['approve', '등록', 'btn-p'], ['hold', '보류', ''], ['reject', '반려', 'btn-danger']],
        hold: [['approve', '등록', 'btn-p'], ['reopen', '다시 투표', ''], ['reject', '반려', 'btn-danger']],
        rejected: [['reopen', '다시 투표', '']],
      }[p.status] || [];
      append(box, h('div', { class: 'prop' },
        h('div', {}, WT.proposalBody(p, cfg), acts.length > 0 && reason),
        h('div', { class: 'votes' }, acts.map(([a, label, cls]) => h('button', { type: 'button', class: `btn btn-small ${cls}`, onclick: () => decide(a), disabled: a === 'approve' && p.targetMissing }, label)))));
    }

    // Records, newest year first: only for removing something written by mistake.
    const names = new Map(tasks.tasks.map((t) => [t.id, t.name]));
    const years = [...new Set(recs.records.map((r) => r.year))].sort((a, b) => b - a);
    append(box, h('div', { class: 'hd', style: 'margin-top:44px' }, h('h1', {}, '기록')));
    if (!years.length) append(box, h('p', { class: 'empty' }, '기록이 없습니다.'));
    for (const y of years) {
      append(box, h('div', { class: 'history' }, h('h3', {}, String(y)), h('ul', { class: 'plain' },
        recs.records.filter((r) => r.year === y).sort((a, b) => (names.get(a.taskId) || '').localeCompare(names.get(b.taskId) || '', 'ko')).map((r) => {
          const name = names.get(r.taskId) || '(목록에서 지운 업무)';
          return h('li', { class: 'history-item', style: 'align-items:center' },
            h('a', { href: `/#/note/${r.taskId}/${r.year}`, style: 'flex:1;text-decoration:none' }, name),
            h('span', { class: 'muted' }, [r.owner, r.done ? '완료' : '진행 중', r.files.length ? `파일 ${r.files.length}` : ''].filter(Boolean).join(' · ')),
            h('button', { type: 'button', class: 'btn btn-small btn-danger', onclick: async () => {
              if (!(await WT.askConfirm(`${name} · ${y} 기록을 파일까지 모두 지울까요? 되돌릴 수 없습니다.`, { ok: '지우기', danger: true }))) return;
              try { await call(`/api/admin/records/${r.taskId}/${r.year}`, { method: 'DELETE' }); main(); } catch (e) { WT.banner(e.message, 'error'); }
            } }, '지우기'));
        }))));
    }
    if (data.history.length) append(box, h('div', { class: 'history', style: 'margin-top:44px' }, h('h3', {}, '최근 결정'), h('ul', { class: 'plain' }, data.history.map(WT.historyItem))));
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
      cfg = await api('/api/config');
      document.getElementById('ver').textContent = cfg.version && cfg.version !== 'dev' ? cfg.version : '';
      const st = await api('/api/admin/status');
      if (!st.configured || !token) return login(st.configured);
      main();
    } catch (e) { WT.banner(e.message, 'error'); }
  }
  start();
})();
