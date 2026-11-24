// VeloAgent — ใช้เครื่องมือของ Claude Code ร่วมกัน แบบจ่ายเฉพาะตอนงานต้องใช้
// ปกติ claude.exe ของ VeloAgent รันโหมดประหยัด (ไม่มี MCP/plugin) → งานทั่วไป token เท่าเดิม
// ข้อความไหนเข้าเงื่อนไข: เปิด MCP เฉพาะตัวนั้น (Scrapling / REA) และ/หรือแนบคู่มือ skill หนึ่งตัวท้าย system prompt
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { WORK_DIR, log } from './config.js';

const HOME = os.homedir();
const PLUGIN_CACHE = path.join(HOME, '.claude', 'plugins', 'cache');
const SKILL_CAP = 20_000; // ตัวอักษรสูงสุดต่อ skill (~5–6k token)

// MCP: ตรวจเฉพาะข้อความล่าสุดของผู้ใช้ (ไม่ใช่ประวัติทั้งแชท) จะได้ไม่เปิดค้างทุกข้อความ
const MCP_RULES = [
  {
    name: 'scrapling',
    re: /(https?:\/\/\S+|ดึงข้อมูล(จาก)?(หน้า)?เว็บ|ขูดข้อมูล|สแครป|\bscrap(e|ing)\b|\bcrawl|อ่านหน้าเว็บ|เปิดเว็บ\S* แล้ว)/i,
    // ดึงหน้าเว็บอย่างเดียว ไม่มีอะไรเขียนลงเครื่อง
    allow: ['mcp__scrapling'],
  },
  {
    name: 'rea',
    re: /(reverse[ -]?engineer|decompil|ดีคอมไพล์|แกะโปรแกรม|แกะไฟล์|วิศวกรรมย้อนกลับ|\.(exe|dll|apk|ipa|so|dylib|wasm)\b)/i,
    // เฉพาะเครื่องมืออ่าน/วิเคราะห์ — ไม่เปิดตัวดีบัก/ติดตั้งแอป/รันโปรแกรม
    allow: ['open_binary', 'close_binary', 'binary_overview', 'inspect_artifact', 'list_procedures', 'search_procedures', 'procedure_info',
      'procedure_pseudo_code', 'procedure_assembly', 'procedure_callers', 'procedure_callees', 'batch_decompile', 'list_strings', 'search_strings',
      'list_names', 'list_segments', 'xrefs', 'inspect_pe_imports', 'inspect_pe_resources', 'inspect_binary_hardening', 'inspect_macho',
      'inspect_android_package', 'decode_android_resources', 'analyze_javascript_application', 'recover_javascript_sources', 'inspect_wasm_artifact',
      'guided_workflows', 'search_guidance', 'read_guidance_section'].map(t => `mcp__rea__${t}`),
  },
];

// skill: แนบได้ทีละหนึ่งตัว (ตัวแรกที่เข้าเงื่อนไข) เพื่อคุม token
const SKILL_RULES = [
  { name: 'diagram-design', plugin: 'diagram-design/diagram-design', file: 'skills/diagram-design/SKILL.md', re: /(แผนภาพ|ไดอะแกรม|diagram|flowchart|ผังงาน|แผนผังระบบ|sequence diagram)/i },
  { name: 'impeccable', plugin: 'impeccable/impeccable', file: 'skills/impeccable/SKILL.md', re: /(ออกแบบ\S*\s*(หน้า|เว็บ|ui|แอป|เลย์เอาต์)|landing ?page|redesign|ปรับ(หน้าตา|ดีไซน์)|ui\/ux|หน้าเว็บ\S*สวย|frontend design)/i },
  { name: 'humanizer', plugin: 'humanizer/humanizer', file: 'SKILL.md', re: /(ขัดเกลา|เกลา(ภาษา|ข้อความ)|ให้อ่านเป็นธรรมชาติ|ไม่ให้(ดู)?เหมือน ?ai|humaniz|เขียนใหม่ให้เป็นธรรมชาติ)/i },
];

function latestVersionDir(pluginDir) {
  try {
    const vers = fs.readdirSync(pluginDir).filter(v => /^\d/.test(v)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    return vers[0] ? path.join(pluginDir, vers[0]) : null;
  } catch { return null; }
}

const skillCache = new Map();
function skillText(rule) {
  if (skillCache.has(rule.name)) return skillCache.get(rule.name);
  let text = '';
  const dir = latestVersionDir(path.join(PLUGIN_CACHE, ...rule.plugin.split('/')));
  if (dir) {
    try {
      text = fs.readFileSync(path.join(dir, rule.file), 'utf-8').replace(/^---[\s\S]*?\n---\s*/, '').trim();
      if (text.length > SKILL_CAP) text = text.slice(0, SKILL_CAP) + '\n\n[…ตัดส่วนท้ายของคู่มือเพื่อประหยัด token]';
    } catch { text = ''; }
  }
  skillCache.set(rule.name, text);
  return text;
}

function userMcpServers() {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(HOME, '.claude.json'), 'utf-8'));
    return j.mcpServers || {};
  } catch { return {}; }
}

// เลือกเครื่องมือจากข้อความผู้ใช้ → { mcpArgs: [...], allow: [...], skillName, skillText, used: [...] }
export function pickClaudeTools(userText, { enabled = true } = {}) {
  const out = { mcpArgs: [], allow: [], skillName: '', skillText: '', used: [] };
  if (!enabled || !userText) return out;
  const text = String(userText).slice(-3000);
  const servers = userMcpServers();
  const chosen = {};
  for (const r of MCP_RULES) {
    if (!r.re.test(text) || !servers[r.name]) continue;
    chosen[r.name] = servers[r.name];
    out.allow.push(...r.allow);
    out.used.push(`mcp:${r.name}`);
  }
  if (Object.keys(chosen).length) {
    const body = JSON.stringify({ mcpServers: chosen });
    const dir = path.join(WORK_DIR, 'claude');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `mcp-${crypto.createHash('sha1').update(body).digest('hex').slice(0, 10)}.json`);
    if (!fs.existsSync(file)) fs.writeFileSync(file, body, 'utf-8');
    out.mcpArgs = ['--mcp-config', file];
  }
  for (const r of SKILL_RULES) {
    if (!r.re.test(text)) continue;
    const t = skillText(r);
    if (!t) continue;
    out.skillName = r.name;
    out.skillText = t;
    out.used.push(`skill:${r.name}`);
    break;
  }
  if (out.used.length) log('claude tools for this message:', out.used.join(', '));
  return out;
}
