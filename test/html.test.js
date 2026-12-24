'use strict';
// 시험용 HTML(tools/html.js)을 서버 없이 파일로 열어 확인한다. (Playwright 필요)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const { build } = require('../tools/html.js');

test('single HTML file: works from disk, keeps records and files, admin page, export and import', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-htmlfile-'));
  const file = path.join(dir, 'boilrang.html');
  fs.writeFileSync(file, await build());
  const base = `${pathToFileURL(file)}?today=2026-12-20`;
  // Korean download names need a UTF-8 locale on Linux.
  const browser = await chromium.launch({ env: { ...process.env, LC_ALL: 'C.UTF-8' } });
  t.after(() => browser.close());
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('https://**', (r) => r.abort()); // no internet

  await page.goto(base);
  await page.getByRole('heading', { name: '내 업무', exact: true }).waitFor();
  await page.getByRole('link', { name: /예산 집행 점검/ }).first().click();
  await page.getByRole('button', { name: /집행 마감 안내.*끝냄/ }).first().click();
  await page.getByText('3 / 4').first().waitFor();

  await page.locator('input[type=file]:not([accept=".json"])').first().setInputFiles({ name: '정산 서식.txt', mimeType: 'text/plain', buffer: Buffer.from('정산 자료') });
  const link = page.getByRole('link', { name: '정산 서식.txt' });
  await link.waitFor();

  await page.reload();
  await page.getByText('3 / 4').first().waitFor();
  const [got] = await Promise.all([page.waitForEvent('download'), link.click()]);
  assert.equal(got.suggestedFilename(), '정산 서식.txt');
  assert.equal(fs.readFileSync(await got.path(), 'utf8'), '정산 자료');

  // A second tab sees the first one's change without a reload of the first.
  const two = await ctx.newPage();
  await two.goto(`${base}#/all`);
  await two.locator('.page-hd').getByRole('button', { name: '업무 추가', exact: true }).click();
  await two.getByLabel('업무 이름', { exact: true }).fill('새 시험 업무');
  await two.getByRole('dialog').getByRole('button', { name: '추가', exact: true }).click();
  await two.getByRole('heading', { name: '새 시험 업무' }).waitFor();
  const names = await page.evaluate(async () => (await (await fetch('/api/tasks')).json()).tasks.map((x) => x.name));
  assert.ok(names.includes('새 시험 업무'));
  await two.close();

  const [saved] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '자료 파일로 저장' }).click()]);
  const backup = path.join(dir, 'backup.json');
  await saved.saveAs(backup);

  await page.getByRole('link', { name: '관리 화면' }).click();
  await page.getByRole('button', { name: '비밀번호 바꾸기' }).waitFor();
  await page.getByText('새 시험 업무').first().waitFor();
  await page.getByRole('link', { name: '선생님 화면' }).click();
  await page.getByRole('heading', { name: '내 업무', exact: true }).waitFor();

  await page.getByRole('button', { name: '처음으로' }).click();
  await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: '되돌리기' }).click()]);
  await page.getByText('2 / 4').first().waitFor();

  await page.locator('input[accept=".json"]').setInputFiles(backup);
  await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: '바꾸기', exact: true }).click()]);
  await page.getByText('3 / 4').first().waitFor();
  assert.deepEqual(errors, []);
});
