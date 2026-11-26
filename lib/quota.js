// VeloAgent — โควตาของ AI แต่ละตัว (แสดงในหน้าศูนย์คุมงาน)
// แหล่งข้อมูล (ไม่อ่านรหัสล็อกอินของใคร):
//   Claude  — Claude Code แจ้ง rate_limit_event (โควตา 5 ชม. + รายสัปดาห์) ในทุกการเรียก → จับไว้จากงานที่ VeloAgent สั่ง
//             กด "อัปเดต" = เรียก Claude Haiku สั้น ๆ 1 ครั้งเพื่อขอตัวเลขล่าสุด
//   ChatGPT — แอป Codex บันทึก rate_limits ไว้ใน ~/.codex/sessions/*.jsonl (อัปเดตทุกครั้งที่ใช้แอป Codex)
//   Gemini API / Antigravity — Google ไม่มีช่องให้ดูโควตาที่เหลือ → นับการใช้วันนี้ + ครั้งที่ติดลิมิต ที่ VeloAgent เห็นเอง
//   AI ในเครื่อง — ไม่มีโควตา
import fs from 'fs';
import path from 'path';
import os from 'os';
import { spawn } from 'child_process';
import { LOCAL_DIR, log } from './config.js';

const FILE = path.join(LOCAL_DIR, 'quota.json');
const Q = (() => { try { return JSON.parse(fs.readFileSync(FILE, 'utf-8')); } catch { return {}; } })();
Q.use ||= {};
let timer = 0;
const save = () => { clearTimeout(timer); timer = setTimeout(() => { try { fs.writeFileSync(FILE, JSON.stringify(Q), 'utf-8'); } catch (e) { log('quota save', e.message); } }, 1000); };
const today = () => new Date().toLocaleDateString('sv-SE');

// rate_limit_event.rate_limit_info จาก Claude Code
export function noteClaude(info) {
  if (!info) return;
  const w = info.unifiedWindows || {};
  const win = x => (x ? { util: Number(x.utilization) || 0, resetsAt: x.resetsAt ? x.resetsAt * 1000 : null, status: x.status || '' } : null);
  Q.claude = { ts: Date.now(), status: info.status || '', fiveHour: win(w.five_hour), sevenDay: win(w.seven_day) };
  if (!Q.claude.fiveHour && !Q.claude.sevenDay && info.rateLimitType) Q.claude[info.rateLimitType === 'five_hour' ? 'fiveHour' : 'sevenDay'] = win(info);
  save();
}

// นับการใช้ต่อวัน: kind = ok | limit | error
export function noteUse(key, kind, msg = '') {
  const u = Q.use[key] ||= {};
  if (u.day !== today()) Object.assign(u, { day: today(), ok: 0, limit: 0, error: 0 });
  u[kind] = (u[kind] || 0) + 1;
  u.last = Date.now();
  if (kind === 'limit') { u.lastLimit = Date.now(); u.lastLimitMsg = String(msg).slice(0, 200); }
  save();
}
export const useOf = key => { const u = Q.use[key]; return u && u.day === today() ? u : { day: today(), ok: 0, limit: 0, error: 0, lastLimit: u?.lastLimit || null, lastLimitMsg: u?.lastLimitMsg || '' }; };
export const claudeQuota = () => Q.claude || null;

// ไฟล์ session ล่าสุดของแอป Codex → rate_limits ตัวล่าสุด
export function codexLimits() {
  const root = path.join(os.homedir(), '.codex', 'sessions');
  const newest = [];
  const walk = (dir, depth) => {
    let list = [];
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    // โฟลเดอร์เป็น ปี/เดือน/วัน → ดูเฉพาะ 2 โฟลเดอร์ล่าสุดในแต่ละชั้น
    const dirs = list.filter(e => e.isDirectory()).map(e => e.name).sort().reverse().slice(0, 2);
    for (const d of dirs) walk(path.join(dir, d), depth + 1);
    for (const e of list) if (e.isFile() && e.name.endsWith('.jsonl')) { const f = path.join(dir, e.name); try { newest.push({ f, t: fs.statSync(f).mtimeMs }); } catch { /* ignore */ } }
  };
  walk(root, 0);
  newest.sort((a, b) => b.t - a.t);
  for (const { f } of newest.slice(0, 6)) {
    let text = '';
    try { const buf = fs.readFileSync(f); text = buf.subarray(Math.max(0, buf.length - 400_000)).toString('utf-8'); } catch { continue; }
    const lines = text.split('\n').filter(l => l.includes('"rate_limits"'));
    for (const l of lines.reverse()) {
      try {
        const o = JSON.parse(l);
        const rl = o.payload?.rate_limits || o.rate_limits || o.msg?.rate_limits;
        if (!rl) continue;
        const win = x => (x ? { util: (Number(x.used_percent) || 0) / 100, windowMinutes: x.window_minutes || null, resetsAt: x.resets_at ? x.resets_at * 1000 : null } : null);
        return { ts: o.timestamp ? Date.parse(o.timestamp) : null, plan: rl.plan_type || '', primary: win(rl.primary), secondary: win(rl.secondary), reached: rl.rate_limit_reached_type || null };
      } catch { /* บรรทัดไม่สมบูรณ์ */ }
    }
  }
  return null;
}

// ขอตัวเลขโควตา Claude ล่าสุด: เรียก Haiku สั้นที่สุด (ไม่บันทึกประวัติ) แล้วอ่าน rate_limit_event
export function probeClaude(exe) {
  return new Promise(resolve => {
    if (!exe) return resolve(false);
    const env = { ...process.env };
    for (const k of Object.keys(env)) if (/^CLAUDECODE$|^CLAUDE_CODE_/.test(k)) delete env[k];
    const p = spawn(exe, ['-p', '--model', 'haiku', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--strict-mcp-config'], { windowsHide: true, env, cwd: os.tmpdir() });
    let buf = '', got = false;
    const done = () => { clearTimeout(t); resolve(got); };
    const t = setTimeout(() => { try { p.kill(); } catch { /* ignore */ } }, 90_000);
    p.stdout.setEncoding('utf-8');
    p.stdout.on('data', d => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const l = buf.slice(0, i); buf = buf.slice(i + 1);
        if (!l.includes('rate_limit_event')) continue;
        try { noteClaude(JSON.parse(l).rate_limit_info); got = true; } catch { /* ignore */ }
      }
    });
    p.on('error', done);
    p.on('close', done);
    p.stdin.end('Reply with a single dot.', 'utf-8');
  });
}

// ================= สัญญาณชีพของระบบ (ไอคอนสมองบนหน้างาน) =================
// "ทำงานอยู่" ต้องมีหลักฐานจริงอย่างใดอย่างหนึ่ง:
//   1) มีสัญญาณล่าสุดไม่เกิน 2 นาที (AI ส่งข้อความ/เรียกเครื่องมือ/ตอบกลับ, ระบบเขียนไฟล์/เปลี่ยนขั้น)
//   2) มีการเรียก AI ค้างอยู่ที่เริ่มไม่เกินเพดานของมัน (เช่น Claude เขียนโค้ดนาน ๆ โดยไม่พูด) — เกินเพดาน = ค้าง
// ไม่มีทั้งสองอย่าง = ไม่กระพริบ (ค้าง) — กันกรณี "ระบบค้างแต่ไอคอนยังกระพริบ"
const ACT = { last: 0, lastWho: '', calls: new Map(), seq: 0 };
export function touchActivity(who = '') { ACT.last = Date.now(); if (who) ACT.lastWho = String(who).slice(0, 60); }
// คืนฟังก์ชันจบการเรียก · maxMs = นานสุดที่ยังถือว่าปกติ (เกินนี้ถือว่าค้าง แม้ process ยังอยู่)
export function beginCall(who, maxMs = 10 * 60_000) {
  const id = ++ACT.seq;
  ACT.calls.set(id, { who: String(who).slice(0, 60), started: Date.now(), maxMs });
  touchActivity(who);
  return () => { if (ACT.calls.delete(id)) touchActivity(who); };
}
export function activityState(now = Date.now()) {
  const calls = [...ACT.calls.values()];
  const healthy = calls.filter(c => now - c.started < c.maxMs);
  const overdue = calls.filter(c => now - c.started >= c.maxMs);
  const sinceSignal = ACT.last ? now - ACT.last : null;
  const alive = (sinceSignal != null && sinceSignal < 120_000) || healthy.length > 0;
  const waitingOn = healthy.sort((a, b) => a.started - b.started)[0] || null;
  return {
    alive, sinceSignal, lastWho: ACT.lastWho, inflight: calls.length,
    waitingOn: waitingOn ? { who: waitingOn.who, secs: Math.round((now - waitingOn.started) / 1000) } : null,
    overdue: overdue.map(c => ({ who: c.who, mins: Math.round((now - c.started) / 60000) })),
  };
}

// มีการเรียก AI ในเครื่องค้างอยู่ไหม (ตัวดูแลฮาร์ดแวร์ใช้แยก "GPU ถูกเราใช้" กับ "GPU ถูกโปรแกรมอื่นใช้")
export const localCallActive = () => [...ACT.calls.values()].some(c => /ในเครื่อง|ollama/i.test(c.who));
