// VeloAgent — สร้างภาพประกอบ (นิทานภาพ / โปสเตอร์ / แผ่นพับ ฯลฯ)
// ทางเดียวที่ใช้ได้กับบัญชีของผู้ใช้ตอนนี้: Antigravity (agy) ที่มีเครื่องมือ image-generator ของบัญชี Google AI Pro
//   (Gemini API Key แบบฟรีสร้างภาพไม่ได้ — โควตา 0 ภาพ/วัน จนกว่าจะเปิด billing; ทดสอบแล้ว 2026-11-26)
// ตัวสร้างงานเขียนรายการภาพไว้ใน images.json: [{"file":"images/p01.png","prompt":"...","aspect":"4:3"}]
// VeloAgent สร้างเฉพาะภาพที่ยังไม่มีไฟล์ → ถ้าโควตาภาพเต็ม คืนเวลาที่โควตารีเซ็ต (ภารกิจรอแล้วทำต่อเอง ไม่ส่งงานที่ไม่มีภาพ)
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { agy } from './providers.js';
import { lowPriority } from './hwguard.js';
import { beginCall } from './quota.js';
import { log } from './config.js';

export function readManifest(dir) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dir, 'images.json'), 'utf-8'));
    const list = Array.isArray(j) ? j : j.images || [];
    return list.map(x => ({ file: String(x.file || '').replace(/\\/g, '/'), prompt: String(x.prompt || ''), aspect: String(x.aspect || '4:3') }))
      .filter(x => x.file && x.prompt && /\.(png|jpe?g|webp)$/i.test(x.file) && !x.file.includes('..') && !path.isAbsolute(x.file));
  } catch { return null; }
}
export const missingImages = (dir, list) => (list || []).filter(x => !fs.existsSync(path.join(dir, x.file)));

// "reset after 4h41m2s" / "resets in 12m30s" → เวลาที่รีเซ็ต
export function resetAt(text, now = Date.now()) {
  const m = String(text).match(/reset(?:s)?\s+(?:after|in)\s+(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:(\d+)s)?/i);
  if (!m || !(m[1] || m[2] || m[3])) return null;
  return now + ((+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0)) * 1000 + 60_000; // เผื่อ 1 นาที
}

export function illustrate(dir, items, { signal, say } = {}) {
  return new Promise(resolve => {
    if (!agy.path) return resolve({ made: [], limitUntil: null, error: 'Antigravity not found' });
    const batch = items.slice(0, 12);
    const prompt = `Use your image generation tool to create each image below. Save every image at the exact relative path given (create folders as needed). Do not create, edit or delete any other file.
Style: consistent characters and art style across all images, child-friendly, no text or letters inside the images.

${batch.map((x, i) => `${i + 1}. ${x.file} (aspect ${x.aspect}): ${x.prompt}`).join('\n')}

When finished, reply with the list of files you saved.`;
    say?.(`สร้างภาพประกอบ ${batch.length} ภาพ`);
    const end = beginCall('Antigravity (สร้างภาพ)', 20 * 60_000);
    const p = lowPriority(spawn(agy.path, ['-p', prompt, '--mode=accept-edits', '--output-format', 'text'], { cwd: dir, windowsHide: true }));
    let out = '';
    const kill = () => { try { p.kill(); } catch { /* ignore */ } };
    const timer = setTimeout(kill, 20 * 60_000);
    signal?.addEventListener('abort', kill, { once: true });
    p.stdout.setEncoding('utf-8');
    p.stdout.on('data', d => { out += d; say?.(String(d).trim().split('\n').pop().slice(0, 160)); });
    p.stderr.on('data', d => (out += d));
    const done = () => {
      clearTimeout(timer); end();
      const made = batch.filter(x => fs.existsSync(path.join(dir, x.file)));
      const limited = /RESOURCE_EXHAUSTED|exhausted your capacity|quota|\b429\b/i.test(out);
      const limitUntil = limited && made.length < batch.length ? (resetAt(out) || Date.now() + 60 * 60_000) : null;
      if (limitUntil) log('illustrate limit until', new Date(limitUntil).toISOString());
      resolve({ made: made.map(x => x.file), limitUntil, error: made.length ? '' : out.slice(-300) });
    };
    p.on('error', done);
    p.on('close', done);
  });
}
