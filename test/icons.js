// Makes the app's bitmap icons from favicon.svg (small, plain bars) and icon.svg (bars + lens).
// Run after changing either SVG: node test/icons.js
// Writes apple-touch-icon.png (180), icon-192.png, icon-512.png and favicon.ico (16 · 32 · 48 · 256).
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.join(__dirname, '..');
const PAPER = '#fdfbf4';

// Phones and browsers cut their own rounded corners, so the bitmaps are full squares:
// no rounded clip, no border line, paper to the edges.
function square(svg) {
  return svg
    .replace(/<defs><clipPath id="c">.*?<\/clipPath><\/defs><g clip-path="url\(#c\)">/, '<g>')
    .replace(/<rect width="100" height="100" rx="22" fill="[^"]+"\/>/, `<rect width="100" height="100" fill="${PAPER}"/>`)
    .replace(/<rect x="1" y="1" width="98" height="98" rx="21"[^>]*\/>/, '');
}

async function render(page, svg, size) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
  return page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
}

// ICO that holds PNG images (Windows Vista and later read these).
function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, png }, i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(size >= 256 ? 0 : size, e);
    head.writeUInt8(size >= 256 ? 0 : size, e + 1);
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(png.length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += png.length;
  });
  return Buffer.concat([head, ...images.map((x) => x.png)]);
}

(async () => {
  const small = fs.readFileSync(path.join(root, 'favicon.svg'), 'utf8');
  const big = fs.readFileSync(path.join(root, 'icon.svg'), 'utf8');
  const browser = await chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  const out = (name, buf) => { fs.writeFileSync(path.join(root, name), buf); console.log(name, buf.length); };
  out('apple-touch-icon.png', await render(page, square(big), 180));
  out('icon-192.png', await render(page, square(big), 192));
  out('icon-512.png', await render(page, square(big), 512));
  const images = [];
  for (const size of [16, 32]) images.push({ size, png: await render(page, small, size) });
  for (const size of [48, 256]) images.push({ size, png: await render(page, big, size) });
  out('favicon.ico', ico(images));
  await browser.close();
})();
