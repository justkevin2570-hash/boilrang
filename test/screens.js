'use strict';
// README 스크린샷을 다시 찍는다: node test/screens.js  → docs/screens/*.png
// 예시 자료(2025 · 2026학년도 기록 몇 개)를 넣은 서버를 잠깐 켜고, 2026-12-22 인 것처럼 찍는다. (Playwright 필요)
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const { createApp } = require('../server/server.js');
const addSamples = require('../tools/samples.js');

const TODAY = '2026-12-22';
const OUT = path.join(__dirname, '..', 'docs', 'screens');

(async () => {
  const app = createApp({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'wt-shots-')), config: {} });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const mine = await addSamples(base);
  const { tasks } = await (await fetch(`${base}/api/tasks`)).json();
  const id = (name) => tasks.find((t) => t.name === name).id;
  const browser = await chromium.launch();
  const shot = async (name, hash, { width = 1280, height = 860, before } = {}) => {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
    await page.goto(`${base}/?today=${TODAY}#/home`);
    await page.evaluate((ids) => { localStorage.setItem('wt.mine.v1', JSON.stringify(ids)); }, mine);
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
  await shot('3-calendar.png', '#/month', { height: 900 });
  await shot('6-year.png', '#/year/2026');
  await shot('4-add-task.png', '#/all', { before: async (page) => {
    await page.locator('.page-hd').getByRole('button', { name: '업무 추가', exact: true }).click();
    await page.getByLabel('업무 이름', { exact: true }).fill('2학기 기말 고사 준비');
    await page.getByRole('button', { name: '단계만 가져오기', exact: true }).waitFor();
  } });
  await shot('5-phone.png', '#/month', { width: 390, height: 844 });
  await browser.close();
  app.server.close();
  app.server.closeAllConnections();
  console.log(`찍었습니다: ${fs.readdirSync(OUT).join(', ')}`);
})().catch((e) => { console.error(e); process.exit(1); });
