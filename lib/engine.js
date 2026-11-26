// VeloAgent — หัวใจของระบบ: ส่งต่อบริบทข้ามค่าย, สลับตัวเมื่อติดลิมิต, ความจำ/ทักษะ
// หมายเหตุ: ข้อความกำกับที่ส่งให้ AI เขียนเป็นภาษาอังกฤษ (กิน token น้อยกว่าภาษาไทย และโมเดลทำตามได้แม่นกว่า)
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { claudeCli, geminiApi, agy, ollama } from './providers.js';
import { WORK_DIR, log, saveSettings } from './config.js';
import { chatgpt, codexReady } from './codex.js';

export const CONNS = {
  'claude-cli': { provider: claudeCli, stateful: true, budget: 60_000 },
  'gemini-api': { provider: geminiApi, stateful: false, budget: 120_000 },
  'agy': { provider: agy, stateful: true, budget: 20_000 },
  // ChatGPT ผ่าน Codex (บัญชี ChatGPT ของผู้ใช้) — ไม่จำบริบทเอง VeloAgent ส่งประวัติให้
  'chatgpt': { provider: chatgpt, stateful: false, budget: 60_000 },
  // AI ในเครื่อง (Ollama) — ใช้คุยได้เสมอ และเป็นตัวสำรองสุดท้ายเมื่อทุกค่ายหมดโควตา (ไม่เสีย token)
  'ollama': { provider: ollama, stateful: false, budget: 16_000 },
};

export const newId = () => crypto.randomBytes(6).toString('hex');
const estTokens = chars => Math.round(chars / 3); // ประมาณคร่าวๆ (ไทย/อังกฤษปนกัน)

const REPLY_RULE = {
  th: 'Always reply in Thai. Write natural, fluent Thai the way a skilled native Thai writer would — not a literal translation. Keep common technical terms (e.g. API, GPIO, function names) in English.',
  en: 'Always reply in English.',
  auto: 'Reply in the same language the user writes in. When replying in Thai, write natural, fluent Thai the way a skilled native Thai writer would — not a literal translation — and keep common technical terms in English.',
};

export class Engine {
  constructor(getRepo, getSettings, t) {
    this.getRepo = getRepo;
    this.getSettings = getSettings;
    this.t = t;
    this.cooldown = {}; // conn -> timestamp ที่จะลองใหม่ได้
  }

  connLabel(conn) { return this.t(`conn.${conn}`); }

  available(conn) {
    if (conn === 'claude-cli') return Boolean(claudeCli.path);
    if (conn === 'gemini-api') return Boolean(geminiApi.apiKey);
    if (conn === 'agy') return Boolean(agy.path);
    if (conn === 'chatgpt') return codexReady();
    if (conn === 'ollama') return ollama.available && ollama.models.length > 0;
    return false;
  }

  // จำว่าชื่อย่อ (เช่น sonnet / gemini-flash-latest) ชี้ไปที่รุ่นจริงอะไร
  rememberResolved(conn, model, modelId) {
    if (!modelId || modelId === model) return;
    const s = this.getSettings();
    s.resolved ||= {};
    if (s.resolved[`${conn}:${model}`] !== modelId) {
      s.resolved[`${conn}:${model}`] = modelId;
      saveSettings(s);
    }
  }

  // ถามรุ่นจริงของชื่อย่อ Claude (ใช้ token น้อยมาก ~1k ต่อรุ่น — ทำเฉพาะตอนยังไม่รู้ หรือกดตรวจใหม่)
  async resolveClaudeAliases(force = false) {
    const s = this.getSettings();
    if (geminiApi.apiKey) {
      for (const m of geminiApi.models.filter(x => /latest/.test(x.id))) {
        if (!force && s.resolved?.[`gemini-api:${m.id}`]) continue;
        try { this.rememberResolved('gemini-api', m.id, await geminiApi.resolveModel(m.id)); } catch (e) { log('resolve', m.id, e.message); }
      }
    }
    if (!claudeCli.path) return;
    for (const m of claudeCli.models) {
      if (!force && s.resolved?.[`claude-cli:${m.id}`]) continue;
      try {
        const r = await claudeCli.send({ model: m.id, prompt: '.', system: 'Reply with a single dot.', persist: false, signal: new AbortController().signal });
        this.rememberResolved('claude-cli', m.id, r.modelId);
      } catch (e) { log('resolve', m.id, e.message); }
    }
  }

  catalog() {
    const s = this.getSettings();
    const out = [];
    for (const [conn, c] of Object.entries(CONNS)) {
      let models = c.provider.models;
      if (conn === 'gemini-api' && !models.length && geminiApi.apiKey) models = [{ id: s.geminiDefault || 'gemini-flash-latest', label: 'Gemini Flash' }];
      out.push({
        conn,
        label: this.connLabel(conn),
        available: this.available(conn),
        cooldownUntil: this.cooldown[conn] > Date.now() ? this.cooldown[conn] : null,
        models: models.map(m => ({
          value: `${conn}:${m.id}`,
          label: m.label,
          id: m.id,
          resolved: s.resolved?.[`${conn}:${m.id}`] || '',
        })),
      });
    }
    return out;
  }

  defaultModelFor(conn) {
    const s = this.getSettings();
    if (conn === 'claude-cli') return 'sonnet';
    if (conn === 'gemini-api') return s.geminiDefault || geminiApi.models.find(m => /flash/.test(m.id) && !/lite/.test(m.id))?.id || geminiApi.models[0]?.id || 'gemini-flash-latest';
    if (conn === 'ollama') return (ollama.models.find(m => m.id === s.localModel) || ollama.models[0])?.id || '';
    if (conn === 'chatgpt') return s.codexModel || chatgpt.models[0]?.id || '';
    if (conn === 'agy') return s.agyDefault || agy.models.find(m => /^gemini.*medium/.test(m.id))?.id || agy.models.find(m => /^gemini/.test(m.id))?.id || '';
    return '';
  }

  labelFor(conn, model) {
    const m = CONNS[conn]?.provider.models.find(x => x.id === model);
    return m?.label || model || this.connLabel(conn);
  }

  // ---------- ความจำ ----------
  selectMemories(projectId, text, excludeIds = []) {
    const repo = this.getRepo();
    const q = text.toLowerCase();
    const scored = [];
    for (const m of repo.memory.items) {
      if (m.status !== 'approved' || excludeIds.includes(m.id)) continue;
      if (m.scope === 'project' && m.projectId !== projectId) continue;
      let score = m.type === 'preference' && m.scope === 'global' ? 1 : 0;
      for (const k of m.keywords || []) if (k && q.includes(String(k).toLowerCase())) score += 1;
      if (score > 0 && m.projectId === projectId) score += 0.5;
      if (score > 0) scored.push([score, m]);
    }
    scored.sort((a, b) => b[0] - a[0]);
    const picked = [];
    let chars = 0;
    for (const [, m] of scored) {
      if (picked.length >= 6 || chars + m.text.length > 1500) break;
      picked.push(m);
      chars += m.text.length;
    }
    if (picked.length) {
      for (const m of picked) { m.uses = (m.uses || 0) + 1; m.lastUsed = Date.now(); }
      repo.touch('memory.json');
    }
    return picked;
  }

  memoryBlock(items) {
    if (!items.length) return '';
    return `[VeloAgent memory — relevant notes saved from earlier work; use as background]\n${items.map(m => `- (${m.type}) ${m.text}`).join('\n')}\n\n`;
  }

  // ---------- บริบท ----------
  who(m) { return m.role === 'user' ? 'User' : (m.label || 'AI'); }

  compact(msgs, budget) {
    const out = [];
    let used = 0;
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      const full = `${this.who(m)}: ${m.text}`;
      if (out.length < 2 || used + full.length <= budget * 0.8) {
        out.push(full); used += full.length; continue;
      }
      const short = `${this.who(m)}: ${m.text.slice(0, 200).replace(/\s+/g, ' ')}…`;
      if (used + short.length > budget) { out.push('[…older messages omitted…]'); break; }
      out.push(short); used += short.length;
    }
    return out.reverse().join('\n\n');
  }

  systemPrompt(project) {
    const lang = this.getSettings().replyLang || 'auto';
    return `You are the assistant inside VeloAgent (project: ${project?.name || 'General'}). This conversation may switch between several AI models; if context from another model is provided, continue the work from there without asking the user to repeat anything. ${REPLY_RULE[lang] || REPLY_RULE.auto} Put code in fenced code blocks with a language tag, and write the file name on the line just before the block when it is a file.`;
  }

  buildPrompt(conn, chat, project, text) {
    const c = CONNS[conn];
    const history = chat.messages.slice(0, -1); // ไม่รวมข้อความล่าสุดของผู้ใช้
    const state = chat.sessions?.[conn];

    if (!c.stateful) {
      const mem = this.selectMemories(chat.projectId, text);
      const system = this.systemPrompt(project) + (mem.length ? '\n\n' + this.memoryBlock(mem) : '');
      const total = history.reduce((n, m) => n + (m.text || '').length, 0);
      const contents = [];
      let mode = history.length ? 'history' : 'fresh';
      let keep = history;
      if (total > c.budget) {
        keep = history.slice(-6);
        const older = history.slice(0, -6);
        contents.push({ role: 'user', parts: [{ text: `[Summary of the earlier part of this conversation]\n${this.compact(older, c.budget * 0.4)}` }] });
        contents.push({ role: 'model', parts: [{ text: 'Understood.' }] });
        mode = 'compact';
      }
      for (const m of [...keep, chat.messages.at(-1)]) {
        const role = m.role === 'user' ? 'user' : 'model';
        const parts = [];
        if (m.attachments?.length) {
          for (const att of m.attachments) {
            if (att.isText && att.text) {
              parts.push({ text: `[Attached File: ${att.name}]\n\`\`\`${att.ext || ''}\n${att.text}\n\`\`\`\n` });
            } else if (att.isWord && att.text) {
              parts.push({ text: `[Attached Word Document: ${att.name}]\n${att.text}\n` });
            } else if (att.isExcel && att.text) {
              parts.push({ text: `[Attached Excel Spreadsheet: ${att.name}]\n${att.text}\n` });
            } else if (att.isPdf && att.data) {
              if (conn === 'gemini-api') {
                parts.push({ inlineData: { mimeType: 'application/pdf', data: att.data } });
              } else if (conn === 'ollama') {
                parts.push({ text: `[Attached PDF: ${att.name}] (หมายเหตุ: โมเดล Ollama ในเครื่องยังไม่รองรับการอ่านไฟล์ PDF ไบนารีโดยตรง หากต้องการให้อ่านเอกสาร PDF แนะนำให้เลือกโมเดล Gemini หรือคัดลอกข้อความใน PDF มาส่งแทน)` });
              }
            } else if (att.data && (att.type?.startsWith('image/') || att.isImage)) {
              parts.push({ inlineData: { mimeType: att.type || 'image/jpeg', data: att.data } });
            }
          }
        }
        const t = m.role !== 'user' && m.conn !== 'gemini-api' ? `[${m.label}] ${m.text || ''}` : (m.text || '');
        if (t) parts.push({ text: t });
        if (!parts.length) parts.push({ text: '.' });

        const last = contents.at(-1);
        if (last && last.role === role && !parts.some(p => p.inlineData) && !last.parts.some(p => p.inlineData)) {
          last.parts[0].text += `\n\n${parts.map(p => p.text).filter(Boolean).join('\n\n')}`;
        } else {
          contents.push({ role, parts });
        }
      }
      const chars = contents.reduce((n, x) => n + x.parts.reduce((sn, sp) => sn + (sp.text ? sp.text.length : 1000), 0), 0) + system.length;
      return { system, contents, mode, memIds: mem.map(m => m.id), ctxTokens: estTokens(chars) };
    }

    const latestMsg = chat.messages.at(-1);
    let promptAtts = '';
    if (latestMsg?.attachments?.length) {
      for (const att of latestMsg.attachments) {
        if (att.isText && att.text) {
          promptAtts += `[Attached File: ${att.name}]\n\`\`\`${att.ext || ''}\n${att.text}\n\`\`\`\n\n`;
        } else if (att.isWord) {
          if (att.text) promptAtts += `[Attached Word Document: ${att.name}]\n${att.text}\n\n`;
          if (att.data) {
            try {
              const dir = path.join(WORK_DIR, conn);
              fs.mkdirSync(dir, { recursive: true });
              const safeName = att.name.replace(/[^\w.-]/g, '_') || 'attachment.docx';
              const filePath = path.join(dir, safeName);
              fs.writeFileSync(filePath, Buffer.from(att.data, 'base64'));
              promptAtts += `[Attached Word File Path: ${filePath}]\n\n`;
            } catch (e) {
              log('save attachment word', e.message);
            }
          }
        } else if (att.isExcel) {
          if (att.text) promptAtts += `[Attached Excel Spreadsheet: ${att.name}]\n${att.text}\n\n`;
          if (att.data) {
            try {
              const dir = path.join(WORK_DIR, conn);
              fs.mkdirSync(dir, { recursive: true });
              const safeName = att.name.replace(/[^\w.-]/g, '_') || 'attachment.xlsx';
              const filePath = path.join(dir, safeName);
              fs.writeFileSync(filePath, Buffer.from(att.data, 'base64'));
              promptAtts += `[Attached Excel File Path: ${filePath}] (Original Excel file saved for script/data inspection if needed)\n\n`;
            } catch (e) {
              log('save attachment excel', e.message);
            }
          }
        } else if (att.isPdf && att.data) {
          try {
            const dir = path.join(WORK_DIR, conn);
            fs.mkdirSync(dir, { recursive: true });
            const safeName = att.name.replace(/[^\w.-]/g, '_') || 'attachment.pdf';
            const filePath = path.join(dir, safeName);
            fs.writeFileSync(filePath, Buffer.from(att.data, 'base64'));
            promptAtts += `[Attached PDF File: ${filePath}] (Please inspect and read this attached PDF document directly)\n\n`;
          } catch (e) {
            log('save attachment pdf', e.message);
          }
        } else if (att.data && (att.type?.startsWith('image/') || att.isImage)) {
          try {
            const dir = path.join(WORK_DIR, conn);
            fs.mkdirSync(dir, { recursive: true });
            const safeName = att.name.replace(/[^\w.-]/g, '_') || 'attachment.jpg';
            const filePath = path.join(dir, safeName);
            fs.writeFileSync(filePath, Buffer.from(att.data, 'base64'));
            promptAtts += `[Attached Image: ${filePath}] (Please inspect this attached image file)\n\n`;
          } catch (e) {
            log('save attachment', e.message);
          }
        }
      }
    }
    const fullText = (promptAtts + text).trim() || 'Please examine the attached content.';

    const mem = this.selectMemories(chat.projectId, text, state?.memIds || []);
    let prompt, mode;
    if (state?.sessionId) {
      const missed = chat.messages.slice(state.seen, -1);
      if (missed.length) {
        prompt = `[Messages in this conversation while you were not answering — from other models]\n${this.compact(missed, c.budget * 0.6)}\n\n[User's latest message]\n${fullText}`;
        mode = 'resume+delta';
      } else {
        prompt = fullText;
        mode = 'resume';
      }
    } else if (history.length) {
      prompt = `[Earlier conversation (may include several AI models)]\n${this.compact(history, c.budget * 0.7)}\n\n[User's latest message]\n${fullText}`;
      mode = 'handoff';
    } else {
      prompt = fullText;
      mode = 'fresh';
    }
    prompt = this.memoryBlock(mem) + prompt;
    return { prompt, system: this.systemPrompt(project), mode, memIds: mem.map(m => m.id), ctxTokens: estTokens(prompt.length) };
  }

  async attempt(conn, model, chat, project, text, signal, emit) {
    const c = CONNS[conn];
    let retried = false;
    for (;;) {
      const built = this.buildPrompt(conn, chat, project, text);
      const resolved = this.getSettings().resolved?.[`${conn}:${model}`] || '';
      emit({ type: 'context', conn, model, label: this.labelFor(conn, model), modelId: resolved || model, mode: built.mode, tokens: built.ctxTokens });
      try {
        const res = await c.provider.send({
          model,
          sessionId: chat.sessions?.[conn]?.sessionId,
          prompt: built.prompt,
          system: built.system,
          contents: built.contents,
          userText: text, // claude-cli ใช้เลือก MCP/skill เฉพาะงานนี้
          signal,
          onDelta: t => emit({ type: 'delta', text: t }),
        });
        return { res, built };
      } catch (e) {
        // เซสชันเดิมใช้ต่อไม่ได้ (หมดอายุ/ถูกลบ) → เริ่มใหม่พร้อมส่งบริบทให้ครั้งเดียว
        if (!e.isLimit && !signal.aborted && c.stateful && chat.sessions?.[conn]?.sessionId && !retried) {
          log('session retry', conn, e.message);
          delete chat.sessions[conn];
          retried = true;
          continue;
        }
        throw e;
      }
    }
  }

  async send({ chat, project, text, attachments = [], modelValue, signal, emit }) {
    const s = this.getSettings();
    const t = this.t;
    const [conn0, ...rest] = String(modelValue || s.defaultModel).split(':');
    const model0 = rest.join(':') || this.defaultModelFor(conn0);
    if (!CONNS[conn0]) throw new Error(t('unknownModel'));

    const userMsg = { id: newId(), role: 'user', text, ts: Date.now() };
    if (attachments && attachments.length) userMsg.attachments = attachments;
    chat.messages.push(userMsg);
    if (!chat.title || chat.title === 'แชทใหม่' || chat.title === 'New chat') {
      const titleSrc = text || (attachments[0] ? `ไฟล์: ${attachments[0].name}` : 'แชทใหม่');
      chat.title = titleSrc.replace(/\s+/g, ' ').slice(0, 48);
    }
    chat.sessions ||= {};

    // ลำดับตัวสำรอง: Gemini API หมดโควตา → ใช้บัญชี Google (Pro นักศึกษา) ผ่าน agy ก่อน แล้วค่อย Claude
    // ตัวสำรองสุดท้ายของทุกค่าย = AI ในเครื่อง (ใช้ได้แม้ token ทุกแพลตฟอร์มหมด)
    const BACKUP = { 'gemini-api': ['agy', 'claude-cli', 'chatgpt', 'ollama'], 'claude-cli': ['gemini-api', 'agy', 'chatgpt', 'ollama'], 'agy': ['gemini-api', 'claude-cli', 'chatgpt', 'ollama'], 'chatgpt': ['claude-cli', 'gemini-api', 'agy', 'ollama'], 'ollama': ['gemini-api', 'agy', 'claude-cli', 'chatgpt'] };
    const order = [[conn0, model0]];
    if (s.failover) {
      for (const conn of BACKUP[conn0] || []) {
        if (this.available(conn)) order.push([conn, this.defaultModelFor(conn)]);
      }
    }

    let lastErr = null;
    for (let i = 0; i < order.length; i++) {
      const [conn, model] = order[i];
      const label = this.connLabel(conn);
      const isLast = i === order.length - 1;
      if (!this.available(conn)) { lastErr = new Error(t('notReady', { label })); continue; }
      if (this.cooldown[conn] > Date.now() && !isLast) {
        const m = Math.ceil((this.cooldown[conn] - Date.now()) / 60000);
        emit({ type: 'notice', kind: 'failover', text: t('cooldownSkip', { label, m }) });
        continue;
      }
      try {
        const { res, built } = await this.attempt(conn, model, chat, project, text, signal, emit);
        delete this.cooldown[conn]; // ตัวหลักกลับมาใช้ได้แล้ว
        this.rememberResolved(conn, model, res.modelId);
        const msg = {
          id: newId(), role: 'assistant', text: res.text, ts: Date.now(),
          conn, model, modelId: res.modelId || model, label: this.labelFor(conn, model), usage: res.usage,
          ctx: { mode: built.mode, tokens: built.ctxTokens },
          failoverFrom: i > 0 ? `${order[0][0]}:${order[0][1]}` : undefined,
        };
        chat.messages.push(msg);
        if (CONNS[conn].stateful) {
          const prev = chat.sessions[conn]?.memIds || [];
          chat.sessions[conn] = { sessionId: res.sessionId, seen: chat.messages.length, memIds: [...new Set([...prev, ...built.memIds])] };
        }
        chat.updated = Date.now();
        this.saveChat(chat);
        return msg;
      } catch (e) {
        lastErr = e;
        if (signal.aborted) break;
        log('send error', conn, e.message);
        if (e.isLimit) {
          this.cooldown[conn] = Date.now() + (s.cooldownMinutes || 15) * 60000;
          if (!isLast) emit({ type: 'notice', kind: 'failover', text: t('limitFailover', { label }) });
          continue;
        }
        if (s.failover && !isLast) {
          emit({ type: 'notice', kind: 'failover', text: t('errorFailover', { label, err: e.message.slice(0, 160) }) });
          continue;
        }
        break;
      }
    }
    // ไม่สำเร็จ: เอาข้อความผู้ใช้ออก เพื่อให้ส่งใหม่ได้โดยประวัติไม่เพี้ยน
    chat.messages.pop();
    this.saveChat(chat);
    throw lastErr || new Error(t('sendFailed'));
  }

  saveChat(chat) {
    const repo = this.getRepo();
    repo.set(`chat_${chat.id}.json`, chat);
    const meta = repo.index.chats.find(c => c.id === chat.id);
    const last = chat.messages.filter(m => m.role === 'assistant').at(-1);
    const info = { id: chat.id, projectId: chat.projectId, title: chat.title, updated: chat.updated || Date.now(), lastModel: last ? (last.modelId || last.label) : undefined };
    if (meta) Object.assign(meta, info); else repo.index.chats.push(info);
    repo.touch('index.json');
  }

  // ---------- เรียนรู้จากแชท → ความจำรอการอนุมัติ ----------
  async learn(chat, project) {
    const t = this.t;
    if (chat.messages.length < 2) throw new Error(t('chatTooShort'));
    const transcript = this.compact(chat.messages, 30_000);
    const repo = this.getRepo();
    const s = this.getSettings();
    const memLang = s.replyLang === 'en' ? 'English' : s.replyLang === 'th' ? 'natural Thai' : 'the same language the user mainly writes in (natural, fluent wording)';
    const existing = repo.memory.items.filter(m => m.status !== 'rejected').map(m => `- ${m.text}`).join('\n').slice(0, 4000);
    const instr = `Read the conversation below and extract "lessons worth remembering for next time". Output ONLY a JSON array (no other text). Each item:
{"type":"fact|preference|skill|pitfall","scope":"project|global","text":"one short, clear, directly usable sentence","keywords":["2-5 words the user would likely type when this is relevant — in the user's language"]}
- fact = facts about the project (hardware, versions, structure)
- preference = the user's preferences / working style (scope is usually global)
- skill = a procedure or fix that actually worked in this chat
- pitfall = something that failed or should be avoided
Only include things with evidence in the chat; do not guess; do not repeat existing memory; at most 6 items. If nothing is worth remembering, output [].
Write "text" in ${memLang}.
Existing memory:\n${existing || '(none)'}\n\nConversation (project: ${project?.name || ''}):\n${transcript}`;

    let out;
    const ac = new AbortController();
    const lm = s.supervisor !== 'cloud' && ollama.available ? (ollama.models.find(m => m.id === s.localModel) || ollama.models[0])?.id : null;
    if (lm) {
      out = (await ollama.send({ model: lm, system: 'Respond with JSON only.', prompt: instr.replace('Output ONLY a JSON array', 'Output ONLY a JSON object {"items":[...]} whose items array'), signal: ac.signal, json: true })).text;
      const m0 = out.match(/\{[\s\S]*\}/);
      try { out = JSON.stringify(JSON.parse(m0 ? m0[0] : '{}').items || []); } catch { out = '[]'; }
    } else if (geminiApi.apiKey) {
      const model = geminiApi.models.find(m => /flash/.test(m.id))?.id || this.defaultModelFor('gemini-api');
      out = (await geminiApi.send({ model, system: 'Respond with JSON only.', contents: [{ role: 'user', parts: [{ text: instr }] }], signal: ac.signal })).text;
    } else if (claudeCli.path) {
      out = (await claudeCli.send({ model: 'haiku', prompt: instr, system: 'Respond with JSON only.', signal: ac.signal, persist: false })).text;
    } else if (agy.path) {
      out = (await agy.send({ model: this.defaultModelFor('agy'), prompt: instr, signal: ac.signal })).text;
    } else throw new Error(t('noModel'));

    const m = out.match(/\[[\s\S]*\]/);
    let items = [];
    try { items = JSON.parse(m ? m[0] : '[]'); } catch { throw new Error(t('notJson')); }
    const seen = new Set(repo.memory.items.map(x => x.text.trim()));
    let added = 0;
    for (const it of items) {
      if (!it?.text || seen.has(it.text.trim())) continue;
      repo.memory.items.push({
        id: newId(),
        type: ['fact', 'preference', 'skill', 'pitfall'].includes(it.type) ? it.type : 'fact',
        scope: it.scope === 'global' ? 'global' : 'project',
        projectId: chat.projectId,
        text: String(it.text).slice(0, 500),
        keywords: Array.isArray(it.keywords) ? it.keywords.slice(0, 6).map(String) : [],
        status: 'pending',
        source: chat.id,
        created: Date.now(),
        uses: 0,
      });
      added++;
    }
    repo.touch('memory.json');
    return added;
  }
}
