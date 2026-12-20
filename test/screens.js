'use strict';
// README 스크린샷을 다시 찍는다: node test/screens.js  → docs/screens/*.png
// 예시 자료(2025 · 2026학년도 기록 몇 개)를 넣은 서버를 잠깐 켜고, 2026-12-20 인 것처럼 찍는다. (Playwright 필요)
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const { createApp } = require('../server/server.js');

const TODAY = '2026-12-20';
const OUT = path.join(__dirname, '..', 'docs', 'screens');

const step = (name, start, end, memo = '') => ({ name, start, end, memo, done: !!end });

(async () => {
  const app = createApp({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'wt-shots-')), config: {} });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${await res.text()}`);
    return res.json();
  };
  const tasks = (await call('GET', '/api/tasks')).tasks;
  const id = (name) => tasks.find((t) => t.name === name).id;
  const put = (name, year, rec) => call('PUT', `/api/records/${id(name)}/${year}`, { rev: 0, owner: '', handoff: '', done: false, ...rec });

  await put('2학기 기말고사', 2025, { owner: '김하늘', done: true, handoff: '인쇄실 예약은 2주 전에 해 두세요. 보안 봉투는 행정실에 있습니다.', steps: [
    step('출제 계획 안내', '2025-11-24', '2025-11-26'), step('문항 출제·검토', '2025-11-27', '2025-12-09', '교차 검토 2회'),
    step('인쇄·보안 관리', '2025-12-10', '2025-12-16'), step('시험 시행', '2025-12-17', '2025-12-23'), step('채점·성적 처리', '2025-12-24', '2025-12-30')] });
  await put('2학기 기말고사', 2026, { owner: '이바다', steps: [
    step('출제 계획 안내', '2026-11-23', '2026-11-27'), step('문항 출제·검토', '2026-11-28', '2026-12-10'),
    step('인쇄·보안 관리', '2026-12-11', '2026-12-18'), step('시험 시행', '2026-12-19', ''), step('채점·성적 처리', '', '')] });
  await put('학년말 성적 처리', 2025, { owner: '김하늘', done: true, steps: [
    step('성적 입력 확인', '2025-12-22', '2025-12-26'), step('성적 산출·검증', '2025-12-27', '2026-01-02'), step('담임 확인', '2026-01-05', '2026-01-07'), step('최종 마감', '2026-01-08', '2026-01-08')] });
  await put('1학기 중간고사', 2026, { owner: '이바다', done: true, steps: [
    step('출제 계획 안내', '2026-03-30', '2026-04-03'), step('문항 출제·검토', '2026-04-06', '2026-04-17'), step('인쇄·보안 관리', '2026-04-18', '2026-04-22'),
    step('시험 시행', '2026-04-23', '2026-04-28'), step('채점·성적 처리', '2026-04-29', '2026-05-06')] });
  await put('1학기 기말고사', 2026, { owner: '이바다', done: true, steps: [
    step('출제 계획 안내', '2026-06-08', '2026-06-12'), step('문항 출제·검토', '2026-06-13', '2026-06-26'), step('인쇄·보안 관리', '2026-06-27', '2026-07-02'),
    step('시험 시행', '2026-07-03', '2026-07-08'), step('채점·성적 처리', '2026-07-09', '2026-07-15')] });
  await put('예산 집행 점검', 2026, { owner: '박들', steps: [
    step('부서별 집행 현황 확인', '2026-11-16', '2026-11-27'), step('미집행 예산 조정', '2026-11-30', '2026-12-11'), step('집행 마감 안내', '2026-12-14', ''), step('정산 자료 정리', '', '')] });
  await put('졸업식 준비', 2025, { owner: '최솔', done: true, steps: [
    step('졸업식 계획 수립', '2026-01-19', '2026-01-23'), step('시상 대상자 확정', '2026-01-26', '2026-02-02'), step('식순·장소 준비', '2026-02-03', '2026-02-09'), step('졸업식 진행', '2026-02-10', '2026-02-10')] });

  const mine = ['1학기 중간고사', '1학기 기말고사', '2학기 기말고사', '학년말 성적 처리', '생활기록부 마감', '예산 집행 점검', '졸업식 준비', '학교 축제'].map(id);
  const browser = await chromium.launch();
  const shot = async (name, hash, { width = 1280, height = 860, before } = {}) => {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
    await page.goto(`${base}/?today=${TODAY}#/home`);
    await page.evaluate((ids) => { localStorage.setItem('wt.mine.v1', JSON.stringify(ids)); localStorage.setItem('wt.tl.range', '"year"'); }, mine);
    await page.goto(`${base}/?today=${TODAY}${hash}`);
    await page.reload();
    await page.locator('#view > *').first().waitFor();
    if (before) await before(page);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(OUT, name) });
    await page.close();
  };
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  await shot('1-home.png', '#/home');
  await shot('2-task.png', `#/task/${id('2학기 기말고사')}`, { height: 980 });
  await shot('3-timeline.png', '#/year');
  await shot('4-add-task.png', '#/all', { before: async (page) => {
    await page.locator('.page-hd').getByRole('button', { name: '업무 추가', exact: true }).click();
    await page.getByLabel('업무 이름', { exact: true }).fill('2학기 기말 고사 준비');
    await page.getByRole('button', { name: '단계만 가져오기', exact: true }).waitFor();
  } });
  await shot('5-phone.png', '#/year', { width: 390, height: 844 });
  await browser.close();
  app.server.close();
  app.server.closeAllConnections();
  console.log(`찍었습니다: ${fs.readdirSync(OUT).join(', ')}`);
})().catch((e) => { console.error(e); process.exit(1); });
