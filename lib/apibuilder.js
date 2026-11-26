// VeloAgent — ตัวสร้างงานสำรองผ่าน Gemini API (ใช้ API Key ของผู้ใช้ ไม่กินโควตา Claude)
// ใช้เมื่อ Claude Code ติดลิมิต (เช่น "hit your 5-hour limit" ตอนกลางคืน) → งานเดินต่อได้ ไม่ต้องรอจนเช้า (2026-11-25)
// ทำงานแบบเอเจนต์: Gemini เรียกเครื่องมือ list/read/write/edit/run ทีละขั้นในโฟลเดอร์งาน จนเรียก finish
// ขอบเขต: อ่าน/เขียนได้เฉพาะในโฟลเดอร์งาน · รันได้เฉพาะ python / py / node / python ใน .venv ของโฟลเดอร์งาน (ไม่มี shell)
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { geminiApi } from './providers.js';
import { docxText } from './zip.js';
import { log } from './config.js';
import { lowPriority } from './hwguard.js';
import { pyenvPython, PY_PACKAGES } from './pyenv.js';
import { captureScreen, listWindows, focusWindow, launchApp, mouseClick, mouseScroll, typeText, hotkey, runShell } from './computer.js';

const API = 'https://generativelanguage.googleapis.com/v1beta';
const SKIP_DIRS = new Set(['.git', 'node_modules', '.venv', 'venv', '__pycache__', '.velo', 'dist', 'build']);
const MAX_TURNS = 80;
const RUN_TIMEOUT = 5 * 60_000;
const OUT_CAP = 12_000;

export const apiBuilderReady = () => Boolean(geminiApi.apiKey);

// รุ่นที่ใช้สร้างงาน: ตั้งเองได้ (settings.fallbackBuilderModel) → Flash ล่าสุด (เร็ว ฟรี เพดานสูง)
export function apiBuilderModel(settings = {}) {
  const ids = geminiApi.models.map(m => m.id);
  if (settings.fallbackBuilderModel && ids.includes(settings.fallbackBuilderModel)) return settings.fallbackBuilderModel;
  return ids.find(id => id === 'gemini-flash-latest') || ids.find(id => /flash(?!-lite)/.test(id)) || 'gemini-flash-latest';
}

const TOOLS = [{
  functionDeclarations: [
    { name: 'list_files', description: 'List files in the task folder (recursive, relative paths with sizes). Skips .git, node_modules, .venv.', parameters: { type: 'OBJECT', properties: { dir: { type: 'STRING', description: 'sub-folder, default "."' } } } },
    { name: 'read_file', description: 'Read a text file (or the text of a .docx) in the task folder. Long files are cut; use start_line to read further.', parameters: { type: 'OBJECT', properties: { path: { type: 'STRING' }, start_line: { type: 'INTEGER' } }, required: ['path'] } },
    { name: 'write_file', description: 'Create or overwrite a text file in the task folder (parent folders are created).', parameters: { type: 'OBJECT', properties: { path: { type: 'STRING' }, content: { type: 'STRING' } }, required: ['path', 'content'] } },
    { name: 'edit_file', description: 'Replace one exact snippet in a text file. old_text must occur exactly once.', parameters: { type: 'OBJECT', properties: { path: { type: 'STRING' }, old_text: { type: 'STRING' }, new_text: { type: 'STRING' } }, required: ['path', 'old_text', 'new_text'] } },
    { name: 'run', description: `Run a program inside the task folder (Windows). program: "venv-python" (RECOMMENDED: VeloAgent's shared Python that already has ${PY_PACKAGES.join(', ')} installed — use it to generate Word/PDF/Excel/PowerPoint/charts; a .venv inside the task folder is used instead if one exists), or "python", "py", "node". Extra packages: venv-python ["-m","pip","install",...]. Returns exit code and output. Timeout 5 minutes.`, parameters: { type: 'OBJECT', properties: { program: { type: 'STRING' }, args: { type: 'ARRAY', items: { type: 'STRING' } }, cwd: { type: 'STRING', description: 'sub-folder to run in, default "."' } }, required: ['program'] } },
    { name: 'finish', description: 'Call once when the deliverable is complete and you have verified the output files exist. Give a short summary in the owner\'s language.', parameters: { type: 'OBJECT', properties: { summary: { type: 'STRING' } }, required: ['summary'] } },
  ],
}];

const COMPUTER_TOOLS = [{
  functionDeclarations: [
    ...TOOLS[0].functionDeclarations,
    { name: 'run_shell', description: 'Run any PowerShell command on the Windows PC (launch programs, run SPSS syntax, automate tasks).', parameters: { type: 'OBJECT', properties: { command: { type: 'STRING' } }, required: ['command'] } },
    { name: 'screenshot', description: 'Capture the current desktop screen so you can see open apps (like SPSS, Excel, browser) and GUI coordinates.', parameters: { type: 'OBJECT', properties: {} } },
    { name: 'list_windows', description: 'List all visible Windows desktop windows with hwnd, title, exe, and bounds.', parameters: { type: 'OBJECT', properties: {} } },
    { name: 'focus_window', description: 'Bring a window to the foreground by title, exe name, or hwnd.', parameters: { type: 'OBJECT', properties: { query: { type: 'STRING' } }, required: ['query'] } },
    { name: 'launch_app', description: 'Open an app (spss, excel, word, edge, chrome, notepad), a file path, or a URL in the browser.', parameters: { type: 'OBJECT', properties: { target: { type: 'STRING' }, args: { type: 'ARRAY', items: { type: 'STRING' } } }, required: ['target'] } },
    { name: 'mouse_click', description: 'Click at screen coordinates (x, y) from the latest screenshot.', parameters: { type: 'OBJECT', properties: { x: { type: 'INTEGER' }, y: { type: 'INTEGER' }, button: { type: 'STRING' }, double: { type: 'BOOLEAN' } }, required: ['x', 'y'] } },
    { name: 'mouse_scroll', description: 'Scroll mouse wheel (positive=up, negative=down) at optional (x, y).', parameters: { type: 'OBJECT', properties: { delta: { type: 'INTEGER' }, x: { type: 'INTEGER' }, y: { type: 'INTEGER' } }, required: ['delta'] } },
    { name: 'type_text', description: 'Type Unicode text (Thai or English) into the currently focused window.', parameters: { type: 'OBJECT', properties: { text: { type: 'STRING' } }, required: ['text'] } },
    { name: 'hotkey', description: 'Press a keyboard shortcut like "ctrl+s", "ctrl+c", "alt+tab", "enter", "tab", "esc".', parameters: { type: 'OBJECT', properties: { keys: { type: 'STRING' } }, required: ['keys'] } },
  ],
}];

function inside(root, rel, allowOutside = false) {
  const full = path.resolve(root, String(rel || '.'));
  if (allowOutside) return full;
  const r = path.resolve(root);
  if (full !== r && !full.startsWith(r + path.sep)) throw new Error(`path outside the task folder: ${rel}`);
  return full;
}

function listFiles(root, dir) {
  const base = inside(root, dir || '.');
  const out = [];
  const walk = d => {
    let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (out.length >= 400) return;
      const full = path.join(d, e.name);
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(full); continue; }
      let size = 0; try { size = fs.statSync(full).size; } catch { /* ignore */ }
      out.push(`${path.relative(root, full).replace(/\\/g, '/')} (${size} B)`);
    }
  };
  walk(base);
  return out.join('\n') || '(empty)';
}

function readFile(root, rel, start = 1) {
  const full = inside(root, rel);
  if (/\.docx$/i.test(full)) return docxText(full).slice(0, 30_000) || '(no text)';
  const buf = fs.readFileSync(full);
  if (buf.includes(0)) return `(binary file, ${buf.length} bytes)`;
  const lines = buf.toString('utf-8').split('\n');
  const from = Math.max(1, Number(start) || 1);
  let text = '', n = from;
  for (; n <= lines.length && text.length < 30_000; n++) text += lines[n - 1] + '\n';
  return text + (n <= lines.length ? `\n…(cut at line ${n - 1} of ${lines.length}; call again with start_line=${n})` : '');
}

function venvPython(root, cwd) {
  for (const base of [cwd, root, path.join(root, 'output')]) {
    for (const v of ['.venv', 'venv']) {
      const p = path.join(base, v, process.platform === 'win32' ? 'Scripts\\python.exe' : 'bin/python');
      if (fs.existsSync(p)) return p;
    }
  }
  return pyenvPython(); // ไม่มี .venv ในงาน → ใช้ Python กลางของ VeloAgent (ติดตั้งแพ็กเกจเอกสารไว้แล้ว)
}

function runProgram(root, { program, args = [], cwd }, signal) {
  const dir = inside(root, cwd || '.');
  const prog = String(program || '');
  let exe;
  if (prog === 'venv-python') exe = venvPython(root, dir);
  else if (['python', 'py', 'node'].includes(prog)) exe = prog;
  if (!exe) return Promise.resolve(prog === 'venv-python' ? 'error: no .venv found — create one with program "python", args ["-m","venv",".venv"]' : `error: program "${prog}" is not allowed (use python, py, node or venv-python)`);
  const argv = (Array.isArray(args) ? args : []).map(String);
  return new Promise(resolve => {
    let out = '';
    const p = lowPriority(spawn(exe, argv, { cwd: dir, windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } }));
    const kill = () => { try { p.kill(); } catch { /* ignore */ } };
    const timer = setTimeout(kill, RUN_TIMEOUT);
    signal?.addEventListener('abort', kill, { once: true });
    const add = d => { out += d; if (out.length > OUT_CAP * 2) out = out.slice(0, OUT_CAP) + '\n…\n' + out.slice(-OUT_CAP / 2); };
    p.stdout.on('data', add); p.stderr.on('data', add);
    p.on('error', e => { clearTimeout(timer); resolve(`error: ${e.message}`); });
    p.on('close', code => { clearTimeout(timer); resolve(`exit code ${code}\n${out.length > OUT_CAP ? out.slice(0, OUT_CAP / 2) + '\n…\n' + out.slice(-OUT_CAP / 2) : out}`); });
  });
}

async function generate(model, body, signal) {
  for (let attempt = 0; ; attempt++) {
    // แต่ละคำขอรอได้ไม่เกิน 3 นาที (เคยค้างเงียบทั้งรอบ) — รวมกับสัญญาณยกเลิกของภารกิจ
    const sig = signal && AbortSignal.any ? AbortSignal.any([signal, AbortSignal.timeout(180_000)]) : AbortSignal.timeout(180_000);
    let r;
    try {
      r = await fetch(`${API}/models/${model}:generateContent`, {
        method: 'POST', signal: sig,
      headers: { 'content-type': 'application/json', 'x-goog-api-key': geminiApi.apiKey },
        body: JSON.stringify(body),
      });
    } catch (e) {
      if (signal?.aborted) throw e;
      if (attempt < 2) { log('api builder fetch', e.message); continue; } // หมดเวลา/เน็ตสะดุด → ลองใหม่
      throw new Error(`Gemini API ไม่ตอบ: ${e.message}`);
    }
    if (r.ok) return r.json();
    const text = await r.text().catch(() => '');
    // ติดเพดานต่อนาทีของ API ฟรี → รอแล้วลองใหม่ (สูงสุด 4 ครั้ง)
    if ((r.status === 429 || r.status === 503) && attempt < 4) {
      await new Promise(res => setTimeout(res, (attempt + 1) * 20_000));
      continue;
    }
    const e = new Error(`Gemini API ${r.status}: ${text.slice(0, 300)}`);
    if (r.status === 429) e.isLimit = true;
    throw e;
  }
}

// ตัดผลเครื่องมือเก่า ๆ ให้สั้นลง (เก็บ 8 ผลล่าสุดเต็ม) — กันบริบทโตจนแพง/เกินเพดาน
function trimHistory(contents) {
  let seen = 0;
  for (let i = contents.length - 1; i >= 0; i--) {
    for (const part of contents[i].parts || []) {
      if (!part.functionResponse) continue;
      if (++seen > 8) {
        const res = part.functionResponse.response;
        if (res && typeof res.result === 'string' && res.result.length > 400) res.result = res.result.slice(0, 300) + '\n…(trimmed)';
      }
    }
  }
}

// รันตัวสร้างงานหนึ่งรอบ — คืนรูปเดียวกับ Conductor.runClaude
export async function runApiBuilder(dir, prompt, { model, signal, say = () => {}, lang = 'th', deadlineMs = 30 * 60_000, computerControl = false } = {}) {
  if (!geminiApi.apiKey) throw new Error('ไม่มี Gemini API Key');
  const system = `You are an autonomous builder agent working unattended on the owner's Windows PC${computerControl ? ' with FULL COMPUTER CONTROL ENABLED (you may launch apps like IBM SPSS Statistics, open browsers, take screenshots, click/type on GUI, and run PowerShell commands)' : ', inside one task folder'}. Use the tools to inspect files, write the deliverable and run scripts to generate and verify the output files. Another AI may have worked in this folder before you: inspect the existing files first and continue from them — do not start over or delete good work. ${computerControl ? 'Save final deliverables inside this task folder (output/).' : 'Never touch anything outside the folder.'} For documents: write a Python script (e.g. output/build.py) and run it with program "venv-python". Word: python-docx (set Thai font e.g. TH SarabunPSK on styles incl. w:cs / eastAsia). PDF: convert the .docx with docx2pdf (uses Microsoft Word, keeps Thai fonts); if that fails use reportlab with a Thai TTF from C:\\Windows\\Fonts (THSarabunNew.ttf or tahoma.ttf). Run the script, read the output, fix errors, and check the files exist with list_files. When everything is done and verified, call finish. Reply text in ${lang === 'en' ? 'English' : 'Thai'}.`;
  const activeTools = computerControl ? COMPUTER_TOOLS : TOOLS;
  const contents = [{ role: 'user', parts: [{ text: prompt }] }];
  const usage = { in: 0, out: 0 };
  let tools = 0, lastText = '', summary = '';
  const started = Date.now();
  for (let turn = 0; turn < MAX_TURNS; turn++) {
    if (signal?.aborted) throw new Error('aborted');
    if (Date.now() - started > deadlineMs) { lastText ||= 'time limit reached'; break; }
    trimHistory(contents);
    say(turn ? `คิดขั้นต่อไป (รอบ ${turn + 1})` : 'อ่านคำสั่งและวางแผน');
    const j = await generate(model, { systemInstruction: { parts: [{ text: system }] }, contents, tools: activeTools, generationConfig: { temperature: 0.3 } }, signal);
    const um = j.usageMetadata || {};
    usage.in += um.promptTokenCount || 0;
    usage.out += (um.candidatesTokenCount || 0) + (um.thoughtsTokenCount || 0);
    const content = j.candidates?.[0]?.content;
    if (!content?.parts?.length) { lastText ||= j.candidates?.[0]?.finishReason || 'empty response'; break; }
    contents.push({ role: 'model', parts: content.parts }); // เก็บทั้งก้อน (รวม thoughtSignature) ตามที่ API ต้องการ
    const calls = content.parts.filter(p => p.functionCall);
    const text = content.parts.filter(p => p.text && !p.thought).map(p => p.text).join('').trim();
    if (text) { lastText = text; say(text.split('\n')[0]); }
    if (!calls.length) break;
    const responses = [];
    const extraParts = [];
    let done = false;
    for (const { functionCall: fc } of calls) {
      tools++;
      const a = fc.args || {};
      say(`${fc.name}${a.path ? ' ' + String(a.path).split(/[\\/]/).pop() : a.program ? ' ' + a.program + ' ' + (a.args || []).slice(0, 2).join(' ') : a.target ? ' ' + a.target : ''}`);
      let result;
      try {
        if (fc.name === 'list_files') result = listFiles(dir, a.dir);
        else if (fc.name === 'read_file') result = computerControl ? fs.readFileSync(inside(dir, a.path, true), 'utf-8').slice(0, 30_000) : readFile(dir, a.path, a.start_line);
        else if (fc.name === 'write_file') {
          const full = inside(dir, a.path, computerControl);
          fs.mkdirSync(path.dirname(full), { recursive: true });
          fs.writeFileSync(full, String(a.content ?? ''), 'utf-8');
          result = `wrote ${a.path} (${Buffer.byteLength(String(a.content ?? ''))} bytes)`;
        } else if (fc.name === 'edit_file') {
          const full = inside(dir, a.path, computerControl);
          const cur = fs.readFileSync(full, 'utf-8');
          const n = cur.split(String(a.old_text)).length - 1;
          if (n !== 1) result = `error: old_text found ${n} times (must be exactly once)`;
          else { fs.writeFileSync(full, cur.replace(String(a.old_text), () => String(a.new_text ?? '')), 'utf-8'); result = `edited ${a.path}`; }
        } else if (fc.name === 'run') result = await runProgram(dir, a, signal);
        else if (computerControl && fc.name === 'run_shell') { const r = await runShell(a.command, { cwd: dir, signal }); result = `exit ${r.code}\n${r.output}`; }
        else if (computerControl && fc.name === 'screenshot') {
          const shot = await captureScreen(path.join(dir, '.velo', `screen-${turn}-${tools}.png`));
          result = JSON.stringify({ width: shot.width, height: shot.height, path: shot.path });
          if (shot.base64) extraParts.push({ inlineData: { mimeType: 'image/png', data: shot.base64 } });
        }
        else if (computerControl && fc.name === 'list_windows') result = JSON.stringify(listWindows());
        else if (computerControl && fc.name === 'focus_window') result = JSON.stringify(focusWindow(a.query));
        else if (computerControl && fc.name === 'launch_app') result = JSON.stringify(launchApp(a.target, a.args));
        else if (computerControl && fc.name === 'mouse_click') result = JSON.stringify(mouseClick(a.x, a.y, { button: a.button, double: a.double }));
        else if (computerControl && fc.name === 'mouse_scroll') result = JSON.stringify(mouseScroll(a.delta, a.x, a.y));
        else if (computerControl && fc.name === 'type_text') result = JSON.stringify(typeText(a.text));
        else if (computerControl && fc.name === 'hotkey') result = JSON.stringify(hotkey(a.keys));
        else if (fc.name === 'finish') { summary = String(a.summary || ''); result = 'ok'; done = true; }
        else result = `error: unknown tool ${fc.name}`;
      } catch (e) { result = `error: ${e.message}`; }
      responses.push({ functionResponse: { name: fc.name, response: { result: String(result) } } });
    }
    contents.push({ role: 'user', parts: [...responses, ...extraParts] });
    if (done) break;
  }
  log('api builder', model, 'tools', tools, 'tokens', usage.in, usage.out);
  return { text: summary || lastText, usage, turns: contents.length, tools, sessionId: '', modelId: model };
}
