// VeloAgent — ด่านพิสูจน์งาน (Proof Gate): ตรวจไฟล์งานด้วยการ "ลองจริง" แบบไม่รันโค้ดของงาน และไม่ใช้ token
// หลัก: ตรวจเฉพาะสิ่งที่ผิดแน่นอน (ไวยากรณ์พัง, JSON เสีย, ไฟล์ที่อ้างถึงไม่มีอยู่, ไฟล์ว่าง) → นับเป็นปัญหาที่ "ยืนยันแล้ว" (verified)
//      สิ่งที่น่าสงสัยแต่ไม่แน่นอน (TODO, โค้ดที่ตัดทิ้งไว้) → เป็นแค่คำเตือน ไม่ส่งแก้อัตโนมัติ
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { scanFiles } from './builders.js';

const MAX_BYTES = 2_000_000;

// หาตัวรัน Python ตัวจริง (ไม่เอาตัวหลอกของ Microsoft Store ใน WindowsApps ที่จะเปิดหน้าร้านค้า)
let PYTHON;
function python() {
  if (PYTHON !== undefined) return PYTHON;
  PYTHON = null;
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
    if (!dir || /WindowsApps/i.test(dir)) continue;
    const p = path.join(dir, 'python.exe');
    if (fs.existsSync(p)) { PYTHON = p; break; }
  }
  return PYTHON;
}

// ตัดคอมเมนต์และสตริงออกแบบหยาบ เพื่อนับวงเล็บปีกกา (ภาษา C/C++/Arduino/CSS)
function stripCLike(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '')
    .replace(/"(?:\\.|[^"\\\n])*"/g, '""')
    .replace(/'(?:\\.|[^'\\\n])*'/g, "''");
}

function braceBalance(src) {
  let depth = 0;
  for (const ch of src) {
    if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth < 0) return depth; }
  }
  return depth;
}

// ร่องรอยงานที่ยังไม่เสร็จ (AI ชอบทิ้งไว้)
const PLACEHOLDER_RE = /\b(TODO|FIXME)\b|lorem ipsum|\.\.\.\s*(rest of|remaining|existing) (the )?code|\/\/\s*\.\.\.\s*$|ใส่โค้ดตรงนี้|(implement|add) (this|your code) here/im;

function checkJs(file, full) {
  const r = spawnSync(process.execPath, ['--check', full], { encoding: 'utf-8', windowsHide: true, timeout: 20_000, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
  if (r.status === 0) return null;
  const lines = (r.stderr || r.stdout || '').split(/\r?\n/);
  const where = (lines.find(l => /:\d+\s*$/.test(l)) || '').trim().replace(full, file).replace(/^.*[\\/]/, '');
  const what = (lines.find(l => /^\w*Error:/.test(l.trim())) || '').trim();
  const msg = [where, what].filter(Boolean).join(' — ').slice(0, 300);
  // ไฟล์ ESM ที่มี import ในไฟล์ .js ที่ไม่ใช่ module — node --check รายงานว่า "Cannot use import" → ไม่ใช่ไวยากรณ์พังจริง
  if (/Cannot use import statement|import declarations may only appear/i.test(msg)) return null;
  return msg || 'syntax error';
}

function checkPy(full) {
  const py = python();
  if (!py) return null;
  const r = spawnSync(py, ['-c', 'import ast,sys; ast.parse(open(sys.argv[1],encoding="utf-8").read())', full], { encoding: 'utf-8', windowsHide: true, timeout: 20_000 });
  if (r.status === 0) return null;
  return (r.stderr || '').trim().split(/\r?\n/).slice(-2).join(' ').slice(0, 300) || 'syntax error';
}

function localRefs(html) {
  const refs = new Set();
  for (const m of html.matchAll(/<(?:script|img|link|source|audio|video|iframe)\b[^>]*?\s(?:src|href)\s*=\s*["']([^"'#?]+)/gi)) refs.add(m[1].trim());
  for (const m of html.matchAll(/<a\b[^>]*?\shref\s*=\s*["']([^"'#?]+\.(?:html?|pdf|png|jpe?g|svg|css|js))["']/gi)) refs.add(m[1].trim());
  return [...refs].filter(r => r && !/^(?:[a-z]+:|\/\/|data:|\{|\$)/i.test(r));
}

/**
 * ตรวจโฟลเดอร์งาน คืน { checked, checks:[{file,kind,ok,severity,detail}], failures, warnings, score }
 * severity: 'high' = ผิดแน่นอน (verified) / 'low' = คำเตือน
 */
export function proofCheck(dir) {
  const out = { ts: Date.now(), checked: 0, checks: [], failures: [], warnings: [], score: 100 };
  if (!dir || !fs.existsSync(dir)) return out;
  const files = scanFiles(dir);
  const names = new Set(Object.keys(files).map(f => f.toLowerCase()));
  const add = (file, kind, ok, detail = '', severity = 'high') => {
    const c = { file, kind, ok, detail: String(detail).slice(0, 300), severity: ok ? '' : severity };
    out.checks.push(c);
    if (!ok) (severity === 'high' ? out.failures : out.warnings).push(c);
  };

  for (const [rel, info] of Object.entries(files)) {
    const ext = path.extname(rel).toLowerCase();
    if (!/^\.(m?js|cjs|json|py|html?|css|ino|c|cpp|h|hpp|md|txt|svg)$/.test(ext)) continue;
    const full = path.join(dir, rel);
    if (info.size > MAX_BYTES) continue;
    out.checked++;
    let src = '';
    try { src = fs.readFileSync(full, 'utf-8'); } catch { continue; }
    if (!src.trim()) { add(rel, 'empty', false, 'empty file'); continue; }

    if (/^\.(m?js|cjs)$/.test(ext)) { const e = checkJs(rel, full); add(rel, 'syntax', !e, e || ''); }
    else if (ext === '.json') { try { JSON.parse(src.replace(/^﻿/, '')); add(rel, 'json', true); } catch (e) { add(rel, 'json', false, e.message); } }
    else if (ext === '.py') { const e = checkPy(full); if (e !== null || python()) add(rel, 'syntax', !e, e || ''); }
    else if (/^\.(ino|c|cpp|h|hpp|css)$/.test(ext)) {
      const b = braceBalance(stripCLike(src));
      add(rel, 'braces', b === 0, b === 0 ? '' : (b > 0 ? `missing ${b} closing }` : 'extra }'));
    } else if (/^\.html?$/.test(ext)) {
      const missing = localRefs(src).filter(r => {
        const target = path.posix.normalize(path.posix.join(path.posix.dirname(rel), decodeURI(r).replace(/\\/g, '/'))).replace(/^\.\//, '');
        return !names.has(target.toLowerCase());
      });
      add(rel, 'links', !missing.length, missing.length ? `missing: ${missing.slice(0, 6).join(', ')}` : '');
      // สคริปต์ inline ที่ไวยากรณ์พัง
      const inline = [...src.matchAll(/<script(?![^>]*\bsrc=)(?![^>]*type=["'](?:module|application\/ld\+json|text\/template)["'])[^>]*>([\s\S]*?)<\/script>/gi)].map(m => m[1]).join('\n;\n');
      if (inline.trim()) {
        try { new Function(inline); } catch (e) { if (e instanceof SyntaxError) add(rel, 'inline-script', false, e.message); }
      }
    }
    if (ext !== '.md' && ext !== '.txt' && PLACEHOLDER_RE.test(src)) {
      const m = src.match(PLACEHOLDER_RE);
      add(rel, 'unfinished', false, `"${m[0].trim().slice(0, 60)}"`, 'low');
    }
  }
  // คะแนน: ข้อผิดแน่นอนหัก 15 / คำเตือนหัก 3
  out.score = Math.max(0, 100 - out.failures.length * 15 - out.warnings.length * 3);
  return out;
}

// แปลงผลพิสูจน์เป็นรายการปัญหาแบบเดียวกับผลตรวจของผู้คุม (เฉพาะข้อที่ผิดแน่นอน)
export function proofIssues(proof, lang = 'th') {
  const en = lang === 'en';
  const say = {
    syntax: en ? 'syntax error' : 'ไวยากรณ์ผิด',
    json: en ? 'invalid JSON' : 'JSON เสีย',
    braces: en ? 'unbalanced braces' : 'วงเล็บปีกกาไม่ครบคู่',
    links: en ? 'references files that do not exist' : 'อ้างถึงไฟล์ที่ไม่มีอยู่',
    'inline-script': en ? 'broken inline <script>' : 'สคริปต์ในหน้า HTML ไวยากรณ์ผิด',
    empty: en ? 'file is empty' : 'ไฟล์ว่างเปล่า',
  };
  return (proof?.failures || []).map(f => ({
    severity: 'high', file: f.file, verified: true, by: 'proof-gate', item: `${f.file}: ${say[f.kind] || f.kind}`,
    problem: `${say[f.kind] || f.kind}${f.detail ? ` — ${f.detail}` : ''}`,
    fix: en ? `Fix ${f.file} so it passes the ${f.kind} check` : `แก้ ${f.file} ให้ผ่านการตรวจ ${say[f.kind] || f.kind}`,
  }));
}

// ---------- ตรวจตอนรันจริง (เฉพาะในโปรแกรม Electron: globalThis.veloRenderCheck จาก electron/main.js) ----------
export function entryHtml(dir) {
  const htmls = Object.keys(scanFiles(dir)).filter(f => /\.html?$/i.test(f) && !/^(node_modules|dist|build)\//i.test(f));
  if (!htmls.length) return null;
  return htmls.find(f => /^index\.html?$/i.test(f)) || htmls.sort((a, b) => a.split('/').length - b.split('/').length || a.length - b.length)[0];
}

export async function runtimeCheck(dir, outDir) {
  if (typeof globalThis.veloRenderCheck !== 'function' || !dir) return null;
  const entry = entryHtml(dir);
  if (!entry) return null;
  try {
    const r = await globalThis.veloRenderCheck(path.join(dir, entry), { outDir });
    return { ...r, entry, ts: Date.now() };
  } catch (e) { return { entry, error: e.message, pageErrors: [], consoleErrors: [], failed: [], views: [] }; }
}

// ผลรันจริง → ปัญหาที่ยืนยันแล้ว (วัดได้จริง ไม่ใช่ความเห็นของโมเดล)
export function runtimeIssues(rt, lang = 'th') {
  if (!rt || rt.error) return [];
  const en = lang === 'en';
  const out = [];
  const add = (severity, problem, fix) => out.push({ severity, file: rt.entry, verified: true, by: 'runtime-check', item: problem, problem, fix });
  for (const e of rt.pageErrors.slice(0, 5)) add('high', `${en ? 'JavaScript error when the page runs' : 'หน้าเว็บมี error ตอนรันจริง'}: ${e}`, en ? 'Fix the code so the page loads with no errors in the console' : 'แก้โค้ดให้หน้าเว็บโหลดแล้วไม่มี error ใน console');
  for (const f of rt.failed.slice(0, 5)) add('high', `${en ? 'File failed to load' : 'โหลดไฟล์ไม่ได้'}: ${f}`, en ? 'Create the file or fix the path' : 'สร้างไฟล์นั้นหรือแก้ path ให้ถูก');
  const desk = rt.views.find(v => v.width >= 600);
  if (desk && desk.text < 15 && desk.media === 0) add('high', en ? 'The page renders blank' : 'หน้าเว็บแสดงผลว่างเปล่า', en ? 'Make sure content renders on load' : 'ทำให้เนื้อหาแสดงตั้งแต่เปิดหน้า');
  const mob = rt.views.find(v => v.width < 600);
  if (mob?.overflowX) add('medium', en ? `Horizontal scrolling on a 390px phone screen (content ${mob.scrollW}px wide)` : `บนจอมือถือ 390px เนื้อหากว้าง ${mob.scrollW}px จนต้องเลื่อนด้านข้าง`, en ? 'Make the layout responsive (max-width, flex-wrap, @media)' : 'ทำ layout ให้ responsive (max-width, flex-wrap, @media)');
  return out;
}
