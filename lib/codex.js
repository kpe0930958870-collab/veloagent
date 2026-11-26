// VeloAgent — ChatGPT ผ่าน Codex CLI (codex.exe ที่มากับแอป Codex/ChatGPT Desktop) ด้วยบัญชี ChatGPT ของผู้ใช้
// ใช้เป็น "ผู้ให้ feedback" งานระดับ 3 และผู้ตรวจสำรองเมื่อ Claude หมดโควตา (2026-11-26)
//
// ทำไมไม่คุมแอป ChatGPT Desktop: เป็นหน้าแชท ไม่มีช่องให้โปรแกรมอื่นสั่งงาน — codex.exe คือเครื่องมือทางการของ OpenAI
// ที่ใช้บัญชีเดียวกัน และมีโหมดไม่มีหน้าต่าง (codex exec --json)
//
// ทดสอบจริง 2026-11-26:
//   - sandbox ของ Codex บน Windows ปฏิเสธคำสั่งอ่านไฟล์ ("blocked by policy") → VeloAgent ใส่เนื้อหาไฟล์ใน prompt เอง
//     และสั่ง -s read-only (Codex แก้ไฟล์/รันคำสั่งไม่ได้เลย — ปลอดภัย)
//   - ไม่ระบุรุ่น = รุ่นเร็วที่ไม่คิด ตอบผิด (ให้ 100 คะแนนกับเลขที่ผิด) → ต้องระบุ -m และ model_reasoning_effort="high"
//   - --ignore-user-config: ไม่โหลดปลั๊กอิน/notify ของแอป Codex (ช้าและเด้งหน้าต่าง) — การล็อกอินยังใช้ ~/.codex/auth.json
import fs from 'fs';
import path from 'path';
import os from 'os';
import { spawn, spawnSync } from 'child_process';
import { LOCAL_DIR, log } from './config.js';
import { noteUse, beginCall } from './quota.js';
import { lowPriority } from './hwguard.js';

export const codex = { path: null, loggedIn: false, models: [] };
const CODEX_CACHE = path.join(LOCAL_DIR, 'codex-path.txt');

function findCodex() {
  try {
    const cached = fs.readFileSync(CODEX_CACHE, 'utf-8').trim();
    if (cached && fs.existsSync(cached)) return cached;
  } catch { /* ไม่มีแคช */ }
  // แอปจาก Microsoft Store: C:\Program Files\WindowsApps\OpenAI.Codex_<เวอร์ชัน>\app\resources\codex.exe (เวอร์ชันเปลี่ยนเมื่ออัปเดต → หาใหม่เฉพาะเมื่อแคชใช้ไม่ได้)
  // Node อ่านรายการโฟลเดอร์ WindowsApps ไม่ได้ (ไม่มีสิทธิ์) แต่เปิดไฟล์ข้างในได้ → ถามตำแหน่งจาก Get-AppxPackage
  try {
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '(Get-AppxPackage -Name OpenAI.Codex | Sort-Object Version -Descending | Select-Object -First 1).InstallLocation'], { encoding: 'utf-8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 20_000 });
    const dir = String(r.stdout || '').trim();
    const p = dir && path.join(dir, 'app', 'resources', 'codex.exe');
    if (p && fs.existsSync(p)) {
      try { fs.writeFileSync(CODEX_CACHE, p, 'utf-8'); } catch { /* ignore */ }
      return p;
    }
  } catch { /* ไม่มี PowerShell/แพ็กเกจ → ลอง PATH */ }
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
    const p = path.join(dir, 'codex.exe');
    if (dir && fs.existsSync(p)) return p;
  }
  const npm = path.join(process.env.APPDATA || '', 'npm', 'codex.cmd');
  return fs.existsSync(npm) ? npm : null;
}

// รุ่นที่ใช้ได้ (จากแคชของแอป Codex) — ข้ามรุ่นสำรอง/รุ่นตรวจอัตโนมัติ
function loadModels() {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.codex', 'models_cache.json'), 'utf-8'));
    const list = Array.isArray(j) ? j : j.models || j.data || [];
    return list.map(m => m.slug || m.id).filter(id => id && !/reserve|auto-review/i.test(id));
  } catch { return []; }
}

export function detectCodex() {
  codex.path = findCodex();
  codex.models = loadModels();
  codex.loggedIn = false;
  if (codex.path) {
    // "Logged in using ChatGPT" ออกทาง stderr → อ่านทั้งสองช่อง
    const r = spawnSync(codex.path, ['login', 'status'], { encoding: 'utf-8', cwd: os.tmpdir(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 20_000 });
    codex.loggedIn = /logged in/i.test(`${r.stdout || ''}${r.stderr || ''}`);
    if (r.error) log('codex login status', r.error.message);
  }
  log('codex.exe:', codex.path || 'not found', '| ChatGPT login:', codex.loggedIn, '| models:', codex.models.slice(0, 4).join(', '));
  return codex;
}

export const codexReady = () => Boolean(codex.path && codex.loggedIn);
export function codexModel(settings = {}) {
  return settings.codexModel && codex.models.includes(settings.codexModel) ? settings.codexModel : codex.models[0] || '';
}

// ส่งคำถามให้ ChatGPT (อ่านอย่างเดียว ไม่มีเครื่องมือ) → { text, usage, modelId }
export function codexAsk(prompt, { model = '', effort = 'high', signal, timeout = 10 * 60_000, cwd = os.tmpdir() } = {}) {
  return new Promise((resolve, reject) => {
    if (!codexReady()) return reject(new Error('ChatGPT (Codex) not ready'));
    const args = ['exec', '--json', '--ephemeral', '--skip-git-repo-check', '--ignore-user-config', '-s', 'read-only', '-c', `model_reasoning_effort="${effort}"`, '-C', cwd];
    if (model) args.splice(1, 0, '-m', model);
    args.push('-');
    const p = lowPriority(spawn(codex.path, args, { windowsHide: true, cwd }));
    const end = beginCall('ChatGPT', timeout);
    p.on('close', end);
    p.on('error', end);
    let out = '', err = '';
    const kill = () => { try { p.kill(); } catch { /* ignore */ } };
    const timer = setTimeout(kill, timeout);
    signal?.addEventListener('abort', kill, { once: true });
    p.stdout.setEncoding('utf-8');
    p.stdout.on('data', d => (out += d));
    p.stderr.on('data', d => (err += d));
    p.on('error', e => { clearTimeout(timer); reject(e); });
    p.on('close', code => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', kill);
      const events = out.split('\n').map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
      const text = events.filter(e => e.item?.type === 'agent_message').at(-1)?.item.text || '';
      const fail = events.find(e => e.type === 'error' || e.type === 'turn.failed');
      const u = events.find(e => e.type === 'turn.completed')?.usage || {};
      if (!text) {
        const msg = fail?.message || fail?.error?.message || err.split('\n').filter(l => /error|limit/i.test(l)).slice(-2).join(' ') || `codex exit ${code}`;
        const e = new Error(`ChatGPT: ${String(msg).slice(0, 300)}`);
        if (/usage limit|rate.?limit|quota|429|limit reached/i.test(msg)) e.isLimit = true;
        if (!signal?.aborted) noteUse('chatgpt', e.isLimit ? 'limit' : 'error', msg);
        return reject(e);
      }
      noteUse('chatgpt', 'ok');
      resolve({ text, modelId: model || 'chatgpt', usage: { in: (u.input_tokens || 0), cached: u.cached_input_tokens || 0, out: (u.output_tokens || 0) + (u.reasoning_output_tokens || 0) } });
    });
    p.stdin.end(prompt, 'utf-8');
  });
}

// ---------- ใช้ในหน้าแชท (engine.js) — แชทแบบไม่จำบริบทเอง: VeloAgent ส่งประวัติให้ทุกครั้ง ----------
// gpt-6-luna → GPT-6 Luna
const label = id => { const [, ver = '', rest = ''] = String(id).match(/^gpt-([\d.]+)-?(.*)$/i) || [, '', String(id)]; return `${ver ? `GPT-${ver}` : ''} ${rest.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')}`.trim(); };
export const chatgpt = {
  get models() { return codexReady() ? codex.models.map(id => ({ id, label: `ChatGPT ${label(id)}` })) : []; },
  async send({ model, system, prompt, contents, signal }) {
    const turns = (contents || []).map(c => {
      const text = (c.parts || []).map(p => p.text || (p.inlineData ? '[attachment omitted]' : '')).filter(Boolean).join('\n');
      return `${c.role === 'model' ? 'Assistant' : 'User'}: ${text}`;
    });
    const body = `${system ? `${system}\n\n` : ''}You are chatting with the user inside VeloAgent. Do not run tools or commands; just answer.\n\n${turns.length ? `Conversation:\n${turns.join('\n\n')}` : prompt || ''}\n\nWrite the assistant's next reply only.`;
    return codexAsk(body, { model, effort: 'medium', signal });
  },
};
