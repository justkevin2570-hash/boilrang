'use strict';
/*
 * 시험용 HTML 에서만 쓰는 부분: 학교 서버(server.js)를 고치지 않고 브라우저 안에서 돌린다.
 * Node 의 fs · path · crypto · http 가운데 server.js 가 쓰는 것만 흉내 낸다. 파일은 이 브라우저(IndexedDB)에 둔다.
 * 비밀번호 저장은 흉내만 내므로 실제 운영에는 쓰지 않는다.
 */
window.BR = (function () {
  const DATA = '/data';
  const json = (id) => document.getElementById(id).textContent;
  const info = JSON.parse(json('br-info'));
  const isAdmin = () => location.hash.startsWith('#/admin');
  const admin = isAdmin();

  /* ---------- Buffer ---------- */
  class Buf extends Uint8Array {
    static from(v, enc) {
      if (typeof v !== 'string') return new Buf(v);
      if (enc === 'hex') return new Buf((v.match(/../g) || []).map((x) => parseInt(x, 16)));
      return new Buf(new TextEncoder().encode(v));
    }
    static concat(list) {
      const out = new Buf(list.reduce((n, x) => n + x.length, 0));
      let at = 0;
      for (const x of list) { out.set(x, at); at += x.length; }
      return out;
    }
    toString(enc) {
      return enc === 'hex' ? Array.from(this, (x) => x.toString(16).padStart(2, '0')).join('') : new TextDecoder().decode(this);
    }
  }

  /* ---------- files: kept in memory, written to IndexedDB after each request ---------- */
  const files = new Map();
  const dirty = new Set();
  const put = (p, v) => { files.set(p, v); dirty.add(p); };
  const del = (p) => { files.delete(p); dirty.add(p); };
  const bytes = (v) => (typeof v === 'string' ? Buf.from(v) : v);
  const under = (p) => [...files.keys()].filter((k) => k === p || k.startsWith(`${p}/`));

  let db = null; // stays null when the browser does not allow storage (private window)
  const REV = 'br.html.rev';
  const DB_NAME = 'boilrang-html';
  let rev = null;
  const tx = (mode, fn) => new Promise((resolve, reject) => {
    const t = db.transaction('files', mode);
    const out = fn(t.objectStore('files'));
    t.oncomplete = () => resolve(out);
    t.onerror = t.onabort = () => reject(t.error);
  });
  function openDb() {
    return new Promise((resolve) => {
      try {
        const r = indexedDB.open(DB_NAME, 1);
        r.onupgradeneeded = () => r.result.createObjectStore('files');
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => resolve(null);
      } catch { resolve(null); }
    });
  }
  const getRev = () => { try { return localStorage.getItem(REV); } catch { return null; } };
  async function loadFiles() {
    if (!db) return;
    rev = getRev();
    const [keys, vals] = await tx('readonly', (s) => [s.getAllKeys(), s.getAll()]);
    files.clear();
    keys.result.forEach((k, i) => files.set(k, typeof vals.result[i] === 'string' ? vals.result[i] : Buf.from(vals.result[i])));
  }
  async function flush() {
    if (!dirty.size) return;
    const list = [...dirty];
    dirty.clear();
    if (!db) return;
    await tx('readwrite', (s) => { for (const p of list) { if (files.has(p)) s.put(files.get(p), p); else s.delete(p); } });
    rev = String(Date.now() + Math.random());
    try { localStorage.setItem(REV, rev); } catch { /* memory only */ }
  }

  const emitter = () => {
    const on = {};
    return { on(n, f) { (on[n] ||= []).push(f); return this; }, emit(n, v) { for (const f of on[n] || []) f(v); } };
  };
  const fs = {
    existsSync: (p) => under(p).length > 0,
    readFileSync(p) { if (!files.has(p)) throw new Error(`no file ${p}`); return bytes(files.get(p)).toString(); },
    writeFileSync: (p, v) => put(p, v),
    renameSync(a, b) { put(b, files.get(a)); del(a); },
    mkdirSync() {},
    rmSync(p) { under(p).forEach(del); },
    rm(p, o, cb) { under(p).forEach(del); cb(); },
    statSync(p) { if (!files.has(p)) throw new Error(`no file ${p}`); return { size: bytes(files.get(p)).length, isFile: () => true }; },
    createReadStream: (p) => ({ pipe: (res) => res.end(files.get(p)) }),
    createWriteStream(p) {
      const w = emitter();
      let gone = false;
      w.destroy = () => { gone = true; };
      w.end = (v) => { if (!gone) { put(p, v); w.emit('finish'); } };
      return w;
    },
  };
  const path = {
    join: (...a) => a.join('/').replace(/\/+/g, '/'),
    resolve: (a, b) => (b === '..' ? '/app' : a),
    extname: (p) => (/[^/](\.[^./]*)$/.exec(p) || ['', ''])[1],
  };

  /* ---------- crypto ---------- */
  function sha256(input) {
    const K = []; const H = [];
    for (let n = 2; K.length < 64; n++) {
      let prime = true;
      for (let d = 2; d * d <= n; d++) if (n % d === 0) { prime = false; break; }
      if (!prime) continue;
      const frac = (x) => ((x - Math.floor(x)) * 2 ** 32) | 0;
      if (H.length < 8) H.push(frac(Math.sqrt(n)));
      K.push(frac(Math.cbrt(n)));
    }
    const len = input.length;
    const m = new Uint8Array(((len + 72) >> 6) << 6);
    m.set(input); m[len] = 0x80;
    const dv = new DataView(m.buffer);
    dv.setUint32(m.length - 8, Math.floor(len / 2 ** 29)); dv.setUint32(m.length - 4, len * 8);
    const rot = (x, n) => (x >>> n) | (x << (32 - n));
    const w = new Int32Array(64);
    for (let at = 0; at < m.length; at += 64) {
      for (let i = 0; i < 64; i++) {
        if (i < 16) { w[i] = dv.getInt32(at + i * 4); continue; }
        const a = w[i - 15]; const b = w[i - 2];
        w[i] = w[i - 16] + (rot(a, 7) ^ rot(a, 18) ^ (a >>> 3)) + w[i - 7] + (rot(b, 17) ^ rot(b, 19) ^ (b >>> 10));
      }
      let [a, b, c, d, e, f, g, h] = H;
      for (let i = 0; i < 64; i++) {
        const t1 = (h + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
        const t2 = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      [a, b, c, d, e, f, g, h].forEach((x, i) => { H[i] = (H[i] + x) | 0; });
    }
    const out = new Buf(32);
    H.forEach((x, i) => new DataView(out.buffer).setInt32(i * 4, x));
    return out;
  }
  const cryptoShim = {
    randomBytes: (n) => crypto.getRandomValues(new Buf(n)),
    createHash() { let v; return { update(s) { v = Buf.from(s); return this; }, digest: (enc) => sha256(v).toString(enc) }; },
    pbkdf2Sync: (pw, salt) => sha256(Buf.concat([Buf.from(pw), salt])),
    timingSafeEqual: (a, b) => a.toString('hex') === b.toString('hex'),
  };

  /* ---------- run server.js ---------- */
  let serverCode;
  let handler;
  let adminToken = '';
  const modules = { fs, path, crypto: cryptoShim, os: { networkInterfaces: () => ({}) }, http: { createServer: (f) => { handler = f; return {}; } } };
  function boot() {
    adminToken = '';
    files.set('/app/server/seed.json', json('br-seed'));
    if (!files.has(`${DATA}/store.json`)) {
      put(`${DATA}/store.json`, json('br-store'));
      try { localStorage.setItem('wt.mine.v1', JSON.stringify(info.mine)); } catch { /* memory only */ }
    }
    const mod = { exports: {} };
    const req = (n) => modules[n.replace('node:', '')];
    req.main = null;
    serverCode(req, mod, mod.exports, '/app/server', { env: {}, pid: 1 }, Buf);
    mod.exports.createApp({ dataDir: DATA });
  }

  function dispatch(url, { method = 'GET', headers = {}, data = new Buf(0) } = {}) {
    return new Promise((resolve) => {
      const req = emitter();
      const listen = req.on;
      const run = (out) => queueMicrotask(() => { req.emit('data', data); if (out) out.end(data); req.emit('end'); });
      Object.assign(req, {
        url, method, headers: { ...headers, 'content-length': String(data.length) }, socket: { remoteAddress: '127.0.0.1' }, resume() {},
        on(n, f) { listen.call(req, n, f); if (n === 'end') run(); return req; },
        pipe: (out) => run(out),
      });
      const res = {
        headersSent: false,
        writeHead(status, h) { res.status = status; res.headers = h; res.headersSent = true; },
        end(v) { resolve(new Response(v, { status: res.status, headers: res.headers })); },
      };
      handler(req, res);
    });
  }

  let ready;
  let queue = Promise.resolve();
  /** One request at a time. Another tab may have saved meanwhile: read its data first. */
  function request(url, opts) {
    const job = queue.then(async () => {
      await ready;
      if (db && getRev() !== rev) { await loadFiles(); boot(); }
      if (admin && !adminToken) {
        // The admin page opens without a password here.
        fs.rmSync(`${DATA}/admin.json`);
        const r = await dispatch('/api/admin/setup', { method: 'POST', data: Buf.from('{"password":"boilrang-html"}') });
        adminToken = (await r.json()).token;
      }
      if (opts.headers['x-admin-token'] === 'html') opts.headers['x-admin-token'] = adminToken;
      const res = await dispatch(url, opts);
      await flush();
      return res;
    });
    queue = job.catch(() => {});
    return job;
  }

  const realFetch = window.fetch.bind(window);
  window.fetch = async (url, o = {}) => {
    if (typeof url !== 'string' || !url.startsWith('/api/')) return realFetch(url, o);
    const headers = {};
    for (const [k, v] of Object.entries(o.headers || {})) headers[k.toLowerCase()] = v;
    const data = o.body === undefined ? undefined : typeof o.body === 'string' ? Buf.from(o.body) : Buf.from(await o.body.arrayBuffer());
    return request(url, { method: o.method, headers, data });
  };

  /* ---------- page ---------- */
  function save(name, blob) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }
  document.addEventListener('click', async (e) => {
    const a = e.target.closest && e.target.closest('a[href^="/api/files/"]');
    if (!a) return;
    e.preventDefault();
    const res = await fetch(a.getAttribute('href'));
    if (res.ok) save(a.title || a.textContent, await res.blob());
    else WT.banner((await res.json()).error, 'error');
  });
  window.addEventListener('hashchange', () => { if (isAdmin() !== admin) location.reload(); });

  const LOCAL = ['wt.mine.v1', 'wt.name'];
  async function exportAll() {
    await queue;
    const out = { app: 'boilrang-html', savedAt: new Date().toISOString(), local: {}, files: {} };
    for (const k of LOCAL) out.local[k] = localStorage.getItem(k);
    for (const [p, v] of files) {
      if (!p.startsWith(`${DATA}/`) || p.endsWith('/admin.json')) continue;
      out.files[p] = typeof v === 'string' ? { text: v } : { hex: v.toString('hex') };
    }
    save(`보일랑 자료 ${WT.ymd(new Date())}.json`, new Blob([JSON.stringify(out)], { type: 'application/json' }));
  }
  const wipe = () => under(DATA).forEach(del);
  async function importAll(file) {
    let d;
    try {
      d = JSON.parse(await file.text());
      if (d.app !== 'boilrang-html' || !Array.isArray(JSON.parse(d.files[`${DATA}/store.json`].text).tasks)) throw new Error();
    } catch { WT.banner('보일랑 시험용 HTML에서 저장한 자료 파일이 아닙니다.', 'error'); return; }
    if (!(await WT.askConfirm('지금 자료를 지우고 이 파일의 자료로 바꿀까요?', { ok: '바꾸기', danger: true }))) return;
    await queue;
    wipe();
    for (const [p, v] of Object.entries(d.files)) if (p.startsWith(`${DATA}/`)) put(p, v.hex === undefined ? v.text : Buf.from(v.hex, 'hex'));
    await flush();
    for (const k of LOCAL) if (typeof d.local[k] === 'string') localStorage.setItem(k, d.local[k]); else localStorage.removeItem(k);
    location.reload();
  }
  async function reset() {
    if (!(await WT.askConfirm('적은 내용을 모두 지우고 처음 예시 자료로 되돌릴까요?', { ok: '되돌리기', danger: true }))) return;
    await queue;
    wipe();
    await flush();
    for (const k of LOCAL) localStorage.removeItem(k);
    location.reload();
  }
  function bar() {
    const { h } = WT;
    const pick = h('input', { type: 'file', accept: '.json', hidden: true, 'aria-label': '자료 파일', onchange: () => { if (pick.files[0]) importAll(pick.files[0]); pick.value = ''; } });
    const btn = (text, onclick) => h('button', { type: 'button', class: 'btn btn-small', onclick }, text);
    document.body.append(h('footer', { class: 'noprint', id: 'br-bar' },
      h('span', {}, `시험용 HTML · ${info.built} · ${db ? '자료는 이 브라우저에만 저장됩니다' : '이 창에서는 자료가 저장되지 않습니다'}`),
      h('a', { class: 'btn btn-small', href: admin ? '#/home' : '#/admin' }, admin ? '선생님 화면' : '관리 화면'),
      db && btn('자료 파일로 저장', exportAll), db && btn('자료 불러오기', () => pick.click()), db && btn('처음으로', reset), pick));
  }

  return {
    server(code) {
      serverCode = code;
      ready = (async () => { db = await openDb(); await loadFiles(); boot(); await flush(); bar(); })();
      ready.catch((e) => { console.error(e); WT.banner(`시험용 HTML을 열지 못했습니다: ${e.message}`, 'error'); });
    },
    page(kind, code) {
      if ((kind === 'admin') !== admin) return;
      if (admin) {
        sessionStorage.setItem('wt.admin.token', 'html');
        document.querySelector('.page').replaceWith(document.getElementById('admin-page').content.cloneNode(true));
        document.title = '보일랑 · 관리';
      }
      code();
      // Leaving the admin page goes back to the teachers' page: there is no password to enter again.
      if (admin) document.getElementById('logout').addEventListener('click', () => { location.hash = '#/home'; });
    },
  };
})();
