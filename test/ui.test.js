'use strict';
// Browser test of the teacher page: node --test test/ui.test.js
// Needs Playwright with Chromium (npm i --no-save playwright && npx playwright install chromium).
// The app itself still uses no npm packages; only this test does.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../server/server.js');

let chromium = null;
try { ({ chromium } = require('playwright')); } catch { /* checked below */ }
if (!chromium && process.env.CI) throw new Error('화면 시험에는 Playwright 가 필요합니다.');

const TODAY = '2026-12-19';

async function start(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-ui-'));
  const app = createApp({ dataDir, now: () => Date.UTC(2026, 11, 19, 3, 0, 0), config: { minVotes: 10, minDays: 7, approvalRatio: 0.8 } });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  t.after(() => new Promise((r) => { app.server.close(r); app.server.closeAllConnections(); }));
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return res.json();
  };
  const tasks = (await call('GET', '/api/tasks')).tasks;
  const idOf = (name) => tasks.find((x) => x.name === name).id;
  const put = (name, year, rec) => call('PUT', `/api/records/${idOf(name)}/${year}`, rec);
  const record = async (name, year) => (await call('GET', '/api/records')).records.find((r) => r.taskId === idOf(name) && r.year === year);
  return { base, url: (hash) => `${base}/?today=${TODAY}${hash}`, idOf, put, record };
}

const st = (name, start, end, memo = '') => ({ name, start, end, memo, done: !!end });

/** Last year's record of 2학기 기말고사 and this year's, half done. */
async function seedExam(s) {
  await s.put('2학기 기말고사', 2025, { owner: '김교사', handoff: '인쇄실 예약은 2주 전에.', done: true, steps: [
    st('출제 계획 안내', '2025-11-24', '2025-11-25'), st('문항 출제·검토', '2025-11-26', '2025-12-05', '교차 검토 2회'),
    st('인쇄·보안 관리', '2025-12-08', '2025-12-10'), st('시험 시행', '2025-12-15', '2025-12-18'), st('채점·성적 처리', '2025-12-18', '2025-12-23')] });
  await s.put('2학기 기말고사', 2026, { owner: '', handoff: '', done: false, steps: [
    st('출제 계획 안내', '2026-11-23', '2026-11-24'), st('문항 출제·검토', '2026-11-25', '2026-12-04'),
    st('인쇄·보안 관리', '2026-12-07', ''), st('시험 시행', '', ''), st('채점·성적 처리', '', '')] });
  await s.put('학년말 성적 처리', 2025, { owner: '김교사', handoff: '', done: true, steps: [
    st('성적 입력 확인', '2025-12-22', '2025-12-24'), st('성적 산출·검증', '2025-12-26', '2026-01-02'), st('담임 확인', '2026-01-05', '2026-01-07'), st('최종 마감', '2026-01-08', '2026-01-08')] });
}

async function browserPage(t, opts = {}) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, ...opts });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  return { page, errors };
}

const ui = chromium ? test : test.skip;

ui('처음 온 선생님: 맡은 업무를 고르면 내 업무에 나뉘어 보인다', async (t) => {
  const s = await start(t);
  await seedExam(s);
  const { page, errors } = await browserPage(t);
  await page.goto(s.url('#/home'));
  await page.getByRole('link', { name: '맡은 업무 고르기', exact: true }).click();
  await page.getByRole('heading', { name: '맡은 업무 고르기', exact: true }).waitFor();
  for (const n of ['2학기 기말고사', '학년말 성적 처리', '학교 축제']) await page.getByRole('button', { name: `${n} 내 업무에 넣기`, exact: true }).click();
  await page.getByRole('link', { name: '내 업무 보기', exact: true }).click();
  const group = (title) => page.locator('.group', { has: page.getByRole('heading', { name: new RegExp(`^${title}`) }) });
  await group('지금 할 일').getByText('2학기 기말고사').waitFor();
  assert.match(await group('지금 할 일').innerText(), /다음 단계\s*인쇄·보안 관리/);
  assert.match(await group('곧 다가올 일').innerText(), /학년말 성적 처리[\s\S]*3일 뒤/);
  assert.match(await group('나중에 할 일').innerText(), /학교 축제/);
  assert.deepEqual(errors, []);
});

ui('업무 페이지: 단계를 끝내고 메모를 적고 마무리하면 서버에 남는다', async (t) => {
  const s = await start(t);
  await seedExam(s);
  const { page, errors } = await browserPage(t);
  await page.goto(s.url(`#/task/${s.idOf('2학기 기말고사')}`));
  await page.getByRole('button', { name: '‘인쇄·보안 관리’ 끝냄', exact: true }).click();
  await page.getByRole('button', { name: '‘시험 시행’ 끝냄', exact: true }).waitFor();
  assert.equal(await page.locator('#saved').innerText(), '저장됨');

  await page.locator('.srow', { hasText: '시험 시행' }).getByRole('button', { name: '+ 메모', exact: true }).click();
  await page.getByLabel('시험 시행 메모').fill('감독 배정표 3일 전 공지');
  await page.locator('.ed').getByRole('button', { name: '닫기', exact: true }).click();
  await page.locator('.smemo', { hasText: '감독 배정표' }).waitFor();

  await page.getByRole('button', { name: '시험 시행 끝냄', exact: true }).click();
  await page.getByRole('button', { name: '‘채점·성적 처리’ 끝냄', exact: true }).click();
  await page.getByLabel('다음 담당자에게 남길 말').fill('인쇄실은 미리 예약하세요.');
  await page.getByLabel('내 이름').fill('이교사');
  await page.getByRole('button', { name: '마무리 저장', exact: true }).click();
  await page.getByText('올해 마무리함').waitFor();

  const r = await s.record('2학기 기말고사', 2026);
  assert.equal(r.done, true);
  assert.equal(r.owner, '이교사');
  assert.equal(r.handoff, '인쇄실은 미리 예약하세요.');
  assert.deepEqual(r.steps.map((x) => [x.done, x.end]), [[true, '2026-11-24'], [true, '2026-12-04'], [true, TODAY], [true, TODAY], [true, TODAY]]);
  assert.equal(r.steps[3].memo, '감독 배정표 3일 전 공지');

  // Undo a step, then the record is no longer finished.
  await page.getByRole('button', { name: '채점·성적 처리 끝냄 취소', exact: true }).click();
  await page.getByRole('button', { name: '‘채점·성적 처리’ 끝냄', exact: true }).waitFor();
  assert.equal((await s.record('2학기 기말고사', 2026)).done, false);
  assert.deepEqual(errors, []);
});

ui('날짜 고치기와 지난해 기록 고치기', async (t) => {
  const s = await start(t);
  await seedExam(s);
  const { page, errors } = await browserPage(t);
  const id = s.idOf('2학기 기말고사');
  await page.goto(s.url(`#/task/${id}`));
  await page.locator('.srow', { hasText: '문항 출제·검토' }).locator('.sdate').click();
  const from = page.locator('.ed input[type=date]').first();
  await from.fill('2026-11-26');
  await from.dispatchEvent('change');
  await page.locator('.srow', { hasText: '문항 출제·검토' }).locator('.sdate', { hasText: '11.26 – 12.4' }).waitFor();
  assert.equal((await s.record('2학기 기말고사', 2026)).steps[1].start, '2026-11-26');

  await page.getByRole('link', { name: '이 해 기록 고치기', exact: true }).click();
  await page.getByText('2025 기록 고치는 중').waitFor();
  assert.ok(page.url().endsWith(`#/task/${id}/0/2025`));
  assert.deepEqual(errors, []);
});

ui('기록이 없던 업무를 시작하면 업무 목록의 단계로 기록이 생긴다', async (t) => {
  const s = await start(t);
  const { page, errors } = await browserPage(t);
  await page.goto(s.url(`#/task/${s.idOf('학교 축제')}`));
  await page.getByRole('button', { name: '올해 기록 시작', exact: true }).click();
  await page.getByRole('button', { name: '‘축제 계획 수립’ 끝냄', exact: true }).waitFor();
  const r = await s.record('학교 축제', 2026);
  assert.equal(r.steps.length, 5);
  assert.equal(r.steps[0].start, TODAY);
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('wt.mine.v1'))), [s.idOf('학교 축제')]);
  assert.deepEqual(errors, []);
});

ui('변경 기록: 실수로 지운 메모와 파일을 되살린다', async (t) => {
  const s = await start(t);
  await seedExam(s);
  const { page, errors } = await browserPage(t);
  await page.goto(s.url('#/home'));
  await page.evaluate(() => localStorage.setItem('wt.name', JSON.stringify('김교사')));
  await page.goto(s.url(`#/task/${s.idOf('2학기 기말고사')}`));
  // A memo, a file, then both removed by mistake.
  await page.locator('.srow', { hasText: '인쇄·보안 관리' }).getByRole('button', { name: '+ 메모', exact: true }).click();
  await page.getByLabel('인쇄·보안 관리 메모').fill('인쇄실 12.9 예약');
  await page.locator('.ed').getByRole('button', { name: '닫기', exact: true }).click();
  await page.locator('.smemo', { hasText: '인쇄실 12.9 예약' }).waitFor();
  await page.locator('input[type=file]').setInputFiles({ name: '시행계획.hwp', mimeType: 'application/octet-stream', buffer: Buffer.from('plan') });
  await page.getByRole('link', { name: '시행계획.hwp', exact: true }).waitFor();
  await page.getByRole('button', { name: '시행계획.hwp 지우기', exact: true }).click();
  await page.getByRole('button', { name: '지우기', exact: true }).click();
  await page.getByRole('link', { name: '시행계획.hwp', exact: true }).waitFor({ state: 'detached' });
  await page.locator('.srow', { hasText: '인쇄·보안 관리' }).getByRole('button', { name: '메모 고치기', exact: true }).click();
  await page.getByLabel('인쇄·보안 관리 메모').fill('');
  await page.locator('.ed').getByRole('button', { name: '닫기', exact: true }).click();
  await page.locator('.smemo', { hasText: '인쇄실 12.9 예약' }).waitFor({ state: 'detached' });

  await page.getByRole('button', { name: '변경 기록', exact: true }).click();
  const dlg = page.getByRole('dialog', { name: '변경 기록' });
  const rows = dlg.locator('.hist li');
  assert.match(await rows.nth(0).innerText(), /‘인쇄·보안 관리’ 메모 지움[\s\S]*김교사[\s\S]*지금/);
  assert.match(await rows.nth(1).innerText(), /파일 지움: 시행계획\.hwp/);
  assert.match(await rows.nth(2).innerText(), /파일 올림: 시행계획\.hwp/);
  assert.match(await rows.nth(3).innerText(), /‘인쇄·보안 관리’ 메모 고침/);
  await rows.nth(3).getByRole('button', { name: '이 상태로 되돌리기', exact: true }).click();
  await page.getByRole('button', { name: '되돌리기', exact: true }).click();
  await page.locator('.smemo', { hasText: '인쇄실 12.9 예약' }).waitFor();
  assert.equal((await s.record('2학기 기말고사', 2026)).steps[2].memo, '인쇄실 12.9 예약');

  await page.getByRole('button', { name: '변경 기록', exact: true }).click();
  assert.match(await dlg.locator('.hist li').nth(0).innerText(), /상태로 되돌림/);
  await dlg.getByRole('button', { name: '되살리기', exact: true }).click();
  await page.getByRole('link', { name: '시행계획.hwp', exact: true }).waitFor();
  assert.deepEqual((await s.record('2학기 기말고사', 2026)).files.map((f) => f.name), ['시행계획.hwp']);
  assert.deepEqual(errors, []);
});

ui('타임라인: 내 업무의 작년 · 올해 막대와 오늘 선이 그려진다', async (t) => {
  const s = await start(t);
  await seedExam(s);
  const { page, errors } = await browserPage(t);
  await page.goto(s.url('#/home'));
  await page.evaluate((ids) => localStorage.setItem('wt.mine.v1', JSON.stringify(ids)), [s.idOf('2학기 기말고사'), s.idOf('학년말 성적 처리'), s.idOf('학교 축제')]);
  await page.getByRole('link', { name: '타임라인', exact: true }).click();
  await page.getByRole('heading', { name: '2026학년도 타임라인', exact: true }).waitFor();
  const row = (name) => page.locator('a.tl-row', { hasText: name });
  assert.equal(await row('2학기 기말고사').locator('.tl-bar.past').count(), 1);
  assert.equal(await row('2학기 기말고사').locator('.tl-bar.cur.going').count(), 1);
  assert.equal(await row('학년말 성적 처리').locator('.tl-bar.past').count(), 1);
  assert.equal(await row('학교 축제').locator('.tl-bar.plan').count(), 1);
  assert.match(await row('2학기 기말고사').getAttribute('aria-label'), /2025학년도 11\.24 – 12\.23, 2026학년도 11\.23 – 12\.19 · 진행 중/);
  // In time order: 축제(10월) before 기말고사(11월) before 성적 처리(12월).
  assert.deepEqual(await page.locator('a.tl-row .tl-name').allInnerTexts(), ['학교 축제', '2학기 기말고사', '학년말 성적 처리']);
  assert.equal(await page.locator('a.tl-row').first().locator('.tl-today').count(), 1);
  await page.getByRole('link', { name: '모든 업무', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('a.tl-row').length === 25);
  await page.getByRole('link', { name: '2025학년도', exact: true }).click();
  await page.getByRole('heading', { name: '2025학년도 타임라인', exact: true }).waitFor();
  assert.equal(await page.locator('.tl-today').count(), 0);
  await row('2학기 기말고사').click();
  await page.getByRole('heading', { name: '2학기 기말고사', exact: true }).waitFor();
  assert.deepEqual(errors, []);
});

ui('예전 주소는 새 화면으로 이어진다', async (t) => {
  const s = await start(t);
  const { page } = await browserPage(t);
  const id = s.idOf('2학기 기말고사');
  for (const [from, to] of [['#/pick', '#/all'], [`#/note/${id}/2025`, `#/task/${id}/2025`], [`#/doing/${id}/2026`, `#/task/${id}`], [`#/doing/${id}/2025`, `#/task/${id}/0/2025`]]) {
    await page.goto(s.url(from));
    await page.waitForFunction((h) => location.hash === h, to);
  }
});

ui('휴대폰 폭에서도 옆으로 넘치지 않는다', async (t) => {
  const s = await start(t);
  await seedExam(s);
  const { page, errors } = await browserPage(t, { viewport: { width: 390, height: 844 } });
  await page.goto(s.url('#/all'));
  await page.evaluate((ids) => localStorage.setItem('wt.mine.v1', JSON.stringify(ids)), [s.idOf('2학기 기말고사'), s.idOf('학년말 성적 처리')]);
  for (const hash of ['#/home', '#/year', '#/all', `#/task/${s.idOf('2학기 기말고사')}`, '#/ideas']) {
    await page.goto(s.url(hash));
    await page.locator('#view > *').first().waitFor();
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(over <= 1, `${hash}: ${over}px 넘침`);
  }
  assert.deepEqual(errors, []);
});

ui('관리 화면이 열린다', async (t) => {
  const s = await start(t);
  const { page, errors } = await browserPage(t);
  await page.goto(`${s.base}/admin.html`);
  await page.locator('#view > *').first().waitFor();
  assert.deepEqual(errors, []);
});
