'use strict';
// node --test test/   (Node.js 20+; no npm packages)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../server/server.js');

const DAY = 24 * 60 * 60 * 1000;
const ROOT = path.resolve(__dirname, '..');

async function start(t, { config, seedFile, dataDir } = {}) {
  let clock = Date.UTC(2026, 11, 19, 3, 0, 0);
  dataDir = dataDir || fs.mkdtempSync(path.join(os.tmpdir(), 'wt-'));
  const app = createApp({ dataDir, now: () => clock, config: config || { minVotes: 10, minDays: 7, approvalRatio: 0.8 }, seedFile });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  t.after(() => new Promise((r) => app.server.close(r)));
  const call = async (method, url, body, headers = {}) => {
    const res = await fetch(base + url, {
      method, headers: { 'Content-Type': 'application/json', ...headers },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, json, text, headers: res.headers };
  };
  return { app, base, call, dataDir, advance: (days) => { clock += days * DAY; } };
}

const sampleTask = (over = {}) => ({ name: '테스트 업무', category: '기타', startMonth: 3, endMonth: 4, notes: '', steps: [{ name: '준비', days: 2 }], ...over });
const voterId = (i) => `voter-${String(i).padStart(4, '0')}`;

async function voteMany(call, id, up, down) {
  let i = 0;
  for (let k = 0; k < up; k++) assert.equal((await call('POST', `/api/proposals/${id}/vote`, { voter: voterId(i++), vote: 'up' })).status, 200);
  for (let k = 0; k < down; k++) assert.equal((await call('POST', `/api/proposals/${id}/vote`, { voter: voterId(i++), vote: 'down' })).status, 200);
}

test('seed loads 25 tasks and store/admin files are created only by the server', async (t) => {
  const { call, dataDir } = await start(t);
  const r = await call('GET', '/api/tasks');
  assert.equal(r.status, 200);
  assert.equal(r.json.tasks.length, 25);
  assert.ok(r.json.tasks.every((x) => x.steps.length >= 3 && x.steps.length <= 5));
  assert.ok(fs.existsSync(path.join(dataDir, 'store.json')));
  assert.ok(!fs.existsSync(path.join(dataDir, 'admin.json')));
  const raw = fs.readFileSync(path.join(dataDir, 'store.json'));
  assert.notEqual(raw[0], 0xef, 'no UTF-8 BOM');
  const c = await call('GET', '/api/config');
  assert.deepEqual([c.json.minVotes, c.json.minDays, c.json.approvalRatio], [10, 7, 0.8]);
});

test('proposals: create, validation errors are 400 with Korean messages, bad JSON is 400', async (t) => {
  const { call } = await start(t);
  const ok = await call('POST', '/api/proposals', { type: 'new', proposer: '김교사', task: sampleTask() });
  assert.equal(ok.status, 201);
  assert.equal(ok.json.proposal.status, 'open');

  const cases = [
    [{ type: 'new', task: sampleTask({ name: '' }) }, /업무 이름/],
    [{ type: 'new', task: sampleTask({ name: 'x'.repeat(101) }) }, /업무 이름/],
    [{ type: 'new', task: sampleTask({ startMonth: 13 }) }, /시작 월/],
    [{ type: 'new', task: sampleTask({ endMonth: 0 }) }, /종료 월/],
    [{ type: 'new', task: sampleTask({ category: 'x'.repeat(31) }) }, /분류/],
    [{ type: 'new', task: sampleTask({ notes: 'x'.repeat(1001) }) }, /설명/],
    [{ type: 'new', task: sampleTask({ steps: Array.from({ length: 51 }, (_, i) => ({ name: `s${i}`, days: 1 })) }) }, /50개/],
    [{ type: 'new', proposer: 'x'.repeat(31), task: sampleTask() }, /이름/],
    [{ type: 'other', task: sampleTask() }, /종류/],
    [{ type: 'edit', targetId: 'nope', task: sampleTask() }, /찾을 수 없/],
  ];
  for (const [body, re] of cases) {
    const r = await call('POST', '/api/proposals', body);
    assert.equal(r.status, 400, JSON.stringify(body).slice(0, 80));
    assert.match(r.json.error, re);
  }
  const broken = await call('POST', '/api/proposals', '{"type": "new", ');
  assert.equal(broken.status, 400);
  assert.match(broken.json.error, /JSON/);
});

test('edit proposal with no change is refused; with change shows before/after', async (t) => {
  const { call } = await start(t);
  const task = (await call('GET', '/api/tasks')).json.tasks[0];
  const { id, ...fields } = task;
  const same = await call('POST', '/api/proposals', { type: 'edit', targetId: id, task: fields });
  assert.equal(same.status, 400);
  assert.match(same.json.error, /바뀐 내용/);
  const changed = await call('POST', '/api/proposals', { type: 'edit', targetId: id, task: { ...fields, endMonth: 2 } });
  assert.equal(changed.status, 201);
  assert.equal(changed.json.proposal.before.endMonth, task.endMonth);
  assert.equal(changed.json.proposal.task.endMonth, 2);
});

test('one vote per voter, vote can change, voter ids are never exposed', async (t) => {
  const { call } = await start(t);
  const id = (await call('POST', '/api/proposals', { type: 'new', task: sampleTask() })).json.proposal.id;
  const v = 'browser-abc12345';
  await call('POST', `/api/proposals/${id}/vote`, { voter: v, vote: 'up' });
  let r = await call('POST', `/api/proposals/${id}/vote`, { voter: v, vote: 'up' });
  assert.equal(r.json.proposal.total, 1);
  r = await call('POST', `/api/proposals/${id}/vote`, { voter: v, vote: 'down' });
  assert.deepEqual([r.json.proposal.up, r.json.proposal.down, r.json.proposal.myVote], [0, 1, 'down']);
  const list = await call('GET', `/api/proposals?voter=${v}`);
  assert.equal(list.json.proposals[0].myVote, 'down');
  assert.ok(!list.text.includes(v), 'voter id must not be in the response');
  assert.ok(!('votes' in list.json.proposals[0]));
  const other = await call('GET', '/api/proposals?voter=someone-else');
  assert.equal(other.json.proposals[0].myVote, null);

  assert.equal((await call('POST', `/api/proposals/${id}/vote`, { voter: 'short', vote: 'up' })).status, 400);
  assert.equal((await call('POST', `/api/proposals/${id}/vote`, { voter: 'x'.repeat(65), vote: 'up' })).status, 400);
  assert.equal((await call('POST', `/api/proposals/${id}/vote`, { voter: v, vote: 'maybe' })).status, 400);
  assert.equal((await call('POST', '/api/proposals/p0000/vote', { voter: v, vote: 'up' })).status, 404);
});

test('recommendation needs all of: min votes, approval ratio (exactly 80% passes), min days', async (t) => {
  const { call, advance } = await start(t);
  const mk = async () => (await call('POST', '/api/proposals', { type: 'new', task: sampleTask() })).json.proposal.id;
  const exact80 = await mk(); // 8 up / 2 down = 80%, 10 votes
  const nineVotes = await mk(); // 9 up / 0 down, 9 votes (one short)
  const low = await mk(); // 11 up / 3 down = 78.6%
  await voteMany(call, exact80, 8, 2);
  await voteMany(call, nineVotes, 9, 0);
  await voteMany(call, low, 11, 3);
  const get = async () => Object.fromEntries((await call('GET', '/api/proposals')).json.proposals.map((p) => [p.id, p]));

  advance(6); // 6 days: too early for all
  let ps = await get();
  assert.equal(ps[exact80].ageDays, 6);
  assert.equal(ps[exact80].recommended, false);

  advance(1); // 7 days
  ps = await get();
  assert.equal(ps[exact80].ageDays, 7);
  assert.equal(ps[exact80].pct, 0.8);
  assert.equal(ps[exact80].recommended, true, 'exactly 80% with 10 votes after 7 days');
  assert.equal(ps[nineVotes].recommended, false, '9 votes is one short');
  assert.equal(ps[low].pct, 0.7857);
  assert.equal(ps[low].recommended, false, 'below 80%');
  const order = (await call('GET', '/api/proposals')).json.proposals.map((p) => p.id);
  assert.equal(order[0], exact80, 'recommended proposals come first');
});

test('default thresholds 30/80%/7 also work (boundary: 29 votes, 6 days)', async (t) => {
  const { call, advance } = await start(t, { config: { minVotes: 30, minDays: 7, approvalRatio: 0.8 } });
  const a = (await call('POST', '/api/proposals', { type: 'new', task: sampleTask() })).json.proposal.id;
  const b = (await call('POST', '/api/proposals', { type: 'new', task: sampleTask() })).json.proposal.id;
  await voteMany(call, a, 24, 6); // 30 votes, 80%
  await voteMany(call, b, 29, 0); // 29 votes
  advance(7);
  const ps = Object.fromEntries((await call('GET', '/api/proposals')).json.proposals.map((p) => [p.id, p]));
  assert.equal(ps[a].recommended, true);
  assert.equal(ps[b].recommended, false);
});

test('admin: setup once, wrong password refused, decisions need a token', async (t) => {
  const { call, dataDir } = await start(t);
  assert.equal((await call('GET', '/api/admin/status')).json.configured, false);
  assert.equal((await call('POST', '/api/admin/login', { password: 'whatever' })).status, 400);
  assert.equal((await call('POST', '/api/admin/setup', { password: '12345' })).status, 400, 'min 6 chars');
  const setup = await call('POST', '/api/admin/setup', { password: 'secret-pw' });
  assert.equal(setup.status, 200);
  assert.ok(setup.json.token);
  assert.equal((await call('POST', '/api/admin/setup', { password: 'another-pw' })).status, 400, 'only once');

  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'admin.json'), 'utf8'));
  assert.equal(saved.algorithm, 'pbkdf2-sha256');
  assert.ok(saved.iterations >= 100000);
  assert.equal(Buffer.from(saved.salt, 'hex').length, 16);
  assert.ok(!JSON.stringify(saved).includes('secret-pw'), 'no plain text password');

  assert.equal((await call('POST', '/api/admin/login', { password: 'wrong-pw' })).status, 401);
  const login = await call('POST', '/api/admin/login', { password: 'secret-pw' });
  assert.equal(login.status, 200);

  const id = (await call('POST', '/api/proposals', { type: 'new', task: sampleTask() })).json.proposal.id;
  assert.equal((await call('POST', `/api/admin/proposals/${id}/decision`, { action: 'approve' })).status, 401);
  assert.equal((await call('POST', `/api/admin/proposals/${id}/decision`, { action: 'approve' }, { 'X-Admin-Token': 'bogus' })).status, 401);
  assert.equal((await call('GET', '/api/admin/proposals')).status, 401);
  const tok = { 'X-Admin-Token': login.json.token };
  assert.equal((await call('POST', `/api/admin/proposals/${id}/decision`, { action: 'approve', reason: 'x'.repeat(301) }, tok)).status, 400);
  assert.equal((await call('POST', `/api/admin/proposals/${id}/decision`, { action: 'approve' }, tok)).status, 200);
});

test('admin login locks for a minute after 5 wrong passwords', async (t) => {
  const { call } = await start(t);
  await call('POST', '/api/admin/setup', { password: 'secret-pw' });
  for (let i = 0; i < 5; i++) assert.equal((await call('POST', '/api/admin/login', { password: 'nope-nope' })).status, 401);
  assert.equal((await call('POST', '/api/admin/login', { password: 'secret-pw' })).status, 429);
});

test('approve new adds a task, approve edit keeps the id; hold/reject/reopen go to history with reasons', async (t) => {
  const { call } = await start(t);
  const tok = { 'X-Admin-Token': (await call('POST', '/api/admin/setup', { password: 'secret-pw' })).json.token };
  const decide = (id, action, reason) => call('POST', `/api/admin/proposals/${id}/decision`, { action, reason }, tok);

  const n = (await call('POST', '/api/proposals', { type: 'new', task: sampleTask({ name: '새 업무 A' }) })).json.proposal.id;
  assert.equal((await decide(n, 'approve', '좋아요')).status, 200);
  let tasks = (await call('GET', '/api/tasks')).json.tasks;
  assert.equal(tasks.length, 26);
  assert.ok(tasks.some((x) => x.name === '새 업무 A'));
  assert.equal((await decide(n, 'reopen')).status, 400, 'approved is final');

  const target = tasks[0];
  const { id: tid, ...fields } = target;
  const e = (await call('POST', '/api/proposals', { type: 'edit', targetId: tid, task: { ...fields, notes: '고친 설명' } })).json.proposal.id;
  assert.equal((await decide(e, 'hold', '다음 회의에서')).status, 200);
  assert.equal((await call('POST', `/api/proposals/${e}/vote`, { voter: voterId(1), vote: 'up' })).status, 400, 'no voting on hold');
  assert.equal((await decide(e, 'hold')).status, 400, 'hold -> hold not allowed');
  assert.equal((await decide(e, 'approve', '반영')).status, 200);
  tasks = (await call('GET', '/api/tasks')).json.tasks;
  assert.equal(tasks.length, 26);
  const updated = tasks.find((x) => x.id === tid);
  assert.equal(updated.notes, '고친 설명');

  const r = (await call('POST', '/api/proposals', { type: 'new', task: sampleTask({ name: '반려될 업무' }) })).json.proposal.id;
  assert.equal((await decide(r, 'reject', '중복')).status, 200);
  assert.equal((await decide(r, 'approve')).status, 400);
  assert.equal((await decide(r, 'reopen', '다시 보기')).status, 200);
  assert.equal((await decide(r, 'bogus')).status, 400);

  const hist = (await call('GET', '/api/proposals')).json.history;
  assert.deepEqual(hist.slice(0, 5).map((h) => [h.action, h.reason]), [['reopen', '다시 보기'], ['reject', '중복'], ['approve', '반영'], ['hold', '다음 회의에서'], ['approve', '좋아요']]);
  const adminList = await call('GET', '/api/admin/proposals', undefined, tok);
  assert.equal(adminList.status, 200);
  assert.ok(adminList.json.history.length >= 5);
});

test('approving an edit whose target disappeared is an error', async (t) => {
  const { call, app } = await start(t);
  const tok = { 'X-Admin-Token': (await call('POST', '/api/admin/setup', { password: 'secret-pw' })).json.token };
  const { id, ...fields } = (await call('GET', '/api/tasks')).json.tasks[0];
  const e = (await call('POST', '/api/proposals', { type: 'edit', targetId: id, task: { ...fields, notes: 'x' } })).json.proposal.id;
  const s = app.getStore();
  s.tasks = s.tasks.filter((x) => x.id !== id);
  const r = await call('POST', `/api/admin/proposals/${e}/decision`, { action: 'approve' }, tok);
  assert.equal(r.status, 400);
  assert.match(r.json.error, /대상/);
});

test('static files: pages served, server/, data and .json blocked, no path escape', async (t) => {
  const { call, base } = await start(t);
  assert.equal((await call('GET', '/')).status, 200);
  assert.equal((await call('GET', '/admin')).status, 200);
  for (const p of ['/server/server.js', '/server/config.json', '/data/store.json', '/store.json', '/seed.json', '/%2e%2e/%2e%2e/etc/passwd', '/fonts/..%2f..%2fserver%2fserver.js', '/fonts/Pretendard-LICENSE.txt', '/data/uploads/x', '/.git/config', '/README.md', '/nope']) {
    const r = await fetch(base + p);
    assert.equal(r.status, 404, p);
  }
  const f = await fetch(base + '/fonts/PretendardVariable.woff2');
  assert.equal(f.status, 200);
  assert.equal(f.headers.get('content-type'), 'font/woff2');
  assert.equal((await call('GET', '/api/nope')).status, 404);
  assert.equal((await call('DELETE', '/api/tasks')).status, 405);
});

test('a newer seed.json never overwrites tasks; changes arrive as proposals', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-'));
  const seed = JSON.parse(fs.readFileSync(path.join(ROOT, 'server', 'seed.json'), 'utf8'));
  const first = await start(t, { dataDir });
  const tok = { 'X-Admin-Token': (await first.call('POST', '/api/admin/setup', { password: 'secret-pw' })).json.token };
  // The school edits one task itself.
  const t0 = (await first.call('GET', '/api/tasks')).json.tasks.find((x) => x.name === '학교 축제');
  const { id, ...fields } = t0;
  const pid = (await first.call('POST', '/api/proposals', { type: 'edit', targetId: id, task: { ...fields, notes: '우리 학교 방식' } })).json.proposal.id;
  await first.call('POST', `/api/admin/proposals/${pid}/decision`, { action: 'approve' }, tok);
  await new Promise((r) => first.app.server.close(r));

  // Version 2: one changed task, one new task, one unchanged.
  seed.version = 2;
  seed.tasks.find((x) => x.key === 'mid1').endMonth = 5;
  seed.tasks.push({ key: 'new-one', name: '새 기본 업무', category: '기타', startMonth: 5, endMonth: 5, notes: '', steps: [{ name: 'a', days: 1 }] });
  const seedFile = path.join(dataDir, 'seed-v2.json');
  fs.writeFileSync(seedFile, JSON.stringify(seed));
  const second = await start(t, { dataDir, seedFile });
  const tasks = (await second.call('GET', '/api/tasks')).json.tasks;
  assert.equal(tasks.length, 25, 'nothing added directly');
  assert.equal(tasks.find((x) => x.name === '학교 축제').notes, '우리 학교 방식', 'school edit kept');
  assert.equal(tasks.find((x) => x.name === '1학기 중간고사').endMonth, 4, 'not overwritten');
  const ps = (await second.call('GET', '/api/proposals')).json.proposals;
  assert.equal(ps.length, 2);
  assert.ok(ps.some((p) => p.type === 'edit' && p.task.endMonth === 5 && p.proposer === '기본 목록 업데이트'));
  assert.ok(ps.some((p) => p.type === 'new' && p.task.name === '새 기본 업무'));
  await new Promise((r) => second.app.server.close(r));
  // Restarting with the same seed does not add them again.
  const third = await start(t, { dataDir, seedFile });
  assert.equal((await third.call('GET', '/api/proposals')).json.proposals.length, 2);
});

const rec = (over = {}) => ({ owner: '김교사', handoff: '', done: false, steps: [{ name: '준비', start: '2026-12-15', end: '', memo: '', done: false }], ...over });

test('records: one per task and year, shared, validated, second stale save refused', async (t) => {
  const { call } = await start(t);
  const task = (await call('GET', '/api/tasks')).json.tasks[0];
  const url = `/api/records/${task.id}/2026`;
  const a = await call('PUT', url, rec());
  assert.equal(a.status, 200);
  assert.equal(a.json.record.rev, 1);
  // Someone else who opened it before has no rev: refused, not overwritten.
  const stale = await call('PUT', url, rec({ owner: '이교사' }));
  assert.equal(stale.status, 409);
  const b = await call('PUT', url, { ...rec({ handoff: '방학 전에 끝내기', done: true }), rev: 1 });
  assert.equal(b.status, 200);
  assert.equal(b.json.record.rev, 2);
  const list = (await call('GET', `/api/records?taskId=${task.id}`)).json.records;
  assert.equal(list.length, 1);
  assert.equal(list[0].handoff, '방학 전에 끝내기');
  assert.equal((await call('GET', '/api/records?year=2025')).json.records.length, 0);

  const cases = [
    [rec({ steps: [{ name: '준비', start: '2026-13-01' }] }), /날짜/],
    [rec({ steps: [{ name: '준비', start: '2026-02-30' }] }), /날짜/],
    [rec({ steps: [{ name: '준비', start: '2026-12-15', end: '2026-12-01' }] }), /앞입니다/],
    [rec({ steps: [{ name: '' }] }), /단계 이름/],
    [rec({ owner: 'x'.repeat(31) }), /이름/],
    [rec({ handoff: 'x'.repeat(2001) }), /남긴 말/],
  ];
  for (const [body, re] of cases) {
    const r = await call('PUT', `/api/records/${task.id}/2025`, body);
    assert.equal(r.status, 400, JSON.stringify(body).slice(0, 80));
    assert.match(r.json.error, re);
  }
  assert.equal((await call('PUT', '/api/records/nope/2026', rec())).status, 400);
  assert.equal((await call('PUT', `/api/records/${task.id}/1999`, rec())).status, 400);
});

test('record files: upload, download as attachment, type and size limits, delete', async (t) => {
  const { call, base, dataDir } = await start(t);
  const task = (await call('GET', '/api/tasks')).json.tasks[0];
  const url = `/api/records/${task.id}/2026`;
  const up = (name, data) => fetch(`${base}${url}/files?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: data });
  assert.equal((await up('a.hwp', 'x')).status, 404, 'record must exist first');
  await call('PUT', url, rec());
  const r = await up('담임 확인서.hwp', Buffer.from('hello'));
  assert.equal(r.status, 201);
  const file = (await r.json()).record.files[0];
  assert.equal(file.name, '담임 확인서.hwp');
  const d = await fetch(`${base}/api/files/${file.id}`);
  assert.equal(d.status, 200);
  assert.match(d.headers.get('content-disposition'), /^attachment;/);
  assert.equal(d.headers.get('content-type'), 'application/octet-stream');
  assert.equal(await d.text(), 'hello');
  assert.equal((await up('page.html', '<script>')).status, 400);
  assert.equal((await up('run.exe', 'x')).status, 400);
  assert.equal((await up('empty.pdf', '')).status, 400);
  assert.equal((await up('big.pdf', Buffer.alloc(20 * 1024 * 1024 + 1))).status, 413);
  // The rev went up, so a save with the old rev is refused.
  assert.equal((await call('PUT', url, { ...rec(), rev: 1 })).status, 409);
  const del = await call('DELETE', `${url}/files/${file.id}`);
  assert.equal(del.status, 200);
  assert.equal(del.json.record.files.length, 0);
  assert.equal((await fetch(`${base}/api/files/${file.id}`)).status, 404);
  // A deleted file stays in the record's trash and can be brought back.
  const left = fs.readdirSync(path.join(dataDir, 'uploads'), { recursive: true }).filter((x) => /\.(hwp|tmp)$/.test(x));
  assert.equal(left.length, 1);
  const hist = await call('GET', `${url}/history`);
  assert.deepEqual(hist.json.trash.map((f) => f.name), ['담임 확인서.hwp']);
  const back = await call('POST', `${url}/files/${file.id}/restore`, { by: '이교사' });
  assert.equal(back.status, 200);
  assert.deepEqual(back.json.record.files.map((f) => f.name), ['담임 확인서.hwp']);
  assert.equal(await (await fetch(`${base}/api/files/${file.id}`)).text(), 'hello');
  assert.equal((await call('POST', `${url}/files/${file.id}/restore`, {})).status, 404);
});

test('record history: every save is kept, newest first, and any version can be restored', async (t) => {
  const { call } = await start(t);
  const task = (await call('GET', '/api/tasks')).json.tasks[0];
  const url = `/api/records/${task.id}/2026`;
  assert.equal((await call('GET', `${url}/history`)).status, 404);
  await call('PUT', url, { ...rec(), by: '김교사' });
  const step = (over) => [{ name: '준비', start: '2026-12-15', end: '', memo: '', done: false, ...over }];
  await call('PUT', url, rec({ rev: 1, steps: step({ memo: '중요한 메모' }), by: '김교사' }));
  // Someone else wipes the memo by mistake.
  const wiped = await call('PUT', url, rec({ rev: 2, steps: step({ memo: '' }), by: '' }));
  assert.equal(wiped.json.record.rev, 3);
  const h = (await call('GET', `${url}/history`)).json;
  assert.deepEqual(h.versions.map((v) => [v.rev, v.by, v.steps[0].memo]), [[3, '', ''], [2, '김교사', '중요한 메모'], [1, '김교사', '']]);
  // History is not sent with the record list.
  const listed = (await call('GET', '/api/records')).json.records[0];
  assert.equal(listed.versions, undefined);
  assert.equal(listed.trash, undefined);
  // Restore needs the current rev, like any save.
  assert.equal((await call('POST', `${url}/restore`, { rev: 2, to: 2 })).status, 409);
  assert.equal((await call('POST', `${url}/restore`, { rev: 3, to: 99 })).status, 404);
  const r = await call('POST', `${url}/restore`, { rev: 3, to: 2, by: '김교사' });
  assert.equal(r.status, 200);
  assert.equal(r.json.record.rev, 4);
  assert.equal(r.json.record.steps[0].memo, '중요한 메모');
  const h2 = (await call('GET', `${url}/history`)).json;
  assert.equal(h2.versions[0].restoredFrom, 2);
  assert.equal(h2.versions.length, 4);
  assert.equal((await call('PUT', url, rec({ rev: 4, by: 'x'.repeat(31) }))).status, 400);
});

test('record history: a record saved before versions were kept starts with its old state', async (t) => {
  const { call, app, dataDir } = await start(t);
  const task = (await call('GET', '/api/tasks')).json.tasks[0];
  const url = `/api/records/${task.id}/2026`;
  await call('PUT', url, rec({ steps: [{ name: '준비', start: '2026-12-15', end: '', memo: '옛 메모', done: false }] }));
  await new Promise((r) => { app.server.close(r); app.server.closeAllConnections(); });
  // As an older version of the app would have left it.
  const file = path.join(dataDir, 'store.json');
  const store = JSON.parse(fs.readFileSync(file, 'utf8'));
  delete store.records[0].versions;
  delete store.records[0].trash;
  fs.writeFileSync(file, JSON.stringify(store));
  const again = await start(t, { dataDir });
  assert.equal((await again.call('GET', `${url}/history`)).json.versions.length, 1);
  await again.call('PUT', url, rec({ rev: 1 }));
  const h = (await again.call('GET', `${url}/history`)).json.versions;
  assert.deepEqual(h.map((v) => [v.rev, v.steps[0].memo, !!v.before]), [[2, '', false], [1, '옛 메모', true]]);
});

test('admin can delete a record (with its files); others cannot', async (t) => {
  const { call } = await start(t);
  const task = (await call('GET', '/api/tasks')).json.tasks[0];
  await call('PUT', `/api/records/${task.id}/2025`, rec());
  assert.equal((await call('DELETE', `/api/admin/records/${task.id}/2025`)).status, 401);
  const tok = { 'X-Admin-Token': (await call('POST', '/api/admin/setup', { password: 'secret-pw' })).json.token };
  assert.equal((await call('DELETE', `/api/admin/records/${task.id}/2025`, undefined, tok)).status, 200);
  assert.equal((await call('GET', '/api/records')).json.records.length, 0);
  const h = (await call('GET', '/api/admin/proposals', undefined, tok)).json.history;
  assert.equal(h[0].action, 'deleteRecord');
});

test('admin password can be set only from the server PC itself', async (t) => {
  const lan = Object.values(os.networkInterfaces()).flat().find((a) => a && a.family === 'IPv4' && !a.internal);
  if (!lan) return t.skip('no LAN address in this machine');
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-'));
  const app = createApp({ dataDir, config: { minVotes: 10, minDays: 7, approvalRatio: 0.8 } });
  await new Promise((r) => app.server.listen(0, '0.0.0.0', r));
  t.after(() => new Promise((r) => app.server.close(r)));
  const port = app.server.address().port;
  const post = (host) => fetch(`http://${host}:${port}/api/admin/setup`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'secret-pw' }) });
  const far = await post(lan.address);
  assert.equal(far.status, 403);
  assert.match((await far.json()).error, /서버 PC/);
  assert.equal((await post('127.0.0.1')).status, 200);
});

test('school settings in the data folder win over the shipped config; version is reported', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-'));
  fs.writeFileSync(path.join(dataDir, 'config.json'), '\uFEFF{ "minVotes": 3, "port": 9123 }');
  const app = createApp({ dataDir });
  assert.equal(app.config.minVotes, 3);
  assert.equal(app.config.port, 9123);
  assert.equal(app.config.minDays, 7);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => app.server.close(r)));
  const c = await (await fetch(`http://127.0.0.1:${app.server.address().port}/api/config`)).json();
  assert.equal(c.minVotes, 3);
  assert.equal(typeof c.version, 'string');
  assert.equal((await fetch(`http://127.0.0.1:${app.server.address().port}/version.json`)).status, 404);
});
