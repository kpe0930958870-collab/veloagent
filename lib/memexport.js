// VeloAgent — ส่งออกความจำ (ที่อนุมัติแล้ว) ให้แอปอื่นใช้ชุดเดียวกัน
//   ~/.claude/CLAUDE.md  → Claude Code     ~/.gemini/GEMINI.md → Antigravity / agy
//   โฟลเดอร์งาน: CLAUDE.md / GEMINI.md / AGENTS.md (เฉพาะความจำของโปรเจกต์นั้น)
// เขียนเฉพาะในส่วนที่มีเครื่องหมายกำกับ — ข้อความอื่นของผู้ใช้ในไฟล์เดิมไม่ถูกแตะ และสำรองไฟล์เดิมก่อนเขียนครั้งแรก
import fs from 'fs';
import path from 'path';
import os from 'os';
import { log } from './config.js';

const START = '<!-- VeloAgent memory: start (สร้างอัตโนมัติ — แก้/ลบได้ที่เมนู "ความจำ" ในโปรแกรม VeloAgent) -->';
const END = '<!-- VeloAgent memory: end -->';
const TYPE_TH = { preference: 'ความชอบของผู้ใช้', fact: 'ข้อเท็จจริง', skill: 'วิธีที่ได้ผล', pitfall: 'ข้อควรระวัง' };
const ORDER = ['preference', 'fact', 'skill', 'pitfall'];

export function memoryMarkdown(items, projects, { projectId = null } = {}) {
  const approved = items.filter(m => m.status === 'approved' && (!projectId || m.scope === 'global' || m.projectId === projectId));
  if (!approved.length) return '';
  const pname = id => projects.find(p => p.id === id)?.name || id;
  const lines = ['## ความจำจาก VeloAgent', '', 'ข้อมูลที่ผู้ใช้อนุมัติแล้วจากงานที่ผ่านมา — ใช้เป็นบริบทประกอบการทำงาน', ''];
  const group = (title, list) => {
    if (!list.length) return;
    lines.push(`### ${title}`);
    for (const t of ORDER) for (const m of list.filter(x => x.type === t)) lines.push(`- (${TYPE_TH[t]}) ${m.text}`);
    lines.push('');
  };
  group('ทุกโปรเจกต์', approved.filter(m => m.scope === 'global'));
  const byProject = new Map();
  for (const m of approved.filter(x => x.scope !== 'global')) byProject.set(m.projectId, [...(byProject.get(m.projectId) || []), m]);
  for (const [pid, list] of byProject) group(`โปรเจกต์: ${pname(pid)}`, list);
  return lines.join('\n').trim();
}

// แทนที่เฉพาะส่วนที่มีเครื่องหมายกำกับ (ถ้าเนื้อหาว่าง = เอาส่วนนั้นออก)
export function writeManagedSection(file, body, { backup: doBackup = true } = {}) {
  let cur = '';
  try { cur = fs.readFileSync(file, 'utf-8'); } catch { /* ยังไม่มีไฟล์ */ }
  const has = cur.includes(START) && cur.includes(END);
  if (!body && !has) return false;
  const backup = `${file}.velo-backup`;
  if (doBackup && cur && !has && !fs.existsSync(backup)) fs.writeFileSync(backup, cur, 'utf-8'); // สำรองไฟล์เดิมของผู้ใช้ครั้งแรก
  let next;
  if (has) {
    const a = cur.indexOf(START), b = cur.indexOf(END) + END.length;
    next = body ? cur.slice(0, a) + `${START}\n${body}\n${END}` + cur.slice(b) : (cur.slice(0, a).trimEnd() + cur.slice(b)).trim() + '\n';
  } else {
    next = (cur.trimEnd() ? cur.trimEnd() + '\n\n' : '') + `${START}\n${body}\n${END}\n`;
  }
  if (next === cur) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, next, 'utf-8');
  return true;
}

export const GLOBAL_TARGETS = [
  { app: 'Claude Code', file: path.join(os.homedir(), '.claude', 'CLAUDE.md') },
  { app: 'Antigravity / agy', file: path.join(os.homedir(), '.gemini', 'GEMINI.md') },
];

export function exportMemory(repo) {
  const body = memoryMarkdown(repo.memory.items, repo.index.projects);
  const written = [];
  for (const t of GLOBAL_TARGETS) {
    try { if (writeManagedSection(t.file, body)) written.push(t); } catch (e) { log('memory export', t.file, e.message); }
  }
  return { count: repo.memory.items.filter(m => m.status === 'approved').length, written, targets: GLOBAL_TARGETS };
}
