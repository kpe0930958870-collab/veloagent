// VeloAgent — settings, encrypted secrets (Windows DPAPI), paths, logging
import fs from 'fs';
import path from 'path';
import os from 'os';
import { createRequire } from 'module';
import { spawn } from 'child_process';

const require = createRequire(import.meta.url);

const home = os.homedir();
export const APPDATA_DIR = path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'VeloAgent');
export const LOCAL_DIR = path.join(process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'VeloAgent');
export const DATA_DIR = path.join(LOCAL_DIR, 'data');       // ใช้เมื่อเลือกเก็บในเครื่อง
export const PENDING_DIR = path.join(LOCAL_DIR, 'pending'); // คิวรออัปโหลดตอนออฟไลน์ (Drive)
export const WORK_DIR = path.join(LOCAL_DIR, 'work');       // โฟลเดอร์ทำงานของ CLI (แยกจากไฟล์จริงของคุณ)
// ทางสำรองเมื่อ Drive ใช้ไม่ได้: เก็บบนไดรฟ์ D: ถ้ามี (ผู้ใช้ให้ใช้ D: แทน C: ซึ่งพื้นที่น้อย)
const SPARE_ROOT = fs.existsSync('D:\\') ? 'D:\\VeloAgentData' : LOCAL_DIR;
export const OUTBOX_DIR = path.join(SPARE_ROOT, 'outbox');  // คิวรออัปโหลด — มีไฟล์เฉพาะตอน Drive ใช้ไม่ได้ ส่งขึ้นแล้วลบทิ้ง
export const MIRROR_DIR = path.join(SPARE_ROOT, 'mirror');  // สำเนา index.json + memory.json (ไม่กี่ KB) ไว้เปิดโปรแกรมได้แม้ Drive ล่ม
const LOG_FILE = path.join(LOCAL_DIR, 'server.log');

for (const d of [APPDATA_DIR, LOCAL_DIR, WORK_DIR]) fs.mkdirSync(d, { recursive: true });

const SETTINGS_FILE = path.join(APPDATA_DIR, 'settings.json');
const SECRETS_FILE = path.join(APPDATA_DIR, 'secrets.dat');

const DEFAULT_SETTINGS = {
  storage: 'local',            // 'local' | 'drive'
  driveClientId: '',
  defaultModel: 'claude-cli:sonnet',
  geminiDefault: '',
  agyDefault: '',
  failover: true,
  cooldownMinutes: 15,
  uiLang: 'th',       // ภาษาหน้าจอ: 'th' | 'en'
  replyLang: 'auto',  // ภาษาที่ AI ตอบ: 'auto' | 'th' | 'en'
  researchVia: 'gemini-app',
  supervisor: 'local',  // ผู้คุม (ประเมินแผน/ตรวจงาน/สรุป/บันทึก): 'local' = AI ในเครื่อง (Ollama) ก่อน | 'cloud'
  localModel: 'qwen3:4b',
  autoReview: true,     // ไฟล์หยุดเปลี่ยนสักพัก → ผู้คุมตรวจงานเอง
  autoRevise: true,     // ตรวจแล้วไม่ผ่าน → ส่งรายการแก้ให้ตัวสร้างงานเอง
  maxRounds: 3,         // ส่งแก้อัตโนมัติสูงสุดกี่รอบต่องาน
  memoryExport: true,
  autoPilot: true,      // โหมดอัตโนมัติเต็มรูปแบบ: งานใหม่ส่งให้ศูนย์คุมงานทำเองจนเสร็จ (อนุมัติแผน/ค้นคว้า/สร้าง/ตรวจ/แก้) — ไม่ต้องกดอะไร
  autoRoute: true,      // ผู้คุมในเครื่องประเมินความยาก → Claude วางแผน → งานง่ายให้ Antigravity สร้าง / งานซับซ้อนให้ Claude Code
  escalate: true,       // ข้อที่โมเดลในเครื่องตัดสินว่า "ยังไม่ผ่าน" → ให้ Gemini ตัดสินซ้ำด้วยไฟล์เต็ม
  autoApproveScore: 7,  // คะแนนประเมินแผนขั้นต่ำ (เต็ม 10) ที่ผู้คุมจะอนุมัติแทน   // อนุมัติ/แก้/ลบความจำ → ส่งออกให้ Claude Code (~/.claude/CLAUDE.md) และ Antigravity (~/.gemini/GEMINI.md) // ขั้นค้นคว้า: 'gemini-app' (แอป Gemini ของผู้ใช้ กึ่งอัตโนมัติ) | 'auto'
  computerControl: false, // โหมดควบคุมคอมพิวเตอร์เต็มรูปแบบ (เปิดแอป/SPSS/เบราว์เซอร์/ดูจอ/คลิกพิมพ์)
  computerPlugins: true,  // เชื่อมต่อปลั๊กอิน/MCP ของ Claude/เครื่องเมื่อเปิดโหมดควบคุมคอมพิวเตอร์
  resolved: {},       // ชื่อย่อโมเดล -> รุ่นจริง เช่น "claude-cli:sonnet" -> "claude-sonnet-5-5"
};

export function loadSettings() {
  try {
    // autoPilot บังคับเปิดเสมอ: โหมดผู้ช่วยคือสั่งครั้งเดียวแล้วระบบทำเองจนได้ชิ้นงาน (ไม่มีสวิตช์ให้ปิดแล้ว 2026-11-25)
    return { ...DEFAULT_SETTINGS, ...JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf-8')), autoPilot: true };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s) {
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(s, null, 2), 'utf-8');
}

// ---------- DPAPI (ถอดรหัสได้เฉพาะบัญชี Windows ของคุณ) ----------
// ใช้ crypt32.dll ผ่าน koffi โดยตรง (ไม่เปิด PowerShell จึงไม่มีหน้าต่าง CMD/PowerShell เด้งตอนเปิดแอป)
let dpapiApi = null;
function getDpapi() {
  if (dpapiApi) return dpapiApi;
  const koffi = require('koffi');
  const crypt32 = koffi.load('crypt32.dll');
  const k32 = koffi.load('kernel32.dll');
  const DATA_BLOB = koffi.types.DATA_BLOB || koffi.struct('DATA_BLOB', { cbData: 'uint32', pbData: 'void *' });
  void DATA_BLOB;
  const CryptProtectData = crypt32.func('bool __stdcall CryptProtectData(DATA_BLOB *pDataIn, void *szDataDescr, void *pOptionalEntropy, void *pvReserved, void *pPromptStruct, uint32 dwFlags, _Out_ DATA_BLOB *pDataOut)');
  const CryptUnprotectData = crypt32.func('bool __stdcall CryptUnprotectData(DATA_BLOB *pDataIn, void *ppszDataDescr, void *pOptionalEntropy, void *pvReserved, void *pPromptStruct, uint32 dwFlags, _Out_ DATA_BLOB *pDataOut)');
  const LocalFree = k32.func('void * __stdcall LocalFree(void *hMem)');
  dpapiApi = {
    protect(buf) {
      const outBlob = {};
      if (!CryptProtectData({ cbData: buf.length, pbData: buf }, null, null, null, null, 0, outBlob)) throw new Error('CryptProtectData failed');
      try { return Buffer.from(koffi.decode(outBlob.pbData, 'uint8', outBlob.cbData)); } finally { LocalFree(outBlob.pbData); }
    },
    unprotect(buf) {
      const outBlob = {};
      if (!CryptUnprotectData({ cbData: buf.length, pbData: buf }, null, null, null, null, 0, outBlob)) throw new Error('CryptUnprotectData failed');
      try { return Buffer.from(koffi.decode(outBlob.pbData, 'uint8', outBlob.cbData)); } finally { LocalFree(outBlob.pbData); }
    },
  };
  return dpapiApi;
}

function runPS(script, input) {
  return new Promise((resolve, reject) => {
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true });
    let out = '', err = '';
    p.stdout.on('data', d => (out += d));
    p.stderr.on('data', d => (err += d));
    p.on('error', reject);
    p.on('close', code => (code === 0 ? resolve(out.trim()) : reject(new Error(err || 'powershell failed'))));
    p.stdin.end(input);
  });
}

const PS_HEAD = "$i=[Console]::In.ReadToEnd().Trim(); Add-Type -AssemblyName System.Security; $s=[Security.Cryptography.DataProtectionScope]::CurrentUser;";
const PS_PROTECT = PS_HEAD + "[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Convert]::FromBase64String($i),$null,$s))";
const PS_UNPROTECT = PS_HEAD + "[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($i),$null,$s))";

let secretsCache = null;

export async function loadSecrets() {
  if (secretsCache) return secretsCache;
  try {
    const enc = fs.readFileSync(SECRETS_FILE, 'utf-8').trim();
    let jsonText = '';
    try {
      jsonText = getDpapi().unprotect(Buffer.from(enc, 'base64')).toString('utf-8');
    } catch {
      const b64 = await runPS(PS_UNPROTECT, enc);
      jsonText = Buffer.from(b64, 'base64').toString('utf-8');
    }
    secretsCache = JSON.parse(jsonText);
  } catch {
    secretsCache = {};
  }
  return secretsCache;
}

export async function saveSecrets(patch) {
  const cur = await loadSecrets();
  const next = { ...cur, ...patch };
  for (const k of Object.keys(next)) if (next[k] == null || next[k] === '') delete next[k];
  const raw = Buffer.from(JSON.stringify(next), 'utf-8');
  let enc = '';
  try {
    enc = getDpapi().protect(raw).toString('base64');
  } catch {
    enc = await runPS(PS_PROTECT, raw.toString('base64'));
  }
  fs.writeFileSync(SECRETS_FILE, enc, 'utf-8');
  secretsCache = next;
  return next;
}

// ---------- log (จำกัดขนาด 1 MB) ----------
export function log(...args) {
  const line = `[${new Date().toISOString()}] ${args.map(a => (a instanceof Error ? a.stack : typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}\n`;
  try {
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > 1_000_000) fs.renameSync(LOG_FILE, LOG_FILE + '.old');
    fs.appendFileSync(LOG_FILE, line);
  } catch { /* ignore */ }
  if (process.stdout.isTTY) process.stdout.write(line);
}
