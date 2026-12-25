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
  const app = createApp({ dataDir, now: () => Date.UTC(2026, 11, 19, 3, 0, 0), config: {} });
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
  const task = async (name) => (await call('GET', '/api/tasks')).tasks.find((x) => x.name === name);
  return { base, call, url: (hash) => `${base}/?today=${TODAY}${hash}`, idOf, put, record, task, dataDir };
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
  assert.match(await group('곧 다가올 일').innerText(), /학년말 성적 처리[\s\S]*2일 뒤/);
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

ui('타임라인: 분류별로 끝낸 단계 · 남은 단계 · 작년 선 · 오늘 선이 그려진다', async (t) => {
  const s = await start(t);
  await seedExam(s);
  const { page, errors } = await browserPage(t);
  await page.goto(s.url('#/home'));
  await page.evaluate((ids) => localStorage.setItem('wt.mine.v1', JSON.stringify(ids)), [s.idOf('2학기 기말고사'), s.idOf('학년말 성적 처리'), s.idOf('학교 축제')]);
  await page.getByRole('link', { name: '타임라인', exact: true }).click();
  await page.getByRole('heading', { name: '12월', exact: true }).waitFor(); // the month calendar comes first
  await page.getByRole('button', { name: '1년', exact: true }).click();
  await page.getByRole('heading', { name: '2026학년도', exact: true }).waitFor();
  const row = (name) => page.locator('a.tl-task', { hasText: name });
  const exam = row('2학기 기말고사');
  assert.equal(await exam.locator('.tl-past').count(), 1);
  assert.equal(await exam.locator('.tl-seg.done').count(), 2);
  assert.equal(await exam.locator('.tl-seg.going').count(), 1);
  assert.equal(await exam.locator('.tl-seg.left').count(), 2);
  assert.equal(await exam.getAttribute('aria-label'), '2학기 기말고사: 2 / 5 단계');
  assert.equal(await row('학년말 성적 처리').locator('.tl-seg.hatch').count(), 1);
  assert.equal(await row('학년말 성적 처리').getAttribute('aria-label'), '학년말 성적 처리: 2일 뒤 시작 예상');
  assert.match(await row('학교 축제').getAttribute('aria-label'), /보통 /);
  assert.equal(await page.locator('.tl-today').count(), 1);
  assert.equal(await page.locator('.tl-pill').innerText(), '오늘 12.19');
  // Groups fold to one line.
  const grp = page.locator('.tl-grp-btn', { hasText: '교무·학사' });
  await grp.click();
  assert.equal(await grp.getAttribute('aria-expanded'), 'false');
  assert.equal(await exam.count(), 0);
  assert.equal(await page.locator('.tl-mini').count(), 2);
  await grp.click();
  await exam.waitFor();
  // Two months around today: steps carry their names.
  await page.getByRole('button', { name: '두 달', exact: true }).click();
  await exam.locator('.tl-seg', { hasText: '문항 출제·검토' }).waitFor();
  await page.getByRole('button', { name: '1년', exact: true }).click();
  await page.locator('.tl:not(.split)').waitFor();
  await page.getByRole('link', { name: '모든 업무', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('a.tl-task').length === 25);
  await page.getByRole('link', { name: '2025학년도', exact: true }).click();
  await page.getByRole('heading', { name: '2025학년도', exact: true }).waitFor();
  assert.equal(await page.locator('.tl-today').count(), 0);
  await row('2학기 기말고사').click();
  await page.getByRole('heading', { name: '2학기 기말고사', exact: true }).waitFor();
  assert.deepEqual(errors, []);
});

ui('달력: 내 업무의 단계가 날짜 칸에 놓이고, 끝냄을 누르면 저장된다', async (t) => {
  const s = await start(t);
  await seedExam(s);
  const { page, errors } = await browserPage(t);
  await page.goto(s.url('#/month'));
  await page.getByRole('link', { name: '맡은 업무 고르기', exact: true }).waitFor();
  await page.evaluate((ids) => localStorage.setItem('wt.mine.v1', JSON.stringify(ids)), [s.idOf('2학기 기말고사'), s.idOf('학년말 성적 처리'), s.idOf('학교 축제')]);
  await page.reload();
  const bar = (name) => page.locator('.cal-bar', { hasText: name });
  await bar('인쇄·보안 관리').first().waitFor();
  assert.equal(await page.locator('.cal-day.today .cal-num').innerText(), '19');
  assert.equal(await page.locator('.cal-ho', { hasText: '성탄절' }).count(), 1);
  assert.match(await bar('문항 출제·검토').first().getAttribute('class'), /done/);
  // Last year's Monday 12.22 becomes this year's Monday 12.21.
  assert.equal(await bar('성적 입력 확인').getAttribute('aria-label'), '학년말 성적 처리 성적 입력 확인, 12.21 – 12.23, 작년 기록으로 짐작');
  await page.getByText('이 달에 없는 내 업무 1개').waitFor();
  // The step under way is in the side card.
  const card = page.getByRole('region', { name: '고른 단계', exact: true });
  await card.getByRole('heading', { name: '인쇄·보안 관리', exact: true }).waitFor();
  await card.getByRole('button', { name: '끝냄', exact: true }).click();
  await card.getByRole('button', { name: '끝냄 취소', exact: true }).waitFor();
  let r = await s.record('2학기 기말고사', 2026);
  assert.deepEqual([r.steps[2].done, r.steps[2].end, r.steps[3].start], [true, TODAY, TODAY]);
  await card.getByRole('button', { name: '끝냄 취소', exact: true }).click();
  await card.getByRole('button', { name: '끝냄', exact: true }).waitFor();
  r = await s.record('2학기 기말고사', 2026);
  assert.equal(r.steps[2].done, false);
  // A task leaves the calendar and comes back.
  const pick = page.getByRole('button', { name: '학년말 성적 처리', exact: true });
  await pick.click();
  assert.equal(await bar('성적 입력 확인').count(), 0);
  await pick.click();
  await bar('성적 입력 확인').click();
  await card.getByRole('button', { name: '올해 기록 시작', exact: true }).click();
  await card.getByRole('button', { name: '끝냄', exact: true }).waitFor();
  assert.equal((await s.record('학년말 성적 처리', 2026)).steps[0].start, TODAY);
  await page.getByRole('link', { name: '다음 달', exact: true }).click();
  await page.getByRole('heading', { name: '1월', exact: true }).waitFor();
  await page.getByRole('link', { name: '이번 달로', exact: true }).click();
  await page.getByRole('heading', { name: '12월', exact: true }).waitFor();
  assert.deepEqual(errors, []);
});

ui('학교 일정: 하나씩 넣고 고치고 지우며, 시트에서 복사한 한 달을 한꺼번에 넣는다', async (t) => {
  const s = await start(t);
  const { page, errors } = await browserPage(t);
  await page.goto(s.url('#/month'));
  const open = () => page.getByRole('button', { name: '학교 일정 넣기', exact: true }).click();
  await open();
  let dlg = page.getByRole('dialog', { name: '학교 일정 넣기', exact: true });
  await dlg.getByLabel('일정 이름', { exact: true }).fill('겨울방학식');
  await dlg.getByRole('button', { name: '넣기', exact: true }).click();
  const bar = (name) => page.locator('.cal-bar.school', { hasText: name });
  await bar('겨울방학식').click();
  dlg = page.getByRole('dialog', { name: '학교 일정 고치기', exact: true });
  await dlg.getByLabel('시작', { exact: true }).fill('2026-12-31');
  await dlg.getByLabel('끝', { exact: true }).fill('2026-12-31');
  await dlg.getByRole('button', { name: '저장', exact: true }).click();
  await page.waitForFunction(() => /12\.31/.test(document.querySelector('.cal-bar.school').getAttribute('aria-label')));
  // A month as the sheet gives it: side columns, a quoted cell with a line break, the same words on neighbouring days.
  const sheet = [
    '12월\t\t월\t화\t수\t목\t금\t토\t일', '\t\t30\t1\t2\t3\t4\t5\t6', '공지\t\t\t\t학부모 상담\t\t', '\t\t7\t8\t9\t10\t11\t12\t13',
    '\t\t\t2차고사\t2차고사\t2차고사\t', '\t\t21\t22\t23\t24\t25\t26\t27', '\t\t\t\t"학교\n축제"\t"학교\n축제"\t성탄절'].join('\n');
  await open();
  await page.getByRole('button', { name: /한꺼번에 넣기/ }).click();
  dlg = page.getByRole('dialog', { name: '일정표 붙여 넣기', exact: true });
  await dlg.getByLabel('붙여 넣는 칸', { exact: true }).fill(sheet);
  assert.deepEqual((await dlg.locator('.cal-paste li').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim()), ['12.2 학부모 상담', '12.8 – 12.10 2차고사', '12.23 – 12.24 학교 축제']);
  await dlg.getByRole('checkbox').first().uncheck();
  await dlg.getByRole('button', { name: '2개 넣기', exact: true }).click();
  await bar('2차고사').waitFor();
  assert.deepEqual((await s.call('GET', '/api/events')).events.map((e) => [e.name, e.start, e.end]), [['겨울방학식', '2026-12-31', '2026-12-31'], ['2차고사', '2026-12-08', '2026-12-10'], ['학교 축제', '2026-12-23', '2026-12-24']]);
  await bar('2차고사').click();
  await page.getByRole('dialog', { name: '학교 일정 고치기', exact: true }).getByRole('button', { name: '지우기', exact: true }).click();
  await page.getByRole('dialog').last().getByRole('button', { name: '지우기', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.cal-bar.school').length === 2);
  assert.deepEqual(errors, []);
});

ui('예전 주소는 새 화면으로 이어진다', async (t) => {
  const s = await start(t);
  const { page } = await browserPage(t);
  const id = s.idOf('2학기 기말고사');
  for (const [from, to] of [['#/pick', '#/all'], ['#/ideas', '#/all'], [`#/note/${id}/2025`, `#/task/${id}/2025`], [`#/doing/${id}/2026`, `#/task/${id}`], [`#/doing/${id}/2025`, `#/task/${id}/0/2025`]]) {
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
  await page.goto(s.url('#/all'));
  await page.locator('.page-hd').getByRole('button', { name: '업무 추가', exact: true }).click();
  await page.getByRole('button', { name: '단계 · 시기 · 설명 더 적기', exact: true }).click();
  const dlgOver = await page.evaluate(() => { const d = document.querySelector('dialog'); return d.scrollWidth - d.clientWidth; });
  assert.ok(dlgOver <= 1, `업무 추가 창: ${dlgOver}px 넘침`);
  await page.keyboard.press('Escape');
  for (const hash of ['#/home', '#/month', '#/year/2026', '#/all', `#/task/${s.idOf('2학기 기말고사')}`]) {
    await page.goto(s.url(hash));
    await page.locator('#view > *').first().waitFor();
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(over <= 1, `${hash}: ${over}px 넘침`);
    if (hash === '#/month') {
      assert.equal(await page.locator('.cal-board').isVisible(), false);
      await page.locator('.cal-li', { hasText: '시험 시행' }).waitFor();
    }
    if (hash === '#/year/2026') {
      // The phone shows month cards: what is under way sits under this month.
      await page.locator('.tl-month', { hasText: '지금' }).locator('.tl-card', { hasText: '2학기 기말고사' }).waitFor();
      assert.equal(await page.locator('.tl-box').isVisible(), false);
    }
  }
  assert.deepEqual(errors, []);
});

ui('업무 추가: 비슷한 업무를 알려 주고, 그 업무의 단계를 가져와 고쳐 쓴다', async (t) => {
  const s = await start(t);
  const { page, errors } = await browserPage(t);
  await page.goto(s.url('#/home'));
  await page.evaluate(() => localStorage.setItem('wt.name', JSON.stringify('박교사')));
  await page.goto(s.url('#/all'));
  await page.locator('.page-hd').getByRole('button', { name: '업무 추가', exact: true }).click();
  const dlg = page.getByRole('dialog', { name: '업무 추가', exact: true });
  await dlg.getByLabel('업무 이름', { exact: true }).fill('3학년 2학기 기말고사');
  await dlg.locator('.tdlg-sim', { hasText: '2학기 기말고사' }).waitFor();
  await dlg.getByRole('button', { name: '단계만 가져오기', exact: true }).click();
  await dlg.getByText('2학기 기말고사에서 단계 5개를 가져왔어요.').waitFor();
  await dlg.getByLabel('5번째 단계 이름', { exact: true }).fill('성적 확인');
  await dlg.getByRole('button', { name: '출제 계획 안내 단계 빼기', exact: true }).click();
  await dlg.getByRole('button', { name: '단계 추가', exact: true }).click();
  await dlg.getByLabel('5번째 단계 이름', { exact: true }).fill('결과 보고');
  await dlg.getByRole('button', { name: '추가', exact: true }).click();
  await page.getByRole('heading', { name: '3학년 2학기 기말고사', exact: true }).waitFor();
  const added = await s.task('3학년 2학기 기말고사');
  assert.equal(added.category, '교무·학사');
  assert.deepEqual(added.steps.map((x) => x.name), ['문항 출제·검토', '인쇄·보안 관리', '시험 시행', '성적 확인', '결과 보고']);
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('wt.mine.v1'))), [added.id]);
  const hist = (await s.call('GET', `/api/tasks/${added.id}/history`)).versions;
  assert.deepEqual(hist.map((v) => [v.action, v.by]), [['create', '박교사']]);

  // A quick one: a name, a category, Enter.
  await page.goto(s.url('#/all'));
  await page.locator('.page-hd').getByRole('button', { name: '업무 추가', exact: true }).click();
  await dlg.getByLabel('업무 이름', { exact: true }).fill('교내 독서 행사');
  await dlg.getByRole('button', { name: '기타', exact: true }).click();
  await dlg.getByLabel('업무 이름', { exact: true }).press('Enter');
  await page.getByRole('heading', { name: '교내 독서 행사', exact: true }).waitFor();
  await page.getByRole('button', { name: '올해 기록 시작', exact: true }).click();
  await page.getByRole('button', { name: '‘교내 독서 행사’ 끝냄', exact: true }).waitFor();
  assert.equal((await s.task('교내 독서 행사')).category, '기타');

  // The same name again is refused, with the reason in the dialog.
  await page.goto(s.url('#/all'));
  await page.locator('.page-hd').getByRole('button', { name: '업무 추가', exact: true }).click();
  await dlg.getByLabel('업무 이름', { exact: true }).fill('학교축제');
  await dlg.getByRole('button', { name: '추가', exact: true }).click();
  await dlg.getByText(/같은 이름의 업무 '학교 축제'/).waitFor();
  assert.deepEqual(errors.filter((e) => !/status of 400/.test(e)), [], 'only the refused request');
});

ui('업무 고치기: 누구나 고치고, 변경 기록에서 예전 내용으로 되돌린다', async (t) => {
  const s = await start(t);
  const { page, errors } = await browserPage(t);
  const id = s.idOf('학교 축제');
  await page.goto(s.url(`#/task/${id}`));
  await page.getByRole('button', { name: '업무 고치기', exact: true }).click();
  const dlg = page.getByRole('dialog', { name: '업무 고치기', exact: true });
  await dlg.getByRole('button', { name: '행정·예산', exact: true }).click();
  await dlg.getByLabel('설명', { exact: true }).fill('예산 정산까지 포함');
  await dlg.getByLabel('고친 사람 이름', { exact: true }).fill('최교사');
  await dlg.getByRole('button', { name: '저장', exact: true }).click();
  await page.getByText('행정·예산 · 보통').waitFor();
  await page.getByText('예산 정산까지 포함').waitFor();
  const t1 = await s.task('학교 축제');
  assert.deepEqual([t1.category, t1.rev], ['행정·예산', 2]);

  await page.getByRole('button', { name: '업무 고치기', exact: true }).click();
  await dlg.getByRole('button', { name: '이 업무의 변경 기록', exact: true }).click();
  const hd = page.getByRole('dialog', { name: '업무 변경 기록', exact: true });
  const rows = hd.locator('.hist li');
  assert.match(await rows.nth(0).innerText(), /분류, 설명 고침[\s\S]*최교사[\s\S]*지금/);
  assert.match(await rows.nth(1).innerText(), /이력을 남기기 전의 내용/);
  await rows.nth(1).getByRole('button', { name: '이 내용으로 되돌리기', exact: true }).click();
  await page.getByRole('button', { name: '되돌리기', exact: true }).click();
  await page.getByText('기타 · 보통').waitFor();
  assert.equal((await s.task('학교 축제')).category, '기타');
  assert.deepEqual(errors, []);
});

ui('관리 화면: 업무를 지우고 되살린다', async (t) => {
  const s = await start(t);
  const { page, errors } = await browserPage(t);
  await page.goto(`${s.base}/admin.html`);
  await page.getByPlaceholder('비밀번호', { exact: true }).fill('secret-pw-123');
  await page.getByPlaceholder('비밀번호 한 번 더', { exact: true }).fill('secret-pw-123');
  await page.getByRole('button', { name: '정하기', exact: true }).click();
  await page.getByRole('heading', { name: /^업무 목록/ }).waitFor();
  const row = page.locator('.all-row', { hasText: '학교 축제' });
  await row.getByRole('button', { name: '지우기', exact: true }).click();
  await page.getByRole('dialog', { name: '확인' }).getByRole('button', { name: '지우기', exact: true }).click();
  const gone = page.locator('.adm-sec', { has: page.getByRole('heading', { name: '지운 업무' }) });
  await gone.getByText('학교 축제').waitFor();
  assert.equal(await s.task('학교 축제'), undefined);
  await gone.getByRole('button', { name: '되살리기', exact: true }).click();
  await page.locator('.all-row', { hasText: '학교 축제' }).waitFor();
  assert.ok(await s.task('학교 축제'));
  assert.deepEqual(errors, []);
});

ui('관리 화면: 예전의 짧은 비밀번호는 안내가 뜨고, 바꾸면 사라진다', async (t) => {
  const s = await start(t);
  // admin.json as the older app wrote it (6 characters were enough).
  const crypto = require('node:crypto');
  const salt = crypto.randomBytes(16);
  fs.writeFileSync(path.join(s.dataDir, 'admin.json'), JSON.stringify({ algorithm: 'pbkdf2-sha256', iterations: 1000, salt: salt.toString('hex'), hash: crypto.pbkdf2Sync('abcdef', salt, 1000, 32, 'sha256').toString('hex') }));
  const { page, errors } = await browserPage(t);
  await page.goto(`${s.base}/admin.html`);
  await page.getByPlaceholder('비밀번호', { exact: true }).fill('abcdef');
  await page.getByRole('button', { name: '들어가기', exact: true }).click();
  await page.locator('.adm-weak').waitFor();
  await page.getByRole('button', { name: '비밀번호 바꾸기', exact: true }).click();
  const dlg = page.getByRole('dialog', { name: '비밀번호 바꾸기' });
  await dlg.getByLabel('지금 비밀번호', { exact: true }).fill('abcdef');
  await dlg.getByLabel('새 비밀번호', { exact: true }).fill('a-longer-one');
  await dlg.getByLabel('새 비밀번호 한 번 더', { exact: true }).fill('a-longer-one');
  await dlg.getByRole('button', { name: '바꾸기', exact: true }).click();
  await page.getByText('관리 비밀번호를 바꿨습니다.').waitFor();
  assert.equal(await page.locator('.adm-weak').count(), 0);
  assert.equal(JSON.parse(fs.readFileSync(path.join(s.dataDir, 'admin.json'), 'utf8')).strong, true);
  assert.deepEqual(errors, []);
});
