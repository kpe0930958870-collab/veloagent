// VeloAgent — ตัวเชื่อมต่อ 3 แบบ: claude.exe (บัญชี Claude), Gemini API (API Key), agy.exe (บัญชี Antigravity)
import fs from 'fs';
import { noteClaude, noteUse, beginCall } from './quota.js';
import { lowPriority } from './hwguard.js';
import path from 'path';
import os from 'os';
import { spawn } from 'child_process';
import { WORK_DIR, log, loadSettings } from './config.js';
import { pickClaudeTools } from './claudetools.js';

const home = os.homedir();

function onPath(exe) {
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    const p = path.join(dir, exe);
    if (dir && fs.existsSync(p)) return p;
  }
  return null;
}

function verKey(name) {
  const m = name.match(/(\d+)\.(\d+)\.(\d+)/);
  return m ? m.slice(1).map(Number) : [0, 0, 0];
}

export function findClaude() {
  const direct = onPath('claude.exe');
  if (direct) return direct;
  const local = path.join(home, '.local', 'bin', 'claude.exe');
  if (fs.existsSync(local)) return local;
  const extDir = path.join(home, '.vscode', 'extensions');
  try {
    const dirs = fs.readdirSync(extDir)
      .filter(d => d.startsWith('anthropic.claude-code-'))
      .sort((a, b) => {
        const va = verKey(a), vb = verKey(b);
        for (let i = 0; i < 3; i++) if (va[i] !== vb[i]) return vb[i] - va[i];
        return 0;
      });
    for (const d of dirs) {
      const p = path.join(extDir, d, 'resources', 'native-binary', 'claude.exe');
      if (fs.existsSync(p)) return p;
    }
  } catch { /* none */ }
  return null;
}

export function findAgy() {
  const p = path.join(home, '.gemini', 'bin', 'agy.exe');
  if (fs.existsSync(p)) return p;
  return onPath('agy.exe');
}

export const LIMIT_RE = /rate.?limit|\b429\b|quota|usage limit|limit reached|resource_exhausted|overloaded|too many requests|hit your (?:[\w-]+ )?limit|limit · resets/i;

function providerError(provider, message, status) {
  const e = new Error(message);
  e.provider = provider;
  e.status = status;
  e.isLimit = status === 429 || LIMIT_RE.test(message || '');
  return e;
}

// รัน process แล้วอ่าน stdout ทีละบรรทัด (NDJSON)
function runLines(exe, args, { cwd, input, signal, onLine }) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(cwd, { recursive: true });
    const p = lowPriority(spawn(exe, args, { cwd, windowsHide: true }));
    let buf = '', stderr = '';
    const kill = () => { try { p.kill(); } catch { /* ignore */ } };
    signal?.addEventListener('abort', kill, { once: true });
    p.stdout.setEncoding('utf-8');
    p.stdout.on('data', chunk => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line) onLine(line);
      }
    });
    p.stderr.on('data', d => (stderr += d));
    p.on('error', reject);
    p.on('close', code => {
      signal?.removeEventListener('abort', kill);
      if (buf.trim()) onLine(buf.trim());
      resolve({ code, stderr: stderr.trim(), aborted: signal?.aborted });
    });
    if (input != null) p.stdin.end(input, 'utf-8'); else p.stdin.end();
  });
}

const parse = line => { try { return JSON.parse(line); } catch { return null; } };

// ---------------- Claude ผ่าน claude.exe (โหมดประหยัด: ตัดเครื่องมือ/MCP/settings ออก) ----------------
export const claudeCli = {
  id: 'claude-cli',
  path: null,
  models: [
    { id: 'sonnet', label: 'Claude Sonnet' },
    { id: 'opus', label: 'Claude Opus' },
    { id: 'haiku', label: 'Claude Haiku' },
  ],

  async send({ model, sessionId, prompt, system, signal, onDelta, persist = true, webTools = false, userText = null }) {
    if (!this.path) throw providerError('claude-cli', 'ไม่พบ claude.exe ในเครื่อง');
    // เครื่องมือร่วมกับ Claude Code: เปิดเฉพาะเมื่อข้อความผู้ใช้ต้องใช้ (ปิดได้ด้วย settings.claudeTools = false)
    const ct = pickClaudeTools(userText, { enabled: loadSettings().claudeTools !== false });
    // webTools: เปิดเฉพาะเครื่องมือค้นเว็บ (ใช้ในโหมดผู้ช่วยอัจฉริยะ) — ไม่มีสิทธิ์แก้ไฟล์หรือรันคำสั่ง
    const allow = [...(webTools ? ['WebSearch', 'WebFetch'] : []), ...ct.allow];
    const tools = webTools ? ['--tools', 'WebSearch,WebFetch'] : ['--tools', ''];
    if (allow.length) tools.push('--allowedTools', allow.join(','));
    const fullSystem = ct.skillText ? `${system}\n\n# คู่มือเครื่องมือ "${ct.skillName}" (ใช้กับงานนี้)\n${ct.skillText}` : system;
    const args = [
      '-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--model', model,
      ...tools, '--strict-mcp-config', ...ct.mcpArgs, '--setting-sources', '',
      '--system-prompt', fullSystem,
    ];
    if (sessionId) args.push('--resume', sessionId);
    if (!persist) args.push('--no-session-persistence');

    let text = '', result = null, sid = sessionId, modelId = '';
    const r = await runLines(this.path, args, {
      cwd: path.join(WORK_DIR, 'claude'), input: prompt, signal,
      onLine: line => {
        const o = parse(line);
        if (!o) return;
        if (o.session_id) sid = o.session_id;
        if (o.type === 'rate_limit_event') noteClaude(o.rate_limit_info); // โควตา 5 ชม./รายสัปดาห์ → หน้าศูนย์คุมงาน
        if (o.type === 'stream_event' && o.event?.type === 'message_start' && o.event.message?.model) modelId = o.event.message.model;
        if (o.type === 'assistant' && o.message?.model && !modelId) modelId = o.message.model;
        if (o.type === 'stream_event' && o.event?.type === 'content_block_delta' && o.event.delta?.type === 'text_delta') {
          text += o.event.delta.text;
          onDelta?.(o.event.delta.text);
        } else if (o.type === 'result') {
          result = o;
        }
      },
    });
    if (r.aborted) throw providerError('claude-cli', 'ยกเลิกแล้ว');
    if (!result || result.is_error) {
      const msg = (result && (result.result || result.subtype)) || r.stderr || `claude.exe exit ${r.code}`;
      throw providerError('claude-cli', String(msg));
    }
    const u = result.usage || {};
    return {
      text: result.result ?? text,
      sessionId: sid,
      modelId: modelId || model,
      usage: {
        in: (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0),
        cached: u.cache_read_input_tokens || 0,
        out: u.output_tokens || 0,
      },
    };
  },
};

// ---------------- Antigravity ผ่าน agy.exe ----------------
export const agy = {
  id: 'agy',
  path: null,
  models: [],

  async loadModels() {
    if (!this.path) return;
    const out = await new Promise(resolve => {
      const p = spawn(this.path, ['models'], { cwd: WORK_DIR, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      let s = '';
      const t = setTimeout(() => p.kill(), 45_000);
      p.stdout.on('data', d => (s += d));
      p.on('error', () => resolve(''));
      p.on('close', () => { clearTimeout(t); resolve(s); });
    });
    const models = [];
    for (const line of out.split(/\r?\n/)) {
      const [id, label] = line.split('\t');
      if (id && label && /^[a-z0-9.-]+$/i.test(id.trim())) models.push({ id: id.trim(), label: label.trim() });
    }
    if (models.length) this.models = models;
    log('agy models', models.length);
  },

  async send({ model, sessionId, prompt, signal, onDelta }) {
    if (!this.path) throw providerError('agy', 'ไม่พบ agy.exe ในเครื่อง');
    const args = ['--output-format', 'stream-json', '--disable-slash-commands'];
    if (model) args.push('--model', model);
    if (sessionId) args.push('--conversation', sessionId);
    args.push('-p', prompt);

    let text = '', result = null, sid = sessionId, errMsg = '';
    const r = await runLines(this.path, args, {
      cwd: path.join(WORK_DIR, 'agy'), signal,
      onLine: line => {
        const o = parse(line);
        if (!o) return;
        if (o.conversation_id) sid = o.conversation_id;
        const su = o.step_update;
        if (o.event === 'step_update' && su?.step_type === 'agent_response' && su.text_delta) {
          text += su.text_delta;
          onDelta?.(su.text_delta);
        } else if (o.event === 'result') {
          result = o.result;
        } else if (o.event === 'error') {
          errMsg = o.error?.message || JSON.stringify(o.error || o);
        }
      },
    });
    if (r.aborted) throw providerError('agy', 'ยกเลิกแล้ว');
    if (!result || result.status !== 'SUCCESS') {
      throw providerError('agy', errMsg || result?.error || (result && JSON.stringify(result).slice(0, 400)) || r.stderr || `agy.exe exit ${r.code}`);
    }
    const u = result.usage || {};
    return {
      text: (result.response ?? text).trim(),
      sessionId: result.conversation_id || sid,
      modelId: model,
      usage: { in: u.input_tokens || 0, cached: u.cache_read_tokens || 0, out: (u.output_tokens || 0) },
    };
  },
};

// ---------------- Gemini API (API Key) ----------------
const GEMINI = 'https://generativelanguage.googleapis.com/v1beta';

export const geminiApi = {
  id: 'gemini-api',
  apiKey: null,
  models: [],

  async listModels(key = this.apiKey) {
    const r = await fetch(`${GEMINI}/models?pageSize=200`, { headers: { 'x-goog-api-key': key } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw providerError('gemini-api', j.error?.message || `HTTP ${r.status}`, r.status);
    // ซ่อนรุ่นที่ไม่ใช่แชท (สร้างภาพ/เสียง/หุ่นยนต์/ถอดเสียง ฯลฯ) และเรียง: latest → เลขรุ่นใหม่ → Pro/Flash/Lite
    const HIDE = /embed|image|imagen|banana|tts|audio|live|robotic|transcri|veo|lyria|aqa|learnlm|gemma|computer-use/i;
    const rank = id => (/latest/.test(id) ? 1e6 : 0)
      + parseFloat((id.match(/gemini-(\d+(?:\.\d+)?)/) || [])[1] || 0) * 100
      + (/pro/.test(id) ? 3 : /flash-lite/.test(id) ? 1 : /flash/.test(id) ? 2 : 0)
      - (/preview|exp/.test(id) ? 0.5 : 0);
    return (j.models || [])
      .filter(m => m.supportedGenerationMethods?.includes('generateContent') && /gemini/i.test(m.name) && !HIDE.test(`${m.name} ${m.displayName || ''}`))
      .map(m => ({ id: m.name.replace(/^models\//, ''), label: m.displayName || m.name }))
      .sort((a, b) => rank(b.id) - rank(a.id) || b.id.localeCompare(a.id, 'en', { numeric: true }));
  },

  // ถามว่าชื่อย่อ (เช่น gemini-flash-latest) ชี้ไปรุ่นจริงไหน — ตอบ 1 token
  async resolveModel(id) {
    const r = await fetch(`${GEMINI}/models/${encodeURIComponent(id)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.apiKey },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: '.' }] }], generationConfig: { maxOutputTokens: 1 } }),
    });
    const j = await r.json().catch(() => ({}));
    // ถ้าติดโควตา ข้อความ error ของ Google ยังบอกรุ่นจริงไว้ เช่น "... model: gemini-3.1-pro"
    return j.modelVersion || (j.error?.message?.match(/model: ([\w.-]+)/) || [])[1] || '';
  },

  async loadModels() {
    if (!this.apiKey) { this.models = []; return; }
    try { this.models = await this.listModels(); } catch (e) { log('gemini models', e.message); }
  },

  async send({ model, system, contents, signal, onDelta, tools }) {
    if (!this.apiKey) throw providerError('gemini-api', 'ยังไม่ได้ใส่ Gemini API Key');
    const r = await fetch(`${GEMINI}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.apiKey },
      body: JSON.stringify({
        systemInstruction: system ? { parts: [{ text: system }] } : undefined,
        contents,
        tools,
      }),
    }).catch(e => { throw providerError('gemini-api', signal?.aborted ? 'ยกเลิกแล้ว' : e.message); });
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      throw providerError('gemini-api', j.error?.message || `HTTP ${r.status}`, r.status);
    }
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = '', text = '', usage = null, modelId = '', grounding = null;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (!line.startsWith('data:')) continue;
          const o = parse(line.slice(5).trim());
          if (!o) continue;
          for (const part of o.candidates?.[0]?.content?.parts || []) {
            if (part.text && !part.thought) { text += part.text; onDelta?.(part.text); }
          }
          if (o.usageMetadata) usage = o.usageMetadata;
          if (o.modelVersion) modelId = o.modelVersion;
          if (o.candidates?.[0]?.groundingMetadata) grounding = o.candidates[0].groundingMetadata;
        }
      }
    } catch (e) {
      throw providerError('gemini-api', signal?.aborted ? 'ยกเลิกแล้ว' : e.message);
    }
    return {
      text,
      modelId: modelId || model,
      grounding,
      usage: {
        in: usage?.promptTokenCount || 0,
        cached: usage?.cachedContentTokenCount || 0,
        out: (usage?.candidatesTokenCount || 0) + (usage?.thoughtsTokenCount || 0),
      },
    };
  },
};

// ---------------- AI ในเครื่อง (Ollama) — ผู้คุม: บันทึก ประเมินแผน ตรวจงาน สั่งแก้ ----------------
const OLLAMA = 'http://127.0.0.1:11434';

export const ollama = {
  id: 'ollama',
  exe: path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Ollama', 'ollama.exe'),
  available: false,
  installed: false,
  models: [],

  async ping() {
    try { const r = await fetch(`${OLLAMA}/api/version`, { signal: AbortSignal.timeout(1500) }); return r.ok; } catch { return false; }
  },

  // เปิดเซิร์ฟเวอร์ Ollama ถ้ายังไม่ทำงาน (ปกติ Ollama เปิดเองตอนเปิดเครื่อง)
  async ensure() {
    this.installed = fs.existsSync(this.exe) || Boolean(onPath('ollama.exe'));
    if (await this.ping()) { this.available = true; return true; }
    if (!this.installed) { this.available = false; return false; }
    const env = { ...process.env };
    if (!env.OLLAMA_MODELS && fs.existsSync('D:\\.ollama\\models')) env.OLLAMA_MODELS = 'D:\\.ollama\\models';
    spawn(fs.existsSync(this.exe) ? this.exe : 'ollama.exe', ['serve'], { detached: true, stdio: 'ignore', windowsHide: true, env }).unref();
    for (let i = 0; i < 20; i++) { await new Promise(r => setTimeout(r, 500)); if (await this.ping()) { this.available = true; return true; } }
    this.available = false;
    return false;
  },

  async loadModels() {
    if (!(await this.ensure())) { this.models = []; return; }
    try {
      const j = await (await fetch(`${OLLAMA}/api/tags`)).json();
      this.models = (j.models || []).map(m => ({ id: m.name, label: `${m.name} (ในเครื่อง)`, size: m.size }));
    } catch { this.models = []; }
  },

  // ดาวน์โหลดโมเดล — onProgress({ status, percent })
  async pull(model, onProgress) {
    if (!(await this.ensure())) throw providerError('ollama', 'Ollama ยังไม่ได้ติดตั้งหรือเปิดไม่ขึ้น');
    const r = await fetch(`${OLLAMA}/api/pull`, { method: 'POST', body: JSON.stringify({ model, stream: true }) });
    if (!r.ok) throw providerError('ollama', `pull HTTP ${r.status}`);
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const o = parse(buf.slice(0, i));
        buf = buf.slice(i + 1);
        if (!o) continue;
        if (o.error) throw providerError('ollama', o.error);
        onProgress?.({ status: o.status, percent: o.total ? Math.round((o.completed || 0) / o.total * 100) : null });
      }
    }
    await this.loadModels();
  },

  // ทยอยแสดงคำตอบ (ใช้ในหน้าแชท)
  async stream({ model, system, prompt, contents, signal, onDelta }) {
    const messages = [];
    if (system) messages.push({ role: 'system', content: system });
    if (contents) {
      for (const c of contents) {
        const textParts = [];
        const images = [];
        for (const p of c.parts || []) {
          if (p.text) textParts.push(p.text);
          if (p.inlineData?.mimeType?.startsWith('image/')) images.push(p.inlineData.data);
        }
        const m = { role: c.role === 'model' ? 'assistant' : 'user', content: textParts.join('\n') };
        if (images.length) m.images = images;
        messages.push(m);
      }
    }
    if (prompt) messages.push({ role: 'user', content: prompt });
    let r;
    try {
      r = await fetch(`${OLLAMA}/api/chat`, {
        method: 'POST', signal,
        body: JSON.stringify({ model, messages, stream: true, think: false, options: { num_ctx: 8192, temperature: 0.5 }, keep_alive: '3m' }),
      });
    } catch (e) { throw providerError('ollama', signal?.aborted ? 'ยกเลิกแล้ว' : e.message); }
    if (!r.ok) throw providerError('ollama', `HTTP ${r.status}`);
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = '', text = '', last = null;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const o = parse(buf.slice(0, i));
          buf = buf.slice(i + 1);
          if (!o) continue;
          if (o.error) throw providerError('ollama', o.error);
          const piece = o.message?.content || '';
          if (piece) { text += piece; onDelta(piece); }
          if (o.done) last = o;
        }
      }
    } catch (e) { throw e.provider ? e : providerError('ollama', signal?.aborted ? 'ยกเลิกแล้ว' : e.message); }
    return { text: text.replace(/<think>[\s\S]*?<\/think>/g, '').trim(), modelId: model, usage: { in: last?.prompt_eval_count || 0, cached: 0, out: last?.eval_count || 0, local: true } };
  },

  // contents แบบ Gemini หรือ prompt เดี่ยว → ข้อความแบบ Ollama
  async send({ model, system, prompt, contents, signal, json = false, onDelta }) {
    if (!(await this.ensure())) throw providerError('ollama', 'Ollama ไม่ได้ทำงาน');
    if (onDelta && !json) return this.stream({ model, system, prompt, contents, signal, onDelta });
    const messages = [];
    if (system) messages.push({ role: 'system', content: system });
    if (contents) {
      for (const c of contents) {
        const textParts = [];
        const images = [];
        for (const p of c.parts || []) {
          if (p.text) textParts.push(p.text);
          if (p.inlineData?.mimeType?.startsWith('image/')) images.push(p.inlineData.data);
        }
        const m = { role: c.role === 'model' ? 'assistant' : 'user', content: textParts.join('\n') };
        if (images.length) m.images = images;
        messages.push(m);
      }
    }
    if (prompt) messages.push({ role: 'user', content: prompt });
    let r;
    try {
      r = await fetch(`${OLLAMA}/api/chat`, {
        method: 'POST', signal,
        body: JSON.stringify({
          model, messages, stream: false, think: false,
          format: json ? 'json' : undefined,
          options: { num_ctx: 8192, temperature: 0.3 },
          keep_alive: '3m',
        }),
      });
    } catch (e) { throw providerError('ollama', signal?.aborted ? 'ยกเลิกแล้ว' : e.message); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw providerError('ollama', j.error || `HTTP ${r.status}`);
    return {
      text: (j.message?.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim(),
      modelId: model,
      usage: { in: j.prompt_eval_count || 0, cached: 0, out: j.eval_count || 0, local: true },
    };
  },
};

export function detectAll() {
  claudeCli.path = findClaude();
  agy.path = findAgy();
  log('claude.exe:', claudeCli.path || 'not found', '| agy.exe:', agy.path || 'not found');
}

// นับการใช้/ติดลิมิตต่อวันของทุกค่าย (หน้าศูนย์คุมงานแสดงเป็นโควตา) — ห่อ send เดิมไว้ ไม่เปลี่ยนพฤติกรรม
for (const [key, prov] of [['claude', claudeCli], ['gemini-api', geminiApi], ['agy', agy], ['ollama', ollama]]) {
  const orig = prov.send.bind(prov);
  prov.send = async (...args) => {
    const model = args[0]?.model || '';
    const who = { claude: `Claude ${model}`, 'gemini-api': `Gemini ${model}`, agy: 'Gemini Pro (Antigravity)', ollama: `${model} (ในเครื่อง)` }[key] || key;
    const end = beginCall(who.trim(), key === 'claude' ? 20 * 60_000 : 8 * 60_000);
    try { const r = await orig(...args); noteUse(key, 'ok'); return r; } catch (e) {
      if (!/ยกเลิก|aborted/i.test(e.message)) noteUse(key, e.isLimit || LIMIT_RE.test(e.message) ? 'limit' : 'error', e.message);
      throw e;
    } finally { end(); }
  };
}
