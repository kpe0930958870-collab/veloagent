// VeloAgent — จุดบันทึกงาน (Checkpoint) ด้วย git ในโฟลเดอร์งาน: บันทึกทุกรอบที่ตัวสร้างงานทำเสร็จ → ย้อนกลับได้ / เทียบได้ว่ารอบนี้แก้อะไร
// โฟลเดอร์ .git ไม่ถูกนับเป็นไฟล์งาน (SKIP_DIRS ใน builders.js) จึงไม่ถูกอัปขึ้น Drive และไม่ทำให้ผู้คุมตรวจวน
// ย้อนกลับ (rollback) เกิดจากผู้ใช้กดเท่านั้น
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { log } from './config.js';

let GIT;
function gitExe() {
  if (GIT !== undefined) return GIT;
  GIT = null;
  const cands = [
    ...String(process.env.PATH || '').split(path.delimiter).filter(Boolean).map(d => path.join(d, 'git.exe')),
    'C:\\Program Files\\Git\\cmd\\git.exe',
    'C:\\Program Files\\Git\\bin\\git.exe',
  ];
  GIT = cands.find(p => { try { return fs.existsSync(p); } catch { return false; } }) || null;
  return GIT;
}

function git(dir, args) {
  const exe = gitExe();
  if (!exe) return { ok: false, out: '', err: 'git not found' };
  const r = spawnSync(exe, ['-c', 'core.autocrlf=false', '-c', 'core.quotepath=false', '-c', 'user.name=VeloAgent', '-c', 'user.email=velo@localhost', '-c', 'commit.gpgsign=false', ...args],
    { cwd: dir, encoding: 'utf-8', windowsHide: true, timeout: 60_000 });
  return { ok: r.status === 0, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}

export const checkpointsAvailable = () => Boolean(gitExe());

const IGNORE = ['node_modules/', '.venv/', '__pycache__/', 'dist/', 'build/', '.next/', '.pio/', '*.velo-tmp', '*.velo-backup', 'launch-*.cmd', '.velo/', ''].join('\n');

function ensureRepo(dir) {
  if (fs.existsSync(path.join(dir, '.git'))) return true;
  const r = git(dir, ['init', '-q']);
  if (!r.ok) { log('checkpoint init', r.err); return false; }
  const gi = path.join(dir, '.gitignore');
  if (!fs.existsSync(gi)) fs.writeFileSync(gi, IGNORE, 'utf-8');
  return true;
}

// บันทึกจุดใหม่ (ถ้าไม่มีอะไรเปลี่ยน คืน null) → { hash, msg, ts, files }
export function snapshot(dir, msg) {
  if (!dir || !fs.existsSync(dir) || !gitExe()) return null;
  if (!ensureRepo(dir)) return null;
  git(dir, ['add', '-A']);
  const st = git(dir, ['status', '--porcelain']);
  if (!st.out) return null;
  const files = st.out.split(/\r?\n/).length;
  const c = git(dir, ['commit', '-q', '-m', String(msg).slice(0, 200)]);
  if (!c.ok) { log('checkpoint commit', c.err); return null; }
  const hash = git(dir, ['rev-parse', '--short', 'HEAD']).out;
  return { hash, msg: String(msg).slice(0, 200), ts: Date.now(), files };
}

export function list(dir, limit = 30) {
  if (!dir || !fs.existsSync(path.join(dir, '.git'))) return [];
  const r = git(dir, ['log', `-${limit}`, '--pretty=format:%h%x09%ct%x09%s', '--shortstat']);
  if (!r.ok) return [];
  const out = [];
  for (const line of r.out.split(/\r?\n/)) {
    const m = line.split('\t');
    if (m.length === 3) out.push({ hash: m[0], ts: Number(m[1]) * 1000, msg: m[2], stat: '' });
    else if (line.trim() && out.length) out.at(-1).stat = line.trim();
  }
  return out;
}

// ไฟล์ที่เปลี่ยนระหว่างจุดก่อนหน้ากับจุดล่าสุด (ไว้บอกผู้คุมว่ารอบนี้ตัวสร้างงานแก้อะไร)
export function lastChange(dir) {
  if (!dir || !fs.existsSync(path.join(dir, '.git'))) return '';
  const r = git(dir, ['diff', '--stat', 'HEAD~1', 'HEAD']);
  return r.ok ? r.out.slice(0, 2000) : '';
}

// ย้อนไฟล์งานกลับไปเหมือนจุดที่เลือก (บันทึกสถานะปัจจุบันไว้ก่อนเสมอ จึงย้อนกลับมาได้อีก)
export function rollback(dir, hash) {
  if (!/^[0-9a-f]{4,40}$/i.test(hash || '')) throw new Error('bad checkpoint');
  if (!fs.existsSync(path.join(dir, '.git'))) throw new Error('no checkpoints');
  snapshot(dir, 'ก่อนย้อนกลับ (auto)');
  const r = git(dir, ['restore', '--source', hash, '--worktree', '--staged', '--', '.']);
  if (!r.ok) throw new Error(r.err || 'restore failed');
  // ไฟล์ที่เกิดหลังจุดนั้น → ลบออกจาก working tree (git clean เฉพาะไฟล์ที่ track ไม่อยู่ในจุดนั้นแล้ว)
  git(dir, ['clean', '-fdq', '-e', '.gitignore']);
  return snapshot(dir, `ย้อนกลับไปที่ ${hash}`);
}
