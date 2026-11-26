// VeloAgent — โหมดผู้ช่วยอัจฉริยะ: วิเคราะห์งาน → แผน (รออนุมัติ) → ค้นคว้า → เทียบแหล่ง → brief.md / research.md
// หลักสิทธิ์: ทุกขั้นตอนเริ่มทำงานหลังผู้ใช้กดอนุมัติเท่านั้น และไม่มีขั้นตอนไหนแก้ไฟล์นอกโฟลเดอร์งานของ VeloAgent
import fs from 'fs';
import path from 'path';
import os from 'os';
import { spawn } from 'child_process';
import { claudeCli, geminiApi, agy, ollama } from './providers.js';
import { newId } from './engine.js';
import { log } from './config.js';
import { proofCheck, proofIssues, runtimeCheck, runtimeIssues } from './verify.js';
import { scanFiles } from './builders.js';
import { docxText, pdfPages } from './zip.js';
import { localAllowed } from './hwguard.js';
import { readManifest, missingImages } from './illustrate.js';

// ชื่อไฟล์ที่ Windows รับได้ — คงภาษาไทยไว้ ตัดเฉพาะอักขระต้องห้าม
// ไฟล์ผลลัพธ์ที่ผู้ใช้เลือกได้ตอนสั่งงาน (2026-11-25) — ระบบสร้างเฉพาะที่เลือก ไม่ทำทุกแบบให้เปลือง token
export const OUTPUT_KINDS = {
  docx: { th: 'Word (.docx)', kind: 'DOCX', exts: ['docx'], en: 'a Word document (.docx)' },
  pdf: { th: 'PDF (.pdf)', kind: 'PDF', exts: ['pdf'], en: 'a PDF (.pdf)' },
  xlsx: { th: 'Excel (.xlsx)', kind: 'XLSX', exts: ['xlsx'], en: 'an Excel workbook (.xlsx)' },
  pptx: { th: 'PowerPoint (.pptx)', kind: 'PPTX', exts: ['pptx'], en: 'a PowerPoint deck (.pptx)' },
  html: { th: 'เว็บไซต์ (index.html)', kind: 'HTML', exts: ['html', 'htm'], en: 'a website (index.html that opens in a browser)' },
  md: { th: 'Markdown (.md)', kind: 'MD', exts: ['md'], en: 'a Markdown file (.md)' },
  code: { th: 'โค้ด/โปรแกรม', kind: 'CODE', exts: [], en: 'working source code / program (with a README.md on how to run it)' },
};
export const cleanOutputs = list => [...new Set((Array.isArray(list) ? list : []).map(String).filter(k => OUTPUT_KINDS[k]))];

const COVER_WORDS = /^(ปก|หน้าปก|ปกหน้า|ปกนอก|ปกใน|cover|cover page|title page)$/i;
// "ปก/หน้าปก" → ['ปก','หน้าปก'] (เฉพาะรายการคำ ไม่ใช่ path ของไฟล์)
const altsOf = x => {
  const v = String(x);
  if (!v.includes('/') || /\.\w{1,5}$/.test(v) || /^(https?:|\.{0,2}\/)/.test(v)) return null;
  if (!/[\u0E00-\u0E7F]/.test(v) && !/\s\/\s/.test(v)) return null;
  const parts = v.split('/').map(a => a.replace(/`/g, '').trim()).filter(Boolean);
  return parts.length >= 2 ? parts : null;
};

export const safeFileName = n => String(n || 'file').replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').replace(/^\.+/, '_').trim().slice(0, 120) || 'file';


export const WORKSPACE_ROOT = fs.existsSync('D:\\') ? 'D:\\VeloAgent Workspaces' : path.join(os.homedir(), 'Documents', 'VeloAgent Workspaces');
const KINDS = ['research', 'compare', 'brief', 'build'];
export const BUILDERS = ['claude-code', 'antigravity', 'claude-desktop', 'gemini-app', 'chat'];

const jsonFrom = text => {
  const m = String(text).match(/\{[\s\S]*\}/);
  if (!m) throw new Error('no JSON');
  return JSON.parse(m[0]);
};

export function findGeminiApp() {
  const p = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Google', 'Gemini', 'Gemini.exe');
  return fs.existsSync(p) ? p : null;
}

export class Assistant {
  constructor(engine, getRepo, getSettings, t) {
    this.engine = engine;
    this.getRepo = getRepo;
    this.getSettings = getSettings;
    this.t = t;
    this.running = new Map(); // taskId -> AbortController
    this.runtime = new Map(); // taskId -> ผลตรวจตอนรันจริงล่าสุด (รอรวมเข้าผลตรวจ)
  }

  langName() {
    const l = this.getSettings().replyLang;
    return l === 'en' ? 'English' : l === 'th' ? 'Thai' : "the user's language (the language of the goal text)";
  }

  // ---------- เลือกโมเดลสำหรับแต่ละบทบาท (ตัวแรกที่พร้อม + ตัวสำรอง) ----------
  localModel() {
    if (!localAllowed()) return null; // เครื่องไม่ว่าง/ร้อน → ผู้คุมใช้ AI บนคลาวด์แทน (ไม่แย่ง GPU กับโปรแกรมของผู้ใช้)
    const s = this.getSettings();
    if (s.supervisor === 'cloud' || !ollama.available) return null;
    return s.localModel && ollama.models.some(m => m.id === s.localModel) ? s.localModel : ollama.models[0]?.id || null;
  }

  // Claude หมดโควตา (ศูนย์คุมงานตั้ง claudeLimitUntil) → ข้าม Claude ในทุกบทบาทจนกว่าจะรีเซ็ต
  // AI ในเครื่องสำหรับ "เขียนเอกสาร": ทดสอบ 2026-11-26 — deepseek-r1:7b เขียนไทยปนจีน/รัสเซีย/อักษรเสีย ใช้ไม่ได้
  // qwen3.5:2b เขียนไทยลื่น พอใช้กับงานเขียนสั้น (แต่คิดเลขผิด 1 ใน 5 ข้อ → ห้ามใช้กับงานที่มีการคำนวณ/เฉลย)
  localWriter() {
    if (this.getSettings().supervisor === 'cloud' || !ollama.available || !localAllowed()) return null;
    const pick = this.getSettings().localWriter;
    if (pick && ollama.models.some(m => m.id === pick)) return pick;
    return ollama.models.find(m => !/deepseek-r1/i.test(m.id))?.id || null;
  }

  chain(role) {
    const c = this.chainAll(role);
    if (!(this.claudeLimitUntil && Date.now() < this.claudeLimitUntil)) return c;
    const rest = c.filter(([p]) => p !== 'claude-cli');
    return rest.length ? rest : c;
  }

  chainAll(role) {
    if (role === 'supervisor') {
      const lm = this.localModel();
      return [...(lm ? [['ollama', lm]] : []), ...this.chain('controller')];
    }
    // ผู้วางแผน: Claude (บัญชีผู้ใช้) วางแผนได้ดีที่สุด → ถ้าใช้ไม่ได้ค่อยใช้ตัวควบคุมปกติ
    if (role === 'planner') {
      const useClaude = this.getSettings().autoRoute !== false && claudeCli.path;
      return [...(useClaude ? [['claude-cli', 'sonnet']] : []), ...this.chain('controller')];
    }
    // ตัดสินซ้ำข้อที่โมเดลเล็กไม่แน่ใจ: Gemini (API ฟรี) ก่อน — ไม่ใช้ Claude เพื่อประหยัดโควตา
    if (role === 'judge') return this.chain('controller').filter(([c]) => c !== 'claude-cli');
    const out = [];
    const g = geminiApi.apiKey;
    const pickGemini = re => geminiApi.models.find(m => re.test(m.id))?.id;
    // ฝั่ง Gemini: API Key (ฟรี) ก่อน → หมดโควตาแล้วใช้บัญชี Google (Pro นักศึกษา) ผ่าน agy → สุดท้าย Claude
    const agyEntry = agy.path ? [['agy', this.engine.defaultModelFor('agy')]] : [];
    if (role === 'controller') {
      if (g) out.push(['gemini-api', pickGemini(/flash-lite-latest/) || pickGemini(/flash-lite/) || 'gemini-flash-lite-latest']);
      out.push(...agyEntry);
      if (claudeCli.path) out.push(['claude-cli', 'haiku']);
    } else if (role === 'writer') {
      // เก็บ Claude ไว้งานเขียนโปรแกรม — ใช้เป็นตัวสุดท้าย
      if (g) out.push(['gemini-api', pickGemini(/^gemini-flash-latest$/) || 'gemini-flash-latest']);
      out.push(...agyEntry);
      if (claudeCli.path) out.push(['claude-cli', 'sonnet']);
    } else if (role === 'research') {
      if (g) out.push(['gemini-api', pickGemini(/^gemini-flash-latest$/) || 'gemini-flash-latest']);
      out.push(...agyEntry);
      if (claudeCli.path) out.push(['claude-cli', 'sonnet']);
    }
    return out;
  }

  researchManual(task) {
    return !task?.researchAuto && this.getSettings().researchVia !== 'auto' && Boolean(findGeminiApp());
  }

  roleLabel(role) {
    if (role === 'research' && this.researchManual()) return this.t('geminiAppLabel');
    const c = this.chain(role)[0];
    if (!c) return '—';
    const resolved = this.getSettings().resolved?.[`${c[0]}:${c[1]}`];
    return `${this.engine.labelFor(c[0], c[1])}${resolved ? ` (${resolved})` : ''}`;
  }

  async call(role, system, prompt, signal, { web = false, json = false, attachments = [], prefer = null } = {}) {
    let lastErr;
    // prefer = [conn, model] ที่อยากใช้ก่อน (เช่น ภารกิจคุณภาพสูงสุดให้ Claude เขียน brief) — ที่เหลือคงลำดับสำรองเดิม
    const chain = prefer && (prefer[0] !== 'claude-cli' || claudeCli.path) ? [prefer, ...this.chain(role).filter(([c, m]) => !(c === prefer[0] && m === prefer[1]))] : this.chain(role);
    for (const [conn, model] of chain) {
      if (signal?.aborted) throw new Error('aborted');
      try {
        let res;
        if (conn === 'gemini-api') {
          const parts = [];
          if (attachments && attachments.length) {
            for (const att of attachments) {
              if (att.isPdf && att.data) parts.push({ inlineData: { mimeType: 'application/pdf', data: att.data } });
              else if (att.data && (att.type?.startsWith('image/') || att.isImage)) parts.push({ inlineData: { mimeType: att.type || 'image/jpeg', data: att.data } });
            }
          }
          parts.push({ text: prompt });
          res = await geminiApi.send({
            model, system, signal,
            contents: [{ role: 'user', parts }],
            tools: web ? [{ google_search: {} }] : undefined,
          });
        } else if (conn === 'ollama') {
          res = await ollama.send({ model, system, prompt, signal, json });
        } else if (conn === 'claude-cli') {
          // ขั้นค้นคว้า (web) เท่านั้นที่ให้เลือกเครื่องมือร่วม — ขั้นวางแผน/ตรวจงานคงโหมดประหยัด
          res = await claudeCli.send({ model, system, prompt, signal, persist: false, webTools: web, userText: web ? prompt : null });
        } else {
          res = await agy.send({ model, prompt: `${system}\n\n${prompt}`, signal });
        }
        this.engine.rememberResolved(conn, model, res.modelId);
        return { ...res, conn, model, label: conn === 'ollama' ? `${model} (ในเครื่อง)` : this.engine.labelFor(conn, model) };
      } catch (e) {
        lastErr = e;
        log('assistant call failed', role, conn, e.message);
        if (signal?.aborted) throw e;
      }
    }
    throw lastErr || new Error(this.t('noModel'));
  }

  // ---------- เก็บข้อมูล ----------
  save(task) {
    const repo = this.getRepo();
    repo.index.tasks ||= [];
    task.updated = Date.now();
    const steps = task.plan?.steps || [];
    const doneCount = steps.filter(s => s.status === 'done').length;
    // ขั้นสร้างชิ้นงานนับความคืบหน้าตามที่ผู้คุมประเมินไว้ล่าสุด
    const buildPart = task.status === 'building' && task.buildPercent ? task.buildPercent / 100 : 0;
    task.progress = steps.length ? Math.round(((doneCount + buildPart) / steps.length) * 100) : 0;
    repo.set(`task_${task.id}.json`, task);
    const meta = { id: task.id, projectId: task.projectId, title: task.title, status: task.status, progress: task.progress, updated: task.updated };
    const i = repo.index.tasks.findIndex(x => x.id === task.id);
    if (i >= 0) repo.index.tasks[i] = meta; else repo.index.tasks.push(meta);
    repo.touch('index.json');
  }

  addLog(task, text, emit) {
    const entry = { ts: Date.now(), text };
    task.log.push(entry);
    emit?.({ type: 'log', entry });
  }

  addUsage(task, res) {
    task.usage ||= { in: 0, out: 0 };
    task.usage.in += res.usage?.in || 0;
    task.usage.out += res.usage?.out || 0;
    // แยกตาม AI ที่ใช้จริง — หน้างานแสดงเป็นตาราง Token
    const key = String(res.label || res.model || 'AI').slice(0, 60);
    task.usageBy ||= {};
    const u = task.usageBy[key] ||= { in: 0, out: 0, calls: 0 };
    u.in += res.usage?.in || 0; u.out += res.usage?.out || 0; u.calls++;
  }

  // ---------- ชิ้นงานที่เปิดดูได้ทันที (Word/PDF/Excel/PowerPoint/HTML) — ไม่นับไฟล์ที่ผู้ใช้แนบมา ----------
  inputNames(task) {
    const out = new Set();
    for (const a of task.attachments || []) {
      const n = String(a.name || 'attachment');
      out.add(safeFileName(n)); out.add(n.replace(/[^\w.-]/g, '_')); // ชื่อแบบเดิม (ไทยกลายเป็น _) ด้วย
    }
    return out;
  }
  deliverables(task) {
    const dir = task.workspace;
    if (!dir || !fs.existsSync(dir)) return [];
    const inputs = this.inputNames(task);
    const KIND = { docx: 'DOCX', pdf: 'PDF', xlsx: 'XLSX', pptx: 'PPTX', html: 'HTML', htm: 'HTML', md: 'MD' };
    const files = scanFiles(dir);
    const out = [];
    for (const [rel, v] of Object.entries(files)) {
      const ext = (rel.match(/\.(\w+)$/)?.[1] || '').toLowerCase();
      if (!KIND[ext] || inputs.has(rel) || /^attachments\//i.test(rel) || /(^|\/)node_modules\//.test(rel)) continue;
      if (ext === 'md' && !/^(README|DELIVERY|รายงาน)/i.test(path.basename(rel))) continue;
      if (ext === 'html' || ext === 'htm') { if (rel.split('/').length > 2 || !/index\.html?$/i.test(rel)) continue; }
      out.push({ rel, kind: KIND[ext], size: v.size, mtime: v.mtime });
    }
    const rank = { DOCX: 0, PDF: 1, XLSX: 2, PPTX: 3, HTML: 4, MD: 5 };
    // ผู้ใช้เลือกไฟล์ผลลัพธ์ไว้ → แสดงเฉพาะชนิดนั้น (งานโค้ดยังเห็น README/index.html)
    const chosen = this.outputsOf(task);
    if (chosen) {
      const kinds = new Set(chosen.map(k => OUTPUT_KINDS[k].kind));
      if (chosen.includes('code')) { kinds.add('MD'); kinds.add('HTML'); }
      return out.filter(d => kinds.has(d.kind) && !/^DELIVERY\.md$/i.test(d.rel)).sort((a, b) => rank[a.kind] - rank[b.kind] || b.mtime - a.mtime).slice(0, 12);
    }
    return out.sort((a, b) => rank[a.kind] - rank[b.kind] || b.mtime - a.mtime).slice(0, 12);
  }
  // ไฟล์ผลลัพธ์ที่ผู้ใช้เลือก (null = ไม่ได้เลือก ให้ AI ตัดสินเอง)
  outputsOf(task) { const o = cleanOutputs(task?.outputs); return o.length ? o : null; }
  // ข้อความกติกาไฟล์ผลลัพธ์ ใส่ใน brief / คำสั่งตัวสร้างงาน / ผู้ตรวจ
  outputRule(task) {
    const o = this.outputsOf(task);
    if (!o) return '';
    const want = o.map(k => OUTPUT_KINDS[k].en).join(' + ');
    const docs = o.filter(k => ['docx', 'pdf', 'xlsx', 'pptx'].includes(k));
    return `OUTPUT FILES (chosen by the owner — produce exactly these, nothing more): ${want}.${docs.length > 1 ? ' The document files must contain the same content.' : ''} Do NOT create any other export formats${o.includes('code') ? '' : ', and do NOT write a README.md or other extra documentation files'}; helper scripts you need to generate the files are fine but keep them minimal. Put the output files in an "output" folder. Thai text must use a Thai font (e.g. TH SarabunPSK).`;
  }
  // งานนี้ต้องส่งเป็นเอกสารไหม (รายงาน/คู่มือ/เล่ม) → ต้องได้ทั้ง .docx และ .pdf (ใช้เมื่อผู้ใช้ไม่ได้เลือกไฟล์ผลลัพธ์เอง)
  wantsDocument(task) {
    const text = `${task.goal || ''}\n${task.plan?.deliverable || ''}`;
    return /รายงาน|เอกสาร|คู่มือ|รูปเล่ม|เล่มรายงาน|บทความ|แผนการ(สอน|จัดการเรียนรู้)|ใบงาน|\breport\b|\bdocument\b|\bmanual\b|\.docx|\bword\b|\bpdf\b/i.test(text)
      && !/เว็บไซต์|website|web app|เกม\b|\bgame\b|firmware|\.ino\b/i.test(task.plan?.deliverable || '');
  }

  saveTaskAttachments(task) {
    if (!task.attachments?.length) return;
    const dir = this.workspaceDir(task);
    try {
      fs.mkdirSync(dir, { recursive: true });
      for (const att of task.attachments) {
        const safeName = safeFileName(att.name || 'attachment'); // เก็บชื่อไทยไว้ (เดิมกลายเป็น ____.pdf อ่านไม่ออก)
        const p = path.join(dir, safeName);
        if (fs.existsSync(p)) continue;
        if (att.data) {
          fs.writeFileSync(p, Buffer.from(att.data, 'base64'));
        } else if (att.text != null) {
          fs.writeFileSync(p, att.text, 'utf-8');
        }
      }
      task.workspace = dir;
    } catch (e) {
      log('saveTaskAttachments error', e.message);
    }
  }

  // ---------- 1) วิเคราะห์งานและวางแผน ----------
  async create({ goal, projectId, attachments = [], outputs = [], onTask = null }) {
    const repo = this.getRepo();
    const project = repo.index.projects.find(p => p.id === projectId) || repo.index.projects[0];
    const task = {
      id: newId(), projectId: project.id, goal, title: goal.slice(0, 60), status: 'planning',
      created: Date.now(), log: [], plan: null, research: { findings: [], sources: [] }, files: {}, usage: { in: 0, out: 0 },
      attachments: attachments || [],
      outputs: cleanOutputs(outputs), // [] = ให้ AI เลือกเอง
    };
    this.saveTaskAttachments(task);
    onTask?.(task); // ผูกงานกับภารกิจทันที — กันหน้าผู้ช่วยรับงานซ้ำระหว่างวางแผน (เคยเกิดภารกิจซ้อน 2026-11-26)
    this.save(task);

    let attPrompt = '';
    if (attachments && attachments.length) {
      attPrompt = '\n\nAttached user files/documents:\n';
      for (const att of attachments) {
        if (att.isText && att.text) {
          attPrompt += `- [File: ${att.name}]\n\`\`\`${att.ext || ''}\n${att.text.slice(0, 8000)}\n\`\`\`\n`;
        } else if (att.isWord && att.text) {
          attPrompt += `- [Word Document: ${att.name}]\n${att.text.slice(0, 8000)}\n`;
        } else if (att.isExcel && att.text) {
          attPrompt += `- [Excel Spreadsheet: ${att.name}]\n${att.text.slice(0, 16000)}\n`;
        } else if (att.isPdf) {
          attPrompt += `- [PDF Document: ${att.name}] (${Math.round((att.size || 0)/1024)} KB)\n`;
        } else if (att.isImage) {
          attPrompt += `- [Image: ${att.name}] (${Math.round((att.size || 0)/1024)} KB)\n`;
        } else {
          attPrompt += `- [File: ${att.name}] (${Math.round((att.size || 0)/1024)} KB)\n`;
        }
      }
      if (task.workspace) {
        attPrompt += `(These attached files are already saved in the task workspace: ${task.workspace})\n`;
      }
    }

    const system = 'You are the planning controller of VeloAgent, a desktop hub that coordinates several AI models. Respond with JSON only.';
    const prompt = `User goal: ${goal}${attPrompt}${task.outputs.length ? `\nOutput files the user chose (produce only these): ${task.outputs.map(k => OUTPUT_KINDS[k].en).join(' + ')}` : ''}
Project: ${project.name}
Today: ${new Date().toISOString().slice(0, 10)}

Workers you can assign:
- research: Gemini with live Google Search (returns web sources)
- compare: a fast controller model that cross-checks the research findings and sources
- brief: the strongest writer model; writes brief.md for the builder
- build: the app where the final deliverable is produced and where the user continues working

Builder apps:
- claude-code: terminal coding agent that creates files/websites/code in a project folder
- antigravity: Google's IDE agent, good for web apps and multi-file projects
- claude-desktop: Claude chat app; best for documents, reports, writing
- gemini-app: Gemini chat app; good for quick drafts and Google-related tasks
- chat: continue inside VeloAgent's own chat

Return JSON:
{"title":"short task title","deliverable":"what will be produced","audience":"who it is for","deadline":null,
 "steps":[{"kind":"research|compare|brief|build","title":"short step title","detail":"specific instruction for this step"}],
 "builder":{"app":"claude-code|antigravity|claude-desktop|gemini-app|chat","why":"one sentence"},
 "questions":["only critical missing info; otherwise empty"]}
Rules: 0-3 research steps, each with a distinct focus (skip research if the task needs no outside facts); include one compare step only if there is research; always end with exactly one brief step followed by one build step. Write title, deliverable, audience, step titles/details, why and questions in ${this.langName()}.`;

    try {
      // 1) ประเมินระดับงานก่อน (กฎ → qwen ในเครื่อง → Gemini) แล้วเลือกผู้วางแผนตามระดับ:
      //    ระดับ 1 = Gemini วางแผน · ระดับ 2–3 = Claude วางแผน (ระดับ 3 ให้ Claude ยืนยันระดับในคำตอบเดียวกัน)
      const tr = await this.classifyChain({ ...task, goal: `${goal}\n${attPrompt}` });
      const t3Ask = tr.tier === 't3' ? `\nAlso add "level":"t2|t3" to the JSON: t3 only if this truly needs a multi-part system, backend, firmware or careful engineering; otherwise t2.` : '';
      const res = await this.call(tr.tier === 't1' ? 'writer' : 'planner', system, prompt + t3Ask, undefined, { attachments });
      this.addUsage(task, res);
      const p = jsonFrom(res.text);
      let steps = (Array.isArray(p.steps) ? p.steps : [])
        .filter(s => KINDS.includes(s.kind))
        .map(s => ({ id: newId(), kind: s.kind, title: String(s.title || s.kind).slice(0, 120), detail: String(s.detail || '').slice(0, 800), status: 'pending' }));
      steps = steps.filter(s => s.kind !== 'brief' && s.kind !== 'build');
      if (!steps.some(s => s.kind === 'research')) steps = steps.filter(s => s.kind !== 'compare');
      steps.push({ id: newId(), kind: 'brief', title: 'brief.md', detail: (p.steps || []).find(s => s.kind === 'brief')?.detail || '', status: 'pending' });
      steps.push({ id: newId(), kind: 'build', title: (p.steps || []).find(s => s.kind === 'build')?.title || 'Build', detail: (p.steps || []).find(s => s.kind === 'build')?.detail || '', status: 'pending' });
      task.title = String(p.title || task.title).slice(0, 80);
      task.plan = {
        deliverable: p.deliverable || '', audience: p.audience || '', deadline: p.deadline || null,
        builder: BUILDERS.includes(p.builder?.app) ? p.builder.app : 'claude-code',
        builderWhy: p.builder?.why || '',
        questions: Array.isArray(p.questions) ? p.questions.filter(Boolean).slice(0, 5) : [],
        steps,
        plannedBy: `${res.label}${res.modelId ? ` (${res.modelId})` : ''}`,
      };
      const p3 = tr.tier === 't3' && /^t2$/i.test(String(p.level || '').trim());
      this.setTier(task.plan, p3 ? { tier: 't2', why: `${tr.why} → Claude: t2`, by: `${tr.by} + Claude` } : tr);
      task.status = 'awaiting';
      this.addLog(task, `plan:${task.plan.plannedBy}`);
      try { await this.reviewPlan(task); } catch (e) { log('plan review', e.message); }
    } catch (e) {
      task.status = 'failed';
      task.error = e.message;
      this.addLog(task, `error:${e.message}`);
    }
    this.save(task);
    return task;
  }

  // ================= ระดับงาน (เกณฑ์ที่ผู้ใช้อนุมัติ 2026-11-26) =================
  // t1 ง่าย–กลาง: งานเขียน/เอกสารทั่วไป → Gemini วางแผน + แบ่งเนื้อหา, qwen เขียนทีละส่วน, Claude ตรวจ
  // t2 ยาก: วิเคราะห์ข้อมูลจริง/สถิติ/กราฟ, รูปเล่มยาว, สไลด์, Excel, เว็บทั่วไป, สคริปต์ไฟล์เดียว → Claude วางแผน, Gemini ทำ, Claude ตรวจ
  // t3 ยากมาก: ระบบหลายส่วน/backend/เฟิร์มแวร์หลายโมดูล/แก้บั๊กโปรเจกต์เดิม/เกม → Claude ทำ, ChatGPT ให้ feedback, Claude ตรวจ
  // ตัดสิน: กฎตายตัว (ฟรี) → qwen ในเครื่อง (ตอบ t1 = จบ) → Gemini (t1/t2 = จบ) → t3 ให้ Claude ยืนยันตอนวางแผน
  ruleTier(task) {
    const o = this.outputsOf(task) || [];
    const text = `${task.goal || ''}\n${task.plan?.deliverable || ''}`;
    const dataFiles = (task.attachments || []).some(a => a.isExcel || /\.(csv|xlsx?|xlsm|ods|json|sav)$/i.test(a.name || ''));
    if (o.includes('code') || /backend|database|ฐานข้อมูล|\bapi\b|firmware|เฟิร์มแวร์|esp32|arduino|\.ino\b|เกม|\bgame\b|web\s?app|แอปพลิเคชัน|ระบบจัดการ|ระบบหลังบ้าน|login|ล็อกอิน|debug|ดีบัก|แก้บั๊ก/i.test(text)) return { tier: 't3', why: this.t('tierRule3') };
    if (dataFiles || o.some(k => ['xlsx', 'pptx', 'html'].includes(k)) || /สถิติ|t-test|anova|วิเคราะห์ข้อมูล|ค่าเฉลี่ย|ส่วนเบี่ยงเบน|กราฟ|แผนภูมิ|chart|เว็บไซต์|website|landing|สไลด์|นำเสนอ|presentation|python|สคริปต์|script|รูปเล่ม|วิทยานิพนธ์|งานวิจัย|ผลการวิจัย|บทที่\s*4/i.test(text)) return { tier: 't2', why: this.t('tierRule2') };
    // งานที่ต้องมีภาพ/จัดหน้าสวย/หลายเล่ม → ระดับ 2 (ระดับ 1 ทำได้แค่เอกสารข้อความชิ้นเดียว — เคยจัดนิทานภาพเป็นระดับ 1 แล้วได้แค่ "แผนการผลิต")
    if (/ภาพประกอบ|นิทานภาพ|หนังสือภาพ|picture\s?book|illustrat|ภาพสี|รูปภาพ|ภาพวาด|โปสเตอร์|poster|อินโฟกราฟิก|infographic|แผ่นพับ|brochure|จัดหน้า|layout|สวยงาม|ออกแบบ|ปก(?:หน้า)?สวย|การ์ตูน|comic|\d+\s*เล่ม|สอง\s*เล่ม|สาม\s*เล่ม/i.test(text)) return { tier: 't2', why: this.t('tierRuleVisual') };
    const textOnly = o.every(k => ['docx', 'pdf', 'md'].includes(k));
    if (textOnly && /จดหมาย|ประกาศ|บทความ|สรุป|ใบความรู้|ใบงาน|แบบฝึกหัด|แผนการสอน|แผนการจัดการเรียนรู้|เรียงความ|คำกล่าว|สุนทรพจน์|คำนำ|รายงาน|essay|letter|summary|article/i.test(text)) return { tier: 't1', why: this.t('tierRule1') };
    return null; // ไม่ชัด → ให้ AI ประเมิน
  }

  levelPrompt(goal) {
    return `Task: ${goal}

Classify how hard this deliverable is:
- t1: ONE ordinary text document (letter, article, summary, lesson plan, worksheet, descriptive report) up to ~15 pages: no pictures or illustrations, no special page design, no real data to analyze, no code
- t2: needs pictures/illustrations or designed pages (picture books, posters, brochures), several separate files, analysis of real data (statistics, charts), a long academic report, slides, spreadsheets with formulas, an ordinary website, or a single script
- t3: a multi-part app or system (backend, database, API), firmware with several modules, fixing an existing project, a game, or anything needing careful engineering and testing

Respond with JSON only: {"level":"t1|t2|t3","why":"short reason in ${this.langName()}"}`;
  }

  async classifyChain(task) {
    const rule = this.ruleTier(task);
    if (rule) return { ...rule, by: 'rule' };
    if (this.getSettings().autoRoute === false) return { tier: 't2', why: '', by: 'default' };
    const parse = (text, by) => {
      const j = jsonFrom(String(text).replace(/<think>[\s\S]*?<\/think>/g, ''));
      const tier = /t?1|easy|simple/i.test(j.level) ? 't1' : /t?3|complex|hard/i.test(j.level) && !/t?2/i.test(j.level) ? 't3' : 't2';
      return { tier, why: String(j.why || '').slice(0, 200), by };
    };
    // qwen ในเครื่อง (ฟรี): ตอบ t1 = จบ
    const qwen = this.localWriter();
    if (qwen) {
      try {
        const r = await ollama.send({ model: qwen, system: 'You classify task difficulty. Respond with JSON only.', prompt: this.levelPrompt(task.goal), json: true });
        const v = parse(r.text, `${qwen} (ในเครื่อง)`);
        if (v.tier === 't1') return v;
      } catch (e) { log('classify qwen', e.message); }
    }
    // Gemini (ไม่ใช้ Claude): ตอบ t1/t2 = จบ · t3 → Claude ยืนยันตอนวางแผน
    try {
      const r = await this.call('judge', 'You classify task difficulty. Respond with JSON only.', this.levelPrompt(task.goal), undefined, { json: true });
      return parse(r.text, r.label);
    } catch (e) { log('classify gemini', e.message); }
    return { tier: 't2', why: this.t('tierRule2'), by: 'default' }; // ประเมินไม่ได้ → กลาง ๆ (Claude วางแผน, Gemini ทำ)
  }

  // บันทึกระดับลงแผน + ตัวสร้างงานที่แสดงในหน้า (ศูนย์คุมงานเลือก AI จริงตามระดับเอง)
  setTier(plan, tr) {
    Object.assign(plan, { tier: tr.tier, complexity: tr.tier, complexityWhy: tr.why || '', complexityBy: tr.by || '' });
    plan.builder = tr.tier === 't3' ? 'claude-code' : 'antigravity';
    plan.builderWhy = this.t(`tierWhy${tr.tier.slice(1)}`) + (tr.why ? ` — ${tr.why}` : '');
  }

  antigravityReady() {
    const ide = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Programs', 'Antigravity IDE', 'Antigravity IDE.exe');
    return fs.existsSync(ide) || Boolean(agy.path);
  }

  // ---------- 2) รันแผน (หลังผู้ใช้อนุมัติ) ----------
  async run(task, emit) {
    if (this.running.has(task.id)) throw new Error(this.t('chatBusy'));
    const ac = new AbortController();
    this.running.set(task.id, ac);
    task.status = 'running';
    task.approvedAt ||= Date.now();
    this.save(task);
    emit({ type: 'task', task });
    let paused = false;
    try {
      for (const step of task.plan.steps) {
        if (step.status === 'done' || step.status === 'waiting') continue;
        if (ac.signal.aborted) throw new Error('aborted');
        if (step.kind === 'research' && this.researchManual(task)) {
          this.pauseForGeminiApp(task, emit);
          paused = true;
          break;
        }
        step.status = 'running';
        step.startedAt = Date.now();
        delete step.error;
        this.save(task);
        emit({ type: 'task', task });
        try {
          await this.runStep(task, step, ac.signal, emit);
          step.status = step.kind === 'build' ? 'waiting' : 'done';
          step.doneAt = Date.now();
        } catch (e) {
          step.status = 'failed';
          step.error = e.message;
          throw e;
        } finally {
          this.save(task);
          emit({ type: 'task', task });
        }
      }
      task.status = paused ? 'waiting_user' : 'ready';
    } catch (e) {
      task.status = ac.signal.aborted ? 'stopped' : 'failed';
      task.error = e.message;
      this.addLog(task, `error:${e.message}`, emit);
    } finally {
      this.running.delete(task.id);
      this.save(task);
      emit({ type: 'task', task });
    }
  }

  // ---------- ค้นคว้าผ่านแอป Gemini (บัญชีของผู้ใช้) — กึ่งอัตโนมัติ ----------
  geminiAppPrompt(task, steps) {
    const p = task.plan;
    const en = this.getSettings().replyLang === 'en';
    const topics = steps.map((s, i) => `${i + 1}. ${s.title}${s.detail ? ` — ${s.detail}` : ''}`).join('\n');
    if (en) {
      return `Please research this on Google and summarize what I need to build the deliverable.

Task: ${task.goal}
Deliverable: ${p.deliverable}
For: ${p.audience}${p.deadline ? `\nDeadline: ${p.deadline}` : ''}

Research topics:
${topics}

Answer format:
- One section per topic above, as concise bullet points (facts, numbers, definitions, examples)
- Name the source in parentheses after each bullet
- If sources disagree, say which one is more reliable
- End with a "Sources" section listing the full URL of every source, one per line`;
    }
    return `ช่วยค้นคว้าข้อมูลจาก Google สำหรับงานนี้ แล้วสรุปเป็นข้อมูลที่พร้อมนำไปใช้สร้างชิ้นงาน

งาน: ${task.goal}
ชิ้นงาน: ${p.deliverable}
สำหรับ: ${p.audience}${p.deadline ? `\nกำหนดส่ง: ${p.deadline}` : ''}

หัวข้อที่ต้องค้นคว้า:
${topics}

รูปแบบคำตอบ:
- แยกหัวข้อตามรายการข้างบน สรุปเป็นข้อๆ (ข้อเท็จจริง ตัวเลข นิยาม ตัวอย่าง)
- ท้ายแต่ละข้อระบุชื่อแหล่งที่มาในวงเล็บ
- ถ้าแหล่งข้อมูลขัดแย้งกัน ให้บอกด้วยว่าแหล่งไหนน่าเชื่อถือกว่า
- ปิดท้ายด้วยหัวข้อ "แหล่งอ้างอิง" ที่ใส่ URL เต็มของทุกแหล่ง บรรทัดละ 1 ลิงก์`;
  }

  pauseForGeminiApp(task, emit) {
    const pending = task.plan.steps.filter(s => s.kind === 'research' && s.status !== 'done');
    const prompt = this.geminiAppPrompt(task, pending);
    for (const s of pending) s.status = 'manual';
    task.manual = { stepIds: pending.map(s => s.id), prompt };
    const dir = this.workspaceDir(task);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'research-prompt.md'), prompt, 'utf-8');
    task.workspace = dir;
    this.addLog(task, 'manual:gemini-app', emit);
  }

  submitManual(task, text) {
    const ids = task.manual?.stepIds || [];
    const steps = task.plan.steps.filter(s => ids.includes(s.id));
    const seen = new Set(task.research.sources.map(s => s.url));
    let n = 0;
    for (const u of text.match(/https?:\/\/[^\s)\]>"'<]+/g) || []) {
      const url = u.replace(/[.,;]+$/, '');
      if (seen.has(url)) continue;
      seen.add(url);
      task.research.sources.push({ title: url.replace(/^https?:\/\/(www\.)?/, '').split('/')[0], url });
      n++;
    }
    task.research.findings.push({ stepId: ids.join(','), focus: steps.map(s => s.title).join(' / '), text, by: this.t('geminiAppLabel'), queries: [] });
    for (const s of steps) { s.status = 'done'; s.doneAt = Date.now(); s.by = this.t('geminiAppLabel'); s.output = text; }
    task.manual = null;
    task.status = 'awaiting_continue';
    this.addLog(task, `manualdone:${n}`);
    this.save(task);
  }

  useAutoResearch(task) {
    task.researchAuto = true;
    for (const s of task.plan.steps) if (s.status === 'manual') s.status = 'pending';
    task.manual = null;
    this.save(task);
  }

  openGeminiApp() {
    const exe = findGeminiApp();
    if (!exe) return false;
    spawn(exe, [], { detached: true, stdio: 'ignore' }).unref();
    return true;
  }

  ctxHeader(task) {
    let h = `Task goal: ${task.goal}\nDeliverable: ${task.plan.deliverable}\nAudience: ${task.plan.audience}${task.plan.deadline ? `\nDeadline: ${task.plan.deadline}` : ''}`;
    if (this.outputsOf(task)) h += `\nOutput files the owner chose: ${this.outputsOf(task).map(k => OUTPUT_KINDS[k].en).join(' + ')} (only these)`;
    if (task.attachments?.length) {
      h += `\nAttached files: ${task.attachments.map(a => a.name).join(', ')}`;
      if (task.workspace) h += `\nWorkspace with attached files: ${task.workspace}`;
      const excerpts = [];
      let budget = 20000;
      for (const a of task.attachments) {
        if (!a.text || budget <= 0) continue;
        const kind = a.isExcel ? 'Excel Spreadsheet' : a.isWord ? 'Word Document' : 'File';
        const chunk = a.text.slice(0, budget);
        excerpts.push(`[${kind}: ${a.name}]\n${chunk}`);
        budget -= chunk.length;
      }
      if (excerpts.length) h += `\n\nAttached file contents:\n${excerpts.join('\n\n')}`;
    }
    return h;
  }

  async runStep(task, step, signal, emit) {
    const lang = this.langName();
    if (step.kind === 'research') {
      const res = await this.call('research',
        'You are a meticulous research assistant. Use web search. Prefer official, academic and primary sources.',
        `${this.ctxHeader(task)}\nResearch focus: ${step.title} — ${step.detail}\n\nSearch the web and report the key findings as concise markdown bullet points (facts, numbers, definitions, examples) that will be useful to build the deliverable. After each bullet, name the source site in parentheses. End with a line "Sources:" followed by the URLs you used, one per line. Write in ${lang}.`,
        signal, { web: true });
      this.addUsage(task, res);
      const sources = [];
      for (const c of res.grounding?.groundingChunks || []) if (c.web?.uri) sources.push({ title: c.web.title || c.web.uri, url: c.web.uri });
      for (const u of res.text.match(/https?:\/\/[^\s)\]>"']+/g) || []) sources.push({ title: u.replace(/^https?:\/\/(www\.)?/, '').split('/')[0], url: u });
      const seen = new Set(task.research.sources.map(s => s.url));
      for (const s of sources) if (!seen.has(s.url)) { seen.add(s.url); task.research.sources.push(s); }
      task.research.findings.push({ stepId: step.id, focus: step.title, text: res.text, by: res.label, queries: res.grounding?.webSearchQueries || [] });
      step.output = res.text;
      step.by = `${res.label}${res.modelId ? ` (${res.modelId})` : ''}`;
      this.addLog(task, `research:${step.title}|${sources.length}|${step.by}`, emit);
      return;
    }

    if (step.kind === 'compare') {
      const findings = task.research.findings.map(f => `### ${f.focus}\n${f.text}`).join('\n\n').slice(0, 40_000);
      const src = task.research.sources.map((s, i) => `[${i + 1}] ${s.title} — ${s.url}`).join('\n');
      const res = await this.call('controller',
        'You are a careful fact-checker.',
        `${this.ctxHeader(task)}\n\nResearch findings:\n${findings}\n\nSources:\n${src}\n\nCross-check these findings. Write markdown with sections: "Consistent facts" (facts confirmed by multiple sources), "Conflicts or doubts" (what disagrees and which source is more reliable), "Source reliability" (rank source types: official/academic > reputable media > blogs/forums), "Gaps" (what is still missing for the deliverable). Be concise. ${step.detail ? `Extra instruction: ${step.detail}.` : ''} Write in ${lang}.`,
        signal);
      this.addUsage(task, res);
      task.research.comparison = res.text;
      step.output = res.text;
      step.by = `${res.label}${res.modelId ? ` (${res.modelId})` : ''}`;
      this.addLog(task, `compare:${step.by}`, emit);
      return;
    }

    if (step.kind === 'brief') {
      const findings = task.research.findings.map(f => `### ${f.focus}\n${f.text}`).join('\n\n').slice(0, 40_000);
      const builder = task.plan.builder;
      let userFilesNote = '';
      if (task.attachments?.length) {
        userFilesNote = `\nUser provided the following attached files in the workspace:\n` +
          task.attachments.map(a => `- ${a.name} (${a.isImage ? 'Image' : a.isPdf ? 'PDF' : a.isWord ? 'Word' : a.isExcel ? 'Excel' : 'File'})`).join('\n') +
          `\nBe sure to instruct the builder AI to utilize or reference these files as needed.\n\n`;
      }
      const res = await this.call('writer',
        'You write clear, self-contained build briefs for AI agents.',
        `${this.ctxHeader(task)}\nBuilder app that will receive this brief: ${builder}\n\n${userFilesNote}${findings ? `Research findings:\n${findings}\n\n` : ''}${task.research.comparison ? `Cross-check notes:\n${task.research.comparison}\n\n` : ''}Write brief.md — a self-contained markdown brief for the AI agent that will create the deliverable. Sections: Goal; Audience; Deliverable & format; Required content/structure (with the key facts it must use); Style & tone; Constraints (deadline, language, technical limits); Acceptance checklist.
The Acceptance checklist must be "- [ ]" items that can be verified by reading the output files: in each item name the concrete file and the exact identifiers that must appear, wrapped in backtick characters (file names, element ids/classes, CSS rules like @media, JS functions like setInterval, section headings). Avoid purely visual or behavioral items that cannot be checked from the source.${this.outputsOf(task) ? ` ${this.outputRule(task)} The Deliverable section must list exactly these output files and the checklist must name each of them; for section headings list alternatives with " / " (e.g. \`ปก\` / \`หน้าปก\`).` : ''}${!this.outputsOf(task) && this.wantsDocument(task) ? ' This deliverable is a document: the Deliverable section must require BOTH a Word file (.docx) and a PDF (.pdf) with the same content, saved in an output folder, with Thai text in a Thai font (e.g. TH SarabunPSK); add checklist items naming both files, and for section headings list alternatives with " / " (e.g. `ปก` / `หน้าปก`). A cover page needs no heading literally named "cover".' : ''} If a research file is useful, mention that research.md in the same folder has full findings and sources. Keep it under ~1200 words. ${step.detail ? `Extra instruction: ${step.detail}.` : ''} Write in ${lang}. Output only the markdown.`,
        signal, { prefer: (task.plan.tier || 't2') !== 't1' ? ['claude-cli', 'sonnet'] : null });
      this.addUsage(task, res);
      const brief = res.text.replace(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```\s*$/m, '$1').trim();
      const research = this.researchMd(task);
      step.by = `${res.label}${res.modelId ? ` (${res.modelId})` : ''}`;
      step.output = brief;
      task.files = { 'brief.md': brief, 'research.md': research };
      this.writeWorkspace(task);
      this.saveArtifacts(task);
      this.addLog(task, `brief:${step.by}`, emit);
      return;
    }

    if (step.kind === 'build') {
      // เฟส 2: ยังไม่เปิดโปรแกรมอัตโนมัติ — รอผู้ใช้สั่ง (ส่งต่อในแชท / เปิดโฟลเดอร์ / เฟส 3: เปิดแอป)
      this.addLog(task, `ready:${task.plan.builder}`, emit);
    }
  }

  researchMd(task) {
    const lines = [`# Research — ${task.title}`, '', `- Goal: ${task.goal}`, `- Deliverable: ${task.plan.deliverable}`, `- Audience: ${task.plan.audience}`];
    if (task.plan.deadline) lines.push(`- Deadline: ${task.plan.deadline}`);
    lines.push(`- Created: ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`, '');
    for (const f of task.research.findings) lines.push(`## ${f.focus}`, `_by ${f.by}_`, '', f.text, '');
    if (task.research.comparison) lines.push('## Cross-check', '', task.research.comparison, '');
    if (task.research.sources.length) {
      lines.push('## Sources', '');
      task.research.sources.forEach((s, i) => lines.push(`${i + 1}. [${s.title}](${s.url})`));
    }
    return lines.join('\n');
  }

  workspaceDir(task) {
    const d = new Date(task.created);
    const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const ascii = task.title.replace(/[^a-zA-Z0-9 _-]/g, '').trim().replace(/\s+/g, '-').slice(0, 40);
    return path.join(WORKSPACE_ROOT, `${stamp}_${ascii || 'task'}_${task.id}`);
  }

  writeWorkspace(task) {
    const dir = this.workspaceDir(task);
    fs.mkdirSync(dir, { recursive: true });
    this.saveTaskAttachments(task);
    for (const [name, text] of Object.entries(task.files)) fs.writeFileSync(path.join(dir, name), text, 'utf-8');
    task.workspace = dir;
  }

  saveArtifacts(task) {
    const repo = this.getRepo();
    for (const [name, content] of Object.entries(task.files)) {
      const existing = repo.index.artifacts.find(a => a.taskId === task.id && a.title.endsWith(name));
      const a = existing || { id: newId(), projectId: task.projectId, taskId: task.id, created: Date.now() };
      Object.assign(a, { title: `${task.title} — ${name}`, lang: 'markdown', size: content.length });
      repo.set(`artifact_${a.id}.json`, { ...a, content });
      if (!existing) repo.index.artifacts.push(a);
    }
    repo.touch('index.json');
  }

  // ---------- ผู้คุม: ประเมินแผนก่อนอนุมัติ ----------
  async reviewPlan(task) {
    const p = task.plan;
    const steps = p.steps.map((x, i) => `${i + 1}. [${x.kind}] ${x.title} — ${x.detail}`).join('\n');
    const prompt = `${this.ctxHeader(task)}\nBuilder app: ${p.builder}\nPlan steps:\n${steps}\n\nEvaluate this plan before the user approves it. Is anything missing for THIS deliverable and audience? Any risk (deadline, wrong builder, research gaps)? Stay strictly within the deliverable's own scope and technology — do not suggest unrelated languages, tools or extra deliverables.
Respond with JSON only: {"score":0-10,"verdict":"ok|improve","risks":["..."],"missing":["..."],"suggestions":["concrete edits to the plan"]}. At most 3 items per list, short sentences. Write the text in ${this.langName()}.`;
    const res = await this.call('supervisor', 'You are a strict but practical project supervisor.', prompt, undefined, { json: true });
    this.addUsage(task, res);
    const j = jsonFrom(res.text);
    p.review = {
      score: Math.max(0, Math.min(10, Number(j.score) || 0)),
      verdict: j.verdict === 'improve' ? 'improve' : 'ok',
      risks: (j.risks || []).slice(0, 3).map(String),
      missing: (j.missing || []).slice(0, 3).map(String),
      suggestions: (j.suggestions || []).slice(0, 3).map(String),
      by: res.label,
    };
    this.addLog(task, `planreview:${p.review.score}|${res.label}`);
  }

  // ---------- ผู้คุม: ตรวจงานเทียบกับ brief แล้วเขียนรายการที่ต้องแก้ ----------
  readWorkspaceText(task, budget = 14000, perFile = 6000) {
    const dir = task.workspace;
    if (!dir || !fs.existsSync(dir)) return '';
    const TEXT = /\.(html?|css|js|mjs|ts|tsx|jsx|json|md|txt|py|ino|c|cpp|h|hpp|ini|yaml|yml|csv|svg|java|kt|go|rs|php|sql)$/i;
    const SKIP = new Set(['brief.md', 'research.md', 'research-prompt.md', 'CLAUDE.md', 'GEMINI.md', 'AGENTS.md', 'DELIVERY.md']);
    const files = Object.entries(task.observe?.files || {})
      .filter(([k]) => TEXT.test(k) && !SKIP.has(k) && !/^review-\d+\.md$/.test(k))
      .sort((a, b) => b[1].mtime - a[1].mtime);
    let out = '', left = budget;
    for (const [rel] of files) {
      if (left < 300) { out += `\n[... more files omitted]`; break; }
      let text = '';
      try { text = fs.readFileSync(path.join(dir, rel), 'utf-8'); } catch { continue; }
      const cut = text.slice(0, Math.min(left - 100, perFile));
      out += `\n===== ${rel} (${text.length} chars) =====\n${cut}${cut.length < text.length ? '\n[... truncated]' : ''}\n`;
      left -= cut.length + 60;
    }
    return out;
  }

  checklistOf(brief) {
    const lines = String(brief || '').split(/\r?\n/);
    const items = [];
    let inSection = false;
    for (const l of lines) {
      if (/^#{1,4}\s/.test(l)) inSection = /acceptance|checklist|เช็กลิสต์|เช็คลิสต์|ตรวจรับ|เกณฑ์/i.test(l);
      const box = l.match(/^\s*[-*]\s*\[[ xX]\]\s*(.+)$/);
      const bullet = inSection && l.match(/^\s*(?:[-*]|\d+[.)])\s+(.+)$/);
      const text = (box?.[1] || bullet?.[1] || '').replace(/\*\*/g, '').trim();
      if (text && text.length > 3 && !items.includes(text)) items.push(text);
    }
    return items.slice(0, 15);
  }

  // คำที่ตรวจได้แน่นอนจากข้อเช็กลิสต์: ชื่อไฟล์, @rule, คำภาษาอังกฤษ/ตัวเลข, รายการหลัง ":" หรือในวงเล็บ (คั่นด้วย ,)
  checkTokens(item) {
    const tokens = new Set();
    for (const m of item.match(/[\w.-]+\.(?:html?|css|js|json|md|py|ino|cpp|c|h|txt|svg|png|jpg)\b/gi) || []) tokens.add(m);
    for (const m of item.match(/@[a-z-]+/gi) || []) tokens.add(m);
    for (const m of item.match(/\b[A-Za-z][\w.+#-]*\d[\w.+#-]*\b|\b[A-Z][A-Za-z]+\.js\b|\b[A-Z]{2,}[\w-]*\b/g) || []) tokens.add(m);
    // ชื่อฟังก์ชัน/ตัวแปร/คลาสที่อยู่ใน `...` (ไม่เอาตัวอย่างค่า เช่น `09:05:07`)
    for (const m of item.match(/`([^`]+)`/g) || []) {
      const v = m.slice(1, -1).trim();
      if (/^[A-Za-z_$#.@][\w$.#@()-]*$/.test(v) && /[A-Za-z]/.test(v)) { tokens.add(v.replace(/\(\)$/, '')); continue; }
      const attr = v.match(/^(?:id|class)\s*=\s*["']([\w-]+)["']$/i);           // id="time" → time
      if (attr) { tokens.add(attr[1]); continue; }
      if (/^</.test(v)) { for (const a of v.matchAll(/(?:src|href)\s*=\s*["']([^"']+)["']/gi)) tokens.add(a[1]); continue; } // แท็ก HTML → ค่า src/href
      if (/^[a-z-]+\s*:\s*[^;]+$/i.test(v) && v.length <= 40) { tokens.add(v); continue; } // display: flex
      if (/^(?:new\s+)?[\w$.]+\(.*\)$/.test(v) && v.length <= 60) tokens.add(v);      // document.getElementById('time') / new Date()
    }
    // รายการหลัง ":" หรือในวงเล็บ — ใช้เฉพาะเมื่อเป็นรายการจริง (มีหลายข้อคั่นด้วยจุลภาค)
    const lists = [];
    const colon = item.split(/[:：]/);
    if (colon.length > 1) lists.push(colon.slice(1).join(':'));
    for (const m of item.match(/\(([^)]+)\)/g) || []) lists.push(m.slice(1, -1));
    for (const l of lists) {
      const parts = l.split(/[,、，]|\s+และ\s+|\s+and\s+/).map(x => x.trim().replace(/^(มี|ต้องมี|รวมถึง|เช่น)\s*/, '').replace(/`/g, '')).filter(Boolean);
      if (parts.length < 2) continue;
      for (const p of parts) if (p.length <= 24 && !/\s(อยู่|ใน|ที่|ของ)/.test(p)) tokens.add(p);
    }
    return [...tokens].filter(x => x.length >= 2);
  }

  // ตรวจทีละข้อตามเช็กลิสต์: ตรวจด้วยโค้ดก่อน (แน่นอน) → ให้โมเดลตัดสินเฉพาะข้อที่ไม่มีคำให้ตรวจ
  async checkItem(task, item, work, fileNames = [], fullWork = work, { defer = false } = {}) {
    const model = () => defer ? { item, pending: true } : this.checkItemModel(task, item, work);
    // เทียบแบบไม่สนช่องว่าง/ชนิดเครื่องหมายคำพูด/ตัวพิมพ์ — ตรวจกับไฟล์เต็ม (ไม่ตัด) ไม่งั้นของที่อยู่ท้ายไฟล์จะถูกนับว่า "ไม่พบ"
    const norm = x => String(x).toLowerCase().replace(/\s+/g, '').replace(/'/g, '"');
    const hay = norm(fullWork + '\n' + fileNames.join('\n'));
    const tokens = this.checkTokens(item);
    // ปก/หน้าปก: หน้าปกจริงไม่มีหัวข้อชื่อ "ปก" → นับว่าพบเมื่อหน้าแรกของ .docx มีเนื้อหาก่อน คำนำ/สารบัญ (เคยทักผิดจนงานค้าง 2026-11-25)
    const cover = Boolean(this.coverOk?.get(task.id));
    const one = x => (cover && COVER_WORDS.test(String(x).trim())) || hay.includes(norm(x).replace(/^[#.]/, '')); // #id / .class → ค้นโดยตัดเครื่องหมายออก
    // "ปก / หน้าปก" หรือ "`ปก`/`หน้าปก`" = ทางเลือก เจอตัวใดตัวหนึ่งก็พอ
    // ชื่อไฟล์ (เช่น storybook_1.docx) ต้องมีไฟล์อยู่จริง — แค่ถูกพิมพ์ไว้ในเนื้อหาไม่นับ (เคยให้ 100 คะแนนทั้งที่ไม่มีไฟล์นั้น)
    const names = fileNames.map(f => String(f).toLowerCase().replace(/\\/g, '/'));
    const isFile = x => /^[^\s/()]+\.(?:html?|css|m?js|tsx?|jsx|json|md|txt|py|ino|cpp|c|h|svg|png|jpe?g|gif|webp|docx?|xlsx?|pptx?|pdf|csv|zip)$/i.test(String(x).replace(/^.*[\\/]/, ''));
    const fileExists = x => { const b = String(x).toLowerCase().replace(/\\/g, '/'); const base = b.replace(/^.*\//, ''); return names.some(n => n === b || n.endsWith('/' + b) || n.replace(/^.*\//, '') === base); };
    const found = x => { const alts = altsOf(x); if (alts) return alts.some(a => (isFile(a) ? fileExists(a) : one(a))); return isFile(x) ? fileExists(x) : one(x); };
    // ข้อห้าม ("ไม่มี/ห้ามใช้/ต้องไม่ … `require`") → คำในข้อนี้คือสิ่งที่ต้อง "ไม่มี" — ห้ามตรวจแบบต้องเจอ
    // (เคยทักผิดว่า "ไม่พบ: require" แล้วตัวสร้างงานใส่คอมเมนต์คำนั้นเพื่อให้ผ่าน)
    if (tokens.length && /ไม่มี|ไม่ใช้|ไม่เรียก|ไม่ต้องใช้|ห้าม|ต้องไม่|ไม่ควร|ปราศจาก|\bmust not\b|\bshould not\b|\bdoes not\b|\bdo not\b|\bnever\b|\bwithout\b|\bno\s+(?:external|use|import|require|fetch|librar)/i.test(item)) {
      const present = tokens.filter(x => !/\.\w{1,5}$/.test(x) && found(x));
      if (!present.length) return { item, met: true, evidence: this.getSettings().replyLang === 'en' ? 'none of the forbidden items found' : 'ไม่พบสิ่งที่ห้ามใช้', problem: '', fix: '', by: 'code-check', verified: true };
      return model(); // เจอคำนั้น แต่อาจอยู่ในคอมเมนต์ → ให้โมเดลดูเนื้อหา (ไม่ส่งแก้อัตโนมัติ)
    }
    // ข้อที่มีทางเลือก ("... หรือ ...") → ไฟล์ต้องมีครบ แต่ชื่ออื่นเจออย่างใดอย่างหนึ่งก็ผ่าน
    if (tokens.length >= 2 && /หรือ|\bor\b/i.test(item)) {
      const files = tokens.filter(x => /\.\w{1,5}$/.test(x) && !/[()]/.test(x));
      // ทางเลือกใน backtick ที่ checkTokens ไม่เก็บ (มีช่องว่าง เช่น `Noto Sans Thai` หรือเป็นตัวเลขล้วน เช่น `543`) ก็นับเป็นทางเลือกด้วย
      // (เคยทำให้ศูนย์คุมงานส่งแก้ทั้งที่งานใช้ทางเลือกอีกทางอยู่แล้ว)
      const alts = [...item.matchAll(/`([^`]{2,40})`/g)].map(x => x[1].trim()).filter(x => !files.includes(x) && !/^</.test(x));
      const others = [...new Set([...tokens.filter(x => !files.includes(x)), ...alts])];
      if (others.length && files.every(found) && others.some(found)) return { item, met: true, evidence: others.filter(found).join(', '), problem: '', fix: '', by: 'code-check', verified: true };
    }
    if (tokens.length >= 2) {
      const missing = tokens.filter(x => !found(x));
      if (!missing.length) return { item, met: true, evidence: tokens.join(', '), problem: '', fix: '', by: 'code-check', verified: true };
      const fix = `${this.getSettings().replyLang === 'en' ? 'Add' : 'เพิ่ม'}: ${missing.join(', ')}`;
      return { item, met: false, evidence: '', problem: (this.getSettings().replyLang === 'en' ? 'not found: ' : 'ไม่พบ: ') + missing.join(', '), fix, by: 'code-check', verified: true };
    }
    return model();
  }

  // ตรวจหลายข้อในการเรียกครั้งเดียว (เดิมถามทีละข้อเรียงกัน: deepseek-r1 ในเครื่อง 10 ข้อ ≈ 13 นาที ต่อรอบ — 2026-11-25)
  async checkItemsModel(task, items, work, role) {
    if (!items.length) return [];
    const lessons = items.map(i => this.lessonsFor(i)).filter(Boolean).join('\n').slice(0, 3000);
    const list = items.map((it, i) => `${i + 1}. ${it}`).join('\n');
    const prompt = `Requirements:\n${list}\n\nWork files:\n${work}\n\n${lessons ? lessons + '\n\n' : ''}For EACH requirement, decide if it is fully met by the files above. Look for concrete evidence (exact headings, tags, rules, code, document text). If any part is missing, it is NOT met. Judge the substance, not exact wording: if the intent is clearly satisfied, it IS met.
Respond with JSON only: {"results":[{"n":1,"met":true|false,"evidence":"file + what (max 15 words)","problem":"what is missing (max 25 words, empty if met)","fix":"exact change (max 25 words, empty if met)"}, ...]} — one entry per requirement number, plain strings only, no line breaks or double quotes inside strings. Write text in ${this.langName()}.`;
    const res = await this.call(role, 'You are a fair QA checker who knows this user\'s standards. Check every numbered requirement independently.', prompt, undefined, { json: true });
    this.addUsage(task, res);
    // อ่านแบบผ่อนปรน: JSON ทั้งก้อนพัง (ข้อความไทยมีเครื่องหมายคำพูด/ถูกตัด) → แกะทีละรายการ
    let arr = [];
    try { const j = jsonFrom(res.text); arr = Array.isArray(j) ? j : j.results || []; } catch (e) { log('batch check json', e.message, String(res.text).slice(0, 300)); }
    if (!arr.length) {
      for (const mm of String(res.text).matchAll(/\{[^{}]*?"n"\s*:\s*(\d+)[^{}]*\}/g)) {
        try { arr.push(JSON.parse(mm[0])); continue; } catch { /* ignore */ }
        const chunk = mm[0];
        const field = k => (chunk.match(new RegExp(`"${k}"\\s*:\\s*"([^"]*)`)) || [])[1] || '';
        arr.push({ n: +mm[1], met: /"met"\s*:\s*true/.test(chunk), evidence: field('evidence'), problem: field('problem'), fix: field('fix') });
      }
    }
    const str = v => (v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v)).slice(0, 400);
    return items.map((item, i) => {
      const x = arr.find(r => Number(r.n) === i + 1) || arr[i];
      if (!x) return null;
      return { item, met: x.met === true || x.met === 'true', evidence: str(x.evidence), problem: str(x.problem), fix: str(x.fix), by: res.label };
    });
  }

  async checkItemModel(task, item, work, role = 'supervisor') {
    const lessons = this.lessonsFor(item);
    const prompt = `Requirement: "${item}"\n\nWork files:\n${work}\n\n${lessons}Is this requirement fully met by the files above? Look for concrete evidence (exact headings, tags, rules, code). If any part is missing, it is NOT met. Judge the substance, not exact wording: if the intent is clearly satisfied, it IS met.
Respond with JSON only: {"met":true|false,"evidence":"where it is met (file + what), or empty","problem":"what is missing if not met","fix":"exact change to make if not met"}. Write text in ${this.langName()}.`;
    const res = await this.call(role, 'You are a fair QA checker who knows this user\'s standards. Answer only about the single requirement given.', prompt, undefined, { json: true });
    this.addUsage(task, res);
    const j = jsonFrom(res.text);
    return { item, met: j.met === true || j.met === 'true', evidence: String(j.evidence || ''), problem: String(j.problem || ''), fix: String(j.fix || ''), by: res.label };
  }

  async reviewWork(task, { agentText = '' } = {}) {
    // ตรวจตอนรันจริง (หน้าเว็บ: error, ไฟล์หาย, หน้าว่าง, ล้นจอมือถือ + ภาพหน้าจอ) — ใช้ได้เฉพาะในโปรแกรม Electron
    if (this.getSettings().proofGate !== false && task.workspace) {
      try {
        const rt = await runtimeCheck(task.workspace, path.join(task.workspace, '.velo', 'shots', `round-${(task.reviews?.length || 0) + 1}`));
        if (rt) this.runtime.set(task.id, rt);
      } catch (e) { log('runtime check', e.message); }
    }
    const checklist = this.checklistOf(task.files?.['brief.md']);
    if (checklist.length >= 2) return this.reviewByChecklist(task, checklist, { agentText });
    return this.reviewHolistic(task, { agentText });
  }

  async reviewByChecklist(task, checklist, { agentText = '' } = {}) {
    const round = (task.reviews?.length || 0) + 1;
    // เอกสาร Word: อ่านข้อความในไฟล์ .docx จริง (เดิมตรวจแค่โค้ดที่สร้างเอกสาร จึงหาหัวข้อไม่เจอ)
    const docs = this.deliverables(task);
    let docText = '', cover = false;
    for (const d of docs.filter(d => d.kind === 'DOCX').slice(0, 3)) {
      const txt = docxText(path.join(task.workspace, d.rel));
      if (!txt) continue;
      docText += `\n===== ${d.rel} (document text) =====\n${txt.slice(0, 400_000)}\n`;
      const head = txt.split(/คำนำ|สารบัญ|บทที่\s*1|preface|table of contents|\bcontents\b/i)[0] || '';
      if (head.replace(/\s+/g, '').length >= 15) cover = true;
    }
    (this.coverOk ||= new Map()).set(task.id, cover);
    const work = ((this.readWorkspaceText(task, 9000) || '') + docText.slice(0, 5000)) || '(no files yet)'; // ฉบับย่อสำหรับโมเดลเล็ก
    const fullWork = (this.readWorkspaceText(task, 3_000_000, 1_000_000) || '') + docText; // ฉบับเต็มสำหรับตรวจด้วยโค้ด
    const results = [];
    const fileNames = Object.keys(task.observe?.files || {});
    // 1) ตรวจด้วยโค้ดก่อน (เร็ว แน่นอน) — ข้อที่โค้ดตัดสินไม่ได้เก็บไว้ถามโมเดลรวดเดียว
    for (const item of checklist) results.push(await this.checkItem(task, item, work, fileNames, fullWork, { defer: true }));
    const pend = results.map((r, i) => r.pending ? i : -1).filter(i => i >= 0);
    if (pend.length) {
      const items = pend.map(i => results[i].item);
      // 2) Gemini (API, เร็ว, เห็นไฟล์ได้มาก) ตรวจทุกข้อในครั้งเดียว → ไม่มี Gemini ค่อยใช้โมเดลในเครื่อง (ครั้งเดียวเช่นกัน)
      const useCloud = this.chain('judge').length > 0;
      let got = [];
      const t0 = Date.now();
      try { got = await this.checkItemsModel(task, items, useCloud ? fullWork.slice(0, 60000) : work, useCloud ? 'judge' : 'supervisor'); } catch (e) { log('batch check', e.message); }
      log('batch check', `${items.length} items`, `${got.filter(Boolean).length} answered`, `${Math.round((Date.now() - t0) / 1000)}s`, useCloud ? 'cloud' : 'local');
      for (let k = 0; k < pend.length; k++) {
        let r = got[k];
        // ตอบไม่ครบ/อ่าน JSON ไม่ได้ → ข้อนั้นถามทีละข้อแบบเดิม
        // ตอบไม่ครบ → ข้อนั้นถามทีละข้อ ด้วย Gemini ถ้ามี (ไม่ใช้โมเดลในเครื่องที่ช้ามาก ~1–3 นาที/ข้อ)
        if (!r) { try { r = await this.checkItemModel(task, items[k], useCloud ? fullWork.slice(0, 60000) : work, useCloud ? 'judge' : 'supervisor'); } catch (e) { r = { item: items[k], met: false, evidence: '', problem: e.message, fix: '', by: 'error' }; } }
        results[pend[k]] = r;
      }
      // 3) โมเดลในเครื่องบอกว่า "ยังไม่ผ่าน" → Gemini ตัดสินซ้ำด้วยไฟล์เต็ม รวดเดียวเช่นกัน
      const esc = pend.filter(i => !results[i].met && /ในเครื่อง|local/i.test(results[i].by || ''));
      if (esc.length && this.getSettings().escalate !== false && this.chain('judge').length) {
        try {
          const again = await this.checkItemsModel(task, esc.map(i => results[i].item), fullWork.slice(0, 60000), 'judge');
          esc.forEach((i, k) => { if (again[k]) results[i] = again[k]; });
        } catch (e) { log('escalate', e.message); }
      }
    }
    const met = results.filter(r => r.met);
    const docIssues = this.documentIssues(task, docs);
    const issues = [...docIssues, ...results.filter(r => !r.met).slice(0, 8).map(r => ({
      severity: r.verified ? 'high' : 'medium', file: '-', problem: `${r.item}${r.problem ? ' — ' + r.problem : ''}`, fix: r.fix || r.item,
      verified: Boolean(r.verified), // true = ยืนยันด้วยโค้ด (ส่งแก้อัตโนมัติได้) / false = โมเดลตัดสิน (รอผู้ใช้ยืนยัน)
      item: r.item, by: r.by,
    }))];
    const modelBy = results.find(r => r.by && r.by !== 'code-check')?.by;
    const review = {
      round, ts: Date.now(), by: modelBy ? `code-check + ${modelBy}` : 'code-check',
      score: Math.min(Math.round((met.length / checklist.length) * 100), docIssues.length ? 80 : 100),
      pass: issues.length === 0,
      done: met.map(r => `${r.item}${r.evidence ? ' (' + r.evidence + ')' : ''}`),
      issues,
      instruction: agentText ? '' : '',
      checklist: results.map(r => ({ item: r.item, met: r.met })),
      dispatched: null,
    };
    return this.saveReview(task, review);
  }

  // งานเอกสารต้องส่งทั้ง .docx และ .pdf (ผู้ใช้ต้องการทั้งสองแบบเสมอ) — ตรวจด้วยโค้ด จึงส่งแก้อัตโนมัติได้
  // งานที่ต้องมีภาพประกอบ (นิทานภาพ โปสเตอร์ แผ่นพับ การ์ตูน …)
  visualTask(task) { return /ภาพประกอบ|นิทานภาพ|หนังสือภาพ|picture\s?book|illustrat|ภาพสี|รูปภาพ|ภาพวาด|โปสเตอร์|poster|อินโฟกราฟิก|infographic|แผ่นพับ|brochure|การ์ตูน|comic/i.test(`${task.goal || ''}\n${task.plan?.deliverable || ''}`); }

  documentIssues(task, docs = this.deliverables(task)) {
    if (!Object.keys(task.observe?.files || {}).length) return [];
    const en = this.getSettings().replyLang === 'en';
    const out = [];
    // ภาพประกอบต้องมีไฟล์จริงครบตาม images.json (ตรวจด้วยโค้ด)
    if (this.visualTask(task) && task.workspace) {
      const list = readManifest(task.workspace);
      const pics = Object.keys(task.observe?.files || {}).filter(f => /\.(png|jpe?g|webp)$/i.test(f) && !/^attachments\//i.test(f) && !/^delivery\//i.test(f));
      const miss = list ? missingImages(task.workspace, list) : [];
      const imgIssue = (problem, fix) => ({ severity: 'high', file: 'images.json', problem, fix, verified: true, item: problem, by: 'code-check', images: true });
      if (!list && !pics.length) out.push(imgIssue(en ? 'The deliverable needs illustrations but has none' : 'งานนี้ต้องมีภาพประกอบ แต่ยังไม่มีภาพเลย', en ? 'List every illustration in images.json and place each image file in the document' : 'เขียนรายการภาพทั้งหมดใน images.json แล้ววางไฟล์ภาพแต่ละภาพในเอกสาร'));
      else if (miss.length) out.push(imgIssue(en ? `Illustrations missing: ${miss.length} of ${list.length}` : `ภาพประกอบยังไม่ครบ: ขาด ${miss.length} จาก ${list.length} ภาพ`, en ? 'Generate the missing images' : 'สร้างภาพที่ยังขาด'));
    }
    const chosen = this.outputsOf(task);
    if (chosen) {
      // ผู้ใช้เลือกไฟล์ผลลัพธ์ → ต้องมีครบทุกชนิดที่เลือก (ตรวจด้วยโค้ด จึงส่งแก้อัตโนมัติได้)
      const issue = (problem, fix, file = '-') => ({ severity: 'high', file, problem, fix, verified: true, item: problem, by: 'code-check' });
      for (const k of chosen) {
        const spec = OUTPUT_KINDS[k];
        if (!spec.exts.length) continue;
        if (!docs.some(d => d.kind === spec.kind)) out.push(issue(en ? `Missing the requested output: ${spec.en}` : `ยังไม่มีไฟล์ผลลัพธ์ที่เลือกไว้: ${spec.th}`, en ? `Create ${spec.en} in the output folder` : `สร้างไฟล์ ${spec.th} ไว้ในโฟลเดอร์ output`));
      }
      for (const d of docs.filter(d => d.kind === 'PDF').slice(0, 2)) {
        if (pdfPages(path.join(task.workspace, d.rel)) === 0) out.push(issue(en ? `${d.rel} is empty or broken` : `${d.rel} ว่างหรือเปิดไม่ได้`, en ? 'Re-export the PDF' : 'ส่งออก PDF ใหม่', d.rel));
      }
      return out;
    }
    if (!this.wantsDocument(task)) return out; // คงข้อทักเรื่องภาพประกอบไว้ (เดิมคืน [] ทิ้งไป)
    const docx = docs.filter(d => d.kind === 'DOCX'), pdf = docs.filter(d => d.kind === 'PDF');
    const issue = (problem, fix) => ({ severity: 'high', file: '-', problem, fix, verified: true, item: problem, by: 'code-check' });
    if (!docx.length) out.push(issue(en ? 'No Word file (.docx) of the document yet' : 'ยังไม่มีไฟล์ Word (.docx) ของเอกสาร', en ? 'Create the document as a .docx file (Thai text in a Thai font)' : 'สร้างเอกสารเป็นไฟล์ .docx (ข้อความไทยใช้ฟอนต์ไทย)'));
    if (!pdf.length) out.push(issue(en ? 'No PDF (.pdf) of the document yet' : 'ยังไม่มีไฟล์ PDF (.pdf) ของเอกสาร', en ? 'Export the same document as a .pdf with embedded Thai fonts' : 'ส่งออกเอกสารเดียวกันเป็น .pdf (ฝังฟอนต์ไทย)'));
    for (const d of pdf.slice(0, 2)) {
      if (pdfPages(path.join(task.workspace, d.rel)) === 0) out.push({ ...issue(en ? `${d.rel} is empty or broken` : `${d.rel} ว่างหรือเปิดไม่ได้`, en ? 'Re-export the PDF' : 'ส่งออก PDF ใหม่'), file: d.rel });
    }
    return out;
  }

  // ด่านพิสูจน์งาน: ตรวจไฟล์จริง (ไวยากรณ์/JSON/ลิงก์ไฟล์/ไฟล์ว่าง) แล้วรวมเข้าผลตรวจ — ข้อที่ผิดแน่นอนนับเป็น verified (ส่งแก้อัตโนมัติได้)
  applyProof(task, review) {
    if (this.getSettings().proofGate === false || !task.workspace) return;
    let proof;
    try { proof = proofCheck(task.workspace); } catch (e) { log('proof gate', e.message); return; }
    if (!proof.checked) return;
    review.proof = { checked: proof.checked, score: proof.score, failures: proof.failures.slice(0, 10), warnings: proof.warnings.slice(0, 10) };
    const extra = proofIssues(proof, this.getSettings().replyLang === 'en' ? 'en' : 'th');
    if (extra.length) { review.issues = [...extra, ...review.issues].slice(0, 10); review.pass = false; }
    review.score = Math.round(review.score * 0.75 + proof.score * 0.25);
    if (extra.length) review.score = Math.min(review.score, 85); // มีไฟล์พังจริง → ไม่ให้คะแนนดูเหมือนเกือบผ่าน
    review.by = `${review.by} + proof-gate`;
    // ผลรันจริง (ถ้ามี) → ปัญหาที่ยืนยันแล้ว + เก็บภาพหน้าจอไว้ให้ผู้ตรวจคุณภาพ/รายงานส่งมอบ
    const rt = this.runtime.get(task.id);
    this.runtime.delete(task.id);
    if (rt) {
      const rIssues = runtimeIssues(rt, this.getSettings().replyLang === 'en' ? 'en' : 'th');
      review.runtime = { entry: rt.entry, errors: rt.pageErrors.length, failed: rt.failed.length, consoleErrors: rt.consoleErrors.length,
        views: rt.views.map(v => ({ width: v.width, overflowX: v.overflowX, shot: v.shot || null, title: v.title })), error: rt.error || null };
      if (rIssues.length) {
        review.issues = [...rIssues, ...review.issues].slice(0, 12);
        review.pass = false;
        review.score = Math.min(review.score, rIssues.some(i => i.severity === 'high') ? 80 : 92);
      }
      review.by = `${review.by} + runtime`;
    }
  }

  saveReview(task, review) {
    this.applyProof(task, review);
    task.reviews = [...(task.reviews || []), review];
    task.lastReviewAt = Date.now();
    try {
      const md = [`# Review ${review.round} — ${review.pass ? 'PASS' : 'NEEDS FIX'} (${review.score}/100)`, `_by ${review.by}_`, '',
        ...(review.checklist ? ['## Checklist', ...review.checklist.map(c => `- [${c.met ? 'x' : ' '}] ${c.item}`), ''] : []),
        ...(review.proof ? ['## Proof gate', `${review.proof.checked} files checked, score ${review.proof.score}`, ...review.proof.failures.map(f => `- ❌ ${f.file} [${f.kind}] ${f.detail}`), ...review.proof.warnings.map(f => `- ⚠ ${f.file} [${f.kind}] ${f.detail}`), ''] : []),
        '## Done', ...review.done.map(d => `- ${d}`), '', '## Issues',
        ...review.issues.map(i => `- **[${i.severity}] ${i.file}** — ${i.problem}\n  - Fix: ${i.fix}`), '', '## Instruction to builder', review.instruction].join('\n');
      if (task.workspace) fs.writeFileSync(path.join(task.workspace, `review-${review.round}.md`), md, 'utf-8');
    } catch { /* ignore */ }
    this.addLog(task, `review:${review.round}|${review.score}|${review.pass ? 'pass' : review.issues.length}`);
    this.save(task);
    return review;
  }

  async reviewHolistic(task, { agentText = '' } = {}) {
    const round = (task.reviews?.length || 0) + 1;
    const work = this.readWorkspaceText(task);
    const agent = agentText || task.observe?.agent?.lastText || '';
    const prev = (task.reviews || []).slice(-1)[0];
    const prompt = `${this.ctxHeader(task)}\nReview round: ${round}\n\nBrief (the requirements):\n${(task.files?.['brief.md'] || '').slice(0, 5000)}\n\n${prev ? `Issues found last round:\n${prev.issues.map(i => '- ' + i.problem).join('\n')}\n\n` : ''}${agent ? `Latest message from the builder agent:\n${agent.slice(-2500)}\n\n` : ''}Current work (files in the workspace):\n${work || '(no files yet)'}

Check the work against the brief, especially its acceptance checklist. Be concrete. Do not invent problems; if it meets the brief, pass it.
Respond with JSON only: {"score":0-100,"pass":true|false,"done":["requirements already met"],"issues":[{"severity":"high|medium|low","file":"file name or -","problem":"what is wrong or missing","fix":"exact change to make"}],"instruction":"one message to send to the builder agent listing what to fix, in order of priority"}
At most 6 issues. Write all text in ${this.langName()}.`;
    const res = await this.call('supervisor', 'You are VeloAgent\'s quality supervisor. You review the builder\'s work and tell it precisely what to fix. You never edit files yourself.', prompt, undefined, { json: true });
    this.addUsage(task, res);
    const j = jsonFrom(res.text);
    const issues = (Array.isArray(j.issues) ? j.issues : []).slice(0, 6).map(i => ({
      severity: ['high', 'medium', 'low'].includes(i.severity) ? i.severity : 'medium',
      file: String(i.file || '-'), problem: String(i.problem || ''), fix: String(i.fix || ''),
    })).filter(i => i.problem);
    const review = {
      round, ts: Date.now(), by: res.label,
      score: Math.max(0, Math.min(100, Number(j.score) || 0)),
      pass: Boolean(j.pass) && !issues.some(i => i.severity === 'high'),
      done: (j.done || []).slice(0, 8).map(String),
      issues,
      instruction: String(j.instruction || ''),
      dispatched: null,
    };
    return this.saveReview(task, review);
  }

  // ข้อความสั่งแก้ที่จะส่งให้ตัวสร้างงาน
  revisionMessage(task, review, verifiedOnly = false) {
    if (verifiedOnly) review = { ...review, issues: review.issues.filter(i => i.verified !== false) };
    const en = this.getSettings().replyLang === 'en';
    const head = en
      ? `VeloAgent supervisor — review round ${review.round} (${review.score}/100). Please fix the following, then briefly confirm what you changed:`
      : `ผู้คุม VeloAgent — ผลตรวจรอบที่ ${review.round} (${review.score}/100) ช่วยแก้ตามรายการนี้ แล้วสรุปสั้นๆ ว่าแก้อะไรไปบ้าง:`;
    const list = review.issues.map((i, n) => `${n + 1}. [${i.severity}] ${i.file !== '-' ? i.file + ': ' : ''}${i.problem} → ${i.fix}`).join('\n');
    return `${head}\n${list}${review.instruction ? `\n\n${review.instruction}` : ''}`;
  }

  // ---------- เฟส 3: ติดตามงานที่กำลังสร้าง ----------
  async summarizeProgress(task) {
    const o = task.observe || {};
    const files = Object.entries(o.files || {}).sort((a, b) => b[1].mtime - a[1].mtime).slice(0, 60)
      .map(([k, v]) => `${k} (${v.size} bytes)`).join('\n');
    const events = (o.events || []).slice(-15).map(e => `${new Date(e.ts).toISOString().slice(11, 16)} +${e.added.join(',')} ~${e.modified.join(',')} -${e.removed.join(',')}`).join('\n');
    const agentNote = o.agent?.lastText ? `Latest message from the builder agent (${o.agent.source}, ${o.agent.turns} turns):\n${o.agent.lastText}` : '';
    const prompt = `${this.ctxHeader(task)}\nBuilder app: ${task.plan.builder}\n\nBrief (excerpt):\n${(task.files?.['brief.md'] || '').slice(0, 4000)}\n\nFiles in the workspace now:\n${files || '(none yet)'}\n\nRecent file activity:\n${events || '(none)'}\n\n${agentNote}\n\nEstimate how far the deliverable is from done, compared with the brief's acceptance checklist. Respond with JSON only: {"percent":0-100,"done":["..."],"next":["..."],"note":"one or two sentences"}. Write the text in ${this.langName()}.`;
    const res = await this.call('supervisor', 'You are a project progress tracker. You only observe; never suggest that you will act yourself.', prompt, undefined, { json: true });
    this.addUsage(task, res);
    const j = jsonFrom(res.text);
    // อิงข้อเท็จจริง: ยังไม่มีไฟล์งาน = 0% / มีผลตรวจแล้ว = คะแนนผลตรวจล่าสุด / อื่นๆ = ค่าประมาณของโมเดล
    const workFiles = Object.keys(o.files || {}).length;
    const lastReview = (task.reviews || []).at(-1);
    let pct = Math.max(0, Math.min(100, Number(j.percent) || 0));
    if (!workFiles) pct = 0;
    else if (lastReview && lastReview.ts >= (o.lastChange || 0)) pct = lastReview.score;
    const note = { ts: Date.now(), percent: pct, done: (j.done || []).slice(0, 8), next: (j.next || []).slice(0, 8), note: String(j.note || ''), by: res.label };
    task.progressNotes = [...(task.progressNotes || []), note].slice(-20);
    task.buildPercent = pct;
    this.addLog(task, `summary:${pct}`);
    this.save(task);
    return note;
  }

  // ---------- ผู้คุมเรียนรู้จากการตัดสินใจของผู้ใช้ ----------
  // verdict 'ok' = ผู้ใช้ว่างานดีแล้วทั้งที่ผู้คุม (🤖) ทักไว้ → ผู้คุมเข้มเกินไป
  // verdict 'fix' = ผู้ใช้เห็นด้วยและส่งให้แก้ → ผู้คุมทักถูก
  recordVerdict(task, review, verdict) {
    if (!review || review.userVerdict) return 0;
    const items = (review.issues || []).filter(i => !i.verified && i.item);
    if (!items.length) return 0;
    review.userVerdict = verdict;
    const repo = this.getRepo();
    const list = repo.index.supervisorLessons ||= [];
    for (const i of items) {
      list.push({ item: String(i.item).slice(0, 300), said: String(i.problem || '').replace(i.item, '').replace(/^\s*—\s*/, '').slice(0, 300), verdict, task: task.title, ts: Date.now() });
    }
    if (list.length > 300) list.splice(0, list.length - 300);
    repo.touch('index.json');
    this.addLog(task, `verdict:${verdict}|${items.length}`);
    return items.length;
  }

  // ดึงบทเรียนที่ใกล้เคียงกับข้อที่กำลังตรวจ (คำ/สัญลักษณ์ที่ซ้ำกัน) มาใส่ในคำสั่งให้ผู้คุม
  lessonsFor(item) {
    const list = this.getRepo().index.supervisorLessons || [];
    if (!list.length) return '';
    const keys = s => new Set([...this.checkTokens(s), ...String(s).toLowerCase().match(/[a-z@:#.\-]{3,}|[฀-๿]{4,}/g) || []].map(x => x.toLowerCase()));
    const mine = keys(item);
    const scored = list.map(l => ({ l, n: [...keys(l.item)].filter(k => mine.has(k)).length })).filter(x => x.n > 0)
      .sort((a, b) => b.n - a.n || b.l.ts - a.l.ts).slice(0, 5).map(x => x.l);
    const ok = list.filter(l => l.verdict === 'ok').length;
    const lines = scored.map(l => `- Requirement: "${l.item}"${l.said ? ` | checker said: "${l.said}"` : ''} → the user ${l.verdict === 'ok' ? 'said the work was FINE (checker was too strict)' : 'AGREED it needed fixing'}`);
    return `How this user judged similar checks before (${ok} of ${list.length} flagged items were false alarms overall):\n${lines.join('\n') || '- (no similar cases)'}\nFollow the user's standard.\n\n`;
  }

  finish(task) {
    // ปิดงานทั้งที่ผู้คุมยังทักข้อ 🤖 อยู่ → บันทึกว่าผู้ใช้เห็นว่าดีพอแล้ว
    const last = (task.reviews || []).at(-1);
    if (last && !last.pass && !last.dispatched) this.recordVerdict(task, last, 'ok');
    const build = task.plan.steps.find(s => s.kind === 'build');
    if (build) { build.status = 'done'; build.doneAt = Date.now(); }
    task.status = 'done';
    task.finishedAt = Date.now();
    this.addLog(task, 'finished:');
    this.save(task);
  }

  // เรียนรู้จากงานทั้งชิ้น (brief + ความคืบหน้า) → ความจำรออนุมัติ
  async learnFromTask(task) {
    const notes = (task.progressNotes || []).map(n => `${n.percent}% — ${n.note}\nDone: ${n.done.join('; ')}\nNext: ${n.next.join('; ')}`).join('\n\n');
    const pseudo = {
      id: task.id,
      projectId: task.projectId,
      messages: [
        { role: 'user', text: task.goal },
        { role: 'assistant', label: 'Research', text: task.research.findings.map(f => f.text).join('\n\n').slice(0, 8000) },
        { role: 'assistant', label: 'Brief', text: task.files?.['brief.md'] || '' },
        { role: 'assistant', label: 'Progress', text: notes || task.log.map(l => l.text).join('\n') },
        { role: 'assistant', label: 'Builder', text: task.observe?.agent?.lastText || '' },
      ].filter(m => m.text),
    };
    const project = this.getRepo().index.projects.find(p => p.id === task.projectId);
    return this.engine.learn(pseudo, project);
  }

  stop(taskId) { this.running.get(taskId)?.abort(); }

  openFolder(task) {
    if (!task.workspace || !fs.existsSync(task.workspace)) return false;
    spawn('explorer.exe', [task.workspace], { detached: true, stdio: 'ignore' }).unref();
    return true;
  }
}
