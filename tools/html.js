'use strict';
// 서버 없이 두 번 눌러 여는 시험용 HTML 한 개를 만든다: node tools/html.js  → out/boilrang.html
// 화면과 서버 코드를 고치지 않고 그대로 담으므로, 원본을 고친 뒤 다시 돌리면 HTML 도 같이 바뀐다.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execSync } = require('node:child_process');
const { createApp } = require('../server/server.js');
const addSamples = require('./samples.js');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n').trimEnd();
const FONT = 'https://raw.githubusercontent.com/justkevin2570-hash/boilrang/main/fonts/PretendardVariable.woff2';

async function sampleStore() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-html-'));
  const app = createApp({ dataDir, config: {} });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const mine = await addSamples(`http://127.0.0.1:${app.server.address().port}`);
  app.server.close();
  app.server.closeAllConnections();
  const store = fs.readFileSync(path.join(dataDir, 'store.json'), 'utf8');
  fs.rmSync(dataDir, { recursive: true, force: true });
  return { mine, store: JSON.stringify(JSON.parse(store)) };
}

async function build() {
  const { mine, store } = await sampleStore();
  let commit = '';
  try { commit = ` (${execSync('git rev-parse --short HEAD', { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()})`; } catch { /* no git */ }
  const info = { built: new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date()) + commit, mine };
  const icon = `data:image/svg+xml,${encodeURIComponent(read('favicon.svg'))}`;
  const page = (f) => /<div class="page">[\s\S]*<\/main>\n<\/div>/.exec(read(f))[0].replaceAll('src="favicon.svg"', `src="${icon}"`).replaceAll('href="/"', 'href="#/home"');
  const data = (s) => s.replaceAll('<', '\\u003c');
  const code = (f) => {
    const s = read(f);
    if (/<\/script|<!--/i.test(s)) throw new Error(`${f}: cannot be put inside a <script>`);
    return s;
  };
  const part = (n, f, what) => `\n<!-- ========== ${n}. ${f} : ${what} ========== -->\n`;
  const css = read('style.css').replaceAll('url("fonts/PretendardVariable.woff2")', `url("${FONT}")`);
  return `<!DOCTYPE html>
<html lang="ko">
<!--
  보일랑 시험용 HTML. 두 번 눌러 열면 서버 없이 바로 돌아갑니다.
  만들어진 파일입니다. 원본(github.com/justkevin2570-hash/boilrang)을 고치고 node tools/html.js 로 다시 만듭니다.

  차례 (아래에서 '========== 번호' 로 찾기)
    1. style.css          색 · 글자 · 배치
    2. index.html         선생님 화면의 틀(메뉴)
    3. admin.html         관리 화면의 틀
    4. seed.json          기본 업무 목록
    5. 예시 기록
    6. common.js          두 화면이 함께 쓰는 부분
    7. browser-server.js  서버를 브라우저 안에서 돌리는 부분(시험용 HTML 에만 있음)
    8. server.js          저장 · 검사 규칙
    9. app.js             선생님 화면의 동작
   10. admin.js           관리 화면의 동작
-->
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>보일랑</title>
<link rel="icon" href="${icon}" type="image/svg+xml">
${part(1, 'style.css', '색 · 글자 · 배치')}<style>
${css}
#br-bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 8px; padding: 14px 16px 22px; font-size: 12.5px; color: #6b665b; }
</style>
</head>
<body>
${part(2, 'index.html', '선생님 화면의 틀(메뉴)')}${page('index.html')}
${part(3, 'admin.html', '관리 화면의 틀')}<template id="admin-page">
${page('admin.html')}
</template>
${part(4, 'seed.json', '기본 업무 목록')}<script type="application/json" id="br-seed">
${data(read('server/seed.json'))}
</script>
${part(5, '예시 기록', '처음 열 때 한 번 들어가는 자료')}<script type="application/json" id="br-store">${data(store)}</script>
<script type="application/json" id="br-info">${data(JSON.stringify(info))}</script>
${part(6, 'common.js', '두 화면이 함께 쓰는 부분')}<script>
${code('common.js')}
</script>
${part(7, 'browser-server.js', '서버를 브라우저 안에서 돌리는 부분')}<script>
${code('tools/browser-server.js')}
</script>
${part(8, 'server.js', '저장 · 검사 규칙')}<script>
BR.server(function (require, module, exports, __dirname, process, Buffer) {
${code('server/server.js')}
});
</script>
${part(9, 'app.js', '선생님 화면의 동작')}<script>
BR.page('teacher', function () {
${code('app.js')}
});
</script>
${part(10, 'admin.js', '관리 화면의 동작')}<script>
BR.page('admin', function () {
${code('admin.js')}
});
</script>
</body>
</html>
`;
}

module.exports = { build };

if (require.main === module) {
  const out = path.resolve(process.argv[2] || path.join(root, 'out', 'boilrang.html'));
  build().then((html) => {
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, html);
    console.log(`만들었습니다: ${out} (${Math.round(Buffer.byteLength(html) / 1024)}KB)`);
  }).catch((e) => { console.error(e); process.exit(1); });
}
