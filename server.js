// VeloAgent — เซิร์ฟเวอร์บนเครื่อง (Node.js ล้วน ไม่มี dependency) + เปิดหน้าต่างแอปด้วย Edge
import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import {
  loadSettings, saveSettings, loadSecrets, saveSecrets, log,
  DATA_DIR, PENDING_DIR, LOCAL_DIR, APPDATA_DIR, OUTBOX_DIR, MIRROR_DIR, WORK_DIR,
} from './lib/config.js';
import { LocalStore, DriveStore, GoogleAuth, Repo } from './lib/storage.js';
import { detectAll, geminiApi, agy, claudeCli, ollama } from './lib/providers.js';
import { detectCodex, codex, codexModel } from './lib/codex.js';
import { claudeQuota, codexLimits, useOf, probeClaude } from './lib/quota.js';
import { hw, hwUpdate, lowerOllamaPriority } from './lib/hwguard.js';
import { Engine, newId } from './lib/engine.js';
import { makeT } from './lib/i18n.js';
import { exportMemory, memoryMarkdown, GLOBAL_TARGETS } from './lib/memexport.js';
import { Assistant, BUILDERS, WORKSPACE_ROOT, findGeminiApp } from './lib/assistant.js';
import { launchBuilder, builderSpec, detectApps, Observer, exportWork } from './lib/builders.js';
import { archiveTask, restoreTask, saveArtifactWork, deleteArtifactWork, saveWorkFile, tempDir } from './lib/works.js';
import { Conductor } from './lib/conductor.js';
import { syncToolOutputs } from './lib/toolsync.js';
import { interpret, ACTIONS } from './lib/operator.js';
import { proofCheck } from './lib/verify.js';
import { list as listCheckpoints } from './lib/checkpoint.js';
import { ensurePyEnv, pyenv } from './lib/pyenv.js';
import { runAgyBuilder, agyBuilderModel } from './lib/agybuilder.js';
import { runApiBuilder, apiBuilderModel } from './lib/apibuilder.js';
import { docxText, pdfPages } from './lib/zip.js';
import { findInstalledApps, listWindows, captureScreen, launchApp } from './lib/computer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = 4790;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const EMBEDDED = process.env.VELO_EMBEDDED === '1'; // รันภายในโปรแกรม Electron
const NO_WINDOW = EMBEDDED || process.argv.includes('--no-window');

let settings = loadSettings();
let repo = null;
const t = makeT(() => settings.uiLang || 'th');
const engine = new Engine(() => repo, () => settings, t);
const assistant = new Assistant(engine, () => repo, () => settings, t);
const observer = new Observer(() => repo, task => assistant.save(task));
// ผู้คุมตรวจงานอัตโนมัติเมื่อไฟล์หยุดเปลี่ยน (เฉพาะเมื่อมี AI ในเครื่อง — ไม่เสีย token)
observer.onIdle = async task => {
  if (settings.autoReview === false || !assistant.localModel()) return;
  if (conductor.missionFor(task.id)) return; // งานที่ศูนย์คุมงานรับไปแล้ว ศูนย์คุมงานตรวจเองทุกรอบ (กันตรวจซ้อน/ปิดงานเองตอนผู้ใช้เปิดไฟล์ดู)
  const last = (task.reviews || []).at(-1);
  if ((task.reviews || []).length >= (settings.maxRounds || 3) + 3) return; // กันวนไม่รู้จบ
  void last;
  const review = await assistant.reviewWork(task);
  // โหมดอัตโนมัติ: ตรวจผ่าน → ปิดงาน แล้วสกัดบทเรียน (ความจำยังรอผู้ใช้อนุมัติ)
  // ปิดงานเอง (ย้ายไฟล์ขึ้น Drive) เฉพาะเมื่อผู้ใช้เปิด autoFinish — ค่าเริ่มต้นเก็บไฟล์ไว้ในเครื่องให้เปิดดูได้ก่อน
  if (settings.autoPilot && settings.autoFinish === true && review.pass && task.status === 'building') {
    await finishTask(task);
    assistant.learnFromTask(task).catch(e => log('auto learn', e.message));
  }
};
// ปิดงาน → ย้ายไฟล์งานขึ้น Drive (ชิ้นงาน/<หมวด>/) แล้วเอาโฟลเดอร์ในเครื่องไปถังขยะ (เฉพาะเมื่อเก็บข้อมูลบน Drive)
async function finishTask(task) {
  assistant.finish(task);
  try {
    if (await archiveTask(repo, task)) { delete task.archiveError; assistant.save(task); }
  } catch (e) {
    log('archive failed', task.id, e.message);
    task.archiveError = e.message; // ไฟล์ในเครื่องยังอยู่ครบ
    assistant.save(task);
  }
}

// ครั้งแรกหลังอัปเดต: คัดลอก Artifact และงานที่เสร็จแล้วขึ้น ชิ้นงาน/ บน Drive (งานเก่าไม่ลบไฟล์ในเครื่อง)
async function backfillWorks() {
  if (repo.kind !== 'drive') return;
  let n = 0;
  for (const meta of repo.index.artifacts || []) {
    if (meta.driveFile) continue;
    const a = await repo.load(`artifact_${meta.id}.json`);
    if (!a?.content) continue;
    meta.driveFile = await saveArtifactWork(repo, meta, a.content);
    n++;
  }
  for (const m of repo.index.tasks || []) {
    if (m.status !== 'done') continue;
    const task = await repo.load(`task_${m.id}.json`);
    if (!task || task.archive) continue;
    if (await archiveTask(repo, task, { removeLocal: false })) { assistant.save(task); n++; }
  }
  if (n) { repo.touch('index.json'); log('backfill works', n); }
}

// ศูนย์คุมงาน: AI ในเครื่องเดินคิวภารกิจเอง (สร้าง → ตรวจ → แก้ จนผ่าน)
const conductor = new Conductor({ assistant, getRepo: () => repo, getSettings: () => settings, t, finishTask });

const running = new Map(); // chatId -> AbortController
let oauthPending = null;

// ---------------- เปิดหน้าต่างแอป ----------------
function startCmd(cmdline) {
  spawn('cmd.exe', ['/d', '/c', cmdline], { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true }).unref();
}

function openWindow() {
  if (NO_WINDOW) return;
  startCmd(`start "" msedge --app=${ORIGIN}/ || start "" ${ORIGIN}/`);
}

// ---------------- Storage ----------------
async function makeRepo() {
  if (settings.storage === 'drive') {
    const sec = await loadSecrets();
    if (settings.driveClientId && sec.driveClientSecret && sec.driveRefreshToken) {
      const auth = new GoogleAuth({ clientId: settings.driveClientId, clientSecret: sec.driveClientSecret, refreshToken: sec.driveRefreshToken });
      migrateOldPending();
      const r = new Repo(new DriveStore(auth), new LocalStore(OUTBOX_DIR), 'drive', new LocalStore(MIRROR_DIR));
      r.onHealth = onDriveHealth;
      await r.init(); // Drive ล่มก็เปิดได้ — ข้อมูลใหม่เข้าคิวบน D:
      return r;
    }
    settings.storage = 'local';
    saveSettings(settings);
  }
  const r = new Repo(new LocalStore(DATA_DIR), null, 'local');
  await r.init();
  return r;
}

// คิวรุ่นเก่าอยู่บน C: (%LOCALAPPDATA%\VeloAgent\pending) → ย้ายไปคิวใหม่บน D:
function migrateOldPending() {
  if (path.resolve(PENDING_DIR) === path.resolve(OUTBOX_DIR) || !fs.existsSync(PENDING_DIR)) return;
  fs.mkdirSync(OUTBOX_DIR, { recursive: true });
  for (const f of fs.readdirSync(PENDING_DIR)) {
    const dst = path.join(OUTBOX_DIR, f);
    if (!fs.existsSync(dst)) fs.copyFileSync(path.join(PENDING_DIR, f), dst);
    fs.unlinkSync(path.join(PENDING_DIR, f));
  }
}

// ---------------- สถานะฮาร์ดแวร์ระบบ (GPU / CPU / RAM) ----------------
// ใช้ nvml.dll ผ่าน koffi โดยตรง (ไม่เปิด subprocess → ไม่มีหน้าต่าง CMD/PowerShell เด้ง และอ่านได้ใน <0.1ms)
// หาก nvml.dll ยังไม่พร้อมหรือการ์ดจอสลับโหมดพัก (Optimus) จะลองใหม่เป็นระยะ และมี fallback ไป nvidia-smi.exe (windowsHide: true)
const require = createRequire(import.meta.url);
let prevCpuSnap = null;
let sysStatsCache = { ts: 0, data: null };
let nvmlState = null; // null = ยังไม่ลอง | object = พร้อมใช้
let nvmlNextRetryAt = 0;
let nvmlLoggedErr = false;

function initNvml() {
  if (nvmlState) return nvmlState;
  if (Date.now() < nvmlNextRetryAt) return null;
  try {
    const koffi = require('koffi');
    const dllPath = [
      'C:\\Windows\\System32\\nvml.dll',
      'C:\\Program Files\\NVIDIA Corporation\\NVSMI\\nvml.dll',
    ].find(p => fs.existsSync(p));
    if (!dllPath) {
      nvmlNextRetryAt = Date.now() + 60_000;
      return null;
    }
    const lib = koffi.load(dllPath);
    const nvmlInit = lib.func('int nvmlInit_v2()');
    const initRc = nvmlInit();
    if (initRc !== 0) {
      if (!nvmlLoggedErr) { nvmlLoggedErr = true; log('nvml init_v2 code', initRc); }
      nvmlNextRetryAt = Date.now() + 15_000;
      return null;
    }
    const getHandle = lib.func('int nvmlDeviceGetHandleByIndex_v2(uint32 index, _Out_ void **device)');
    const devOut = [null];
    const hRc = getHandle(0, devOut);
    if (hRc !== 0 || !devOut[0]) {
      if (!nvmlLoggedErr) { nvmlLoggedErr = true; log('nvml getHandle code', hRc); }
      nvmlNextRetryAt = Date.now() + 15_000;
      return null;
    }
    const Util = koffi.types.nvmlUtilization_t || koffi.struct('nvmlUtilization_t', { gpu: 'uint32', memory: 'uint32' });
    const Mem = koffi.types.nvmlMemory_t || koffi.struct('nvmlMemory_t', { total: 'uint64', free: 'uint64', used: 'uint64' });
    void Util; void Mem;
    const getName = lib.func('int nvmlDeviceGetName(void *device, _Out_ uint8_t *name, uint32 length)');
    const getUtil = lib.func('int nvmlDeviceGetUtilizationRates(void *device, _Out_ nvmlUtilization_t *util)');
    const getTemp = lib.func('int nvmlDeviceGetTemperature(void *device, int sensorType, _Out_ uint32 *temp)');
    const getMem = lib.func('int nvmlDeviceGetMemoryInfo(void *device, _Out_ nvmlMemory_t *mem)');
    const nameBuf = Buffer.alloc(96);
    const gpuName = getName(devOut[0], nameBuf, 96) === 0 ? nameBuf.toString('utf8').replace(/\0.*$/, '').trim() : 'NVIDIA GPU';
    nvmlState = { dev: devOut[0], gpuName, getUtil, getTemp, getMem };
    nvmlLoggedErr = false;
    return nvmlState;
  } catch (e) {
    if (!nvmlLoggedErr) { nvmlLoggedErr = true; log('nvml init error', e.message); }
    nvmlNextRetryAt = Date.now() + 30_000;
    return null;
  }
}

function readCpuPct() {
  const cpus = os.cpus() || [];
  let idle = 0, total = 0;
  for (const c of cpus) {
    idle += c.times.idle;
    total += c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq;
  }
  let pct = 0;
  if (prevCpuSnap && total > prevCpuSnap.total) {
    const dIdle = idle - prevCpuSnap.idle;
    const dTotal = total - prevCpuSnap.total;
    pct = Math.max(0, Math.min(100, Math.round((1 - dIdle / dTotal) * 100)));
  }
  prevCpuSnap = { idle, total };
  return { pct, cores: cpus.length, model: (cpus[0]?.model || '').trim() };
}

function readGpuStatsNvml() {
  const nv = initNvml();
  if (!nv) return null;
  try {
    const util = {};
    const temp = [0];
    const mem = {};
    const uRc = nv.getUtil(nv.dev, util);
    const tRc = nv.getTemp(nv.dev, 0, temp);
    const mRc = nv.getMem(nv.dev, mem);
    // NVML_ERROR_GPU_IS_LOST (15) หรือ error อื่นทั้งหมด → รีเซ็ตให้ init ใหม่รอบหน้า
    if (uRc !== 0 && tRc !== 0 && mRc !== 0) {
      if (uRc === 15 || tRc === 15 || mRc === 15) nvmlState = null;
      return null;
    }
    return {
      name: nv.gpuName,
      pct: uRc === 0 ? Math.max(0, Math.min(100, Math.round(util.gpu || 0))) : 0,
      temp: tRc === 0 ? Math.round(temp[0]) : null,
      vramUsedMb: mRc === 0 ? Math.round(Number(mem.used) / 1048576) : null,
      vramTotalMb: mRc === 0 ? Math.round(Number(mem.total) / 1048576) : null,
    };
  } catch {
    nvmlState = null;
    return null;
  }
}

let nvsmiCache = { ts: 0, data: null };
function readGpuStatsSmiFallback() {
  if (Date.now() - nvsmiCache.ts < 15_000) return Promise.resolve(nvsmiCache.data);
  const smi = [
    'C:\\Windows\\System32\\nvidia-smi.exe',
    'C:\\Program Files\\NVIDIA Corporation\\NVSMI\\nvidia-smi.exe',
  ].find(p => fs.existsSync(p));
  if (!smi) return Promise.resolve(null);
  return new Promise(resolve => {
    let out = '';
    const p = spawn(smi, [
      '--query-gpu=name,utilization.gpu,temperature.gpu,memory.used,memory.total',
      '--format=csv,noheader,nounits',
    ], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const timer = setTimeout(() => { try { p.kill(); } catch { /* ignore */ } }, 3000);
    p.stdout.on('data', d => { out += d; });
    p.on('error', () => { clearTimeout(timer); resolve(null); });
    p.on('close', code => {
      clearTimeout(timer);
      if (code !== 0 || !out.trim()) { nvsmiCache = { ts: Date.now(), data: null }; return resolve(null); }
      const parts = out.trim().split(/\r?\n/)[0].split(',').map(s => s.trim());
      if (parts.length < 5) return resolve(null);
      const num = v => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : null);
      const data = {
        name: parts[0] || 'NVIDIA GPU',
        pct: Math.max(0, Math.min(100, num(parts[1]) ?? 0)),
        temp: num(parts[2]),
        vramUsedMb: num(parts[3]),
        vramTotalMb: num(parts[4]),
      };
      nvsmiCache = { ts: Date.now(), data };
      resolve(data);
    });
  });
}

let pdhCpuState = null; // null = ยังไม่ลอง | false = ใช้ไม่ได้ | object = พร้อมใช้
function readCpuTemp() {
  if (pdhCpuState === false) return null;
  try {
    if (!pdhCpuState) {
      const koffi = require('koffi');
      const pdh = koffi.load('pdh.dll');
      const FmtVal = koffi.types.PDH_FMT_COUNTERVALUE || koffi.struct('PDH_FMT_COUNTERVALUE', { CStatus: 'uint32', doubleValue: 'double' });
      void FmtVal;
      const openQ = pdh.func('uint32 __stdcall PdhOpenQueryW(void*, uintptr_t, _Out_ intptr_t*)');
      const addC = pdh.func('uint32 __stdcall PdhAddEnglishCounterW(intptr_t, str16, uintptr_t, _Out_ intptr_t*)');
      const collect = pdh.func('uint32 __stdcall PdhCollectQueryData(intptr_t)');
      const getV = pdh.func('uint32 __stdcall PdhGetFormattedCounterValue(intptr_t, uint32, _Out_ uint32*, _Out_ PDH_FMT_COUNTERVALUE*)');
      const q = [0];
      if (openQ(null, 0, q) !== 0) { pdhCpuState = false; return null; }
      const c = [0];
      const paths = [
        '\\Thermal Zone Information(\\_TZ.THRM)\\High Precision Temperature',
        '\\Thermal Zone Information(\\_TZ.TZ00)\\High Precision Temperature',
        '\\Thermal Zone Information(\\_TZ.THRM)\\Temperature',
      ];
      let added = false;
      for (const cp of paths) {
        if (addC(q[0], cp, 0, c) === 0) { added = true; break; }
      }
      if (!added) { pdhCpuState = false; return null; }
      pdhCpuState = { q: q[0], c: c[0], collect, getV };
    }
    if (pdhCpuState.collect(pdhCpuState.q) !== 0) return null;
    const v = {};
    const t = [0];
    if (pdhCpuState.getV(pdhCpuState.c, 0x00000200, t, v) !== 0 || v.CStatus !== 0) return null;
    const raw = Number(v.doubleValue);
    // High Precision Temperature มีหน่วยเป็น 0.1 Kelvin (เช่น 3232 = 323.2K = 50.1°C), Temperature เป็น Kelvin
    const c = raw > 1000 ? (raw / 10) - 273.15 : raw - 273.15;
    if (!Number.isFinite(c) || c <= 0 || c >= 130) return null;
    return Math.round(c);
  } catch {
    pdhCpuState = false;
    return null;
  }
}

async function getSystemStats() {
  const now = Date.now();
  if (sysStatsCache.data && now - sysStatsCache.ts < 1500) return sysStatsCache.data;
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = Math.max(0, totalMem - freeMem);
  const totalGb = +(totalMem / (1024 ** 3)).toFixed(1);
  const usedGb = +(usedMem / (1024 ** 3)).toFixed(1);
  const ramPct = totalMem ? Math.round((usedMem / totalMem) * 100) : 0;

  const cpu = readCpuPct();
  const cpuTemp = readCpuTemp();
  const gpu = readGpuStatsNvml() || await readGpuStatsSmiFallback();
  const data = {
    ts: Date.now(),
    gpu,
    cpu: { pct: cpu.pct, temp: cpuTemp, cores: cpu.cores, model: cpu.model },
    ram: { pct: ramPct, usedGb, totalGb },
  };
  sysStatsCache = { ts: Date.now(), data };
  return data;
}

// ---------------- สุขภาพ Drive: ตรวจทุก 10 นาที (มีปัญหา: ทุก 1 นาที) ----------------
const HEALTH_MSG = {
  offline: 'เชื่อมต่อ Google Drive ไม่ได้ (เน็ตหลุด) — งานใหม่เก็บไว้ชั่วคราวบนไดรฟ์ D: แล้วจะส่งขึ้นเองเมื่อเน็ตกลับมา',
  auth: 'สิทธิ์เข้าถึง Google Drive หมดอายุหรือถูกถอน — ไปที่ ตั้งค่า แล้วเชื่อม Drive ใหม่ ระหว่างนี้งานเก็บไว้บนไดรฟ์ D:',
  full: 'พื้นที่ Google เต็ม — Drive ไม่รับไฟล์ใหม่ งานใหม่เก็บไว้บนไดรฟ์ D: ลบไฟล์ใน Drive/Gmail/Photos แล้วระบบจะส่งขึ้นเอง',
  critical: 'พื้นที่ Google ใกล้เต็มมาก (เกิน 95%) — ควรลบไฟล์ใน Drive/Gmail/Photos ก่อนเต็ม',
  warn: 'พื้นที่ Google ใช้ไปเกิน 80% แล้ว',
  busy: 'Google Drive ขัดข้องชั่วคราว — งานเก็บไว้บนไดรฟ์ D: แล้วจะส่งขึ้นเอง',
  error: 'ส่งข้อมูลขึ้น Google Drive ไม่สำเร็จ — งานเก็บไว้บนไดรฟ์ D: แล้วจะลองใหม่',
  ok: 'Google Drive กลับมาใช้ได้แล้ว — ส่งงานที่ค้างขึ้นเรียบร้อย',
};
let healthTimer = null;
function onDriveHealth(prev, next) {
  next.notice = HEALTH_MSG[next.state] || '';
  next.noticeId = Date.now(); // ให้หน้าจอรู้ว่ามีเรื่องใหม่ต้องแจ้ง (แจ้งครั้งเดียวต่อการเปลี่ยนสถานะ)
  if (next.state === 'ok' && prev.state === 'unknown') next.notice = ''; // เปิดโปรแกรมปกติ ไม่ต้องแจ้ง
  if (next.state === 'ok' && prev.state !== 'unknown') backfillWorks().catch(e => log('backfill after recovery', e.message));
  scheduleHealth();
}
function scheduleHealth(ms) {
  clearTimeout(healthTimer);
  const bad = repo?.health && !['ok', 'warn', 'local', 'unknown'].includes(repo.health.state);
  healthTimer = setTimeout(runHealth, ms ?? (bad ? 60_000 : 600_000));
  healthTimer.unref?.();
}
async function runHealth() {
  try { if (repo?.kind === 'drive') await repo.checkHealth(); } catch (e) { log('health', e.message); }
  await runToolSync();
  scheduleHealth();
}
// ผลงานของเครื่องมือ Claude Code → Drive (ทุกครั้งที่ตรวจสุขภาพและ Drive เขียนได้)
let toolSyncing = null;
async function runToolSync() {
  if (toolSyncing || repo?.kind !== 'drive' || !repo.writable) return toolSyncing;
  toolSyncing = syncToolOutputs(repo, { workspaceRoot: WORKSPACE_ROOT, extraDirs: settings.toolSyncDirs || [] })
    .catch(e => { log('toolsync', e.message); return { error: e.message }; })
    .finally(() => { toolSyncing = null; });
  return toolSyncing;
}
function healthView() {
  const h = repo?.health || {};
  return { state: h.state, message: h.message, notice: h.notice || '', noticeId: h.noticeId || 0, since: h.since, checkedAt: h.checkedAt,
    quota: h.quota, outbox: h.outbox || 0, outboxDir: OUTBOX_DIR, writable: repo?.writable, online: repo?.online };
}

// ---------------- helpers ----------------
function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let b = '';
    req.setEncoding('utf-8');
    req.on('data', c => { b += c; if (b.length > 25_000_000) req.destroy(); });
    req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch { reject(new Error('JSON ไม่ถูกต้อง')); } });
    req.on('error', reject);
  });
}

async function publicState() {
  const sec = await loadSecrets();
  if (ollama.installed && !ollama.models.length) {
    await ollama.loadModels().catch(() => {});
  }
  return {
    settings: { ...settings },
    connections: {
      claudeCli: claudeCli.path,
      agy: agy.path,
      chatgpt: codex.path && codex.loggedIn ? codex.path : null, // ChatGPT ผ่าน Codex (บัญชี ChatGPT)
      geminiKey: sec.geminiApiKey ? '••••' + sec.geminiApiKey.slice(-4) : '',
      drive: Boolean(sec.driveRefreshToken),
    },
    storage: { kind: repo.kind, lastError: repo.lastError, pendingWrites: repo.dirty.size, localDir: DATA_DIR, settingsDir: APPDATA_DIR, health: healthView(),
      worksUrl: repo.kind === 'drive' && repo.store.sub?.works ? `https://drive.google.com/drive/folders/${repo.store.sub.works}` : null },
    catalog: engine.catalog(),
    projects: repo.index.projects,
    tasks: [...(repo.index.tasks || [])].sort((a, b) => b.updated - a.updated),
    roles: { planner: assistant.roleLabel('planner'), controller: assistant.roleLabel('controller'), research: assistant.roleLabel('research'), writer: assistant.roleLabel('writer'), supervisor: assistant.roleLabel('supervisor') },
    local: { installed: ollama.installed, available: ollama.available, models: ollama.models, model: assistant.localModel() },
    workspaceRoot: WORKSPACE_ROOT,
    geminiApp: findGeminiApp(),
    apps: detectApps(),
    chats: [...repo.index.chats].sort((a, b) => b.updated - a.updated),
    supervisorLessons: (repo.index.supervisorLessons || []).length,
  };
}

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf' };

// ---------------- ping / ปิดตัวเองเมื่อปิดหน้าต่าง ----------------
let lastPing = 0;
setInterval(async () => {
  if (!EMBEDDED && lastPing && Date.now() - lastPing > 180_000 && running.size === 0) {
    log('no window for 3 min — shutting down');
    await shutdown();
  }
}, 30_000).unref();

setInterval(() => { repo?.flush().catch(e => log('flush', e.message)); }, 15_000).unref();

async function shutdown(exit = true) {
  try { await repo?.flush(true); } catch (e) { log('final flush', e.message); }
  if (exit) process.exit(0);
}
globalThis.veloShutdown = shutdown;
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

// ---------------- routes ----------------
async function handle(req, res) {
  // ป้องกันเว็บอื่นสั่งงาน: รับเฉพาะ host ของเครื่องนี้ และ origin ของตัวเอง
  const host = req.headers.host || '';
  if (host !== `127.0.0.1:${PORT}` && host !== `localhost:${PORT}`) return json(res, 403, { error: 'forbidden host' });
  if (req.method !== 'GET' && req.headers.origin && req.headers.origin !== ORIGIN && req.headers.origin !== `http://localhost:${PORT}`) {
    return json(res, 403, { error: 'forbidden origin' });
  }

  const url = new URL(req.url, ORIGIN);
  const p = url.pathname;
  const seg = p.split('/').filter(Boolean);

  if (p === '/oauth/callback') return oauthCallback(url, res);
  if (!p.startsWith('/api/')) return serveStatic(p, res);

  if (p === '/api/ping') { lastPing = Date.now(); return json(res, 200, { ok: true }); }
  if (p === '/api/workspaces/open' && req.method === 'POST') {
    fs.mkdirSync(WORKSPACE_ROOT, { recursive: true });
    spawn('explorer.exe', [WORKSPACE_ROOT], { detached: true, stdio: 'ignore' }).unref();
    return json(res, 200, { ok: true, dir: WORKSPACE_ROOT });
  }
  if (p === '/api/computer/status' && req.method === 'GET') {
    const apps = findInstalledApps();
    let plugins = [];
    try {
      const cj = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude.json'), 'utf-8'));
      plugins = Object.keys(cj.mcpServers || {});
    } catch { /* ignore */ }
    return json(res, 200, {
      enabled: Boolean(settings.computerControl),
      pluginsEnabled: settings.computerPlugins !== false,
      appCount: apps.length,
      spss: apps.find(a => /spss/i.test(a.name))?.target || null,
      apps: apps.slice(0, 40),
      plugins,
      windows: listWindows().length,
    });
  }
  if (p === '/api/computer/test' && req.method === 'POST') {
    const body = await readBody(req);
    const apps = findInstalledApps();
    const wins = listWindows();
    const shot = await captureScreen(path.join(WORK_DIR, 'computer-test.png'));
    let launched = null;
    if (body.launch) launched = launchApp(body.launch, body.args || []);
    return json(res, 200, {
      ok: true,
      appCount: apps.length,
      spss: apps.find(a => /spss/i.test(a.name))?.target || null,
      windows: wins.length,
      screen: { width: shot.width, height: shot.height, path: shot.path, bytes: shot.base64 ? Math.round(shot.base64.length * 0.75) : 0 },
      launched,
    });
  }
  // ปิดโปรแกรมแบบปกติ (เฉพาะคำขอจากเครื่องนี้) — คืนหน้าต่างแอปที่ Dock ไว้และบันทึกข้อมูลก่อนปิด
  if (p === '/api/app/quit' && req.method === 'POST') {
    json(res, 200, { ok: true });
    setTimeout(() => (globalThis.veloAppQuit ? globalThis.veloAppQuit() : shutdown()), 100);
    return;
  }
  // รีสตาร์ทโปรแกรม (โหลดโค้ดใหม่) — เฉพาะคำขอจากเครื่องนี้
  if (p === '/api/app/restart' && req.method === 'POST') {
    json(res, 200, { ok: true });
    setTimeout(() => (globalThis.veloAppRestart ? globalThis.veloAppRestart() : shutdown()), 100);
    return;
  }
  // ท้าย server.log (วินิจฉัยปัญหาจากหน้าโปรแกรม) — เฉพาะคำขอจากเครื่องนี้
  if (p === '/api/log/tail' && req.method === 'GET') {
    const n = Math.min(2000, Number(url.searchParams.get('n')) || 200);
    const grep = url.searchParams.get('grep') || '';
    let lines = [];
    try { lines = fs.readFileSync(path.join(LOCAL_DIR, 'server.log'), 'utf-8').split(/\r?\n/); } catch { /* ignore */ }
    if (grep) lines = lines.filter(l => l.toLowerCase().includes(grep.toLowerCase()));
    return json(res, 200, { lines: lines.slice(-n) });
  }
  // ทดสอบตัวสร้างงานสำรอง (Antigravity บัญชี Pro / Gemini API) กับงานจริงเล็ก ๆ: Word + PDF ภาษาไทย 1 หน้า
  if (p === '/api/selftest/builders' && req.method === 'GET') return json(res, 200, { ...SELFTEST, pyenv });
  if (p === '/api/selftest/builders' && req.method === 'POST') {
    if (SELFTEST.running) return json(res, 409, { error: 'running' });
    const { engines = ['agy', 'api'] } = await readBody(req);
    runSelftest(engines).catch(e => { SELFTEST.running = false; SELFTEST.error = e.message; });
    return json(res, 200, { ok: true });
  }
  if (p === '/api/state' && req.method === 'GET') return json(res, 200, await publicState());

  // ----- projects -----
  if (p === '/api/projects' && req.method === 'POST') {
    const { name } = await readBody(req);
    if (!name?.trim()) return json(res, 400, { error: t('needProjectName') });
    const proj = { id: newId(), name: name.trim().slice(0, 80), created: Date.now() };
    repo.index.projects.push(proj);
    repo.touch('index.json');
    return json(res, 200, proj);
  }
  if (seg[1] === 'projects' && seg[2] && req.method === 'PATCH') {
    const proj = repo.index.projects.find(x => x.id === seg[2]);
    if (!proj) return json(res, 404, { error: t('projectNotFound') });
    const { name } = await readBody(req);
    if (name?.trim()) proj.name = name.trim().slice(0, 80);
    repo.touch('index.json');
    return json(res, 200, proj);
  }

  // ----- chats -----
  if (p === '/api/chats' && req.method === 'POST') {
    const { projectId } = await readBody(req);
    const pid = repo.index.projects.some(x => x.id === projectId) ? projectId : 'general';
    const chat = { id: newId(), projectId: pid, title: t('newChat'), messages: [], sessions: {}, created: Date.now(), updated: Date.now() };
    engine.saveChat(chat);
    return json(res, 200, chat);
  }
  if (seg[1] === 'chats' && seg[2]) {
    const chat = await repo.load(`chat_${seg[2]}.json`);
    if (!chat) return json(res, 404, { error: t('chatNotFound') });

    if (!seg[3] && req.method === 'GET') return json(res, 200, chat);
    if (!seg[3] && req.method === 'DELETE') {
      running.get(chat.id)?.abort();
      repo.remove(`chat_${chat.id}.json`);
      repo.index.chats = repo.index.chats.filter(c => c.id !== chat.id);
      repo.touch('index.json');
      return json(res, 200, { ok: true });
    }
    if (!seg[3] && req.method === 'PATCH') {
      const { title } = await readBody(req);
      if (title?.trim()) { chat.title = title.trim().slice(0, 80); engine.saveChat(chat); }
      return json(res, 200, { ok: true });
    }
    if (seg[3] === 'stop' && req.method === 'POST') {
      running.get(chat.id)?.abort();
      return json(res, 200, { ok: true });
    }
    if (seg[3] === 'learn' && req.method === 'POST') {
      const project = repo.index.projects.find(x => x.id === chat.projectId);
      const added = await engine.learn(chat, project);
      return json(res, 200, { added });
    }
    if (seg[3] === 'send' && req.method === 'POST') {
      const { text, model, attachments } = await readBody(req);
      if (!text?.trim() && (!attachments || !attachments.length)) return json(res, 400, { error: t('emptyMessage') });
      if (running.has(chat.id)) return json(res, 409, { error: t('chatBusy') });
      const ac = new AbortController();
      running.set(chat.id, ac);
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
      const emit = ev => { try { res.write(JSON.stringify(ev) + '\n'); } catch { /* closed */ } };
      res.on('close', () => { if (!res.writableFinished) ac.abort(); });
      const project = repo.index.projects.find(x => x.id === chat.projectId);
      try {
        const msg = await engine.send({ chat, project, text: (text || '').trim(), attachments, modelValue: model, signal: ac.signal, emit });
        emit({ type: 'done', message: msg, title: chat.title });
      } catch (e) {
        emit({ type: 'error', text: e.message });
      } finally {
        running.delete(chat.id);
        res.end();
      }
      return;
    }
  }

  // ----- สถานะฮาร์ดแวร์เครื่อง (GPU / CPU / RAM) -----
  if (p === '/api/system/stats' && req.method === 'GET') return json(res, 200, await getSystemStats());

  // ----- แปลงไฟล์ Excel รุ่นเก่า (.xls) เป็นข้อความตาราง -----
  if (p === '/api/parse-excel' && req.method === 'POST') {
    const { name, data } = await readBody(req);
    if (!data) return json(res, 400, { ok: false, error: t('noContent') });
    const tmpFile = path.join(tempDir(), `xls_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.xls`);
    try {
      fs.writeFileSync(tmpFile, Buffer.from(data, 'base64'));
      const psScript = `
        $ErrorActionPreference = 'Stop'
        $excel = New-Object -ComObject Excel.Application
        $excel.Visible = $false
        $excel.DisplayAlerts = $false
        try {
          $wb = $excel.Workbooks.Open('${tmpFile.replace(/'/g, "''")}', $null, $true)
          $out = New-Object System.Text.StringBuilder
          foreach ($ws in $wb.Worksheets) {
            [void]$out.AppendLine("## Sheet: $($ws.Name)")
            $used = $ws.UsedRange
            $rows = [Math]::Min(2000, $used.Rows.Count)
            $cols = [Math]::Min(50, $used.Columns.Count)
            for ($r = 1; $r -le $rows; $r++) {
              $vals = @()
              for ($c = 1; $c -le $cols; $c++) {
                $v = [string]$used.Cells.Item($r, $c).Text
                $vals += ($v -replace '\\r?\\n', ' ' -replace '\\|', '\\|').Trim()
              }
              if (($vals | Where-Object { $_ -ne '' }).Count -gt 0) {
                [void]$out.AppendLine('| ' + ($vals -join ' | ') + ' |')
                if ($r -eq 1) { [void]$out.AppendLine('| ' + (($vals | ForEach-Object { '---' }) -join ' | ') + ' |') }
              }
            }
            [void]$out.AppendLine('')
          }
          $wb.Close($false)
          [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
          Write-Output $out.ToString()
        } finally {
          $excel.Quit()
          [void][System.Runtime.Interopservices.Marshal]::ReleaseComObject($excel)
        }
      `;
      const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
      const text = await new Promise((resolve, reject) => {
        const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { windowsHide: true });
        let out = '', err = '';
        child.stdout.on('data', d => { out += d.toString('utf8'); });
        child.stderr.on('data', d => { err += d.toString('utf8'); });
        child.on('error', reject);
        child.on('close', code => {
          if (code === 0 && out.trim()) resolve(out.trim().slice(0, 80000));
          else reject(new Error(err.trim() || 'ไม่พบ Microsoft Excel สำหรับอ่านไฟล์ .xls รุ่นเก่า กรุณาบันทึกไฟล์เป็น .xlsx หรือ .csv'));
        });
      });
      return json(res, 200, { ok: true, text });
    } catch (e) {
      return json(res, 200, { ok: false, error: e.message });
    } finally {
      try { fs.unlinkSync(tmpFile); } catch { /* ignore */ }
    }
  }

  // ----- ชิ้นงาน: บันทึกไฟล์ (เช่น ภาพ PNG จากตัวแก้ภาพ) ลง Drive ตามหมวด -----
  if (p === '/api/works' && req.method === 'POST') {
    const { name, dataBase64, text } = await readBody(req);
    if (!name || (!dataBase64 && text == null)) return json(res, 400, { error: t('noContent') });
    try {
      const r = await saveWorkFile(repo, name, dataBase64 ? Buffer.from(dataBase64, 'base64') : text);
      return json(res, 200, { ok: true, ...r, url: `https://drive.google.com/drive/folders/${r.folderId}` });
    } catch (e) { return json(res, 200, { ok: false, error: e.message }); }
  }

  // ----- artifacts -----
  if (p === '/api/artifacts' && req.method === 'GET') {
    const pid = url.searchParams.get('projectId');
    return json(res, 200, repo.index.artifacts.filter(a => !pid || a.projectId === pid).sort((a, b) => b.created - a.created));
  }
  if (p === '/api/artifacts' && req.method === 'POST') {
    const { projectId, chatId, title, lang, content } = await readBody(req);
    if (!content) return json(res, 400, { error: t('noContent') });
    const a = { id: newId(), projectId: projectId || 'general', chatId, title: (title || 'artifact').slice(0, 120), lang: lang || '', size: content.length, created: Date.now() };
    repo.set(`artifact_${a.id}.json`, { ...a, content });
    repo.index.artifacts.push(a);
    repo.touch('index.json');
    // สำเนาเป็นไฟล์จริงใน ชิ้นงาน/<หมวด>/ บน Drive (เปิดดู/ค้นหาใน Drive ได้)
    saveArtifactWork(repo, a, content).then(f => { if (f) { a.driveFile = f; repo.touch('index.json'); } }).catch(e => log('artifact to drive', e.message));
    return json(res, 200, a);
  }
  if (seg[1] === 'artifacts' && seg[2]) {
    if (req.method === 'GET') {
      const a = await repo.load(`artifact_${seg[2]}.json`);
      return a ? json(res, 200, a) : json(res, 404, { error: t('notFound') });
    }
    if (req.method === 'DELETE') {
      const meta = repo.index.artifacts.find(a => a.id === seg[2]);
      deleteArtifactWork(repo, meta).catch(e => log('artifact drive delete', e.message));
      repo.remove(`artifact_${seg[2]}.json`);
      repo.index.artifacts = repo.index.artifacts.filter(a => a.id !== seg[2]);
      repo.touch('index.json');
      return json(res, 200, { ok: true });
    }
  }

  // ----- smart assistant tasks -----
  if (p === '/api/tasks' && req.method === 'POST') {
    const { goal, projectId, attachments, outputs } = await readBody(req);
    const atts = Array.isArray(attachments) ? attachments : [];
    if (!goal?.trim() && !atts.length) return json(res, 400, { error: t('needText') });
    const finalGoal = (goal || (atts[0] ? `ไฟล์: ${atts[0].name}` : '')).trim().slice(0, 4000);
    const task = await assistant.create({ goal: finalGoal, projectId, attachments: atts, outputs });
    // โหมดอัตโนมัติ: ส่งต่อให้ศูนย์คุมงานทำเองจนเสร็จทันที (อนุมัติแผน/ค้นคว้า/สร้าง/ตรวจ/แก้ — ไม่ต้องกดอะไร)
    if (settings.autoPilot && task.plan) conductor.adopt(task);
    return json(res, 200, { ...task, mission: conductor.missionFor(task.id) });
  }
  if (seg[1] === 'tasks' && seg[2]) {
    const task = await repo.load(`task_${seg[2]}.json`);
    if (!task) return json(res, 404, { error: t('notFound') });
    if (!seg[3] && req.method === 'GET') {
      // งานที่ยังไม่เสร็จและยังไม่มีใครคุม (เช่น งานเก่าก่อนเปิดโหมดอัตโนมัติ) → ศูนย์คุมงานรับไปทำต่อเองทันทีที่เปิดดู
      // ภารกิจเก่าที่ค้าง "รอคุณ" (ก่อนระบบส่งงานเองเสมอ) ก็รับไปทำต่อด้วย — ยกเว้นผู้ใช้ตั้งให้ถามก่อน
      const mm = conductor.missionFor(task.id);
      if (settings.autoPilot && task.plan && task.status !== 'done' && claudeCli.path && !assistant.running.has(task.id) && (!mm || (mm.status === 'needs_you' && mm.reason !== 'ask'))) conductor.adopt(task);
      return json(res, 200, { ...task, running: assistant.running.has(task.id), mission: conductor.missionFor(task.id), deliverables: assistant.deliverables(task) });
    }
    // ให้ระบบทำต่อเองจนเสร็จ (ศูนย์คุมงาน: Claude Code แบบไม่มีหน้าต่าง + ตรวจ + แก้ วนเอง)
    if (seg[3] === 'autopilot' && req.method === 'POST') {
      const { message } = await readBody(req);
      if (!task.plan) return json(res, 400, { error: t('notFound') });
      if (!claudeCli.path) return json(res, 400, { error: 'ไม่พบ Claude Code (claude.exe) ในเครื่อง' });
      const m = conductor.adopt(task, { message: typeof message === 'string' ? message : '' });
      return json(res, 200, { ok: true, mission: conductor.missionFor(task.id), no: m.no });
    }
    // เปิดชิ้นงาน (Word/PDF/…) ด้วยโปรแกรมปกติของ Windows — เฉพาะไฟล์ในโฟลเดอร์งานนี้
    if (seg[3] === 'open-file' && req.method === 'POST') {
      const { rel, reveal } = await readBody(req);
      const root = task.workspace;
      const full = root && typeof rel === 'string' ? path.resolve(root, rel) : null;
      if (!full || !full.startsWith(path.resolve(root) + path.sep) || !fs.existsSync(full)) return json(res, 404, { error: t('notFound') });
      spawn('explorer.exe', reveal ? ['/select,', full] : [full], { detached: true, stdio: 'ignore' }).unref();
      return json(res, 200, { ok: true });
    }
    if (!seg[3] && req.method === 'DELETE') {
      assistant.stop(task.id);
      // หยุดและลบภารกิจของงานนี้ด้วย — ไม่งั้นศูนย์คุมงานยังเขียนไฟล์ต่อหลังผู้ใช้ลบงานแล้ว
      for (const m of conductor.state.missions.filter(x => x.taskId === task.id)) conductor.remove(m);
      repo.remove(`task_${task.id}.json`);
      repo.index.tasks = (repo.index.tasks || []).filter(x => x.id !== task.id);
      repo.touch('index.json');
      return json(res, 200, { ok: true });
    }
    if (!seg[3] && req.method === 'PATCH') {
      // แก้แผนได้เฉพาะตอนรออนุมัติ / หยุด / ล้มเหลว
      if (assistant.running.has(task.id)) return json(res, 409, { error: t('chatBusy') });
      const b = await readBody(req);
      if (b.builder && BUILDERS.includes(b.builder)) task.plan.builder = b.builder;
      if (Array.isArray(b.steps)) {
        for (const st of b.steps) {
          const cur = task.plan.steps.find(x => x.id === st.id);
          if (!cur) continue;
          if (typeof st.detail === 'string') cur.detail = st.detail.slice(0, 800);
          if (st.remove && !['brief', 'build'].includes(cur.kind)) cur.removed = true;
        }
        task.plan.steps = task.plan.steps.filter(x => !x.removed);
      }
      if (typeof b.title === 'string' && b.title.trim()) task.title = b.title.trim().slice(0, 80);
      assistant.save(task);
      return json(res, 200, task);
    }
    if (seg[3] === 'run' && req.method === 'POST') {
      if (!task.plan) return json(res, 400, { error: t('notFound') });
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
      const emit = ev => { try { res.write(JSON.stringify(ev) + '\n'); } catch { /* closed */ } };
      try { await assistant.run(task, emit); } catch (e) { emit({ type: 'error', text: e.message }); }
      res.end();
      return;
    }
    if (seg[3] === 'stop' && req.method === 'POST') { assistant.stop(task.id); return json(res, 200, { ok: true }); }
    if (seg[3] === 'open-gemini' && req.method === 'POST') return json(res, 200, { ok: assistant.openGeminiApp() });
    if (seg[3] === 'manual-result' && req.method === 'POST') {
      const { text } = await readBody(req);
      if (!text?.trim()) return json(res, 400, { error: t('needText') });
      if (!task.manual) return json(res, 400, { error: t('notFound') });
      assistant.submitManual(task, text.trim().slice(0, 200_000));
      return json(res, 200, task);
    }
    if (seg[3] === 'research-auto' && req.method === 'POST') { assistant.useAutoResearch(task); return json(res, 200, task); }

    // เฟส 3: เปิดโปรแกรมสร้างชิ้นงาน (ผู้ใช้กดเท่านั้น) + เฝ้าดู + สรุปความคืบหน้า
    if (seg[3] === 'launch' && req.method === 'POST') {
      const { builder, embedded } = await readBody(req);
      const b = BUILDERS.includes(builder) ? builder : task.plan.builder;
      if (!task.files?.['brief.md']) return json(res, 400, { error: t('notFound') });
      task.plan.builder = b;
      // งานที่เก็บขึ้น Drive แล้ว → ดึงไฟล์กลับมาที่เดิมก่อนเปิดแก้ต่อ
      if (task.archive && task.workspace && !fs.existsSync(task.workspace)) await restoreTask(repo, task);
      const mem = memoryMarkdown(repo.memory.items, repo.index.projects, { projectId: task.projectId });
      const r = embedded ? builderSpec(task, b, settings, mem) : launchBuilder(task, b, settings, mem);
      if (r.mode !== 'chat') {
        const first = task.status !== 'building' || !task.observe;
        task.status = 'building';
        const build = task.plan.steps.find(s => s.kind === 'build');
        if (build) { build.status = 'running'; build.by = t(`builder.${b}`); build.startedAt ||= Date.now(); }
        if (first) observer.begin(task);
        assistant.addLog(task, `launch:${b}|${r.mode}`);
        assistant.save(task);
      }
      return json(res, 200, { ...r, task });
    }
    if (seg[3] === 'summarize' && req.method === 'POST') {
      const { agentText } = await readBody(req);
      await observer.tick();
      const fresh = await repo.load(`task_${task.id}.json`);
      if (agentText) fresh.observe = { ...(fresh.observe || {}), agent: { source: fresh.plan.builder, turns: 0, tools: 0, updated: Date.now(), lastText: String(agentText).slice(-3000) } };
      const note = await assistant.summarizeProgress(fresh);
      return json(res, 200, { note, task: fresh });
    }
    if (seg[3] === 'finish' && req.method === 'POST') { await finishTask(task); return json(res, 200, task); }
    if (seg[3] === 'review' && req.method === 'POST') {
      const { agentText } = await readBody(req);
      await observer.tick();
      const fresh = await repo.load(`task_${task.id}.json`);
      const review = await assistant.reviewWork(fresh, { agentText });
      return json(res, 200, { review, message: assistant.revisionMessage(fresh, review), task: fresh });
    }
    if (seg[3] === 'revised' && req.method === 'POST') {
      const { round, verifiedOnly } = await readBody(req);
      const r = (task.reviews || []).find(x => x.round === round);
      if (r) {
        r.dispatched = Date.now();
        assistant.addLog(task, `revised:${round}`);
        if (!verifiedOnly) assistant.recordVerdict(task, r, 'fix'); // ผู้ใช้กดส่งแก้เอง → ข้อ 🤖 ทักถูก
        assistant.save(task);
      }
      return json(res, 200, { ok: true, message: r ? assistant.revisionMessage(task, r, Boolean(verifiedOnly)) : '' });
    }
    if (seg[3] === 'learn' && req.method === 'POST') { const added = await assistant.learnFromTask(task); return json(res, 200, { added }); }
    if (seg[3] === 'open-folder' && req.method === 'POST') return json(res, 200, { ok: assistant.openFolder(task) });
    if (seg[3] === 'download' && req.method === 'POST') {
      // ไฟล์อยู่บน Drive แล้ว (ไม่มีในเครื่อง) → ดึงลงโฟลเดอร์ชั่วคราว บีบเป็น zip แล้วลบโฟลเดอร์ชั่วคราว
      let tmp = null;
      try {
        let src = task;
        if (task.archive && !(task.workspace && fs.existsSync(task.workspace))) {
          tmp = tempDir();
          await restoreTask(repo, task, tmp);
          src = { ...task, workspace: tmp };
        }
        return json(res, 200, { ok: true, ...exportWork(src) });
      } catch (e) { return json(res, 200, { ok: false, error: e.message }); } finally { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); }
    }
    if (seg[3] === 'handoff' && req.method === 'POST') {
      // สร้างแชทใหม่ในโปรเจกต์เดียวกัน แล้วให้หน้าจอเติม brief ลงช่องพิมพ์ — ผู้ใช้เป็นคนกดส่งเอง
      const chat = { id: newId(), projectId: task.projectId, title: task.title, messages: [], sessions: {}, created: Date.now(), updated: Date.now(), taskId: task.id };
      engine.saveChat(chat);
      task.handoffChats = [...(task.handoffChats || []), chat.id];
      assistant.save(task);
      return json(res, 200, { chatId: chat.id, text: task.files?.['brief.md'] || task.goal });
    }
  }

  // ----- ศูนย์คุมงาน (Conductor) -----
  if (p === '/api/conductor' && req.method === 'GET') return json(res, 200, conductor.publicState());
  // โควตา/สถานะของ AI ทุกตัว (หน้าศูนย์คุมงาน) — POST = ขอตัวเลข Claude ล่าสุด (เรียก Haiku สั้น ๆ 1 ครั้ง)
  if (p === '/api/quotas' && (req.method === 'GET' || req.method === 'POST')) {
    if (req.method === 'POST') await probeClaude(claudeCli.path);
    const cs = conductor.state;
    const until = x => (x && x > Date.now() ? x : null);
    let loaded = [];
    try { loaded = ((await (await fetch('http://127.0.0.1:11434/api/ps', { signal: AbortSignal.timeout(2000) })).json()).models || []).map(m => ({ id: m.name, vram: m.size_vram || 0 })); } catch { /* Ollama ไม่ทำงาน */ }
    return json(res, 200, {
      claude: { ready: Boolean(claudeCli.path), quota: claudeQuota(), use: useOf('claude'), limitedUntil: until(cs.claudeLimitUntil) || until(engine.cooldown['claude-cli']) },
      chatgpt: { ready: Boolean(codex.path && codex.loggedIn), model: codexModel(settings), models: codex.models, quota: codexLimits(), use: useOf('chatgpt'), limitedUntil: until(cs.codexLimitUntil) || until(engine.cooldown.chatgpt) },
      agy: { ready: Boolean(agy.path), use: useOf('agy'), limitedUntil: until(cs.agyLimitUntil) || until(engine.cooldown.agy) },
      gemini: { ready: Boolean(geminiApi.apiKey), use: useOf('gemini-api'), limitedUntil: until(engine.cooldown['gemini-api']) },
      local: { ready: ollama.available, models: ollama.models.map(m => m.id), writer: assistant.localWriter(), supervisor: assistant.localModel(), loaded, use: useOf('ollama'), guard: { localOk: hw.localOk, why: hw.why, until: hw.until, hot: hw.hot, hotWhy: hw.hotWhy } },
    });
  }
  if (p === '/api/conductor/pause' && req.method === 'POST') { conductor.state.paused = true; conductor.note('pause'); return json(res, 200, conductor.publicState()); }
  if (p === '/api/conductor/resume' && req.method === 'POST') {
    conductor.state.paused = false; conductor.state.limitUntil = null; conductor.note('resume');
    conductor.tick().catch(() => {});
    return json(res, 200, conductor.publicState());
  }
  if (p === '/api/conductor/missions' && req.method === 'POST') {
    const { goal, projectId, approve, attachments } = await readBody(req);
    const atts = Array.isArray(attachments) ? attachments : [];
    try { return json(res, 200, conductor.add({ goal, projectId, approve, attachments: atts })); } catch (e) { return json(res, 400, { error: e.message }); }
  }
  if (p === '/api/conductor/command' && req.method === 'POST') {
    // ผู้ควบคุมเครื่อง: ภาษาพูด → การกระทำที่อนุญาต (AI ตีความ = ต้องยืนยันก่อนถ้ามีผลจริง)
    const { text, apps, intent: confirmed, projectId, approve, attachments } = await readBody(req);
    const atts = Array.isArray(attachments) ? attachments : [];
    const appNames = Array.isArray(apps) ? apps.map(String).slice(0, 60) : [];
    const cleanText = String(text || '').trim();
    let intent;
    if (confirmed && ACTIONS[confirmed.action]) {
      intent = { ...confirmed, confirm: false };
    } else if (!cleanText && atts.length) {
      intent = { action: 'add_mission', args: { goal: `ไฟล์: ${atts[0].name || 'งานใหม่'}` }, by: 'rule', confirm: false };
    } else {
      intent = await interpret(assistant, cleanText.slice(0, 2000), appNames);
    }
    if (intent.confirm) return json(res, 200, { intent, needConfirm: true });
    let result = null;
    const a = intent.args || {};
    if (intent.action === 'add_mission') result = conductor.add({ goal: a.goal || cleanText || `ไฟล์: ${atts[0]?.name || 'งานใหม่'}`, projectId, approve, attachments: atts });
    else if (intent.action === 'pause') { conductor.state.paused = true; conductor.note('pause'); }
    else if (intent.action === 'resume') { conductor.state.paused = false; conductor.state.limitUntil = null; conductor.note('resume'); conductor.tick().catch(() => {}); }
    else if (intent.action === 'stop_mission') { const m = conductor.find(a.no); if (m) result = await conductor.action(m, 'stop'); }
    else if (intent.action === 'open_task') { const m = conductor.find(a.no); result = m ? { taskId: m.taskId } : null; }
    if (['status', 'report', 'pause', 'resume'].includes(intent.action)) result = { digest: conductor.digest(intent.action === 'report' ? Date.now() - 24 * 3600_000 : 0), state: conductor.publicState() };
    return json(res, 200, { intent, result });
  }
  if (seg[1] === 'conductor' && seg[2] === 'missions' && seg[3]) {
    const m = conductor.find(seg[3]);
    if (!m) return json(res, 404, { error: t('notFound') });
    if (!seg[4] && req.method === 'DELETE') { conductor.remove(m); return json(res, 200, { ok: true }); }
    if (!seg[4] && req.method === 'GET') return json(res, 200, m);
    if (seg[4] && req.method === 'POST') {
      try { return json(res, 200, await conductor.action(m, seg[4], await readBody(req))); } catch (e) { return json(res, 400, { error: e.message }); }
    }
  }
  // ด่านพิสูจน์งาน + จุดบันทึก ใช้กับงานใดก็ได้ (รวมงานที่ผู้ใช้เปิดตัวสร้างงานเอง)
  if (seg[1] === 'tasks' && seg[2] && ['proof', 'checkpoints', 'rollback'].includes(seg[3])) {
    const task = await repo.load(`task_${seg[2]}.json`);
    if (!task) return json(res, 404, { error: t('notFound') });
    if (seg[3] === 'proof') return json(res, 200, proofCheck(task.workspace));
    if (seg[3] === 'checkpoints') return json(res, 200, listCheckpoints(task.workspace));
    if (seg[3] === 'rollback' && req.method === 'POST') {
      const { hash } = await readBody(req);
      try { return json(res, 200, { ok: true, checkpoint: conductor.rollback(task, hash) }); } catch (e) { return json(res, 400, { error: e.message }); }
    }
  }

  // ----- AI ในเครื่อง (Ollama) -----
  if (p === '/api/local' && req.method === 'GET') {
    await ollama.loadModels();
    return json(res, 200, { installed: ollama.installed, available: ollama.available, models: ollama.models, model: assistant.localModel() });
  }
  if (p === '/api/local/pull' && req.method === 'POST') {
    const { model } = await readBody(req);
    if (!/^[\w.:\/-]+$/.test(model || '')) return json(res, 400, { error: t('notFound') });
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
    try {
      await ollama.pull(model, pr => { try { res.write(JSON.stringify(pr) + '\n'); } catch { /* closed */ } });
      settings.localModel = model;
      saveSettings(settings);
      res.write(JSON.stringify({ status: 'done' }) + '\n');
    } catch (e) { res.write(JSON.stringify({ error: e.message }) + '\n'); }
    res.end();
    return;
  }

  // ----- memory -----
  const syncMemory = () => { if (settings.memoryExport !== false) { try { exportMemory(repo); } catch (e) { log('memory export', e.message); } } };
  if (p === '/api/memory' && req.method === 'GET') return json(res, 200, repo.memory.items);
  if (p === '/api/memory/export' && req.method === 'POST') {
    const r = exportMemory(repo);
    return json(res, 200, { count: r.count, written: r.written.map(x => x.app), targets: GLOBAL_TARGETS.map(x => ({ app: x.app, file: x.file })) });
  }
  if (p === '/api/memory' && req.method === 'POST') {
    const { text, type, scope, projectId, keywords } = await readBody(req);
    if (!text?.trim()) return json(res, 400, { error: t('needText') });
    const item = { id: newId(), type: type || 'fact', scope: scope || 'global', projectId: projectId || 'general', text: text.trim(), keywords: keywords || [], status: 'approved', created: Date.now(), uses: 0 };
    repo.memory.items.push(item);
    repo.touch('memory.json');
    syncMemory();
    return json(res, 200, item);
  }
  if (seg[1] === 'memory' && seg[2]) {
    const i = repo.memory.items.findIndex(m => m.id === seg[2]);
    if (i < 0) return json(res, 404, { error: t('notFound') });
    if (req.method === 'DELETE') repo.memory.items.splice(i, 1);
    else if (req.method === 'PATCH') {
      const b = await readBody(req);
      for (const k of ['status', 'text', 'keywords', 'scope', 'type']) if (b[k] !== undefined) repo.memory.items[i][k] = b[k];
    }
    repo.touch('memory.json');
    syncMemory();
    return json(res, 200, { ok: true });
  }

  // ----- settings -----
  if (p === '/api/settings' && req.method === 'POST') {
    const b = await readBody(req);
    for (const k of ['defaultModel', 'geminiDefault', 'agyDefault', 'failover', 'cooldownMinutes', 'uiLang', 'replyLang', 'researchVia', 'tools', 'toolsSeeded', 'supervisor', 'localModel', 'autoReview', 'autoRevise', 'maxRounds', 'memoryExport', 'autoPilot', 'autoApproveScore', 'autoRoute', 'escalate', 'conductor', 'conductorHours', 'conductorIdleMinutes', 'conductorNightStart', 'conductorNightEnd', 'conductorModel', 'proofGate', 'conductorQuality', 'conductorShell', 'conductorJudge', 'conductorJudgeMin', 'conductorMaxMinutes', 'autoFinish', 'builderFallback', 'fallbackBuilderModel', 'codexModel', 'localWriter', 'bgStart', 'computerControl', 'computerPlugins']) if (b[k] !== undefined) settings[k] = b[k];
    if (b.bgStart !== undefined) setTimeout(() => globalThis.veloStartup?.(), 300); // เพิ่ม/ลบทางลัดเปิดเบื้องหลังตอนล็อกอิน Windows
    saveSettings(settings);
    return json(res, 200, { ok: true });
  }
  if (p === '/api/settings/gemini-key' && req.method === 'POST') {
    const { key } = await readBody(req);
    if (!key) {
      await saveSecrets({ geminiApiKey: null });
      geminiApi.apiKey = null;
      geminiApi.models = [];
      return json(res, 200, { ok: true });
    }
    try {
      const models = await geminiApi.listModels(key.trim());
      await saveSecrets({ geminiApiKey: key.trim() });
      geminiApi.apiKey = key.trim();
      geminiApi.models = models;
      return json(res, 200, { ok: true, models: models.length });
    } catch (e) {
      return json(res, 400, { error: t('badKey', { err: e.message }) });
    }
  }
  if (p === '/api/settings/refresh' && req.method === 'POST') {
    detectAll();
    detectCodex();
    await Promise.all([agy.loadModels(), geminiApi.loadModels(), ollama.loadModels()]);
    await engine.resolveClaudeAliases(true);
    return json(res, 200, { ok: true });
  }

  // ----- Google Drive -----
  if (p === '/api/drive/health' && req.method === 'GET') return json(res, 200, healthView());
  if (p === '/api/drive/sync-tools' && req.method === 'POST') return json(res, 200, (await runToolSync()) || { skipped: 'busy-or-unavailable' });
  if (p === '/api/drive/check' && req.method === 'POST') {
    if (repo.kind === 'drive') { await repo.flush(); await repo.checkHealth(); scheduleHealth(); }
    return json(res, 200, healthView());
  }
  if (p === '/api/drive/connect' && req.method === 'POST') {
    const { clientId, clientSecret } = await readBody(req);
    if (!clientId || !clientSecret) return json(res, 400, { error: t('needDriveCreds') });
    const redirect = `${ORIGIN}/oauth/callback`;
    const b = GoogleAuth.begin(clientId.trim(), redirect);
    oauthPending = { ...b, clientId: clientId.trim(), clientSecret: clientSecret.trim(), redirect };
    startCmd(`start "" "${b.url}"`);
    return json(res, 200, { ok: true, url: b.url });
  }
  if (p === '/api/drive/disconnect' && req.method === 'POST') {
    await repo.flush(true);
    await saveSecrets({ driveRefreshToken: null });
    settings.storage = 'local';
    saveSettings(settings);
    repo = await makeRepo();
    return json(res, 200, { ok: true });
  }

  return json(res, 404, { error: 'not found' });
}

async function oauthCallback(url, res) {
  const page = (msg, ok) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><meta charset="utf-8"><title>VeloAgent</title><body style="font-family:'Segoe UI','Leelawadee UI',sans-serif;background:#0f1117;color:#e7e9ee;display:grid;place-items:center;height:100vh;margin:0"><div style="text-align:center"><div style="font-size:48px">${ok ? '✅' : '⚠️'}</div><h2>${msg}</h2><p style="color:#9aa3b2">ปิดแท็บนี้แล้วกลับไปที่หน้าต่าง VeloAgent ได้เลย</p></div>`);
  };
  if (!oauthPending || url.searchParams.get('state') !== oauthPending.state) return page('คำขอไม่ถูกต้องหรือหมดอายุ', false);
  if (url.searchParams.get('error')) return page(`Google ปฏิเสธ: ${url.searchParams.get('error')}`, false);
  try {
    const refreshToken = await GoogleAuth.exchange({
      clientId: oauthPending.clientId, clientSecret: oauthPending.clientSecret,
      code: url.searchParams.get('code'), redirectUri: oauthPending.redirect, verifier: oauthPending.verifier,
    });
    await saveSecrets({ driveClientSecret: oauthPending.clientSecret, driveRefreshToken: refreshToken });
    settings.driveClientId = oauthPending.clientId;

    // ย้ายข้อมูลในเครื่องขึ้น Drive (ไฟล์ที่ Drive ยังไม่มี)
    await repo.flush(true);
    const auth = new GoogleAuth({ clientId: settings.driveClientId, clientSecret: oauthPending.clientSecret, refreshToken });
    const drive = new DriveStore(auth);
    await drive.init();
    const local = new LocalStore(DATA_DIR);
    const have = new Set(await drive.list());
    let moved = 0;
    for (const name of await local.list()) {
      if (have.has(name)) continue;
      const t = await local.get(name);
      if (t != null) { await drive.put(name, t); moved++; }
    }
    settings.storage = 'drive';
    saveSettings(settings);
    repo = await makeRepo();
    oauthPending = null;
    log('drive connected, migrated', moved);
    page(`เชื่อมต่อ Google Drive สำเร็จ (ย้ายข้อมูล ${moved} ไฟล์)`, true);
  } catch (e) {
    log('oauth', e);
    page(`เชื่อมต่อไม่สำเร็จ: ${e.message}`, false);
  }
}

const VENDOR = {
  '/vendor/xterm.js': 'node_modules/@xterm/xterm/lib/xterm.js',
  '/vendor/xterm.css': 'node_modules/@xterm/xterm/css/xterm.css',
  '/vendor/addon-fit.js': 'node_modules/@xterm/addon-fit/lib/addon-fit.js',
  '/vendor/katex.min.js': 'node_modules/katex/dist/katex.min.js',
  '/vendor/katex.min.css': 'node_modules/katex/dist/katex.min.css',
};
const KATEX_FONTS = path.join(__dirname, 'node_modules', 'katex', 'dist', 'fonts');

function serveStatic(p, res) {
  // ฟอนต์ของ KaTeX (ไฟล์ CSS อ้างถึง fonts/xxx.woff2)
  if (p.startsWith('/vendor/fonts/')) {
    const file = path.normalize(path.join(KATEX_FONTS, p.slice('/vendor/fonts/'.length)));
    if (!file.startsWith(KATEX_FONTS) || !fs.existsSync(file)) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'max-age=604800' });
    return fs.createReadStream(file).pipe(res);
  }
  if (VENDOR[p]) {
    res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'text/plain', 'Cache-Control': 'max-age=86400' });
    return fs.createReadStream(path.join(__dirname, VENDOR[p])).pipe(res);
  }
  const rel = p === '/' ? 'index.html' : p.slice(1);
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); return res.end('not found');
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}

// ---------------- start ----------------
const server = http.createServer((req, res) => {
  handle(req, res).catch(e => {
    log('route error', req.url, e);
    if (!res.headersSent) json(res, e.code === 'DRIVE_UNAVAILABLE' ? 503 : 500, { error: e.message });
    else res.end();
  });
});

server.on('error', e => {
  if (e.code === 'EADDRINUSE') {
    if (EMBEDDED) { log('port in use — using the running VeloAgent server'); return; }
    openWindow(); process.exit(0);
  }
  log('server error', e);
  process.exit(1);
});

const SELFTEST = { running: false, startedAt: null, results: [], error: '' };
async function runSelftest(engines) {
  Object.assign(SELFTEST, { running: true, startedAt: Date.now(), results: [], error: '' });
  try {
    await ensurePyEnv();
    for (const eng of engines) {
      const dir = path.join(WORK_DIR, 'selftest', `${new Date().toISOString().replace(/[:.]/g, '-')}-${eng}`);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'brief.md'), `# Brief — ทดสอบระบบ VeloAgent

## Goal
เอกสารภาษาไทย 1 หน้า หัวข้อ "ทดสอบระบบสร้างงานอัตโนมัติ VeloAgent" มี 3 ย่อหน้าสั้น ๆ (ความเป็นมา, วิธีทำงาน, สรุป) และตาราง 1 ตาราง 3 แถว

## Deliverable & format
- \`output/ทดสอบ.docx\` (Word, ฟอนต์ TH SarabunPSK ขนาด 16)
- \`output/ทดสอบ.pdf\` (เนื้อหาเดียวกับ docx)

## Acceptance checklist
- [ ] \`ทดสอบ.docx\` มีหัวข้อ \`ความเป็นมา\`, \`วิธีทำงาน\`, \`สรุป\`
- [ ] \`ทดสอบ.pdf\` มีอยู่และเปิดได้
`, 'utf-8');
      const prompt = 'Read brief.md in this folder and build the deliverable it describes. OUTPUT FILES: a Word document (.docx) + a PDF (.pdf) with the same content, in the output folder. Do not create any other files except the build script.';
      const live = [];
      const say = t => { live.push(String(t).slice(0, 120)); if (live.length > 40) live.shift(); SELFTEST.live = `${eng}: ${t}`; };
      const t0 = Date.now();
      const row = { engine: eng, dir, ok: false, ms: 0, files: [], usage: null, text: '', error: '', model: '' };
      SELFTEST.results.push(row);
      try {
        const s = loadSettings();
        row.model = eng === 'agy' ? agyBuilderModel(s) || '(default)' : apiBuilderModel(s);
        const res = eng === 'agy'
          ? await runAgyBuilder(dir, prompt, { model: eng === 'agy' && row.model !== '(default)' ? row.model : undefined, say })
          : await runApiBuilder(dir, prompt, { model: row.model, say });
        row.usage = res.usage; row.text = String(res.text || '').slice(0, 1500);
      } catch (e) { row.error = e.message; }
      row.ms = Date.now() - t0;
      row.live = live.slice(-15);
      const docx = path.join(dir, 'output', 'ทดสอบ.docx'), pdf = path.join(dir, 'output', 'ทดสอบ.pdf');
      const dt = fs.existsSync(docx) ? docxText(docx) : '';
      const pages = fs.existsSync(pdf) ? pdfPages(pdf) : 0;
      row.files = Object.keys(scanFilesSafe(dir));
      row.docxChars = dt.length; row.docxHasHeadings = ['ความเป็นมา', 'วิธีทำงาน', 'สรุป'].every(h => dt.includes(h)); row.pdfPages = pages;
      row.ok = row.docxHasHeadings && pages > 0;
    }
  } finally { SELFTEST.running = false; }
}
function scanFilesSafe(dir) { try { const out = {}; const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (['.venv', '.git', 'node_modules', '__pycache__'].includes(e.name)) continue; const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else out[path.relative(dir, f).replace(/\\/g, '/')] = fs.statSync(f).size; } }; walk(dir); return out; } catch { return {}; } }

// ดูแลฮาร์ดแวร์: อ่าน GPU/CPU/RAM ทุก 15 วิ → AI ในเครื่องหลบเมื่อโปรแกรมอื่นใช้ GPU หนัก/เครื่องร้อน · ลดความสำคัญของ Ollama
setInterval(() => { getSystemStats().then(st => hwUpdate(st)).catch(() => {}); }, 15_000).unref();
setInterval(lowerOllamaPriority, 5 * 60_000).unref();
setTimeout(lowerOllamaPriority, 20_000).unref();

(async () => {
  try {
    detectAll();
    setTimeout(() => { try { detectCodex(); } catch (e) { log('codex detect', e.message); } }, 1500); // ChatGPT (Codex) — ใช้ PowerShell หาตำแหน่ง ~1–2 วิ ไม่ให้หน่วงการเปิดโปรแกรม
    const sec = await loadSecrets();
    geminiApi.apiKey = sec.geminiApiKey || null;
    repo = await makeRepo().catch(async e => {
      // ไม่เปลี่ยน settings.storage ถาวร — ครั้งหน้าเปิดจะลอง Drive อีก (เดิมสลับเป็น local เงียบๆ แล้วข้อมูลไม่ขึ้น Drive)
      log('storage init failed, using local for this run only', e.message);
      const r = new Repo(new LocalStore(DATA_DIR), null, 'local');
      await r.init();
      r.lastError = `เชื่อม Drive ไม่ได้: ${e.message}`;
      return r;
    });
    server.listen(PORT, '127.0.0.1', () => {
      log(`VeloAgent running at ${ORIGIN} (storage: ${repo.kind}, data: ${LOCAL_DIR})`);
      openWindow();
      backfillWorks().catch(e => log('backfill works', e.message));
      ensurePyEnv().catch(e => log('pyenv', e.message)); // Python กลางสำหรับสร้าง Word/PDF (ครั้งแรกใช้เวลาไม่กี่นาที เบื้องหลัง)
      scheduleHealth(5_000);
    });
    Promise.all([agy.loadModels(), geminiApi.loadModels(), ollama.loadModels()]).then(() => engine.resolveClaudeAliases()).catch(() => {});
  } catch (e) {
    log('startup failed', e);
    process.exit(1);
  }
})();
