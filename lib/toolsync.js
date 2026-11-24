// VeloAgent — ส่งผลงานของเครื่องมือ Claude Code ขึ้น Google Drive (VeloAgent/ClaudeTools/…)
// move     = ไฟล์ส่งมอบที่เสร็จแล้ว: อัปโหลดแล้วลบในเครื่อง (ไม่เก็บสำเนา)
// snapshot = ข้อมูลที่เครื่องมือยังต้องใช้ต่อ (กราฟของ Graphify / Understand Anything): อัปโหลดสำเนาเฉพาะไฟล์ที่เปลี่ยน ในเครื่องคงไว้
// ทำงานเฉพาะตอน Drive เขียนได้ — ถ้า Drive ใช้ไม่ได้ ไฟล์อยู่ในเครื่องตามเดิม รอรอบถัดไป
import fs from 'fs';
import path from 'path';
import { log } from './config.js';

const MAX_FILE = 25 * 1024 * 1024; // ข้ามไฟล์ใหญ่เกิน 25 MB
const SKIP = /(^|[\\/])(node_modules|\.git|cache|intermediate)([\\/]|$)/i;

function walk(dir, base = dir, out = []) {
  let ents = [];
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (SKIP.test(path.relative(base, p))) continue;
    if (e.isDirectory()) walk(p, base, out);
    else if (e.isFile()) out.push(p);
  }
  return out;
}

// แหล่งข้อมูล: [{ tool, dir, mode, label }]
// claude-mem คัดลอกไฟล์ส่งมอบไว้ที่ ~/.claude-mem/deliverables/<project>/ (junction → D:\ClaudeTools\claude-mem)
const MOVE_DIRS = [{ tool: 'claude-mem', dir: path.join(process.env.USERPROFILE || '', '.claude-mem', 'deliverables'), label: 'deliverables' }];

export function toolSources({ workspaceRoot, extraDirs = [], moveDirs = MOVE_DIRS }) {
  const src = moveDirs.map(m => ({ ...m, mode: 'move' }));
  const projects = [];
  for (const root of [workspaceRoot, ...extraDirs]) {
    try { for (const d of fs.readdirSync(root, { withFileTypes: true })) if (d.isDirectory()) projects.push(path.join(root, d.name)); } catch { /* ignore */ }
    projects.push(root);
  }
  for (const p of projects) {
    const name = path.basename(p);
    for (const [tool, sub] of [['graphify', 'graphify-out'], ['understand-anything', '.ua'], ['understand-anything', '.understand-anything']]) {
      const dir = path.join(p, sub);
      if (fs.existsSync(dir)) src.push({ tool, dir, mode: 'snapshot', label: name });
    }
  }
  return src;
}

// manifest = { "<ไฟล์เต็ม>": "<mtime>:<size>" } เก็บใน repo (toolsync.json) จะได้ไม่อัปโหลดไฟล์เดิมซ้ำ
export async function syncToolOutputs(repo, opts) {
  if (repo.kind !== 'drive' || !repo.writable || typeof repo.store.putTool !== 'function') return { skipped: 'drive-unavailable' };
  const manifest = (await repo.load('toolsync.json', () => ({ files: {} }))).files;
  let uploaded = 0, removed = 0, failed = 0;
  for (const s of toolSources(opts)) {
    for (const file of walk(s.dir)) {
      let st;
      try { st = fs.statSync(file); } catch { continue; }
      if (st.size > MAX_FILE) continue;
      const sig = `${st.mtimeMs}:${st.size}`;
      if (s.mode === 'snapshot' && manifest[file] === sig) continue;
      const rel = `${s.tool}/${s.label}/${path.relative(s.dir, file).split(path.sep).join('/')}`;
      try {
        await repo.store.putTool(rel, fs.readFileSync(file));
        uploaded++;
        if (s.mode === 'move') { fs.unlinkSync(file); removed++; delete manifest[file]; }
        else manifest[file] = sig;
      } catch (e) {
        failed++;
        log('toolsync failed', rel, e.message);
        repo.wentOffline?.(e);
        break;
      }
    }
    if (!repo.writable) break;
  }
  if (uploaded) { repo.touch('toolsync.json'); log('toolsync: uploaded', uploaded, 'removed local', removed); }
  return { uploaded, removed, failed };
}
