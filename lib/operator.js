// VeloAgent — ผู้ควบคุมเครื่องด้วย AI ในเครื่อง (Operator): แปลงคำสั่งภาษาพูดเป็น "การกระทำที่อนุญาต" เท่านั้น
// ลำดับ: กฎตายตัว (ไม่ใช้ AI) → AI ในเครื่องจัดหมวดเป็น JSON (เลือกได้เฉพาะในรายการ) → ไม่แน่ใจ = ถามผู้ใช้
// ไม่มีคำสั่ง shell / ไม่แตะไฟล์ / ไม่ส่งข้อความออกนอกเครื่อง — การกระทำที่มีผลจริงต้องให้ผู้ใช้ยืนยันเมื่อ AI เป็นคนตีความ
import { log } from './config.js';
import { ollama } from './providers.js';

export const ACTIONS = {
  add_mission: { side: 'server' },                // เพิ่มภารกิจเข้าคิว (หยุด/ลบได้ทุกเมื่อ — ไม่ต้องกดยืนยัน 2026-11-26)
  status: { side: 'server' },
  pause: { side: 'server' },
  resume: { side: 'server' },
  report: { side: 'server' },
  stop_mission: { side: 'server', risky: true },
  open_app: { side: 'client' },                  // ดึงแอปตัวจริงเข้าช่อง (แถบเครื่องมือเดิม)
  open_view: { side: 'client' },                 // เปิดหน้า แชท/ผู้ช่วย/ช่องแอป/ความจำ/ตั้งค่า
  open_task: { side: 'client' },                 // เปิดงานของภารกิจในหน้าผู้ช่วย
  chat: { side: 'client' },                      // ส่งไปถามในแชทปกติ
};
const VIEWS = { chat: /แชท|chat/i, assistant: /ผู้ช่วย|assistant|งาน/i, workspace: /ช่อง|workspace|พื้นที่ทำงาน/i, memory: /ความจำ|memory/i, settings: /ตั้งค่า|setting/i, artifacts: /artifact|ชิ้นงาน/i, conductor: /ศูนย์|conductor|ภารกิจ|mission/i };

// กฎตายตัว: ไม่ใช้ token และตอบทันที
export function ruleInterpret(text, apps = []) {
  const s = String(text || '').trim();
  if (!s) return null;
  if (/^[?？!！]/.test(s)) return { action: 'add_mission', args: { goal: s }, by: 'rule' };
  // หมายเหตุ: \b ใช้กับอักษรไทยไม่ได้ → ใช้ (?=\s|$) แทน
  if (/^(\/)?(สถานะ|status)(?=\s|$)/i.test(s) || /^ตอนนี้ทำอะไร/.test(s)) return { action: 'status', args: {}, by: 'rule' };
  if (/^(\/)?(พัก|พักคิว|หยุดคิว|หยุดก่อน|pause)(?=\s|$)/i.test(s)) return { action: 'pause', args: {}, by: 'rule' };
  if (/^(\/)?(ไปต่อ|ทำต่อ|เริ่มคิว|resume|start)(?=\s|$)/i.test(s)) return { action: 'resume', args: {}, by: 'rule' };
  if (/^(\/)?(รายงาน|สรุป(ผล)?(เมื่อคืน|วันนี้)?|report|เมื่อคืนได้อะไร)/i.test(s)) return { action: 'report', args: {}, by: 'rule' };
  const stop = s.match(/^(\/)?(ยกเลิก|หยุด|stop)\s*(ภารกิจ\s*)?#?(\d+)$/i);
  if (stop) return { action: 'stop_mission', args: { no: stop[4] }, by: 'rule' };
  const task = s.match(/^(\/)?(ดู|เปิด|open)\s*(ภารกิจ|งาน|mission)?\s*#(\d+)$/i);
  if (task) return { action: 'open_task', args: { no: task[4] }, by: 'rule' };
  const open = s.match(/^(\/)?(เปิด|open)\s*(?:หน้า|แอป|โปรแกรม|app)?\s*(.+)$/i);
  if (open) {
    const name = open[3].trim();
    const app = apps.find(a => a.toLowerCase() === name.toLowerCase()) || apps.find(a => a.toLowerCase().includes(name.toLowerCase()) || name.toLowerCase().includes(a.toLowerCase()));
    if (app) return { action: 'open_app', args: { name: app }, by: 'rule' };
    for (const [v, re] of Object.entries(VIEWS)) if (re.test(name)) return { action: 'open_view', args: { view: v }, by: 'rule' };
  }
  // คำสั่งควบคุมเป็นคำสั้น ๆ — ข้อความยาวหรือหลายบรรทัด = งานที่อยากให้ทำ (ไม่ต้องรอ AI ตีความ)
  if (s.length > 40 || /\n/.test(s) || /^(ช่วย|ทำ|สร้าง|เขียน|ออกแบบ|จัดทำ|ค้นหา|ค้นคว้า|สรุป|แปล|วิเคราะห์|ฉันต้องการ|อยากได้|ขอ)/.test(s)) return { action: 'add_mission', args: { goal: s }, by: 'rule' };
  return null;
}

// AI ในเครื่องจัดหมวด (ใช้เมื่อกฎไม่เจอ)
export async function aiInterpret(assistant, text, apps = []) {
  const prompt = `User command to the VeloAgent desktop hub: "${String(text).slice(0, 600)}"

Choose exactly ONE action:
- add_mission: the user wants some work done later by AI agents (build something, write something, research something). args: {"goal":"the task, as the user wrote it"}
- status: asks what the bot is doing now
- pause / resume: stop or restart the mission queue
- report: asks what was finished / a summary
- stop_mission: cancel a numbered mission. args: {"no":"number"}
- open_app: open one of these installed apps: ${apps.join(', ') || '(none)'}. args: {"name":"exact app name from the list"}
- open_view: open a screen. args: {"view":"chat|assistant|workspace|memory|settings|artifacts|conductor"}
- chat: a question to answer right now in chat (not a task to queue). args: {"text":"the question"}

Respond with JSON only: {"action":"...","args":{...},"confidence":0-1}`;
  const model = assistant.localWriter() || assistant.localModel();
  const res = await ollama.send({ model, system: 'You map user commands to a fixed list of actions. Respond with JSON only.', prompt, json: true, signal: AbortSignal.timeout(30_000) });
  res.label = `${model} (ในเครื่อง)`;
  const m = String(res.text).match(/\{[\s\S]*\}/);
  const j = JSON.parse(m ? m[0] : '{}');
  if (!ACTIONS[j.action]) throw new Error('unknown action');
  const args = j.args && typeof j.args === 'object' ? j.args : {};
  if (j.action === 'open_app' && !apps.includes(args.name)) throw new Error('unknown app');
  // ใช้ถ้อยคำเดิมของผู้ใช้เสมอ (โมเดลเล็กชอบแปลหรือย่อเป้าหมาย)
  if (j.action === 'add_mission') args.goal = String(text);
  if (j.action === 'chat') args.text = String(text);
  if (j.action === 'open_view' && !VIEWS[args.view]) throw new Error('unknown view');
  return { action: j.action, args, by: res.label, confidence: Number(j.confidence) || 0 };
}

export async function interpret(assistant, text, apps = []) {
  const r = ruleInterpret(text, apps);
  if (r) return { ...r, confirm: false };
  if (assistant.localModel()) {
    try {
      const a = await aiInterpret(assistant, text, apps);
      // AI เป็นคนตีความ → การกระทำที่มีผลจริงต้องให้ผู้ใช้ยืนยัน; ความมั่นใจต่ำก็ต้องยืนยัน
      return { ...a, confirm: Boolean(ACTIONS[a.action].risky) || a.confidence < 0.6 };
    } catch (e) { log('operator ai', e.message); }
  }
  // ไม่มี AI ในเครื่อง / ตีความไม่ได้ → เดาว่าเป็นภารกิจ แต่ให้ผู้ใช้ยืนยันก่อน
  return { action: 'add_mission', args: { goal: text }, by: 'fallback', confirm: true };
}
