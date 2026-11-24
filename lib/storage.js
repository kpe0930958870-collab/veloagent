// VeloAgent — storage: Local (ในเครื่อง) หรือ Google Drive (โดยตรงผ่าน Drive API)
// ข้อมูลทั้งหมดเป็นไฟล์ JSON แบบแบน: index.json, memory.json, chat_<id>.json, artifact_<id>.json
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { log } from './config.js';

const safe = name => name.replace(/[^a-zA-Z0-9_.-]/g, '_');

export class LocalStore {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
  }
  async init() {}
  async get(name) {
    try { return fs.readFileSync(path.join(this.dir, safe(name)), 'utf-8'); } catch { return null; }
  }
  async put(name, text) {
    fs.writeFileSync(path.join(this.dir, safe(name)), text, 'utf-8');
  }
  async del(name) {
    try { fs.unlinkSync(path.join(this.dir, safe(name))); } catch { /* ignore */ }
  }
  async list() {
    try { return fs.readdirSync(this.dir).filter(f => f.endsWith('.json')); } catch { return []; }
  }
}

// ---------------- Google OAuth (Desktop app, loopback + PKCE) ----------------
export class GoogleAuth {
  constructor({ clientId, clientSecret, refreshToken }) {
    this.clientId = clientId;
    this.clientSecret = clientSecret;
    this.refreshToken = refreshToken;
    this.accessToken = null;
    this.expiry = 0;
  }

  static begin(clientId, redirectUri) {
    const verifier = crypto.randomBytes(48).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    const state = crypto.randomBytes(16).toString('hex');
    const q = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'https://www.googleapis.com/auth/drive.file',
      access_type: 'offline',
      prompt: 'consent',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state,
    });
    return { url: `https://accounts.google.com/o/oauth2/v2/auth?${q}`, verifier, state };
  }

  static async exchange({ clientId, clientSecret, code, redirectUri, verifier }) {
    const r = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId, client_secret: clientSecret, code,
        code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: redirectUri,
      }),
    });
    const j = await r.json();
    if (!r.ok || !j.refresh_token) throw new Error(j.error_description || j.error || 'ไม่ได้รับ refresh token');
    return j.refresh_token;
  }

  async token() {
    if (this.accessToken && Date.now() < this.expiry - 60_000) return this.accessToken;
    // หลายคำขอพร้อมกัน (ตอนเริ่มโปรแกรม) → ขอ token ใหม่ครั้งเดียวแล้วใช้ร่วมกัน
    if (!this.refreshing) this.refreshing = this.refresh().finally(() => { this.refreshing = null; });
    return this.refreshing;
  }

  async refresh() {
    const r = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      signal: AbortSignal.timeout(20_000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: this.clientId, client_secret: this.clientSecret,
        refresh_token: this.refreshToken, grant_type: 'refresh_token',
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const e = new Error(`Google auth: ${j.error_description || j.error || r.status}`);
      e.status = r.status;
      e.authError = j.error || 'auth'; // invalid_grant = สิทธิ์ถูกถอน/หมดอายุ ต้องเชื่อม Drive ใหม่
      throw e;
    }
    this.accessToken = j.access_token;
    this.expiry = Date.now() + (j.expires_in || 3600) * 1000;
    return this.accessToken;
  }
}

// ---------------- จำแนกสาเหตุที่ Drive ใช้ไม่ได้ ----------------
// offline = เน็ต/DNS หลุด · auth = ต้องเชื่อม Drive ใหม่ · full = พื้นที่เต็ม · busy = Google จำกัดความถี่/ขัดข้องชั่วคราว · error = อื่นๆ
const NET_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET']);
export function classifyDriveError(e) {
  const msg = String(e?.message || e || '');
  const code = e?.cause?.code || e?.code;
  if (NET_CODES.has(code) || (e?.name === 'TypeError' && /fetch failed/i.test(msg)) || e?.name === 'AbortError' || e?.name === 'TimeoutError') return 'offline';
  if (e?.authError || e?.status === 401) return 'auth';
  if (e?.status === 403 && /storageQuotaExceeded|quotaExceeded"|The user's Drive storage quota has been exceeded/i.test(msg)) return 'full';
  if (e?.status === 429 || e?.status >= 500 || (e?.status === 403 && /rateLimitExceeded|userRateLimitExceeded|dailyLimitExceeded/i.test(msg))) return 'busy';
  return 'error';
}

// รวม index/memory ที่แก้ตอนออฟไลน์เข้ากับของบน Drive (3 ทาง): รายการ (array ที่มี id) รวมตาม id, ตัวที่ใหม่กว่าชนะ;
// base = ฉบับตอนเปิดจาก mirror → id ที่มีใน base แต่หายไปจาก local = ผู้ใช้ลบตอนออฟไลน์ → ไม่เอากลับมา
const stamp = o => (o && (o.updated || o.at || o.created)) || 0;
const isIdList = a => Array.isArray(a) && a.every(x => x && typeof x === 'object' && 'id' in x);
export function mergeDoc(remote, local, base = null) {
  if (!remote) return local;
  if (!local) return remote;
  const out = { ...remote };
  for (const [k, lv] of Object.entries(local)) {
    const rv = remote[k];
    if (isIdList(lv) && isIdList(rv)) {
      const map = new Map(rv.map(x => [x.id, x]));
      for (const x of lv) { const r = map.get(x.id); if (!r || stamp(x) >= stamp(r)) map.set(x.id, x); }
      if (base && isIdList(base[k])) {
        const keep = new Set(lv.map(x => x.id));
        for (const b of base[k]) if (!keep.has(b.id)) map.delete(b.id);
      }
      out[k] = [...map.values()];
    } else out[k] = lv;
  }
  return out;
}

// ---------------- Google Drive store ----------------
const DRIVE = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';

// โครงโฟลเดอร์บน Drive:
//   VeloAgent/_ระบบ   — index.json, memory.json, artifact_*.json (ข้อมูลภายในของโปรแกรม)
//   VeloAgent/แชท     — chat_*.json (ประวัติแชท)
//   VeloAgent/งาน     — task_*.json (ประวัติงานของผู้ช่วยอัจฉริยะ)
//   VeloAgent/ชิ้นงาน/<รูปภาพ|เอกสาร|โค้ด|เว็บไซต์|อื่นๆ>/…  — ไฟล์ผลงานจริง เปิดดู/ค้นหาได้ใน Drive
export const DRIVE_FOLDERS = { system: '_ระบบ', chats: 'แชท', tasks: 'งาน', works: 'ชิ้นงาน' };
export const WORK_CATS = { image: 'รูปภาพ', doc: 'เอกสาร', code: 'โค้ด', web: 'เว็บไซต์', other: 'อื่นๆ' };
const folderKeyFor = name => (name.startsWith('chat_') ? 'chats' : name.startsWith('task_') ? 'tasks' : 'system');
const q = s => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
const MIME = { svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json', md: 'text/markdown', txt: 'text/plain', csv: 'text/csv', pdf: 'application/pdf' };
export const mimeOf = file => MIME[String(file).split('.').pop().toLowerCase()] || 'application/octet-stream';

export class DriveStore {
  constructor(auth, folderName = 'VeloAgent') {
    this.auth = auth;
    this.folderName = folderName;
    this.folderId = null;
    this.sub = {};        // key -> folderId ของโฟลเดอร์ย่อย
    this.folders = new Map(); // `${parentId}/${name}` -> folderId (แคชโฟลเดอร์ใน ชิ้นงาน)
    this.ids = new Map(); // name -> fileId
  }

  // หา/สร้างโฟลเดอร์ชื่อนี้ใต้โฟลเดอร์แม่
  async ensureFolder(name, parent) {
    const key = `${parent || 'root'}/${name}`;
    if (this.folders.has(key)) return this.folders.get(key);
    const query = encodeURIComponent(`name='${q(name)}' and mimeType='application/vnd.google-apps.folder' and trashed=false${parent ? ` and '${parent}' in parents` : ''}`);
    const found = await (await this.api(`${DRIVE}/files?q=${query}&fields=files(id)`)).json();
    let id = found.files?.[0]?.id;
    if (!id) {
      id = (await (await this.api(`${DRIVE}/files?fields=id`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', ...(parent ? { parents: [parent] } : {}) }),
      })).json()).id;
    }
    this.folders.set(key, id);
    return id;
  }

  // ---------- ชิ้นงาน: ไฟล์ผลงานจริง แยกตามหมวด ----------
  // relPath เช่น "เว็บแนะนำตัว/index.html" → ชิ้นงาน/<หมวด>/เว็บแนะนำตัว/index.html (เขียนทับถ้ามีชื่อเดิม)
  async putWork(cat, relPath, data) {
    const parts = String(relPath).split('/').filter(Boolean);
    const fname = parts.pop();
    let parent = await this.ensureFolder(WORK_CATS[cat] || WORK_CATS.other, this.sub.works);
    for (const p of parts) parent = await this.ensureFolder(p, parent);
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf-8');
    const mime = mimeOf(fname);
    const query = encodeURIComponent(`name='${q(fname)}' and '${parent}' in parents and trashed=false`);
    const existing = (await (await this.api(`${DRIVE}/files?q=${query}&fields=files(id)`)).json()).files?.[0]?.id;
    if (existing) {
      await this.api(`${UPLOAD}/files/${existing}?uploadType=media`, { method: 'PATCH', headers: { 'Content-Type': mime }, body: buf });
      return { id: existing, folderId: parent };
    }
    const boundary = 'velo' + crypto.randomBytes(8).toString('hex');
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: fname, parents: [parent] })}\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`),
      buf, Buffer.from(`\r\n--${boundary}--`),
    ]);
    const j = await (await this.api(`${UPLOAD}/files?uploadType=multipart&fields=id`, { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body })).json();
    return { id: j.id, folderId: parent };
  }

  // โฟลเดอร์ของชิ้นงานหนึ่งชิ้น (สำหรับลิงก์เปิดใน Drive / ดึงกลับ)
  async workFolder(cat, name) {
    return this.ensureFolder(name, await this.ensureFolder(WORK_CATS[cat] || WORK_CATS.other, this.sub.works));
  }

  // ดึงไฟล์ทั้งหมดในโฟลเดอร์ (รวมโฟลเดอร์ย่อย) → [{ rel, data:Buffer }]
  async readFolder(folderId, prefix = '') {
    const out = [];
    const query = encodeURIComponent(`'${folderId}' in parents and trashed=false`);
    const j = await (await this.api(`${DRIVE}/files?q=${query}&fields=files(id,name,mimeType)&pageSize=1000`)).json();
    for (const f of j.files || []) {
      if (f.mimeType === 'application/vnd.google-apps.folder') out.push(...await this.readFolder(f.id, `${prefix}${f.name}/`));
      else out.push({ rel: prefix + f.name, data: Buffer.from(await (await this.api(`${DRIVE}/files/${f.id}?alt=media`)).arrayBuffer()) });
    }
    return out;
  }

  async delWork(cat, relPath) {
    const parts = String(relPath).split('/').filter(Boolean);
    const fname = parts.pop();
    let parent = await this.ensureFolder(WORK_CATS[cat] || WORK_CATS.other, this.sub.works);
    for (const p of parts) parent = await this.ensureFolder(p, parent);
    const query = encodeURIComponent(`name='${q(fname)}' and '${parent}' in parents and trashed=false`);
    for (const f of (await (await this.api(`${DRIVE}/files?q=${query}&fields=files(id)`)).json()).files || []) {
      await this.api(`${DRIVE}/files/${f.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) });
    }
  }

  async api(url, opts = {}) {
    const doFetch = async () => fetch(url, {
      signal: AbortSignal.timeout(url.startsWith(UPLOAD) ? 120_000 : 30_000), // เน็ตค้าง → ไม่รอตลอดไป
      ...opts,
      headers: { ...(opts.headers || {}), Authorization: `Bearer ${await this.auth.token()}` },
    });
    let r = await doFetch();
    if (r.status === 401) { this.auth.accessToken = null; r = await doFetch(); }
    if (!r.ok) {
      const t = await r.text().catch(() => '');
      const e = new Error(`Drive ${r.status}: ${t.slice(0, 300)}`);
      e.status = r.status;
      throw e;
    }
    return r;
  }

  async init() {
    const q = encodeURIComponent(`name='${this.folderName}' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
    const found = await (await this.api(`${DRIVE}/files?q=${q}&fields=files(id)`)).json();
    if (found.files?.length) {
      this.folderId = found.files[0].id;
    } else {
      const created = await (await this.api(`${DRIVE}/files?fields=id`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: this.folderName, mimeType: 'application/vnd.google-apps.folder' }),
      })).json();
      this.folderId = created.id;
    }
    // ทำพร้อมกัน (เดิมทีละคำขอ → เปิดโปรแกรมช้า)
    await Promise.all(Object.entries(DRIVE_FOLDERS).map(async ([key, name]) => { this.sub[key] = await this.ensureFolder(name, this.folderId); }));
    // อ่านรายชื่อไฟล์ข้อมูล: ในโฟลเดอร์ย่อย + ที่ยังอยู่ชั้นนอก (แบบเก่า) → ย้ายเข้าโฟลเดอร์ที่ถูกต้อง
    const scan = async parent => {
      const found = [];
      let pageToken = '';
      do {
        const q2 = encodeURIComponent(`'${parent}' in parents and trashed=false and mimeType!='application/vnd.google-apps.folder'`);
        const j = await (await this.api(`${DRIVE}/files?q=${q2}&fields=nextPageToken,files(id,name)&pageSize=1000${pageToken ? `&pageToken=${pageToken}` : ''}`)).json();
        found.push(...(j.files || []));
        pageToken = j.nextPageToken || '';
      } while (pageToken);
      return found;
    };
    const [sys, chats, tasks, top] = await Promise.all([scan(this.sub.system), scan(this.sub.chats), scan(this.sub.tasks), scan(this.folderId)]);
    for (const f of [...sys, ...chats, ...tasks]) this.ids.set(f.name, f.id);
    let moved = 0;
    for (const f of top) {
      if (!f.name.endsWith('.json')) continue;
      if (this.ids.has(f.name)) continue; // มีในโฟลเดอร์ใหม่แล้ว (ไม่ควรเกิด) — ใช้ตัวใหม่
      try {
        await this.api(`${DRIVE}/files/${f.id}?addParents=${this.sub[folderKeyFor(f.name)]}&removeParents=${this.folderId}&fields=id`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        moved++;
      } catch (e) { log('drive move', f.name, e.message); }
      this.ids.set(f.name, f.id);
    }
    if (moved) log('drive: moved', moved, 'files into subfolders');
    this.ready = true;
  }

  // ผลงานของเครื่องมือ Claude Code → VeloAgent/ClaudeTools/<relPath> (เขียนทับถ้ามีชื่อเดิม)
  async putTool(relPath, data) {
    const parts = String(relPath).split('/').filter(Boolean);
    const fname = parts.pop();
    let parent = await this.ensureFolder('ClaudeTools', this.folderId);
    for (const p of parts) parent = await this.ensureFolder(p, parent);
    const mime = mimeOf(fname);
    const query = encodeURIComponent(`name='${q(fname)}' and '${parent}' in parents and trashed=false`);
    const existing = (await (await this.api(`${DRIVE}/files?q=${query}&fields=files(id)`)).json()).files?.[0]?.id;
    if (existing) {
      await this.api(`${UPLOAD}/files/${existing}?uploadType=media`, { method: 'PATCH', headers: { 'Content-Type': mime }, body: data });
      return existing;
    }
    const boundary = 'velo' + crypto.randomBytes(8).toString('hex');
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: fname, parents: [parent] })}\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`),
      data, Buffer.from(`\r\n--${boundary}--`),
    ]);
    return (await (await this.api(`${UPLOAD}/files?uploadType=multipart&fields=id`, { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body })).json()).id;
  }

  // พื้นที่ของบัญชี (Gmail + Photos + Drive ใช้ร่วมกัน) — limit ไม่มี = ไม่จำกัด
  async quota() {
    const j = await (await this.api(`${DRIVE}/about?fields=storageQuota`)).json();
    const s = j.storageQuota || {};
    const limit = s.limit ? Number(s.limit) : null;
    const usage = Number(s.usage || 0);
    return { limit, usage, inDrive: Number(s.usageInDrive || 0), inTrash: Number(s.usageInDriveTrash || 0), pct: limit ? Math.round((usage / limit) * 1000) / 10 : 0 };
  }

  async get(name) {
    const id = this.ids.get(safe(name));
    if (!id) return null;
    return (await this.api(`${DRIVE}/files/${id}?alt=media`)).text();
  }

  async put(name, text) {
    const n = safe(name);
    const id = this.ids.get(n);
    if (id) {
      await this.api(`${UPLOAD}/files/${id}?uploadType=media`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: text,
      });
      return;
    }
    const boundary = 'velo' + crypto.randomBytes(8).toString('hex');
    const body =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
      JSON.stringify({ name: n, parents: [this.sub[folderKeyFor(n)] || this.folderId], mimeType: 'application/json' }) +
      `\r\n--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${text}\r\n--${boundary}--`;
    const j = await (await this.api(`${UPLOAD}/files?uploadType=multipart&fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    })).json();
    this.ids.set(n, j.id);
  }

  async del(name) {
    const n = safe(name);
    const id = this.ids.get(n);
    if (!id) return;
    await this.api(`${DRIVE}/files/${id}`, { method: 'DELETE' }).catch(e => { if (e.status !== 404) throw e; });
    this.ids.delete(n);
  }

  async list() {
    return [...this.ids.keys()];
  }
}

// ---------------- Repo: แคชในหน่วยความจำ + เขียนเป็นชุด (ลดการเขียนดิสก์/เรียก API) ----------------
const EMPTY_INDEX = () => ({
  projects: [{ id: 'general', name: 'ทั่วไป', created: Date.now() }],
  chats: [],
  artifacts: [],
});


// ---------------- Repo: แคชในหน่วยความจำ + เขียนเป็นชุด + ทางสำรองเมื่อ Drive ใช้ไม่ได้ ----------------
// ปกติ: เขียนขึ้น Drive ทุก 15 วิ ไม่มีสำเนาในเครื่อง (ยกเว้น mirror ของ index/memory ไม่กี่ KB)
// Drive ใช้ไม่ได้ (เน็ตหลุด / สิทธิ์หมด / พื้นที่เต็ม): เขียนลงคิว outbox บน D: ทันที → ส่งขึ้นเองเมื่อกลับมาใช้ได้ แล้วลบทิ้ง
const SYSTEM_DOCS = new Set(['index.json', 'memory.json']);
const DEL = '__del__'; // ป้ายลบที่รอส่ง (ลบตอนออฟไลน์)

export class DriveUnavailableError extends Error {
  constructor(name) {
    super(`ข้อมูล "${name}" อยู่บน Google Drive — ตอนนี้เชื่อมต่อ Drive ไม่ได้ จะเปิดได้เมื่อเชื่อมต่อกลับมา`);
    this.code = 'DRIVE_UNAVAILABLE';
  }
}

export class Repo {
  constructor(store, pendingStore, kind, mirrorStore = null) {
    this.store = store;
    this.pending = pendingStore; // คิว outbox (Drive เท่านั้น)
    this.mirror = mirrorStore;   // สำเนา index/memory (Drive เท่านั้น)
    this.kind = kind;
    this.docs = new Map();
    this.dirty = new Set();
    this.deleted = new Set();
    this.lastError = null;
    this.flushing = null;
    this.online = kind !== 'drive';   // อ่านจาก Drive ได้
    this.writable = kind !== 'drive'; // เขียนขึ้น Drive ได้ (พื้นที่เต็ม = อ่านได้แต่เขียนไม่ได้)
    this.loadedOffline = new Set(); // index/memory ที่โหลดจาก mirror → ต้องรวมกับของบน Drive ก่อนส่งขึ้น
    this.offlineBase = new Map();   // ฉบับ mirror ตอนเปิด (ใช้รู้ว่าผู้ใช้ลบอะไรไปตอนออฟไลน์)
    this.health = { state: kind === 'drive' ? 'unknown' : 'local', message: '', since: Date.now(), checkedAt: 0, quota: null, outbox: 0 };
    this.onHealth = null; // (prev, next) => void
  }

  setHealth(state, message = '', extra = {}) {
    const prev = this.health;
    const changed = prev.state !== state;
    this.health = { ...prev, ...extra, state, message, checkedAt: Date.now(), since: changed ? Date.now() : prev.since };
    if (changed) {
      log('drive health:', prev.state, '->', state, message);
      try { this.onHealth?.(prev, this.health); } catch (e) { log('onHealth', e.message); }
    }
  }

  wentOffline(e) {
    const kind = classifyDriveError(e);
    this.writable = false;
    if (kind !== 'full') this.online = false;
    this.lastError = e.message;
    this.setHealth(kind, e.message);
    return kind;
  }

  async init() {
    if (this.kind !== 'drive') {
      await this.store.init();
    } else {
      try {
        await this.store.init();
        this.online = this.writable = true;
      } catch (e) {
        this.wentOffline(e); // เปิดโปรแกรมต่อได้ — ข้อมูลใหม่เข้าคิวบน D:
      }
      if (this.writable) await this.replay();
    }
    [this.index, this.memory] = await Promise.all([
      this.load('index.json', EMPTY_INDEX),
      this.load('memory.json', () => ({ items: [] })),
    ]);
    await this.countOutbox();
  }

  async countOutbox() {
    this.health.outbox = this.pending ? (await this.pending.list()).length : 0;
    return this.health.outbox;
  }

  async load(name, fallback) {
    if (this.docs.has(name)) return this.docs.get(name);
    let text = null;
    if (this.pending) {
      text = await this.pending.get(name); // ฉบับในคิว = ใหม่กว่าบน Drive
      if (text == null && (await this.pending.get(DEL + name)) != null) return null;
    }
    if (text == null) {
      if (this.kind !== 'drive' || this.online) {
        try { text = await this.store.get(name); }
        catch (e) {
          if (this.kind !== 'drive') throw e;
          this.wentOffline(e);
        }
      }
      if (text == null && this.kind === 'drive' && !this.online) {
        if (SYSTEM_DOCS.has(name) && this.mirror) {
          text = await this.mirror.get(name);
          this.loadedOffline.add(name);
          if (text) { try { this.offlineBase.set(name, JSON.parse(text)); } catch { /* ignore */ } }
        } else if (!SYSTEM_DOCS.has(name)) {
          // ไม่สร้างเอกสารเปล่ามาทับของจริงบน Drive
          throw new DriveUnavailableError(name);
        }
      }
    }
    let doc = null;
    if (text != null) { try { doc = JSON.parse(text); } catch { doc = null; } }
    if (doc == null && fallback) {
      doc = fallback();
      if (this.kind === 'drive' && !this.online && SYSTEM_DOCS.has(name)) this.loadedOffline.add(name);
    }
    if (doc != null) this.docs.set(name, doc);
    return doc;
  }

  set(name, doc) {
    this.docs.set(name, doc);
    this.deleted.delete(name);
    this.dirty.add(name);
  }

  touch(name) { this.dirty.add(name); }

  remove(name) {
    this.docs.delete(name);
    this.dirty.delete(name);
    this.deleted.add(name);
  }

  async queue(name, text) {
    await this.pending.put(name, text);
    await this.pending.del(DEL + name);
  }

  async flush(final = false) {
    if (this.flushing) { await this.flushing; if (!final) return; }
    this.flushing = (async () => {
      const drive = this.kind === 'drive';
      for (const name of [...this.deleted]) {
        if (drive && !this.writable) {
          await this.pending.del(name);
          await this.pending.put(DEL + name, '{}');
          this.deleted.delete(name);
          continue;
        }
        try { await this.store.del(name); await this.pending?.del(name); this.deleted.delete(name); }
        catch (e) { this.lastError = e.message; if (drive) this.wentOffline(e); }
      }
      for (const name of [...this.dirty]) {
        const doc = this.docs.get(name);
        if (!doc) { this.dirty.delete(name); continue; }
        const text = JSON.stringify(doc);
        if (drive && SYSTEM_DOCS.has(name) && this.mirror) await this.mirror.put(name, text).catch(() => {});
        if (drive && (!this.writable || this.loadedOffline.has(name))) {
          await this.queue(name, text); // Drive ใช้ไม่ได้ → เข้าคิวบน D: ทันที (ไม่รอปิดโปรแกรม)
          this.dirty.delete(name);
          continue;
        }
        try {
          await this.store.put(name, text);
          this.dirty.delete(name);
          this.lastError = null;
        } catch (e) {
          this.lastError = e.message;
          log('flush failed', name, e.message);
          if (drive) { this.wentOffline(e); await this.queue(name, text); this.dirty.delete(name); }
        }
      }
      if (drive) await this.countOutbox();
    })();
    try { await this.flushing; } finally { this.flushing = null; }
  }

  // ส่งคิวขึ้น Drive (เรียกเมื่อ Drive กลับมาใช้ได้) — ส่งสำเร็จแล้วลบไฟล์ในคิว
  async replay() {
    if (this.kind !== 'drive' || !this.pending || !this.writable) return 0;
    // index/memory ที่แก้ตอนออฟไลน์: รวมกับฉบับบน Drive ก่อน ไม่ให้ทับรายการที่ Drive มีแต่เครื่องไม่รู้
    for (const name of [...this.loadedOffline]) {
      const remoteText = await this.store.get(name);
      let remote = null;
      try { remote = remoteText ? JSON.parse(remoteText) : null; } catch { remote = null; }
      const localText = await this.pending.get(name);
      const local = this.docs.get(name) || (localText ? JSON.parse(localText) : null);
      const merged = mergeDoc(remote, local, this.offlineBase.get(name));
      if (merged) {
        if (this.docs.has(name)) { const d = this.docs.get(name); for (const k of Object.keys(d)) if (!(k in merged)) delete d[k]; Object.assign(d, merged); } else this.docs.set(name, merged);
        await this.queue(name, JSON.stringify(this.docs.get(name)));
      }
      this.loadedOffline.delete(name);
      this.offlineBase.delete(name);
    }
    let sent = 0;
    for (const file of await this.pending.list()) {
      try {
        if (file.startsWith(DEL)) await this.store.del(file.slice(DEL.length));
        else {
          const text = await this.pending.get(file);
          if (text != null) await this.store.put(file, text);
        }
        await this.pending.del(file);
        sent++;
      } catch (e) {
        log('replay failed', file, e.message);
        this.wentOffline(e);
        break;
      }
    }
    if (sent) log('outbox: uploaded', sent, 'files to Drive');
    await this.countOutbox();
    return sent;
  }

  // ตรวจสุขภาพ Drive: เชื่อมได้ไหม + พื้นที่บัญชีเหลือเท่าไร → ถ้ากลับมาได้ ส่งคิวขึ้น
  async checkHealth() {
    if (this.kind !== 'drive') return this.health;
    try {
      if (!this.store.ready) await this.store.init();
      const quota = await this.store.quota();
      this.online = true;
      this.lastError = null;
      const full = quota.limit && quota.usage >= quota.limit;
      this.writable = !full;
      if (this.writable && (this.health.outbox || this.loadedOffline.size)) {
        await this.replay();
        if (!this.writable) { await this.countOutbox(); return this.health; } // ส่งไม่ผ่านอีก
      }
      let state = 'ok';
      let msg = '';
      if (quota.limit) {
        if (quota.usage >= quota.limit) { state = 'full'; msg = 'พื้นที่ Google เต็ม'; }
        else if (quota.pct >= 95) { state = 'critical'; msg = `พื้นที่ Google ใช้ไป ${quota.pct}%`; }
        else if (quota.pct >= 80) { state = 'warn'; msg = `พื้นที่ Google ใช้ไป ${quota.pct}%`; }
      }
      this.setHealth(state, msg, { quota });
    } catch (e) {
      this.wentOffline(e);
    }
    await this.countOutbox();
    return this.health;
  }
}
