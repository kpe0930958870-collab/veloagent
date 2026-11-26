// VeloAgent — ตัวสร้างงานผ่าน Antigravity CLI (agy.exe) ด้วยบัญชี Google AI Pro ของผู้ใช้
// ใช้แทน Claude Code เมื่อ Claude ติดลิมิต (ก่อน Gemini API) — โมเดล Gemini Pro + โควตาของแพ็กเกจ Pro (2026-11-25)
//
// ทำไมไม่คุมแอป Gemini บนเดสก์ท็อป: แอปนั้นเป็นหน้าแชท ไม่มีช่องทางให้โปรแกรมอื่นสั่งงาน/อ่านไฟล์/เขียนไฟล์
// (ลองคุมหน้าจอแล้วพังบ่อย) — agy คือเครื่องมือทางการของ Google ที่ใช้บัญชีเดียวกัน และมีโหมดไม่มีหน้าต่าง (-p) ที่แก้ไฟล์ได้
//
// วิธีทำงาน:
//   1) agy -p "<คำสั่ง>" --mode=accept-edits --output-format stream-json (cwd = โฟลเดอร์งาน)
//      accept-edits = แก้ไฟล์ในโฟลเดอร์งานได้เอง แต่คำสั่ง terminal ถูกปฏิเสธเงียบ ๆ (ไม่ต้องไปแก้สิทธิ์ใน settings ของ Antigravity)
//   2) agy เขียนสคริปต์สร้างไฟล์ (output/build.py) → VeloAgent รันเองด้วย Python กลาง (python-docx, docx2pdf, …)
//   3) รันพัง → ส่ง error กลับให้ agy แก้ในบทสนทนาเดิม (--conversation) สูงสุด 2 รอบ
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { spawn } from 'child_process';
import { agy } from './providers.js';
import { pyenvPython, PY_PACKAGES } from './pyenv.js';
import { log } from './config.js';
import { lowPriority } from './hwguard.js';

const RUN_TIMEOUT = 5 * 60_000;

export const agyBuilderReady = () => Boolean(agy.path);

// รุ่นที่ใช้: ตั้งเอง (settings.agyBuilderModel) → Gemini Pro รุ่นใหม่สุดที่ agy มี → ค่าเริ่มต้นของ agy
export function agyBuilderModel(settings = {}) {
  const ids = (agy.models || []).map(m => m.id);
  if (settings.agyBuilderModel && ids.includes(settings.agyBuilderModel)) return settings.agyBuilderModel;
  const ver = id => (String(id).match(/(\d+(?:\.\d+)?)/) || [0, 0])[1] * 1;
  const pros = ids.filter(id => /gemini/i.test(id) && /pro/i.test(id) && !/image|tts|audio|live/i.test(id)).sort((a, b) => ver(b) - ver(a));
  return pros[0] || '';
}

// หาสคริปต์สร้างไฟล์ที่ agy เขียนไว้ (output/build.py ก่อน)
function findBuildScript(dir) {
  for (const rel of ['output/build.py', 'build.py', 'output/build_report.py', 'build_report.py', 'output/make.py', 'make.py']) {
    const full = path.join(dir, rel);
    if (fs.existsSync(full)) return full;
  }
  return null;
}

function runPython(script) {
  const py = pyenvPython();
  if (!py) return Promise.resolve({ code: -1, out: 'Python กลางของ VeloAgent ยังไม่พร้อม (กำลังติดตั้งแพ็กเกจ)' });
  return new Promise(resolve => {
    let out = '';
    const p = lowPriority(spawn(py, [script], { cwd: path.dirname(script), windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } }));
    const t = setTimeout(() => { try { p.kill(); } catch { /* ignore */ } }, RUN_TIMEOUT);
    p.stdout.on('data', d => (out += d)); p.stderr.on('data', d => (out += d));
    p.on('error', e => { clearTimeout(t); resolve({ code: -1, out: e.message }); });
    p.on('close', code => { clearTimeout(t); resolve({ code, out: out.slice(-6000) }); });
  });
}

// รัน agy หนึ่งครั้งแบบไม่มีหน้าต่าง — คืน { text, conversationId, usage, status, denied }
function runAgyOnce(dir, prompt, { model, conversation, signal, say, timeoutMin = 25, computerControl = false }) {
  return new Promise((resolve, reject) => {
    const args = ['-p', prompt, '--output-format', 'stream-json', '--mode', computerControl ? 'auto' : 'accept-edits', '--print-timeout', `${timeoutMin}m`];
    if (computerControl) args.push('--dangerously-skip-permissions');
    if (model) args.push('--model', model);
    if (conversation) args.push('--conversation', conversation);
    const p = lowPriority(spawn(agy.path, args, { cwd: dir, windowsHide: true }));
    let buf = '', text = '', result = null, conv = conversation || '', errText = '', stderr = '';
    const usage = { in: 0, out: 0 };
    let heard = Date.now(), silent = false;
    const kill = () => { try { p.kill(); } catch { /* ignore */ } };
    const watch = setInterval(() => { if (Date.now() - heard > 12 * 60_000) { silent = true; kill(); } }, 30_000);
    signal?.addEventListener('abort', kill, { once: true });
    const onLine = line => {
      let o; try { o = JSON.parse(line); } catch { return; }
      heard = Date.now();
      if (o.conversation_id) conv = o.conversation_id;
      const su = o.step_update;
      if (su) {
        if (su.conversation_id) conv = su.conversation_id;
        if (su.step_type === 'agent_response' && su.text_delta) { text += su.text_delta; }
        if (su.step_type === 'tool' && su.state === 'ACTIVE') {
          const prm = su.tool_info?.parameters || {};
          const target = prm.path || prm.file_path || prm.TargetFile || prm.target_file || prm.command || '';
          say?.(`${su.tool_name || su.tool_info?.name || 'tool'}${target ? ' ' + String(target).split(/[\\/]/).pop() : ''}`);
        }
        if (su.step_type === 'agent_response' && su.state === 'DONE' && text.trim()) say?.(text.trim().split('\n').pop());
      }
      if (o.event === 'result' || o.result) result = o.result || o;
      if (o.event === 'error') errText = o.error?.message || JSON.stringify(o.error || o);
    };
    p.stdout.on('data', d => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (line) onLine(line); }
    });
    p.stderr.on('data', d => { stderr += d; if (stderr.length > 20_000) stderr = stderr.slice(-10_000); });
    p.on('error', e => { clearInterval(watch); reject(e); });
    p.on('close', code => {
      clearInterval(watch);
      if (buf.trim()) onLine(buf.trim());
      if (signal?.aborted) return reject(new Error('aborted'));
      if (silent) return reject(new Error('Antigravity เงียบเกิน 12 นาที — หยุดรอบนี้'));
      const u = result?.usage || {};
      usage.in = (u.input_tokens || 0) + (u.cache_read_tokens || 0);
      usage.out = (u.output_tokens || 0) + (u.thinking_tokens || 0);
      const status = result?.status || (code === 0 ? 'SUCCESS' : 'ERROR');
      if (status !== 'SUCCESS') {
        const msg = result?.error?.message || result?.error || errText || stderr.trim().slice(-400) || `agy.exe exit ${code}`;
        const e = new Error(`Antigravity: ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`);
        if (/quota|limit|exhausted|429/i.test(e.message)) e.isLimit = true;
        return reject(e);
      }
      // คำสั่งที่ถูกปฏิเสธเงียบ ๆ (soft-denied) เขียนไว้ใน stderr — เก็บไว้บอกในบันทึก
      const denied = (stderr.match(/soft-denied[^\n]*/gi) || []).slice(0, 5);
      resolve({ text: String(result?.response ?? text).trim(), conversationId: result?.conversation_id || conv, usage, status, denied });
    });
  });
}

export async function runAgyBuilder(dir, prompt, { model, signal, say = () => {}, lang = 'th', computerControl = false } = {}) {
  if (!agy.path) throw new Error('ไม่พบ agy.exe (Antigravity CLI)');
  const py = pyenvPython();
  const computerCli = path.join(path.dirname(fileURLToPath(import.meta.url)), 'computer-cli.mjs');
  const rules = computerControl
    ? `\n\nHOW YOU WORK HERE (FULL COMPUTER CONTROL MODE IS ENABLED):\n- You have full permission to run terminal/PowerShell commands, launch desktop apps (such as IBM SPSS Statistics, Excel, Word, Edge/Chrome), open URLs in browsers, take screenshots and control mouse/keyboard GUI:\n  - node "${computerCli}" launch spss (or excel, word, edge, chrome, or a URL/file path)\n  - node "${computerCli}" windows\n  - node "${computerCli}" focus "<title or exe>"\n  - node "${computerCli}" screenshot [path.png]\n  - node "${computerCli}" click <x> <y> [left|right] [double]\n  - node "${computerCli}" type "<text>"  |  hotkey <ctrl+s|enter|alt+tab|...>  |  scroll <delta> [x] [y]\n- Save final deliverables in this folder (output/). Finish with a short summary in ${lang === 'en' ? 'English' : 'Thai'} of what you made.`
    : `

HOW YOU WORK HERE (VeloAgent runs you unattended; you are taking over from another AI that may have run out of quota):
- Work only inside this folder. Inspect the existing files first (brief.md, research.md, output/) and continue from them — do not start over or delete good work.
- You can create and edit files, but you CANNOT run terminal commands here (they are denied automatically). Do not try to run anything.
- To produce Word / PDF / Excel / PowerPoint / charts, write ONE Python script at output/build.py that generates every output file into the output folder. VeloAgent will run it right after you finish with Python 3 that already has: ${PY_PACKAGES.join(', ')}. Use paths relative to the script's own folder (os.path.dirname(__file__)). Word: python-docx with a Thai font (e.g. "TH SarabunPSK", also set w:cs/eastAsia fonts). PDF: docx2pdf.convert(docx, pdf) (uses Microsoft Word); wrap it in try/except and fall back to reportlab with a Thai TTF from C:\\Windows\\Fonts (THSarabunNew.ttf or tahoma.ttf). Print a short line per file created.
- If the deliverable is plain text/code (no generated files), just write the files directly.
- Finish with a short summary in ${lang === 'en' ? 'English' : 'Thai'} of what you made.`;
  const usage = { in: 0, out: 0 };
  let r = await runAgyOnce(dir, prompt + rules, { model, signal, say, computerControl });
  usage.in += r.usage.in; usage.out += r.usage.out;
  let text = r.text;
  const notes = [];
  if (r.denied.length) notes.push(`denied: ${r.denied.join(' | ')}`);
  // VeloAgent รันสคริปต์สร้างไฟล์ให้ → พังแล้วให้ agy แก้ในบทสนทนาเดิม (สูงสุด 2 รอบ)
  for (let fix = 0; fix < 3; fix++) {
    const script = findBuildScript(dir);
    if (!script) break;
    if (!py) { notes.push('python env not ready'); break; }
    say(`VeloAgent รัน ${path.relative(dir, script).replace(/\\/g, '/')}`);
    const run = await runPython(script);
    notes.push(`build.py exit ${run.code}`);
    if (run.code === 0) { text += `\n\n[VeloAgent ran ${path.basename(script)}]\n${run.out.slice(-1500)}`; break; }
    if (fix === 2 || signal?.aborted) { text += `\n\n[build script still failing]\n${run.out.slice(-1500)}`; break; }
    say(`แก้ ${path.basename(script)} (รอบ ${fix + 1})`);
    r = await runAgyOnce(dir, `VeloAgent ran ${path.relative(dir, script)} and it failed (exit ${run.code}). Output:\n${run.out.slice(-5000)}\n\nFix the script (and any other files) so it runs cleanly and creates every output file. You still cannot run commands — VeloAgent will run it again.`, { model, conversation: r.conversationId, signal, say });
    usage.in += r.usage.in; usage.out += r.usage.out;
    text = r.text || text;
  }
  log('agy builder', model || '(default)', notes.join('; '), 'tokens', usage.in, usage.out);
  return { text, usage, turns: 0, tools: 0, sessionId: r.conversationId || '', modelId: model || 'antigravity' };
}
