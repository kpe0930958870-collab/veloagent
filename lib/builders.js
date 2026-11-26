// VeloAgent — เฟส 3: เปิดโปรแกรมสร้างชิ้นงานพร้อม brief + เฝ้าดูความคืบหน้าแบบอ่านอย่างเดียว
// หลักสิทธิ์: เปิดโปรแกรมได้เฉพาะเมื่อผู้ใช้กดปุ่มเท่านั้น / ตัวเฝ้าดูอ่านไฟล์และประวัติอย่างเดียว ไม่เขียน ไม่สั่งงาน
import fs from 'fs';
import path from 'path';
import os from 'os';
import { spawn } from 'child_process';
import { claudeCli, agy } from './providers.js';
import { findGeminiApp } from './assistant.js';
import { log } from './config.js';
import { writeManagedSection } from './memexport.js';
import { writeZip } from './zip.js';

const home = os.homedir();
const LOCAL = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
const OWN_FILES = new Set(['brief.md', 'research.md', 'research-prompt.md', 'CLAUDE.md', 'GEMINI.md', 'AGENTS.md', 'launch-claude.cmd', 'launch-agy.cmd']);
const SKIP_DIRS = new Set(['node_modules', '.git', '.venv', '__pycache__', '.next', 'dist', 'build', '.pio']);

// เปิดหน้าต่าง Terminal ใหม่ในโฟลเดอร์งาน แล้วรันไฟล์ .cmd (หน้าต่างเปิดค้างไว้ด้วย /k)
function openTerminal(dir, cmdFile) {
  const wt = path.join(LOCAL, 'Microsoft', 'WindowsApps', 'wt.exe');
  const fallback = () => spawn('cmd.exe', ['/k', cmdFile], { cwd: dir, detached: true, stdio: 'ignore' }).unref();
  if (!fs.existsSync(wt)) return fallback();
  const p = spawn(wt, ['-d', dir, 'cmd', '/k', cmdFile], { detached: true, stdio: 'ignore' });
  p.on('error', fallback);
  p.unref();
}

function startDetached(cmdline) {
  spawn('cmd.exe', ['/d', '/c', cmdline], { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true }).unref();
}

export function detectApps() {
  const ide = path.join(LOCAL, 'Programs', 'Antigravity IDE', 'Antigravity IDE.exe');
  return {
    'claude-code': Boolean(claudeCli.path),
    'antigravity': Boolean(agy.path) || fs.existsSync(ide),
    'claude-desktop': true,   // เปิดผ่าน Start menu AppID (ติดตั้งจาก Store)
    'gemini-app': Boolean(findGeminiApp()),
    'chat': true,
  };
}

// คำสั่งเริ่มงานสำหรับเอเจนต์ใน Terminal (ASCII ล้วน เพื่อให้ไฟล์ .cmd ปลอดภัย)
function agentKickoff(replyLang) {
  const talk = replyLang === 'en' ? 'Talk to me in English.' : 'Talk to me in Thai.';
  return `Read brief.md and research.md in this folder, then build the deliverable described in brief.md. Work only inside this folder. First summarize your plan in a few bullet points, then start building. ${talk}`;
}

// ข้อความสำหรับวางในแอปแชท (Claude Desktop / Gemini)
function chatPaste(task, replyLang) {
  const intro = replyLang === 'en'
    ? 'Please build the deliverable described in this brief. Ask me if anything critical is missing.'
    : 'ช่วยสร้างชิ้นงานตาม brief ด้านล่างนี้ ถ้าขาดข้อมูลสำคัญให้ถามฉันก่อน';
  return `${intro}\n\n${task.files?.['brief.md'] || task.goal}`;
}

export function writePointers(dir, memoryMd = '') {
  const note = '# Project instructions\n\nThe full task brief is in `brief.md` and the research with sources is in `research.md` (same folder). Follow brief.md. Work only inside this folder.\n';
  for (const f of ['CLAUDE.md', 'GEMINI.md', 'AGENTS.md']) {
    const p = path.join(dir, f);
    if (!fs.existsSync(p)) fs.writeFileSync(p, note, 'utf-8');
    try { writeManagedSection(p, memoryMd, { backup: false }); } catch (e) { log('pointer memory', e.message); } // ความจำของโปรเจกต์นี้
  }
}

export function launchBuilder(task, builder, settings, memoryMd = '') {
  const dir = task.workspace;
  if (!dir || !fs.existsSync(dir)) throw new Error('workspace missing');
  const kickoff = agentKickoff(settings.replyLang);
  const title = `VeloAgent - ${builder}`;

  if (builder === 'claude-code') {
    if (!claudeCli.path) throw new Error('claude.exe not found');
    writePointers(dir, memoryMd);
    const cmd = path.join(dir, 'launch-claude.cmd');
    const args = hasClaudeSession(dir) ? '--continue' : `"${kickoff}"`;
    fs.writeFileSync(cmd, `@echo off\r\ntitle ${title}\r\ncd /d "%~dp0"\r\n"${claudeCli.path}" ${args}\r\n`, 'ascii');
    openTerminal(dir, cmd);
    return { mode: 'auto' };
  }

  if (builder === 'antigravity') {
    writePointers(dir, memoryMd);
    const ide = path.join(LOCAL, 'Programs', 'Antigravity IDE', 'Antigravity IDE.exe');
    if (fs.existsSync(ide)) spawn(ide, [dir], { detached: true, stdio: 'ignore' }).unref();
    if (agy.path) {
      const cmd = path.join(dir, 'launch-agy.cmd');
      fs.writeFileSync(cmd, `@echo off\r\ntitle ${title}\r\ncd /d "%~dp0"\r\n"${agy.path}" -i "${kickoff}"\r\n`, 'ascii');
      openTerminal(dir, cmd);
      return { mode: 'auto' };
    }
    return { mode: 'clipboard', clipboard: kickoff };
  }

  if (builder === 'claude-desktop') {
    startDetached('start "" explorer.exe shell:AppsFolder\\Claude_pzs8sxrjxfjjc!Claude');
    spawn('explorer.exe', [dir], { detached: true, stdio: 'ignore' }).unref();
    return { mode: 'clipboard', clipboard: chatPaste(task, settings.replyLang) };
  }

  if (builder === 'gemini-app') {
    const exe = findGeminiApp();
    if (exe) spawn(exe, [], { detached: true, stdio: 'ignore' }).unref();
    else startDetached('start "" explorer.exe shell:AppsFolder\\com.google.gemini.windows');
    spawn('explorer.exe', [dir], { detached: true, stdio: 'ignore' }).unref();
    return { mode: 'clipboard', clipboard: chatPaste(task, settings.replyLang) };
  }

  return { mode: 'chat' };
}

// โหมดโปรแกรม (Electron): ไม่เปิดหน้าต่างแยก — คืนข้อมูลให้หน้าจอเปิดเป็น "ช่อง" ในพื้นที่ทำงาน
export function builderSpec(task, builder, settings, memoryMd = '') {
  const dir = task.workspace;
  if (!dir || !fs.existsSync(dir)) throw new Error('workspace missing');
  const kickoff = agentKickoff(settings.replyLang);
  if (builder === 'claude-code') {
    if (!claudeCli.path) throw new Error('claude.exe not found');
    writePointers(dir, memoryMd);
    const resume = hasClaudeSession(dir);
    return { mode: 'embedded', resumed: resume, spec: { type: 'term', title: 'Claude Code', file: claudeCli.path, args: resume ? ['--continue'] : [kickoff], cwd: dir } };
  }
  // แอปตัวจริงในเครื่อง ดึงมาวางในช่อง (Dock)
  if (builder === 'antigravity') {
    writePointers(dir, memoryMd);
    return { mode: 'embedded', spec: { type: 'dock', app: 'antigravity', title: 'Antigravity IDE', folder: dir, kickoff } };
  }
  if (builder === 'claude-desktop') {
    return { mode: 'embedded', spec: { type: 'dock', app: 'claude', title: 'Claude', paste: chatPaste(task, settings.replyLang) } };
  }
  if (builder === 'gemini-app') {
    return { mode: 'embedded', spec: { type: 'dock', app: 'gemini', title: 'Gemini', paste: chatPaste(task, settings.replyLang) } };
  }
  return { mode: 'chat' };
}

// ---------------- ตัวเฝ้าดู (อ่านอย่างเดียว) ----------------
export function listWorkFiles(root) { return Object.keys(scanFiles(root)); }

export function scanFiles(root) {
  const out = {};
  let count = 0;
  const walk = (dir, depth) => {
    if (depth > 5 || count > 800) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) walk(full, depth + 1); continue; }
      const rel = path.relative(root, full).replace(/\\/g, '/');
      if (e.name.startsWith('~$')) continue; // ไฟล์ล็อกของ Word/Excel ตอนผู้ใช้เปิดไฟล์ดู — ไม่ใช่งานที่เปลี่ยน
      if (OWN_FILES.has(rel) || /^review-\d+\.md$/i.test(rel) || /\.velo-(backup|tmp)$/i.test(rel)) continue; // ไฟล์ของ VeloAgent เอง (รวมผลตรวจ) ไม่นับเป็นงานที่เปลี่ยน — กันตรวจวนไม่รู้จบ
      try { const st = fs.statSync(full); out[rel] = { size: st.size, mtime: st.mtimeMs }; count++; } catch { /* ignore */ }
    }
  };
  walk(root, 0);
  return out;
}

// ดาวน์โหลดชิ้นงาน: บีบเฉพาะไฟล์งาน (ไม่เอา brief / ผลตรวจ / ไฟล์ของ VeloAgent) เป็น .zip ไว้ในโฟลเดอร์ Downloads แล้วเปิดให้ดู
export function exportWork(task) {
  const dir = task.workspace;
  if (!dir || !fs.existsSync(dir)) throw new Error('workspace missing');
  const files = Object.keys(scanFiles(dir));
  if (!files.length) throw new Error('no work files');
  const downloads = path.join(home, 'Downloads');
  fs.mkdirSync(downloads, { recursive: true });
  const base = String(task.title || 'velo-work').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 60) || 'velo-work';
  let out = path.join(downloads, base + '.zip');
  for (let i = 2; fs.existsSync(out); i++) out = path.join(downloads, `${base} (${i}).zip`);
  // บีบด้วย Node เอง (lib/zip.js) — tar.exe ของ Windows รับชื่อไฟล์ภาษาไทยไม่ได้ ทำให้ดาวน์โหลดล้ม (2026-11-25)
  const tmp = path.join(downloads, `velo-${task.id}-${Date.now()}.zip`);
  try {
    writeZip(tmp, files.map(rel => ({ name: rel, file: path.join(dir, rel) })));
    fs.renameSync(tmp, out);
  } catch (e) { try { fs.unlinkSync(tmp); } catch { /* ignore */ } throw e; }
  spawn('explorer.exe', ['/select,', out], { detached: true, stdio: 'ignore' }).unref();
  return { file: out, count: files.length };
}

function claudeTranscriptDir(dir) {
  const enc = dir.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase();
  const base = path.join(home, '.claude', 'projects');
  try {
    const hit = fs.readdirSync(base).find(d => d.toLowerCase() === enc);
    return hit ? path.join(base, hit) : null;
  } catch { return null; }
}

// โฟลเดอร์งานนี้เคยมีแชท Claude Code ที่บันทึกไว้ไหม → ถ้ามี เปิดใหม่ด้วย --continue เพื่อคุยต่อจากเดิม (เห็นประวัติเดิม)
function hasClaudeSession(dir) {
  const tdir = claudeTranscriptDir(dir);
  try { return Boolean(tdir) && fs.readdirSync(tdir).some(f => f.endsWith('.jsonl') && fs.statSync(path.join(tdir, f)).size > 0); } catch { return false; }
}

export function readClaudeActivity(dir, since) {
  const tdir = claudeTranscriptDir(dir);
  if (!tdir) return null;
  let newest = null;
  for (const f of fs.readdirSync(tdir).filter(f => f.endsWith('.jsonl'))) {
    const st = fs.statSync(path.join(tdir, f));
    if (st.mtimeMs >= since && (!newest || st.mtimeMs > newest.mtime)) newest = { f, mtime: st.mtimeMs, size: st.size };
  }
  if (!newest) return null;
  // อ่านเฉพาะท้ายไฟล์ ~256KB
  const fd = fs.openSync(path.join(tdir, newest.f), 'r');
  const len = Math.min(newest.size, 256 * 1024);
  const buf = Buffer.alloc(len);
  fs.readSync(fd, buf, 0, len, newest.size - len);
  fs.closeSync(fd);
  let lastText = '', turns = 0, tools = 0;
  for (const line of buf.toString('utf-8').split('\n')) {
    let o; try { o = JSON.parse(line); } catch { continue; }
    if (o.type !== 'assistant' || !Array.isArray(o.message?.content)) continue;
    turns++;
    for (const c of o.message.content) {
      if (c.type === 'text' && c.text?.trim()) lastText = c.text.trim();
      if (c.type === 'tool_use') tools++;
    }
  }
  return { source: 'claude-code', session: newest.f.replace('.jsonl', ''), updated: newest.mtime, turns, tools, lastText: lastText.slice(0, 600) };
}

export class Observer {
  constructor(getRepo, saveTask) {
    this.getRepo = getRepo;
    this.saveTask = saveTask;
    this.onIdle = null;          // (task) => Promise — ผู้คุมตรวจงานเมื่อไฟล์หยุดเปลี่ยน
    this.reviewing = new Set();
    this.timer = setInterval(() => this.tick().catch(e => log('observer', e.message)), 15_000);
    this.timer.unref();
  }

  begin(task) {
    task.observe = { since: Date.now(), files: scanFiles(task.workspace), events: [], agent: null, lastChange: Date.now() };
  }

  async tick() {
    const repo = this.getRepo();
    if (!repo) return;
    for (const meta of repo.index.tasks || []) {
      if (meta.status !== 'building') continue;
      const task = await repo.load(`task_${meta.id}.json`);
      if (!task?.workspace || !task.observe) continue;
      let changed = false;
      const now = scanFiles(task.workspace);
      const prev = task.observe.files || {};
      const added = [], modified = [], removed = [];
      for (const [k, v] of Object.entries(now)) {
        if (!prev[k]) added.push(k);
        else if (prev[k].mtime !== v.mtime || prev[k].size !== v.size) modified.push(k);
      }
      for (const k of Object.keys(prev)) if (!now[k]) removed.push(k);
      if (added.length || modified.length || removed.length) {
        task.observe.files = now;
        task.observe.events.push({ ts: Date.now(), added, modified, removed });
        task.observe.events = task.observe.events.slice(-100);
        task.observe.lastChange = Date.now();
        task.log.push({ ts: Date.now(), text: `files:${added.length}|${modified.length}|${removed.length}|${[...added, ...modified].slice(0, 4).join(', ')}` });
        changed = true;
      }
      if (task.plan.builder === 'claude-code') {
        const act = readClaudeActivity(task.workspace, task.observe.since - 60_000);
        if (act && act.updated !== task.observe.agent?.updated) {
          task.observe.agent = act;
          changed = true;
        }
      }
      if (changed) this.saveTask(task);
      // มีไฟล์เปลี่ยนแล้วหยุดนิ่ง 90 วินาที (ตัวสร้างงานน่าจะทำเสร็จหนึ่งรอบ) และยังไม่ได้ตรวจหลังการเปลี่ยนแปลงนั้น
      const o = task.observe;
      const hasWork = Object.keys(o.files || {}).length > 0; // ยังไม่มีไฟล์งานเลย = ตัวสร้างงานยังไม่เริ่ม → ไม่ตรวจ
      const idle = hasWork && o.events?.length && Date.now() - o.lastChange > 90_000 && o.lastChange > (task.lastReviewAt || 0);
      if (idle && this.onIdle && !this.reviewing.has(task.id)) {
        this.reviewing.add(task.id);
        Promise.resolve(this.onIdle(task)).catch(e => log('auto review', e.message)).finally(() => this.reviewing.delete(task.id));
      }
    }
  }
}
