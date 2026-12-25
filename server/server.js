'use strict';
/*
 * Boilrang server.
 * Node.js built-in modules only (no npm install). Data is kept in JSON files.
 *
 *   node server/server.js
 *
 * Console messages are English on purpose: Windows consoles may garble Korean.
 * Korean text lives in the JSON data files and the web pages.
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');

const APP_ROOT = path.resolve(__dirname, '..');

const CATEGORIES = ['교무·학사', '생활지도', '안전·보건', '진로진학', '교육과정', '행정·예산', '기타'];
const DEFAULT_CONFIG = { port: 8080, host: '0.0.0.0' };
const SEED_BY = '기본 목록';
const MAX_TASK_VERSIONS = 50;
const MAX_EVENTS = 5000;
const MAX_BODY = 256 * 1024;
const MAX_UPLOAD = 20 * 1024 * 1024;
const PBKDF2_ITERATIONS = 200000;
const MIN_PASSWORD = 10;
const TOKEN_TTL_MS = 8 * 60 * 60 * 1000;
const LOGIN_MAX_FAILS = 5;
const LOGIN_LOCK_MS = 60 * 1000;

const ROOT_EXT = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
// Files teachers may attach to a record. Served only as downloads (never shown inline).
const FILE_EXT = {
  '.pdf': 'application/pdf', '.hwp': 'application/x-hwp', '.hwpx': 'application/haansofthwpx',
  '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.txt': 'text/plain; charset=utf-8', '.csv': 'text/csv; charset=utf-8', '.zip': 'application/zip',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const bad = (msg) => new HttpError(400, msg);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/* ---------- files ---------- */

function readJson(file) {
  // Strip a UTF-8 BOM in case someone saved the file with Notepad.
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

/** Write to a temp file first, then replace: a crash never leaves a half-written file. UTF-8 without BOM. */
function writeJsonAtomic(file, data) {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: 'utf8' });
  fs.renameSync(tmp, file);
}

function normalizeConfig(raw) {
  const c = { ...DEFAULT_CONFIG };
  const r = raw && typeof raw === 'object' ? raw : {};
  if (Number.isInteger(r.port) && r.port >= 0 && r.port <= 65535) c.port = r.port;
  if (typeof r.host === 'string' && r.host.trim()) c.host = r.host.trim();
  return c;
}

/* ---------- validation ---------- */

function str(v, label, min, max, { trim = true } = {}) {
  if (v === undefined || v === null) v = '';
  if (typeof v !== 'string') throw bad(`${label}은(는) 글자로 적어 주세요.`);
  const s = trim ? v.trim() : v;
  if (s.length < min || s.length > max) {
    throw bad(min > 0 ? `${label}은(는) ${min}~${max}자로 적어 주세요.` : `${label}은(는) ${max}자 이하로 적어 주세요.`);
  }
  return s;
}

function int(v, label, min, max) {
  const n = typeof v === 'string' && /^\s*\d+\s*$/.test(v) ? Number(v) : v;
  if (!Number.isInteger(n) || n < min || n > max) throw bad(`${label}은(는) ${min}~${max} 사이 숫자로 적어 주세요.`);
  return n;
}

/** Checks a task sent by a browser and returns a clean copy with only the known fields. */
function validateTask(t) {
  if (!t || typeof t !== 'object' || Array.isArray(t)) throw bad('업무 내용이 비어 있습니다.');
  const task = {
    name: str(t.name, '업무 이름', 1, 100),
    category: str(t.category, '분류', 1, 30),
    startMonth: int(t.startMonth, '시작 월', 1, 12),
    endMonth: int(t.endMonth, '종료 월', 1, 12),
    notes: str(t.notes, '설명', 0, 1000),
    steps: [],
  };
  const steps = t.steps ?? [];
  if (!Array.isArray(steps)) throw bad('절차 형식이 올바르지 않습니다.');
  if (steps.length > 50) throw bad('절차는 50개 이하로 적어 주세요.');
  const seen = new Set();
  for (const s of steps) {
    if (!s || typeof s !== 'object') throw bad('절차 형식이 올바르지 않습니다.');
    const name = str(s.name, '절차 단계 이름', 1, 100);
    if (seen.has(name)) throw bad(`절차 단계 이름 '${name}'이(가) 두 번 들어 있습니다. 단계 이름은 서로 달라야 합니다.`);
    seen.add(name);
    task.steps.push({ name, days: int(s.days ?? 0, `'${name}' 소요일`, 0, 365) });
  }
  return task;
}

function taskFields(t) {
  return {
    name: t.name, category: t.category, startMonth: t.startMonth, endMonth: t.endMonth, notes: t.notes || '',
    steps: (t.steps || []).map((s) => ({ name: s.name, days: s.days })),
  };
}
const sameTask = (a, b) => JSON.stringify(taskFields(a)) === JSON.stringify(taskFields(b));
const taskHash = (t) => crypto.createHash('sha256').update(JSON.stringify(taskFields(t))).digest('hex');
// 16 random bytes: long enough that nobody can guess one (ids made before were shorter and still work).
const newId = (prefix) => `${prefix}${crypto.randomBytes(16).toString('hex')}`;

function dateStr(v, label) {
  if (v === undefined || v === null || v === '') return '';
  if (typeof v !== 'string' || !DATE_RE.test(v)) throw bad(`${label} 날짜 형식이 올바르지 않습니다.`);
  const d = new Date(`${v}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) throw bad(`${label} 날짜가 올바르지 않습니다.`);
  return v;
}

/** Checks one school event (a line on the month calendar that everybody sees). */
function validateEvent(e) {
  if (!e || typeof e !== 'object' || Array.isArray(e)) throw bad('학교 일정이 비어 있습니다.');
  const name = str(e.name, '일정 이름', 1, 100);
  const start = dateStr(e.start, `'${name}'`);
  if (!start) throw bad(`'${name}'의 날짜를 적어 주세요.`);
  const end = dateStr(e.end, `'${name}' 끝`) || start;
  if (end < start) throw bad(`'${name}'의 끝 날짜가 시작 날짜보다 앞입니다.`);
  return { name, start, end };
}

/** Checks one year's record of a task (sent by a browser) and returns the editable fields. */
function validateRecord(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) throw bad('기록 내용이 비어 있습니다.');
  const steps = r.steps ?? [];
  if (!Array.isArray(steps)) throw bad('단계 형식이 올바르지 않습니다.');
  if (steps.length > 50) throw bad('단계는 50개 이하로 적어 주세요.');
  const out = { owner: str(r.owner, '이름', 0, 30), handoff: str(r.handoff, '남긴 말', 0, 2000), done: r.done === true, steps: [] };
  for (const s of steps) {
    if (!s || typeof s !== 'object') throw bad('단계 형식이 올바르지 않습니다.');
    const name = str(s.name, '단계 이름', 1, 100);
    const step = { name, start: dateStr(s.start, `'${name}' 시작`), end: dateStr(s.end, `'${name}' 끝`), memo: str(s.memo, `'${name}' 메모`, 0, 500), done: s.done === true };
    if (step.start && step.end && step.end < step.start) throw bad(`'${name}'의 끝 날짜가 시작 날짜보다 앞입니다.`);
    out.steps.push(step);
  }
  return out;
}

/** A file name safe to show and to put in a download header. */
function cleanFileName(v) {
  const name = str(v, '파일 이름', 1, 150).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_');
  const ext = path.extname(name).toLowerCase();
  if (!FILE_EXT[ext]) throw bad(`올릴 수 없는 파일 종류입니다(${ext || '확장자 없음'}). 한글·워드·엑셀·PDF·사진·ZIP 파일을 올려 주세요.`);
  return name;
}

/* ---------- app ---------- */

function createApp(opts = {}) {
  const rootDir = opts.rootDir || APP_ROOT;
  const dataDir = path.resolve(opts.dataDir || process.env.DATA_DIR || path.join(rootDir, 'data'));
  const configFile = opts.configFile || path.join(rootDir, 'server', 'config.json');
  const seedFile = opts.seedFile || path.join(rootDir, 'server', 'seed.json');
  const now = opts.now || Date.now;
  // School settings live in the data folder (data/config.json) so an app update never resets them.
  const schoolConfigFile = path.join(dataDir, 'config.json');
  const config = normalizeConfig(opts.config || {
    ...(fs.existsSync(configFile) ? readJson(configFile) : {}),
    ...(fs.existsSync(schoolConfigFile) ? readJson(schoolConfigFile) : {}),
    ...(process.env.PORT && /^\d+$/.test(process.env.PORT) ? { port: Number(process.env.PORT) } : {}),
  });
  const versionFile = path.join(rootDir, 'version.json');
  const version = fs.existsSync(versionFile) ? String(readJson(versionFile).version || 'dev') : 'dev';
  const storeFile = path.join(dataDir, 'store.json');
  const adminFile = path.join(dataDir, 'admin.json');
  const uploadDir = path.join(dataDir, 'uploads');
  const tokens = new Map(); // token -> expiresAt (memory only: a restart logs the admin out)
  const loginFails = new Map(); // ip -> { count, until }

  fs.mkdirSync(uploadDir, { recursive: true });
  const seed = readJson(seedFile);
  let store = loadStore();

  function loadStore() {
    let s;
    if (fs.existsSync(storeFile)) {
      try {
        s = readJson(storeFile);
      } catch (e) {
        throw new Error(`Cannot read ${storeFile} (${e.message}). Fix or restore the file from a backup; it was not changed.`);
      }
      // Always rebuild arrays as real arrays (guards against hand-edited files).
      s.tasks = Array.isArray(s.tasks) ? [...s.tasks] : [];
      s.proposals = Array.isArray(s.proposals) ? [...s.proposals] : [];
      s.history = Array.isArray(s.history) ? [...s.history] : [];
      s.records = Array.isArray(s.records) ? [...s.records] : [];
      s.events = Array.isArray(s.events) ? [...s.events] : [];
      s.deletedTasks = Array.isArray(s.deletedTasks) ? [...s.deletedTasks] : [];
      s.seedOffers = Array.isArray(s.seedOffers) ? [...s.seedOffers] : [];
      s.seed = s.seed && typeof s.seed === 'object' ? s.seed : { version: 0, seen: {} };
      s.seed.seen = s.seed.seen && typeof s.seed.seen === 'object' ? s.seed.seen : {};
    } else {
      s = { version: 1, tasks: [], deletedTasks: [], proposals: [], seedOffers: [], history: [], records: [], events: [], seed: { version: seed.version || 1, seen: {} } };
      for (const st of seed.tasks || []) {
        const t = validateTask(st);
        s.tasks.push({ id: newId('t'), ...t, seedKey: st.key });
        s.seed.seen[st.key] = taskHash(t);
      }
      writeJsonAtomic(storeFile, s);
    }
    // Before the app let teachers edit the list, default-list updates waited as proposals: they become offers.
    const moved = s.proposals.filter((p) => p.seedKey && (p.status === 'open' || p.status === 'hold'));
    if (moved.length) {
      for (const p of moved) s.seedOffers.push({ id: p.id, type: p.type, targetId: p.targetId, task: p.task, seedKey: p.seedKey, createdAt: p.createdAt });
      s.proposals = s.proposals.filter((p) => !moved.includes(p));
      writeJsonAtomic(storeFile, s);
    }
    applySeedUpdate(s);
    return s;
  }

  /**
   * A newer seed.json (shipped with an app update) never overwrites the school's list.
   * New or changed default tasks wait as offers that the school's admin puts in or skips.
   */
  function applySeedUpdate(s) {
    const version = seed.version || 1;
    if (version <= (s.seed.version || 0)) return;
    for (const st of seed.tasks || []) {
      const t = validateTask(st);
      const h = taskHash(t);
      if (s.seed.seen[st.key] === h) continue;
      const existing = s.tasks.find((x) => x.seedKey === st.key);
      const known = s.seed.seen[st.key] !== undefined;
      s.seed.seen[st.key] = h;
      if (existing && sameTask(existing, t)) continue;
      if (!existing && known) continue; // the school does not use this task any more
      const pending = s.seedOffers.find((o) => o.seedKey === st.key);
      if (pending) {
        pending.task = t;
        continue;
      }
      s.seedOffers.push({ id: newId('o'), type: existing ? 'edit' : 'new', targetId: existing ? existing.id : null, task: t, seedKey: st.key, createdAt: now() });
    }
    s.seed.version = version;
    writeJsonAtomic(storeFile, s);
  }

  const save = () => writeJsonAtomic(storeFile, store);

  /** A proposal left from before the list could be edited directly (teachers voted on them then). */
  function viewProposal(p) {
    const target = p.type === 'edit' ? store.tasks.find((t) => t.id === p.targetId) : null;
    return {
      id: p.id, type: p.type, targetId: p.targetId, proposer: p.proposer, task: p.task, status: p.status,
      reason: p.reason || '', createdAt: p.createdAt, decidedAt: p.decidedAt || null,
      before: target ? taskFields(target) : null, targetMissing: p.type === 'edit' && !target,
      up: p.votes.filter((v) => v.vote === 'up').length, down: p.votes.filter((v) => v.vote === 'down').length,
    };
  }

  const recentHistory = (n) => store.history.slice(-n).reverse();
  const findProposal = (id) => {
    const p = store.proposals.find((x) => x.id === id);
    if (!p) throw new HttpError(404, '해당 의견을 찾을 수 없습니다. 화면을 새로 고쳐 주세요.');
    return p;
  };

  /* ---------- the task list (anyone may add or edit; only the admin deletes) ---------- */

  const nameKey = (n) => n.replace(/\s+/g, '').toLowerCase();
  const viewTask = (t) => ({ id: t.id, rev: t.rev || 1, ...taskFields(t) });
  function findTask(id) {
    const t = store.tasks.find((x) => x.id === id);
    if (!t) throw new HttpError(404, '업무를 찾을 수 없습니다. 화면을 새로 고쳐 주세요.');
    return t;
  }
  function checkName(name, exceptId) {
    const same = store.tasks.find((x) => x.id !== exceptId && nameKey(x.name) === nameKey(name));
    if (same) throw bad(`같은 이름의 업무 '${same.name}'이(가) 이미 있습니다. 그 업무를 열어 고쳐 주세요.`);
  }
  function taskVersion(t, by, action, extra = {}) {
    if (!Array.isArray(t.versions)) t.versions = [];
    t.versions.push({ rev: t.rev, at: now(), by, action, task: taskFields(t), ...extra });
    if (t.versions.length > MAX_TASK_VERSIONS) t.versions.splice(0, t.versions.length - MAX_TASK_VERSIONS);
  }
  /** Tasks from before edits were kept start their history with the state they had. */
  function ensureTaskVersions(t) {
    if (!t.rev) t.rev = 1;
    if (!Array.isArray(t.versions) || !t.versions.length) t.versions = [{ rev: t.rev, at: 0, by: '', action: 'before', task: taskFields(t) }];
  }
  function addTask(fields, by, extra = {}) {
    const t = { id: newId('t'), ...fields, ...extra, rev: 1, versions: [] };
    taskVersion(t, by, 'create');
    store.tasks.push(t);
    return t;
  }
  function editTask(t, fields, by, action, extra) {
    ensureTaskVersions(t);
    Object.assign(t, fields, { rev: t.rev + 1 });
    // Records keep the step names they were written with, so editing a task never changes past records.
    taskVersion(t, by, action, extra);
  }
  const log = (action, name, by = '', reason = '') => store.history.push({ at: now(), action, name, by, reason });
  const recordCount = (id) => store.records.filter((r) => r.taskId === id).length;
  function viewOffer(o) {
    const target = o.type === 'edit' ? store.tasks.find((t) => t.id === o.targetId) : null;
    return { id: o.id, type: o.type, task: o.task, createdAt: o.createdAt, before: target ? taskFields(target) : null, targetMissing: o.type === 'edit' && !target };
  }

  function adminConfigured() {
    return fs.existsSync(adminFile);
  }
  function hashPassword(pw, salt) {
    return crypto.pbkdf2Sync(pw, salt, PBKDF2_ITERATIONS, 32, 'sha256');
  }
  /** Save a new admin password. `strong` marks one of the current minimum length (older ones may be shorter). */
  function saveAdminPassword(pw, createdAt = now()) {
    const salt = crypto.randomBytes(16);
    writeJsonAtomic(adminFile, {
      algorithm: 'pbkdf2-sha256', iterations: PBKDF2_ITERATIONS, salt: salt.toString('hex'),
      hash: hashPassword(pw, salt).toString('hex'), strong: pw.length >= MIN_PASSWORD, createdAt, changedAt: now(),
    });
  }
  /** Check a password against admin.json, counting failures per address (5 wrong → locked for a minute). */
  function checkAdminPassword(req, pw) {
    const ip = req.socket.remoteAddress || '';
    const f = loginFails.get(ip);
    if (f && f.until > now()) throw new HttpError(429, '비밀번호를 여러 번 틀렸습니다. 1분 뒤에 다시 해 주세요.');
    const a = readJson(adminFile);
    const want = Buffer.from(a.hash, 'hex');
    const got = crypto.pbkdf2Sync(typeof pw === 'string' ? pw : '', Buffer.from(a.salt, 'hex'), a.iterations || PBKDF2_ITERATIONS, want.length, 'sha256');
    if (!crypto.timingSafeEqual(want, got)) {
      // After a lock has expired, counting starts again from zero.
      const count = (f && !f.until ? f.count : 0) + 1;
      loginFails.set(ip, { count, until: count >= LOGIN_MAX_FAILS ? now() + LOGIN_LOCK_MS : 0 });
      throw new HttpError(401, '비밀번호가 맞지 않습니다.');
    }
    loginFails.delete(ip);
    return a;
  }
  function issueToken() {
    const token = crypto.randomBytes(32).toString('hex');
    tokens.set(token, now() + TOKEN_TTL_MS);
    return token;
  }
  function requireAdmin(req) {
    const token = req.headers['x-admin-token'];
    const exp = typeof token === 'string' ? tokens.get(token) : undefined;
    if (!exp) throw new HttpError(401, '관리자 로그인이 필요합니다.');
    if (exp < now()) {
      tokens.delete(token);
      throw new HttpError(401, '로그인 시간이 지났습니다. 다시 로그인해 주세요.');
    }
  }

  /* ---------- records (one per task and school year, shared by every teacher) ---------- */

  const findRecord = (taskId, year) => store.records.find((r) => r.taskId === taskId && r.year === year);
  function viewRecord(r) {
    return {
      taskId: r.taskId, year: r.year, rev: r.rev, owner: r.owner, handoff: r.handoff, done: r.done,
      steps: r.steps, files: r.files.map((f) => ({ id: f.id, name: f.name, size: f.size, at: f.at })),
      createdAt: r.createdAt, updatedAt: r.updatedAt,
    };
  }
  function recordKey(mt) {
    const taskId = mt[1];
    const year = Number(mt[2]);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) throw bad('학년도가 올바르지 않습니다.');
    return { taskId, year };
  }
  const MAX_VERSIONS = 100;
  const byName = (v) => str(v, '이름', 0, 30);
  /** The record as it is now, kept so that any later change can be undone. */
  function snapshot(r, by, extra = {}) {
    return { rev: r.rev, at: r.updatedAt, by, owner: r.owner, handoff: r.handoff, done: r.done, steps: JSON.parse(JSON.stringify(r.steps)), ...extra };
  }
  function addVersion(r, by, extra) {
    if (!Array.isArray(r.versions)) r.versions = [];
    r.versions.push(snapshot(r, by, extra));
    if (r.versions.length > MAX_VERSIONS) r.versions.splice(0, r.versions.length - MAX_VERSIONS);
  }
  /** Records saved before versions were kept start their history with the state they had. */
  function ensureVersions(r) {
    if (!Array.isArray(r.versions) || !r.versions.length) r.versions = [snapshot(r, '', { before: true })];
    if (!Array.isArray(r.trash)) r.trash = [];
  }
  const filePath = (r, f) => path.join(uploadDir, r.id, f.id + path.extname(f.name).toLowerCase());
  function existingRecord(mt) {
    const { taskId, year } = recordKey(mt);
    const r = findRecord(taskId, year);
    if (!r) throw new HttpError(404, '기록을 찾을 수 없습니다. 화면을 새로 고쳐 주세요.');
    return r;
  }
  function removeUploads(r) {
    fs.rmSync(path.join(uploadDir, r.id), { recursive: true, force: true });
  }

  /** Reads a raw upload into a temp file (never into memory as a whole), with a size limit. */
  function receiveFile(req, dest) {
    return new Promise((resolve, reject) => {
      const declared = Number(req.headers['content-length'] || 0);
      if (declared > MAX_UPLOAD) {
        req.resume();
        return reject(new HttpError(413, '파일이 너무 큽니다. 20MB 이하로 올려 주세요.'));
      }
      const tmp = `${dest}.${process.pid}.tmp`;
      const out = fs.createWriteStream(tmp);
      let size = 0;
      let failed = false;
      const fail = (err) => {
        if (failed) return;
        failed = true;
        out.destroy();
        fs.rm(tmp, { force: true }, () => {});
        req.resume();
        reject(err);
      };
      req.on('data', (c) => {
        size += c.length;
        if (size > MAX_UPLOAD) fail(new HttpError(413, '파일이 너무 큽니다. 20MB 이하로 올려 주세요.'));
      });
      req.on('error', () => fail(bad('파일을 받지 못했습니다.')));
      out.on('error', () => fail(new HttpError(500, '파일을 저장하지 못했습니다.')));
      out.on('finish', () => {
        if (failed) return;
        if (!size) {
          fs.rm(tmp, { force: true }, () => {});
          return reject(bad('빈 파일은 올릴 수 없습니다.'));
        }
        fs.renameSync(tmp, dest);
        resolve(size);
      });
      req.pipe(out);
    });
  }

  /* ---------- API ---------- */

  async function api(req, res, url) {
    const p = url.pathname;
    const m = req.method;
    let mt;

    if (p === '/api/config' && m === 'GET') {
      return send(res, 200, { categories: CATEGORIES, version });
    }
    if (p === '/api/tasks' && m === 'GET') {
      return send(res, 200, { tasks: store.tasks.map(viewTask) });
    }
    if (p === '/api/tasks' && m === 'POST') {
      const b = await body(req);
      const fields = validateTask(b.task);
      checkName(fields.name);
      const by = byName(b.by);
      const t = addTask(fields, by);
      log('createTask', t.name, by);
      save();
      return send(res, 201, { task: viewTask(t) });
    }
    if ((mt = p.match(/^\/api\/tasks\/([\w-]+)$/)) && m === 'PUT') {
      const b = await body(req);
      const t = findTask(mt[1]);
      const fields = validateTask(b.task);
      if (b.rev !== (t.rev || 1)) throw new HttpError(409, '다른 분이 먼저 이 업무를 고쳤습니다. 화면을 새로 고친 뒤 다시 고쳐 주세요.');
      if (sameTask(t, fields)) throw bad('바뀐 내용이 없습니다.');
      checkName(fields.name, t.id);
      const by = byName(b.by);
      editTask(t, fields, by, 'edit');
      log('editTask', t.name, by);
      save();
      return send(res, 200, { task: viewTask(t) });
    }
    if ((mt = p.match(/^\/api\/tasks\/([\w-]+)\/history$/)) && m === 'GET') {
      const t = findTask(mt[1]);
      const versions = (Array.isArray(t.versions) && t.versions.length ? t.versions : [{ rev: t.rev || 1, at: 0, by: '', action: 'before', task: taskFields(t) }]).slice().reverse();
      return send(res, 200, { versions });
    }
    if ((mt = p.match(/^\/api\/tasks\/([\w-]+)\/restore$/)) && m === 'POST') {
      const b = await body(req);
      const t = findTask(mt[1]);
      ensureTaskVersions(t);
      if (b.rev !== t.rev) throw new HttpError(409, '다른 분이 먼저 이 업무를 고쳤습니다. 화면을 새로 고친 뒤 다시 해 주세요.');
      const v = t.versions.find((x) => x.rev === b.to);
      if (!v) throw new HttpError(404, '되돌릴 내용을 찾을 수 없습니다. 화면을 새로 고쳐 주세요.');
      const fields = validateTask(v.task);
      checkName(fields.name, t.id);
      const by = byName(b.by);
      editTask(t, fields, by, 'restore', { restoredFrom: v.rev });
      log('editTask', t.name, by);
      save();
      return send(res, 200, { task: viewTask(t) });
    }

    if (p === '/api/events' && m === 'GET') {
      return send(res, 200, { events: store.events });
    }
    if (p === '/api/events' && m === 'POST') {
      const b = await body(req);
      if (!Array.isArray(b.events) || !b.events.length) throw bad('넣을 학교 일정이 없습니다.');
      if (b.events.length > 300) throw bad('학교 일정은 한 번에 300개까지 넣을 수 있습니다.');
      const list = b.events.map(validateEvent);
      if (store.events.length + list.length > MAX_EVENTS) throw bad(`학교 일정은 모두 ${MAX_EVENTS}개까지 둘 수 있습니다. 지난 일정을 지워 주세요.`);
      const by = byName(b.by);
      const added = [];
      for (const e of list) {
        if (store.events.some((x) => x.name === e.name && x.start === e.start && x.end === e.end)) continue;
        added.push({ id: newId('e'), ...e });
        store.events.push(added[added.length - 1]);
      }
      if (added.length) {
        log('addEvent', added.length > 1 ? `${added[0].name} 등 ${added.length}개` : `${added[0].name} · ${added[0].start}`, by);
        save();
      }
      return send(res, 201, { added: added.length, events: store.events });
    }
    if ((mt = p.match(/^\/api\/events\/([\w-]+)$/)) && (m === 'PUT' || m === 'DELETE')) {
      const b = m === 'PUT' ? await body(req) : null;
      const e = store.events.find((x) => x.id === mt[1]);
      if (!e) throw new HttpError(404, '학교 일정을 찾을 수 없습니다. 화면을 새로 고쳐 주세요.');
      const by = byName(b ? b.by : url.searchParams.get('by') || '');
      if (b) Object.assign(e, validateEvent(b.event));
      else store.events = store.events.filter((x) => x !== e);
      log(b ? 'editEvent' : 'deleteEvent', `${e.name} · ${e.start}`, by);
      save();
      return send(res, 200, { events: store.events });
    }

    if (p === '/api/records' && m === 'GET') {
      const taskId = url.searchParams.get('taskId');
      const year = url.searchParams.get('year');
      let list = store.records;
      if (taskId) list = list.filter((r) => r.taskId === taskId);
      if (year) list = list.filter((r) => r.year === Number(year));
      return send(res, 200, { records: list.map(viewRecord) });
    }
    if ((mt = p.match(/^\/api\/records\/([\w-]+)\/(\d{4})$/)) && m === 'PUT') {
      const { taskId, year } = recordKey(mt);
      const b = await body(req);
      if (!store.tasks.some((t) => t.id === taskId) && !findRecord(taskId, year)) throw bad('업무를 찾을 수 없습니다. 화면을 새로 고쳐 주세요.');
      const fields = validateRecord(b);
      let r = findRecord(taskId, year);
      if (r) {
        // Two teachers editing the same record: the second save is refused instead of silently overwriting.
        if (b.rev !== r.rev) throw new HttpError(409, '다른 분이 먼저 이 기록을 고쳤습니다. 화면을 새로 고친 뒤 다시 적어 주세요.');
        ensureVersions(r);
        Object.assign(r, fields, { rev: r.rev + 1, updatedAt: now() });
      } else {
        r = { id: newId('r'), taskId, year, rev: 1, ...fields, files: [], trash: [], versions: [], createdAt: now(), updatedAt: now() };
        store.records.push(r);
      }
      addVersion(r, byName(b.by));
      save();
      return send(res, 200, { record: viewRecord(r) });
    }
    if ((mt = p.match(/^\/api\/records\/([\w-]+)\/(\d{4})\/files$/)) && m === 'POST') {
      const r = existingRecord(mt);
      ensureVersions(r);
      const name = cleanFileName(url.searchParams.get('name'));
      const by = byName(url.searchParams.get('by') || '');
      if (r.files.length >= 30) throw bad('파일은 한 기록에 30개까지 올릴 수 있습니다.');
      const id = newId('f');
      const dir = path.join(uploadDir, r.id);
      fs.mkdirSync(dir, { recursive: true });
      const size = await receiveFile(req, path.join(dir, id + path.extname(name).toLowerCase()));
      r.files.push({ id, name, size, at: now() });
      r.rev += 1;
      r.updatedAt = now();
      addVersion(r, by, { file: { action: 'add', id, name } });
      save();
      return send(res, 201, { record: viewRecord(r) });
    }
    if ((mt = p.match(/^\/api\/records\/([\w-]+)\/(\d{4})\/files\/([\w-]+)$/)) && m === 'DELETE') {
      const r = existingRecord(mt);
      ensureVersions(r);
      const f = r.files.find((x) => x.id === mt[3]);
      if (!f) throw new HttpError(404, '파일을 찾을 수 없습니다. 화면을 새로 고쳐 주세요.');
      // The file stays on disk in the record's trash, so a deletion can be undone.
      r.files = r.files.filter((x) => x !== f);
      r.trash.push({ ...f, deletedAt: now() });
      if (r.trash.length > 30) for (const old of r.trash.splice(0, r.trash.length - 30)) fs.rmSync(filePath(r, old), { force: true });
      r.rev += 1;
      r.updatedAt = now();
      addVersion(r, byName(url.searchParams.get('by') || ''), { file: { action: 'delete', id: f.id, name: f.name } });
      save();
      return send(res, 200, { record: viewRecord(r) });
    }
    if ((mt = p.match(/^\/api\/records\/([\w-]+)\/(\d{4})\/files\/([\w-]+)\/restore$/)) && m === 'POST') {
      const r = existingRecord(mt);
      ensureVersions(r);
      const b = await body(req);
      const f = r.trash.find((x) => x.id === mt[3]);
      if (!f || !fs.existsSync(filePath(r, f))) throw new HttpError(404, '되살릴 파일이 없습니다. 화면을 새로 고쳐 주세요.');
      if (r.files.length >= 30) throw bad('파일은 한 기록에 30개까지 올릴 수 있습니다.');
      r.trash = r.trash.filter((x) => x !== f);
      const { deletedAt, ...kept } = f;
      r.files.push(kept);
      r.rev += 1;
      r.updatedAt = now();
      addVersion(r, byName(b.by), { file: { action: 'restore', id: f.id, name: f.name } });
      save();
      return send(res, 200, { record: viewRecord(r) });
    }
    if ((mt = p.match(/^\/api\/records\/([\w-]+)\/(\d{4})\/history$/)) && m === 'GET') {
      const r = existingRecord(mt);
      const versions = (Array.isArray(r.versions) && r.versions.length ? r.versions : [snapshot(r, '', { before: true })]).slice().reverse();
      const trash = (r.trash || []).map((f) => ({ id: f.id, name: f.name, size: f.size, deletedAt: f.deletedAt }));
      return send(res, 200, { versions, trash });
    }
    if ((mt = p.match(/^\/api\/records\/([\w-]+)\/(\d{4})\/restore$/)) && m === 'POST') {
      const r = existingRecord(mt);
      ensureVersions(r);
      const b = await body(req);
      if (b.rev !== r.rev) throw new HttpError(409, '다른 분이 먼저 이 기록을 고쳤습니다. 화면을 새로 고친 뒤 다시 해 주세요.');
      const v = r.versions.find((x) => x.rev === b.to);
      if (!v) throw new HttpError(404, '되돌릴 기록을 찾을 수 없습니다. 화면을 새로 고쳐 주세요.');
      Object.assign(r, validateRecord(v), { rev: r.rev + 1, updatedAt: now() });
      addVersion(r, byName(b.by), { restoredFrom: v.rev });
      save();
      return send(res, 200, { record: viewRecord(r) });
    }
    if ((mt = p.match(/^\/api\/files\/([\w-]+)$/)) && (m === 'GET' || m === 'HEAD')) {
      for (const r of store.records) {
        const f = r.files.find((x) => x.id === mt[1]);
        if (!f) continue;
        const full = filePath(r, f);
        let st;
        try {
          st = fs.statSync(full);
        } catch {
          throw new HttpError(404, '파일이 서버에 없습니다.');
        }
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': 'no-cache',
          'Content-Disposition': `attachment; filename="file${path.extname(f.name).toLowerCase()}"; filename*=UTF-8''${encodeURIComponent(f.name)}`,
          ...securityHeaders(),
        });
        if (m === 'HEAD') return res.end();
        return fs.createReadStream(full).pipe(res);
      }
      throw new HttpError(404, '파일을 찾을 수 없습니다.');
    }

    if (p === '/api/admin/status' && m === 'GET') return send(res, 200, { configured: adminConfigured() });
    if (p === '/api/admin/setup' && m === 'POST') {
      const b = await body(req);
      if (adminConfigured()) throw bad('관리자 비밀번호가 이미 정해져 있습니다. 로그인해 주세요.');
      // Only on the server PC itself: nobody else in the school can claim the admin password first.
      if (!isLoopback(req)) throw new HttpError(403, '관리 비밀번호는 서버 PC에서 처음 정합니다. 서버 PC에서 http://localhost:' + config.port + '/admin 을 열어 주세요.');
      saveAdminPassword(str(b.password, '비밀번호', MIN_PASSWORD, 200, { trim: false }));
      return send(res, 200, { token: issueToken(), weak: false });
    }
    if (p === '/api/admin/login' && m === 'POST') {
      const b = await body(req);
      if (!adminConfigured()) throw bad('먼저 관리자 비밀번호를 정해 주세요.');
      const a = checkAdminPassword(req, b.password);
      // A password set before the minimum went up is still accepted; it is only marked once it is known to be long enough.
      let weak = a.strong !== true;
      if (weak && b.password.length >= MIN_PASSWORD) { writeJsonAtomic(adminFile, { ...a, strong: true }); weak = false; }
      return send(res, 200, { token: issueToken(), weak });
    }
    if (p === '/api/admin/password' && m === 'POST') {
      requireAdmin(req);
      const b = await body(req);
      if (!isLoopback(req)) throw new HttpError(403, '관리 비밀번호는 서버 PC에서만 바꿉니다. 서버 PC에서 http://localhost:' + config.port + '/admin 을 열어 주세요.');
      const a = checkAdminPassword(req, b.password);
      const pw = str(b.newPassword, '새 비밀번호', MIN_PASSWORD, 200, { trim: false });
      saveAdminPassword(pw, a.createdAt);
      // Everyone else signed in with the old password is signed out.
      const mine = req.headers['x-admin-token'];
      for (const t of [...tokens.keys()]) if (t !== mine) tokens.delete(t);
      log('adminPassword', '관리 비밀번호');
      return send(res, 200, { ok: true });
    }
    if (p === '/api/admin/logout' && m === 'POST') {
      const token = req.headers['x-admin-token'];
      if (typeof token === 'string') tokens.delete(token);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/admin/proposals' && m === 'GET') {
      requireAdmin(req);
      // Proposals left from before the list could be edited directly: the admin still decides on them.
      const list = store.proposals.filter((x) => x.status === 'open' || x.status === 'hold').map((x) => viewProposal(x)).sort((a, b) => b.createdAt - a.createdAt);
      return send(res, 200, { proposals: list, history: recentHistory(50) });
    }
    if ((mt = p.match(/^\/api\/admin\/proposals\/([\w-]+)\/decision$/)) && m === 'POST') {
      requireAdmin(req);
      const b = await body(req);
      const prop = findProposal(mt[1]);
      const action = b.action;
      const reason = str(b.reason, '결정 사유', 0, 300);
      const allowed = { open: ['approve', 'hold', 'reject'], hold: ['approve', 'reject'], rejected: [], approved: [] }[prop.status] || [];
      if (!['approve', 'reject', 'hold'].includes(action)) throw bad('결정 종류가 올바르지 않습니다.');
      if (!allowed.includes(action)) throw bad('지금 상태에서는 할 수 없는 결정입니다. 화면을 새로 고쳐 주세요.');
      if (action === 'approve') {
        if (prop.type === 'new') {
          checkName(prop.task.name);
          prop.resultId = addTask(taskFields(prop.task), prop.proposer || '').id;
        } else {
          const target = store.tasks.find((t) => t.id === prop.targetId);
          if (!target) throw bad('고칠 대상 업무가 목록에 없습니다. 이 의견은 반려해 주세요.');
          checkName(prop.task.name, target.id);
          editTask(target, taskFields(prop.task), prop.proposer || '', 'edit');
          prop.resultId = target.id;
        }
      }
      prop.status = { approve: 'approved', reject: 'rejected', hold: 'hold' }[action];
      prop.reason = reason;
      prop.decidedAt = now();
      store.history.push({ at: now(), action, proposalId: prop.id, type: prop.type, name: prop.task.name, reason });
      save();
      return send(res, 200, { proposal: viewProposal(prop) });
    }

    if (p === '/api/admin/tasks' && m === 'GET') {
      requireAdmin(req);
      const last = (t) => (Array.isArray(t.versions) && t.versions.length ? t.versions[t.versions.length - 1] : null);
      return send(res, 200, {
        tasks: store.tasks.map((t) => ({ ...viewTask(t), records: recordCount(t.id), changedAt: (last(t) || {}).at || 0, changedBy: (last(t) || {}).by || '' })),
        deleted: store.deletedTasks.map((t) => ({ id: t.id, name: t.name, category: t.category, deletedAt: t.deletedAt, records: recordCount(t.id) })).reverse(),
        offers: store.seedOffers.map(viewOffer),
        history: recentHistory(50),
      });
    }
    if ((mt = p.match(/^\/api\/admin\/tasks\/([\w-]+)$/)) && m === 'DELETE') {
      requireAdmin(req);
      const t = findTask(mt[1]);
      // Kept aside with its records, so a deletion can be undone.
      store.tasks = store.tasks.filter((x) => x !== t);
      store.deletedTasks.push({ ...t, deletedAt: now() });
      log('deleteTask', t.name);
      save();
      return send(res, 200, { ok: true });
    }
    if ((mt = p.match(/^\/api\/admin\/tasks\/([\w-]+)\/restore$/)) && m === 'POST') {
      requireAdmin(req);
      const d = store.deletedTasks.find((x) => x.id === mt[1]);
      if (!d) throw new HttpError(404, '되살릴 업무가 없습니다. 화면을 새로 고쳐 주세요.');
      checkName(d.name);
      const { deletedAt, ...t } = d;
      store.deletedTasks = store.deletedTasks.filter((x) => x !== d);
      store.tasks.push(t);
      log('restoreTask', t.name);
      save();
      return send(res, 200, { task: viewTask(t) });
    }
    if ((mt = p.match(/^\/api\/admin\/offers\/([\w-]+)$/)) && m === 'POST') {
      requireAdmin(req);
      const b = await body(req);
      const o = store.seedOffers.find((x) => x.id === mt[1]);
      if (!o) throw new HttpError(404, '이미 처리한 기본 업무입니다. 화면을 새로 고쳐 주세요.');
      if (b.action !== 'apply' && b.action !== 'skip') throw bad('넣기 또는 넘기기를 골라 주세요.');
      if (b.action === 'apply') {
        const fields = validateTask(o.task);
        if (o.type === 'edit') {
          const target = store.tasks.find((t) => t.id === o.targetId);
          if (!target) throw bad('고칠 업무가 목록에 없습니다. 넘겨 주세요.');
          checkName(fields.name, target.id);
          editTask(target, fields, SEED_BY, 'seed');
        } else {
          checkName(fields.name);
          addTask(fields, SEED_BY, { seedKey: o.seedKey });
        }
      }
      store.seedOffers = store.seedOffers.filter((x) => x !== o);
      log(b.action === 'apply' ? 'seedApply' : 'seedSkip', o.task.name);
      save();
      return send(res, 200, { ok: true });
    }

    if ((mt = p.match(/^\/api\/admin\/records\/([\w-]+)\/(\d{4})$/)) && m === 'DELETE') {
      requireAdmin(req);
      const r = existingRecord(mt);
      removeUploads(r);
      store.records = store.records.filter((x) => x !== r);
      const task = store.tasks.find((t) => t.id === r.taskId);
      store.history.push({ at: now(), action: 'deleteRecord', name: `${task ? task.name : '(지운 업무)'} · ${r.year}`, reason: '' });
      save();
      return send(res, 200, { ok: true });
    }

    const known = ['/api/config', '/api/tasks', '/api/admin/status', '/api/admin/setup', '/api/admin/login', '/api/admin/logout', '/api/admin/password', '/api/admin/proposals', '/api/admin/tasks', '/api/records', '/api/events'];
    if (known.includes(p) || /^\/api\/events\/[\w-]+$/.test(p) || /^\/api\/(admin\/)?tasks\/[\w-]+(\/history|\/restore)?$/.test(p) || /^\/api\/admin\/(proposals\/[\w-]+\/decision|offers\/[\w-]+)$/.test(p) || /^\/api\/(admin\/)?records\/[\w-]+\/\d{4}(\/files(\/[\w-]+(\/restore)?)?|\/history|\/restore)?$/.test(p) || /^\/api\/files\/[\w-]+$/.test(p)) throw new HttpError(405, '허용되지 않는 요청 방식입니다.');
    throw new HttpError(404, '없는 주소입니다.');
  }

  /* ---------- static files ---------- */

  function serveStatic(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, '허용되지 않는 요청 방식입니다.');
    let p;
    try {
      p = decodeURIComponent(url.pathname);
    } catch {
      throw bad('주소 형식이 올바르지 않습니다.');
    }
    if (p.includes('\0') || p.includes('\\')) throw new HttpError(404, '없는 주소입니다.');
    if (p === '/') p = '/index.html';
    if (p === '/admin' || p === '/admin/') p = '/admin.html';
    const parts = p.split('/').filter(Boolean);
    if (!parts.length || parts.some((s) => s === '..' || s.startsWith('.'))) throw new HttpError(404, '없는 주소입니다.');
    const ext = path.extname(parts[parts.length - 1]).toLowerCase();
    let full;
    let type;
    let cache = 'no-cache';
    if (parts[0] === 'fonts' && parts.length === 2 && ext === '.woff2') {
      type = 'font/woff2';
      full = path.join(rootDir, 'fonts', parts[1]);
      cache = 'public, max-age=2592000';
    } else if (parts.length === 1) {
      // Only top-level pages/scripts/styles. server/, data/ and every .json file are never served.
      type = ROOT_EXT[ext];
      full = path.join(rootDir, parts[0]);
    }
    if (!type || !full) throw new HttpError(404, '없는 주소입니다.');
    let st;
    try {
      st = fs.statSync(full);
    } catch {
      throw new HttpError(404, '파일을 찾을 수 없습니다.');
    }
    if (!st.isFile()) throw new HttpError(404, '없는 주소입니다.');
    const headers = { 'Content-Type': type, 'Content-Length': st.size, 'Cache-Control': cache, ...securityHeaders() };
    if (ext === '.html') headers['Content-Security-Policy'] = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(full).pipe(res);
  }

  async function handler(req, res) {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) await api(req, res, url);
      else serveStatic(req, res, url);
    } catch (e) {
      if (e instanceof HttpError) return send(res, e.status, { error: e.message });
      console.error(new Date().toISOString(), 'Unexpected error:', e);
      send(res, 500, { error: '서버에서 예상하지 못한 문제가 생겼습니다. 잠시 뒤 다시 해 주세요.' });
    }
  }

  return { server: http.createServer(handler), config, dataDir, version, getStore: () => store };
}

function isLoopback(req) {
  const a = req.socket.remoteAddress || '';
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
}

function securityHeaders() {
  return { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' };
}

function send(res, status, obj) {
  if (res.headersSent) return res.end();
  const data = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': data.length, 'Cache-Control': 'no-store', ...securityHeaders() });
  res.end(data);
}

function body(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let failed = false;
    req.on('data', (c) => {
      if (failed) return;
      size += c.length;
      if (size > MAX_BODY) {
        failed = true;
        reject(bad('보낸 내용이 너무 깁니다.'));
        return;
      }
      chunks.push(c);
    });
    req.on('error', () => reject(bad('요청을 읽지 못했습니다.')));
    req.on('end', () => {
      if (failed) return;
      const text = Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, '');
      if (!text.trim()) return reject(bad('보낸 내용이 비어 있습니다.'));
      let v;
      try {
        v = JSON.parse(text);
      } catch {
        return reject(bad('보낸 내용의 형식(JSON)이 올바르지 않습니다.'));
      }
      if (!v || typeof v !== 'object' || Array.isArray(v)) return reject(bad('보낸 내용의 형식이 올바르지 않습니다.'));
      resolve(v);
    });
  });
}

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(a.address);
  }
  return out;
}

if (require.main === module) {
  let app;
  try {
    app = createApp();
  } catch (e) {
    console.error('Could not start:', e.message);
    process.exit(1);
  }
  const { port, host } = app.config;
  app.server.on('error', (e) => {
    if (e.code === 'EADDRINUSE') console.error(`Port ${port} is already in use. Is the server already running? Close it, or change "port" in server/config.json.`);
    else console.error('Server error:', e.message);
    process.exit(1);
  });
  app.server.listen(port, host, () => {
    console.log(`Boilrang (${app.version}) is running.`);
    console.log(`  This PC:     http://localhost:${port}/`);
    if (host === '0.0.0.0' || host === '::') for (const ip of lanAddresses()) console.log(`  Other PCs:   http://${ip}:${port}/`);
    console.log(`  Admin page:  http://localhost:${port}/admin`);
    console.log(`  Data folder: ${app.dataDir}`);
    console.log('Close this window (or press Ctrl+C) to stop the server.');
  });
}

module.exports = { createApp, validateTask, CATEGORIES };
