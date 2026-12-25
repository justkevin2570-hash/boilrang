'use strict';
// node --test test/api.test.js   (Node.js 20+; no npm packages)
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
  const app = createApp({ dataDir, now: () => clock, config: config || {}, seedFile });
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
const rec = (over = {}) => ({ owner: '김교사', handoff: '', done: false, steps: [{ name: '준비', start: '2026-12-15', end: '', memo: '', done: false }], ...over });
test('seed loads 25 tasks and store/admin files are created only by the server', async (t) => {
  const { call, dataDir } = await start(t);
  const r = await call('GET', '/api/tasks');
  assert.equal(r.status, 200);
  assert.equal(r.json.tasks.length, 25);
  assert.ok(r.json.tasks.every((x) => x.steps.length >= 3 && x.steps.length <= 5 && x.rev === 1));
  assert.ok(fs.existsSync(path.join(dataDir, 'store.json')));
  assert.ok(!fs.existsSync(path.join(dataDir, 'admin.json')));
  const raw = fs.readFileSync(path.join(dataDir, 'store.json'));
  assert.notEqual(raw[0], 0xef, 'no UTF-8 BOM');
  const c = await call('GET', '/api/config');
  assert.ok(c.json.categories.includes('기타'));
  assert.equal(c.json.minVotes, undefined, 'no voting any more');
  assert.equal((await call('GET', '/api/proposals')).status, 404);
});

test('tasks: anyone can add one; validation errors are 400 in Korean; the same name is refused', async (t) => {
  const { call } = await start(t);
  const ok = await call('POST', '/api/tasks', { task: sampleTask({ name: '교내 독서 행사' }), by: '김교사' });
  assert.equal(ok.status, 201);
  assert.equal(ok.json.task.rev, 1);
  const list = (await call('GET', '/api/tasks')).json.tasks;
  assert.equal(list.length, 26);
  assert.ok(list.some((x) => x.id === ok.json.task.id && x.name === '교내 독서 행사'));
  assert.equal(list[0].versions, undefined, 'history is not sent with the list');

  const cases = [
    [{ task: sampleTask({ name: '' }) }, /업무 이름/],
    [{ task: sampleTask({ name: 'x'.repeat(101) }) }, /업무 이름/],
    [{ task: sampleTask({ startMonth: 13 }) }, /시작 월/],
    [{ task: sampleTask({ endMonth: 0 }) }, /종료 월/],
    [{ task: sampleTask({ category: 'x'.repeat(31) }) }, /분류/],
    [{ task: sampleTask({ notes: 'x'.repeat(1001) }) }, /설명/],
    [{ task: sampleTask({ steps: [{ name: 'a', days: 1 }, { name: 'a', days: 2 }] }) }, /두 번/],
    [{ task: sampleTask({ steps: Array.from({ length: 51 }, (_, i) => ({ name: `s${i}`, days: 1 })) }) }, /50개/],
    [{ task: sampleTask(), by: 'x'.repeat(31) }, /이름/],
    [{ task: sampleTask({ name: '교내독서 행사' }) }, /같은 이름/],
    [{ task: sampleTask({ name: '학교 축제' }) }, /같은 이름/],
    [{}, /비어/],
  ];
  for (const [body, re] of cases) {
    const r = await call('POST', '/api/tasks', body);
    assert.equal(r.status, 400, JSON.stringify(body).slice(0, 80));
    assert.match(r.json.error, re);
  }
  const broken = await call('POST', '/api/tasks', '{"task": ');
  assert.equal(broken.status, 400);
  assert.match(broken.json.error, /JSON/);
});

test('tasks: an edit needs the current rev; every change is kept and can be restored; records keep their steps', async (t) => {
  const { call } = await start(t);
  const task = (await call('GET', '/api/tasks')).json.tasks.find((x) => x.name === '학교 축제');
  const { id, rev, ...fields } = task;
  await call('PUT', `/api/records/${id}/2026`, rec({ steps: [{ name: '옛 단계', start: '2026-10-01', end: '', memo: '', done: false }] }));
  const url = `/api/tasks/${id}`;
  assert.equal((await call('PUT', url, { task: fields, rev: 1 })).status, 400, 'no change');
  assert.equal((await call('PUT', '/api/tasks/nope', { task: fields, rev: 1 })).status, 404);
  const a = await call('PUT', url, { task: { ...fields, notes: '우리 학교 방식', steps: [{ name: '새 단계', days: 3 }] }, rev: 1, by: '김교사' });
  assert.equal(a.status, 200);
  assert.equal(a.json.task.rev, 2);
  assert.equal((await call('PUT', url, { task: { ...fields, notes: '늦은 저장' }, rev: 1 })).status, 409, 'stale rev');
  assert.equal((await call('PUT', url, { task: { ...fields, name: '1학기 중간고사' }, rev: 2 })).status, 400, 'name taken');
  const b = await call('PUT', url, { task: { ...fields, name: '가을 축제', notes: '우리 학교 방식' }, rev: 2, by: '' });
  assert.equal(b.json.task.name, '가을 축제');
  // The record still has the step it was written with.
  assert.equal((await call('GET', `/api/records?taskId=${id}`)).json.records[0].steps[0].name, '옛 단계');

  const h = (await call('GET', `${url}/history`)).json.versions;
  assert.deepEqual(h.map((v) => [v.rev, v.action, v.by, v.task.name]), [[3, 'edit', '', '가을 축제'], [2, 'edit', '김교사', '학교 축제'], [1, 'before', '', '학교 축제']]);
  assert.equal(h[2].task.notes, fields.notes);
  assert.equal((await call('POST', `${url}/restore`, { rev: 2, to: 1 })).status, 409);
  assert.equal((await call('POST', `${url}/restore`, { rev: 3, to: 99 })).status, 404);
  const r = await call('POST', `${url}/restore`, { rev: 3, to: 1, by: '이교사' });
  assert.equal(r.status, 200);
  assert.deepEqual([r.json.task.rev, r.json.task.name, r.json.task.notes], [4, '학교 축제', fields.notes]);
  const h2 = (await call('GET', `${url}/history`)).json.versions;
  assert.deepEqual([h2[0].action, h2[0].restoredFrom, h2[0].by], ['restore', 1, '이교사']);
  // A task added in the app starts its history with 'create'.
  const n = (await call('POST', '/api/tasks', { task: sampleTask({ name: '새 업무' }), by: '박교사' })).json.task;
  assert.deepEqual((await call('GET', `/api/tasks/${n.id}/history`)).json.versions.map((v) => [v.action, v.by]), [['create', '박교사']]);
});

test('admin: setup once, wrong password refused, decisions need a token', async (t) => {
  const { call, dataDir } = await start(t);
  assert.equal((await call('GET', '/api/admin/status')).json.configured, false);
  assert.equal((await call('POST', '/api/admin/login', { password: 'whatever' })).status, 400);
  assert.equal((await call('POST', '/api/admin/setup', { password: 'short-pw' })).status, 400, 'min 10 chars');
  const setup = await call('POST', '/api/admin/setup', { password: 'secret-pw-123' });
  assert.equal(setup.status, 200);
  assert.ok(setup.json.token);
  assert.equal((await call('POST', '/api/admin/setup', { password: 'another-pw' })).status, 400, 'only once');

  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'admin.json'), 'utf8'));
  assert.equal(saved.algorithm, 'pbkdf2-sha256');
  assert.ok(saved.iterations >= 100000);
  assert.equal(Buffer.from(saved.salt, 'hex').length, 16);
  assert.ok(!JSON.stringify(saved).includes('secret-pw-123'), 'no plain text password');

  assert.equal((await call('POST', '/api/admin/login', { password: 'wrong-pw' })).status, 401);
  const login = await call('POST', '/api/admin/login', { password: 'secret-pw-123' });
  assert.equal(login.status, 200);

  const tid = (await call('GET', '/api/tasks')).json.tasks[0].id;
  assert.equal((await call('GET', '/api/admin/tasks')).status, 401);
  assert.equal((await call('GET', '/api/admin/tasks', undefined, { 'X-Admin-Token': 'bogus' })).status, 401);
  assert.equal((await call('DELETE', `/api/admin/tasks/${tid}`)).status, 401);
  assert.equal((await call('GET', '/api/admin/proposals')).status, 401);
  const tok = { 'X-Admin-Token': login.json.token };
  assert.equal((await call('GET', '/api/admin/tasks', undefined, tok)).status, 200);
});

test('admin login locks for a minute after 5 wrong passwords', async (t) => {
  const { call } = await start(t);
  await call('POST', '/api/admin/setup', { password: 'secret-pw-123' });
  for (let i = 0; i < 5; i++) assert.equal((await call('POST', '/api/admin/login', { password: 'nope-nope' })).status, 401);
  assert.equal((await call('POST', '/api/admin/login', { password: 'secret-pw-123' })).status, 429);
});

test('admin password: a short one from before still works but is flagged; changing it signs others out', async (t) => {
  const { call, dataDir } = await start(t);
  // admin.json as the older app wrote it: 6 characters were enough, no 'strong' mark.
  const crypto = require('node:crypto');
  const salt = crypto.randomBytes(16);
  fs.writeFileSync(path.join(dataDir, 'admin.json'), JSON.stringify({ algorithm: 'pbkdf2-sha256', iterations: 1000, salt: salt.toString('hex'), hash: crypto.pbkdf2Sync('abcdef', salt, 1000, 32, 'sha256').toString('hex'), createdAt: 1 }));
  const a = await call('POST', '/api/admin/login', { password: 'abcdef' });
  assert.equal(a.status, 200);
  assert.equal(a.json.weak, true);
  const tokA = { 'X-Admin-Token': a.json.token };
  const tokB = { 'X-Admin-Token': (await call('POST', '/api/admin/login', { password: 'abcdef' })).json.token };
  assert.equal((await call('POST', '/api/admin/password', { password: 'abcdef', newPassword: 'longer-pw-1' })).status, 401, 'needs a token');
  assert.equal((await call('POST', '/api/admin/password', { password: 'wrong', newPassword: 'longer-pw-1' }, tokA)).status, 401);
  assert.equal((await call('POST', '/api/admin/password', { password: 'abcdef', newPassword: 'short-pw' }, tokA)).status, 400);
  assert.equal((await call('POST', '/api/admin/password', { password: 'abcdef', newPassword: 'longer-pw-1' }, tokA)).status, 200);
  assert.equal((await call('GET', '/api/admin/tasks', undefined, tokA)).status, 200, 'the one who changed it stays in');
  assert.equal((await call('GET', '/api/admin/tasks', undefined, tokB)).status, 401, 'everyone else is signed out');
  assert.equal((await call('POST', '/api/admin/login', { password: 'abcdef' })).status, 401);
  const b = await call('POST', '/api/admin/login', { password: 'longer-pw-1' });
  assert.equal(b.json.weak, false);
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'admin.json'), 'utf8'));
  assert.equal(saved.strong, true);
  assert.equal(saved.createdAt, 1);
  assert.equal((await call('GET', '/api/admin/tasks', undefined, tokA)).json.history.at(-1).action, 'adminPassword');
});

test('new ids are long enough not to be guessed', async (t) => {
  const { call } = await start(t);
  const id = (await call('POST', '/api/tasks', { task: sampleTask({ name: '긴 아이디 업무' }), by: '' })).json.task.id;
  assert.match(id, /^t[0-9a-f]{32}$/);
  const r = (await call('PUT', `/api/records/${id}/2026`, { rev: 0, ...rec({ steps: [{ name: '준비', start: '', end: '', memo: '', done: false }] }) })).json.record;
  const f = (await call('POST', `/api/records/${id}/2026/files?name=a.pdf`, 'pdf', { 'Content-Type': 'application/octet-stream' })).json;
  assert.match(r.id || '', /^(r[0-9a-f]{32})?$/);
  assert.match(f.record.files[0].id, /^f[0-9a-f]{32}$/);
});

/** A proposal as the older app (with voting) left it in store.json. */
function oldProposal(app, over) {
  const p = { id: `p${Math.random().toString(16).slice(2, 10)}`, type: 'new', targetId: null, proposer: '김교사', task: sampleTask(), status: 'open', reason: '', createdAt: Date.UTC(2026, 10, 1), votes: [{ voter: 'v-00000001', vote: 'up' }], ...over };
  app.getStore().proposals.push(p);
  return p.id;
}

test('proposals left from before: the admin registers, holds or rejects them; voters are never shown', async (t) => {
  const { call, app } = await start(t);
  const tok = { 'X-Admin-Token': (await call('POST', '/api/admin/setup', { password: 'secret-pw-123' })).json.token };
  const decide = (id, action, reason) => call('POST', `/api/admin/proposals/${id}/decision`, { action, reason }, tok);
  const n = oldProposal(app, { task: sampleTask({ name: '새 업무 A' }) });
  const list = await call('GET', '/api/admin/proposals', undefined, tok);
  assert.deepEqual([list.json.proposals[0].up, list.json.proposals[0].down], [1, 0]);
  assert.ok(!list.text.includes('v-00000001'));
  assert.equal((await decide(n, 'approve', 'x'.repeat(301))).status, 400);
  assert.equal((await decide(n, 'approve', '좋아요')).status, 200);
  let tasks = (await call('GET', '/api/tasks')).json.tasks;
  assert.ok(tasks.some((x) => x.name === '새 업무 A'));
  assert.equal((await decide(n, 'hold')).status, 400, 'approved is final');

  const { id: tid, rev, ...fields } = tasks.find((x) => x.name === '학교 축제');
  const e = oldProposal(app, { type: 'edit', targetId: tid, task: { ...fields, notes: '고친 설명' } });
  assert.equal((await decide(e, 'hold', '다음 회의에서')).status, 200);
  assert.equal((await decide(e, 'hold')).status, 400, 'hold -> hold not allowed');
  assert.equal((await decide(e, 'approve', '반영')).status, 200);
  tasks = (await call('GET', '/api/tasks')).json.tasks;
  assert.equal(tasks.find((x) => x.id === tid).notes, '고친 설명');
  assert.equal(tasks.find((x) => x.id === tid).rev, 2);

  const r = oldProposal(app, { task: sampleTask({ name: '반려될 업무' }) });
  assert.equal((await decide(r, 'reject', '중복')).status, 200);
  assert.equal((await decide(r, 'approve')).status, 400);
  assert.equal((await decide(r, 'bogus')).status, 400);
  assert.equal((await call('GET', '/api/admin/proposals', undefined, tok)).json.proposals.length, 0, 'decided ones leave the list');
  const hist = (await call('GET', '/api/admin/tasks', undefined, tok)).json.history;
  assert.deepEqual(hist.slice(0, 4).map((x) => [x.action, x.reason]), [['reject', '중복'], ['approve', '반영'], ['hold', '다음 회의에서'], ['approve', '좋아요']]);

  // An edit whose target disappeared cannot be registered.
  const gone = oldProposal(app, { type: 'edit', targetId: 'tnope', task: sampleTask() });
  const g = await decide(gone, 'approve');
  assert.equal(g.status, 400);
  assert.match(g.json.error, /대상/);
});

test('admin deletes a task (its records stay) and can restore it; teachers cannot delete', async (t) => {
  const { call } = await start(t);
  const tok = { 'X-Admin-Token': (await call('POST', '/api/admin/setup', { password: 'secret-pw-123' })).json.token };
  const task = (await call('GET', '/api/tasks')).json.tasks.find((x) => x.name === '학교 축제');
  await call('PUT', `/api/records/${task.id}/2025`, rec());
  assert.equal((await call('DELETE', `/api/tasks/${task.id}`)).status, 405);
  assert.equal((await call('DELETE', `/api/admin/tasks/${task.id}`, undefined, tok)).status, 200);
  assert.ok(!(await call('GET', '/api/tasks')).json.tasks.some((x) => x.id === task.id));
  assert.equal((await call('GET', '/api/records')).json.records.length, 1, 'records stay');
  const adm = (await call('GET', '/api/admin/tasks', undefined, tok)).json;
  assert.deepEqual(adm.deleted.map((x) => [x.name, x.records]), [['학교 축제', 1]]);
  assert.equal(adm.history[0].action, 'deleteTask');
  // While it is deleted, someone adds a task with the same name: restoring is refused until that one is renamed.
  const other = (await call('POST', '/api/tasks', { task: sampleTask({ name: '학교 축제' }) })).json.task;
  assert.match((await call('POST', `/api/admin/tasks/${task.id}/restore`, {}, tok)).json.error, /같은 이름/);
  await call('PUT', `/api/tasks/${other.id}`, { task: sampleTask({ name: '학교 축제 (새로)' }), rev: 1 });
  const back = await call('POST', `/api/admin/tasks/${task.id}/restore`, {}, tok);
  assert.equal(back.status, 200);
  assert.equal(back.json.task.name, '학교 축제');
  assert.equal((await call('POST', `/api/admin/tasks/${task.id}/restore`, {}, tok)).status, 404);
  assert.equal((await call('DELETE', '/api/admin/tasks/nope', undefined, tok)).status, 404);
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
  for (const [p, type] of [['/favicon.svg', 'image/svg+xml'], ['/icon.svg', 'image/svg+xml'], ['/favicon.ico', 'image/x-icon'],
    ['/apple-touch-icon.png', 'image/png'], ['/icon-192.png', 'image/png'], ['/icon-512.png', 'image/png'], ['/manifest.webmanifest', 'application/manifest+json']]) {
    const r = await fetch(base + p);
    assert.equal(r.status, 200, p);
    assert.equal(r.headers.get('content-type'), type, p);
  }
  const manifest = await (await fetch(base + '/manifest.webmanifest')).json();
  for (const icon of manifest.icons) assert.equal((await fetch(base + '/' + icon.src)).status, 200, icon.src);
  assert.equal((await call('GET', '/api/nope')).status, 404);
  assert.equal((await call('DELETE', '/api/tasks')).status, 405);
});

test('a newer seed.json never overwrites tasks; changes wait as offers the admin puts in or skips', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-'));
  const seed = JSON.parse(fs.readFileSync(path.join(ROOT, 'server', 'seed.json'), 'utf8'));
  const first = await start(t, { dataDir });
  // The school edits one task itself.
  const t0 = (await first.call('GET', '/api/tasks')).json.tasks.find((x) => x.name === '학교 축제');
  const { id, rev, ...fields } = t0;
  await first.call('PUT', `/api/tasks/${id}`, { task: { ...fields, notes: '우리 학교 방식' }, rev: 1 });
  await new Promise((r) => { first.app.server.close(r); first.app.server.closeAllConnections(); });

  // Version 2: one changed task, one new task, one unchanged.
  seed.version = 2;
  seed.tasks.find((x) => x.key === 'mid1').endMonth = 5;
  seed.tasks.push({ key: 'new-one', name: '새 기본 업무', category: '기타', startMonth: 5, endMonth: 5, notes: '', steps: [{ name: 'a', days: 1 }] });
  const seedFile = path.join(dataDir, 'seed-v2.json');
  fs.writeFileSync(seedFile, JSON.stringify(seed));
  const second = await start(t, { dataDir, seedFile });
  const tok = { 'X-Admin-Token': (await second.call('POST', '/api/admin/setup', { password: 'secret-pw-123' })).json.token };
  const tasks = (await second.call('GET', '/api/tasks')).json.tasks;
  assert.equal(tasks.length, 25, 'nothing added directly');
  assert.equal(tasks.find((x) => x.name === '학교 축제').notes, '우리 학교 방식', 'school edit kept');
  assert.equal(tasks.find((x) => x.name === '1학기 중간고사').endMonth, 4, 'not overwritten');
  const offers = (await second.call('GET', '/api/admin/tasks', undefined, tok)).json.offers;
  assert.equal(offers.length, 2);
  const edit = offers.find((o) => o.type === 'edit');
  assert.deepEqual([edit.task.endMonth, edit.before.endMonth], [5, 4]);
  const add = offers.find((o) => o.type === 'new');
  assert.equal(add.task.name, '새 기본 업무');
  await new Promise((r) => { second.app.server.close(r); second.app.server.closeAllConnections(); });
  // Restarting with the same seed does not add them again.
  const third = await start(t, { dataDir, seedFile });
  const tok3 = { 'X-Admin-Token': (await third.call('POST', '/api/admin/login', { password: 'secret-pw-123' })).json.token };
  assert.equal((await third.call('GET', '/api/admin/tasks', undefined, tok3)).json.offers.length, 2);
  assert.equal((await third.call('POST', `/api/admin/offers/${edit.id}`, { action: 'apply' })).status, 401);
  assert.equal((await third.call('POST', `/api/admin/offers/${edit.id}`, { action: 'maybe' }, tok3)).status, 400);
  assert.equal((await third.call('POST', `/api/admin/offers/${edit.id}`, { action: 'apply' }, tok3)).status, 200);
  assert.equal((await third.call('POST', `/api/admin/offers/${add.id}`, { action: 'skip' }, tok3)).status, 200);
  assert.equal((await third.call('POST', `/api/admin/offers/${add.id}`, { action: 'skip' }, tok3)).status, 404);
  const after = (await third.call('GET', '/api/tasks')).json.tasks;
  const mid = after.find((x) => x.name === '1학기 중간고사');
  assert.equal(mid.endMonth, 5);
  assert.ok(!after.some((x) => x.name === '새 기본 업무'));
  const v = (await third.call('GET', `/api/tasks/${mid.id}/history`)).json.versions;
  assert.deepEqual([v[0].action, v[0].by], ['seed', '기본 목록']);
  const adm = (await third.call('GET', '/api/admin/tasks', undefined, tok3)).json;
  assert.equal(adm.offers.length, 0);
  assert.deepEqual(adm.history.slice(0, 2).map((x) => x.action), ['seedSkip', 'seedApply']);
});

test('default-list updates that waited as proposals in an older version become offers', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-'));
  const first = await start(t, { dataDir });
  await new Promise((r) => { first.app.server.close(r); first.app.server.closeAllConnections(); });
  const file = path.join(dataDir, 'store.json');
  const store = JSON.parse(fs.readFileSync(file, 'utf8'));
  store.proposals.push({ id: 'pseed1', type: 'new', targetId: null, proposer: '기본 목록 업데이트', task: sampleTask({ name: '옛 기본 업무' }), status: 'open', reason: '', createdAt: 1, votes: [], seedKey: 'old-key' });
  store.proposals.push({ id: 'pteacher', type: 'new', targetId: null, proposer: '김교사', task: sampleTask({ name: '선생님 의견' }), status: 'hold', reason: '', createdAt: 2, votes: [] });
  fs.writeFileSync(file, JSON.stringify(store));
  const again = await start(t, { dataDir });
  const tok = { 'X-Admin-Token': (await again.call('POST', '/api/admin/setup', { password: 'secret-pw-123' })).json.token };
  assert.deepEqual((await again.call('GET', '/api/admin/tasks', undefined, tok)).json.offers.map((o) => o.task.name), ['옛 기본 업무']);
  assert.deepEqual((await again.call('GET', '/api/admin/proposals', undefined, tok)).json.proposals.map((p) => p.task.name), ['선생님 의견']);
});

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
  const tok = { 'X-Admin-Token': (await call('POST', '/api/admin/setup', { password: 'secret-pw-123' })).json.token };
  assert.equal((await call('DELETE', `/api/admin/records/${task.id}/2025`, undefined, tok)).status, 200);
  assert.equal((await call('GET', '/api/records')).json.records.length, 0);
  const h = (await call('GET', '/api/admin/tasks', undefined, tok)).json.history;
  assert.equal(h[0].action, 'deleteRecord');
});

test('admin password can be set only from the server PC itself', async (t) => {
  const lan = Object.values(os.networkInterfaces()).flat().find((a) => a && a.family === 'IPv4' && !a.internal);
  if (!lan) return t.skip('no LAN address in this machine');
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-'));
  const app = createApp({ dataDir, config: {} });
  await new Promise((r) => app.server.listen(0, '0.0.0.0', r));
  t.after(() => new Promise((r) => app.server.close(r)));
  const port = app.server.address().port;
  const post = (host) => fetch(`http://${host}:${port}/api/admin/setup`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'secret-pw-123' }) });
  const far = await post(lan.address);
  assert.equal(far.status, 403);
  assert.match((await far.json()).error, /서버 PC/);
  assert.equal((await post('127.0.0.1')).status, 200);
});

test('school settings in the data folder win over the shipped config; version is reported', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-'));
  fs.writeFileSync(path.join(dataDir, 'config.json'), '\uFEFF{ "minVotes": 3, "port": 9123 }');
  const app = createApp({ dataDir });
  assert.equal(app.config.port, 9123);
  assert.equal(app.config.host, '0.0.0.0');
  assert.equal(app.config.minVotes, undefined, 'old voting settings are ignored');
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => app.server.close(r)));
  const c = await (await fetch(`http://127.0.0.1:${app.server.address().port}/api/config`)).json();
  assert.equal(typeof c.version, 'string');
  assert.equal((await fetch(`http://127.0.0.1:${app.server.address().port}/version.json`)).status, 404);
});

test('school events: added one or many at a time, the same one only once, edited, deleted; kept after a restart', async (t) => {
  const { call, dataDir } = await start(t);
  assert.deepEqual((await call('GET', '/api/events')).json.events, []);
  const add = (events) => call('POST', '/api/events', { events, by: '김교사' });
  let r = await add([{ name: '겨울방학식', start: '2026-12-31' }, { name: '2차고사', start: '2026-12-08', end: '2026-12-11' }]);
  assert.equal(r.status, 201);
  assert.deepEqual(r.json.events.map((e) => [e.name, e.start, e.end]), [['겨울방학식', '2026-12-31', '2026-12-31'], ['2차고사', '2026-12-08', '2026-12-11']]);
  assert.equal((await add([{ name: '2차고사', start: '2026-12-08', end: '2026-12-11' }])).json.added, 0);
  for (const bad of [[], [{ name: '', start: '2026-12-01' }], [{ name: '가', start: '' }], [{ name: '가', start: '2026-02-30' }], [{ name: '가', start: '2026-12-02', end: '2026-12-01' }]]) {
    assert.equal((await add(bad)).status, 400);
  }
  const [a, b] = r.json.events;
  r = await call('PUT', `/api/events/${a.id}`, { event: { name: '방학식', start: '2026-12-30', end: '2026-12-30' } });
  assert.equal(r.json.events[0].name, '방학식');
  assert.equal((await call('DELETE', `/api/events/${b.id}?by=${encodeURIComponent('김교사')}`)).json.events.length, 1);
  assert.equal((await call('DELETE', `/api/events/${b.id}`)).status, 404);
  assert.equal((await call('PATCH', '/api/events')).status, 405);
  const again = await start(t, { dataDir });
  assert.deepEqual((await again.call('GET', '/api/events')).json.events.map((e) => e.name), ['방학식']);
});
