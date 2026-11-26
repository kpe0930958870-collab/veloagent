// VeloAgent — เก็บชิ้นงานบน Google Drive แยกหมวด (รูปภาพ / เอกสาร / โค้ด / เว็บไซต์ / อื่นๆ)
// หลัก: ชิ้นงานอยู่บน Drive; ในเครื่องมีเฉพาะตอนกำลังสร้าง (โปรแกรมสร้างงานต้องใช้ไฟล์จริง) — เสร็จแล้วย้ายขึ้น Drive
// และย้ายโฟลเดอร์ในเครื่องไปถังขยะ (กู้คืนได้) จะได้ไฟล์ลงเครื่องอีกครั้งก็ต่อเมื่อผู้ใช้กดดาวน์โหลดหรือเปิดงานแก้ต่อ
import fs from 'fs';
import path from 'path';
import os from 'os';
import { spawnSync } from 'child_process';
import { listWorkFiles } from './builders.js';
import { log } from './config.js';

const EXT = {
  image: /\.(svg|png|jpe?g|gif|webp|bmp|ico)$/i,
  web: /\.(html?)$/i,
  doc: /\.(md|txt|csv|pdf|docx?|pptx?|xlsx?|rtf|odt)$/i,
  code: /\.(ino|c|cc|cpp|h|hpp|py|js|mjs|ts|tsx|jsx|java|kt|go|rs|php|rb|cs|swift|sh|ps1|bat|cmd|sql|json|ya?ml|toml|ini|css|vue|svelte)$/i,
};
export function catOfFile(name) {
  for (const [cat, re] of Object.entries(EXT)) if (re.test(name)) return cat;
  return 'other';
}
// หมวดของงานทั้งชิ้น: มีหน้าเว็บ → เว็บไซต์; มีโค้ด → โค้ด; มีแต่ภาพ → รูปภาพ; นอกนั้น → เอกสาร
export function catOfTask(files) {
  const cats = new Set(files.map(catOfFile));
  if (cats.has('web')) return 'web';
  if (cats.has('code')) return 'code';
  if (cats.size && [...cats].every(c => c === 'image')) return 'image';
  if (cats.has('doc')) return 'doc';
  return 'other';
}
const LANG_EXT = { html: 'html', svg: 'svg', xml: 'xml', markdown: 'md', md: 'md', text: 'txt', txt: 'txt', csv: 'csv', json: 'json', javascript: 'js', js: 'js', typescript: 'ts', ts: 'ts', python: 'py', py: 'py', cpp: 'cpp', 'c++': 'cpp', c: 'c', arduino: 'ino', ino: 'ino', css: 'css', bash: 'sh', sh: 'sh', powershell: 'ps1', sql: 'sql', yaml: 'yml', java: 'java', go: 'go', rust: 'rs' };
export const safeName = s => String(s || '').replace(/[\\/:*?"<>|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'งาน';

// ชื่อไฟล์ของ artifact: ใช้ชื่อที่ผู้ใช้ตั้ง ถ้าไม่มีนามสกุลเติมตามภาษาโค้ด
export function artifactFileName(a) {
  const base = safeName(a.title);
  if (/\.[a-z0-9]{1,5}$/i.test(base)) return base;
  return `${base}.${LANG_EXT[String(a.lang || '').toLowerCase()] || 'txt'}`;
}

export async function saveArtifactWork(repo, a, content) {
  if (repo.kind !== 'drive') return null;
  const file = artifactFileName(a);
  const cat = catOfFile(file);
  await repo.store.putWork(cat, file, content);
  return { cat, path: file };
}

export async function deleteArtifactWork(repo, a) {
  if (repo.kind !== 'drive' || !a?.driveFile) return;
  await repo.store.delWork(a.driveFile.cat, a.driveFile.path);
}

// บันทึกไฟล์ใดๆ (เช่น ภาพ PNG จากตัวแก้ภาพ) ลงหมวดที่เหมาะ
export async function saveWorkFile(repo, name, data) {
  if (repo.kind !== 'drive') throw new Error('storage is not Google Drive');
  const file = safeName(name);
  const cat = catOfFile(file);
  const r = await repo.store.putWork(cat, file, data);
  return { cat, path: file, folderId: r.folderId };
}

// ย้ายโฟลเดอร์ไปถังขยะของ Windows (กู้คืนได้) — เปลี่ยนชื่อก่อนเพื่อเช็กว่าไม่มีโปรแกรมไหนเปิดค้างอยู่ (ถ้ามีจะไม่แตะ)
export function recycleDir(dir) {
  if (!dir || !fs.existsSync(dir)) return true;
  const probe = `${dir}.velo-moving`;
  try { fs.renameSync(dir, probe); } catch (e) { log('recycle: in use, kept', dir, e.code || e.message); return false; }
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    "Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($env:VELO_DIR, 'OnlyErrorDialogs', 'SendToRecycleBin')"],
  { env: { ...process.env, VELO_DIR: probe }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 });
  if (fs.existsSync(probe)) {
    try { fs.renameSync(probe, dir); } catch { /* ignore */ }
    log('recycle failed', dir, String(r.stderr || '').slice(0, 200));
    return false;
  }
  return true;
}

// งานเสร็จ → อัปโหลดไฟล์งานขึ้น Drive (ชิ้นงาน/<หมวด>/<ชื่องาน>/) แล้วเอาออกจากเครื่อง
export async function archiveTask(repo, task, { removeLocal = true } = {}) {
  if (repo.kind !== 'drive' || !task.workspace || !fs.existsSync(task.workspace)) return null;
  const files = listWorkFiles(task.workspace);
  if (!files.length) return null;
  const cat = catOfTask(files);
  const folder = `${safeName(task.title)} (${task.id.slice(0, 6)})`;
  for (const rel of files) await repo.store.putWork(cat, `${folder}/${rel}`, fs.readFileSync(path.join(task.workspace, rel)));
  const folderId = await repo.store.workFolder(cat, folder);
  task.archive = { cat, folder, folderId, files, at: Date.now(), removed: false };
  if (removeLocal) task.archive.removed = recycleDir(task.workspace);
  log('archived task', task.id, cat, files.length, 'files', task.archive.removed ? '(local removed)' : '(local kept)');
  return task.archive;
}

// ดึงไฟล์งานกลับจาก Drive (เปิดงานแก้ต่อ / ดาวน์โหลด)
export async function restoreTask(repo, task, dir = task.workspace) {
  if (!task.archive?.folderId || repo.kind !== 'drive') return false;
  fs.mkdirSync(dir, { recursive: true });
  for (const { rel, data } of await repo.store.readFolder(task.archive.folderId)) {
    if (rel.split('/').some(p => p === '..' || !p)) continue;
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, data);
  }
  for (const [n, txt] of Object.entries(task.files || {})) {
    const p = path.join(dir, n);
    if (!fs.existsSync(p)) fs.writeFileSync(p, txt, 'utf-8');
  }
  return true;
}

export const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'velo-dl-'));
