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
    const r = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: this.clientId, client_secret: this.clientSecret,
        refresh_token: this.refreshToken, grant_type: 'refresh_token',
      }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(`Google auth: ${j.error_description || j.error}`);
    this.accessToken = j.access_token;
    this.expiry = Date.now() + (j.expires_in || 3600) * 1000;
    return this.accessToken;
  }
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
    for (const [key, name] of Object.entries(DRIVE_FOLDERS)) this.sub[key] = await this.ensureFolder(name, this.folderId);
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
    for (const key of ['system', 'chats', 'tasks']) for (const f of await scan(this.sub[key])) this.ids.set(f.name, f.id);
    let moved = 0;
    for (const f of await scan(this.folderId)) {
      if (!f.name.endsWith('.json')) continue;
      if (this.ids.has(f.name)) continue; // มีในโฟลเดอร์ใหม่แล้ว (ไม่ควรเกิด) — ใช้ตัวใหม่
      try {
        await this.api(`${DRIVE}/files/${f.id}?addParents=${this.sub[folderKeyFor(f.name)]}&removeParents=${this.folderId}&fields=id`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        moved++;
      } catch (e) { log('drive move', f.name, e.message); }
      this.ids.set(f.name, f.id);
    }
    if (moved) log('drive: moved', moved, 'files into subfolders');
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

export class Repo {
  constructor(store, pendingStore, kind) {
    this.store = store;
    this.pending = pendingStore; // ใช้เฉพาะ Drive ตอนส่งไม่สำเร็จขณะปิดโปรแกรม
    this.kind = kind;
    this.docs = new Map();
    this.dirty = new Set();
    this.deleted = new Set();
    this.lastError = null;
    this.flushing = null;
  }

  async init() {
    await this.store.init();
    if (this.pending && this.kind === 'drive') {
      for (const name of await this.pending.list()) {
        const text = await this.pending.get(name);
        if (text != null) {
          await this.store.put(name, text);
          await this.pending.del(name);
          log('uploaded pending', name);
        }
      }
    }
    this.index = await this.load('index.json', EMPTY_INDEX);
    this.memory = await this.load('memory.json', () => ({ items: [] }));
  }

  async load(name, fallback) {
    if (this.docs.has(name)) return this.docs.get(name);
    const text = await this.store.get(name);
    let doc = null;
    if (text != null) { try { doc = JSON.parse(text); } catch { doc = null; } }
    if (doc == null && fallback) doc = fallback();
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

  async flush(final = false) {
    if (this.flushing) { await this.flushing; if (!final) return; }
    this.flushing = (async () => {
      for (const name of [...this.deleted]) {
        try { await this.store.del(name); this.deleted.delete(name); } catch (e) { this.lastError = e.message; }
      }
      for (const name of [...this.dirty]) {
        const doc = this.docs.get(name);
        if (!doc) { this.dirty.delete(name); continue; }
        const text = JSON.stringify(doc);
        try {
          await this.store.put(name, text);
          this.dirty.delete(name);
          this.lastError = null;
        } catch (e) {
          this.lastError = e.message;
          log('flush failed', name, e.message);
          if (final && this.pending) { await this.pending.put(name, text); this.dirty.delete(name); }
        }
      }
    })();
    try { await this.flushing; } finally { this.flushing = null; }
  }
}
