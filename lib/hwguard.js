// VeloAgent — ดูแลฮาร์ดแวร์ในเครื่อง: หลบให้โปรแกรมอื่น (เช่น โปรแกรมตัดต่อวิดีโอ) และกันเครื่องร้อนเกิน
// หลักการ:
//   - งานที่ใช้ GPU/RAM ในเครื่องของ VeloAgent มีแค่ AI ในเครื่อง (Ollama) → ถ้าโปรแกรมอื่นใช้ GPU หนัก / GPU-CPU ร้อน / RAM ใกล้เต็ม
//     ให้ AI ในเครื่องหยุด แล้วส่งงานนั้นไป AI บนคลาวด์ (Gemini) แทน — งานไม่หยุด แต่ไม่แย่งเครื่อง
//   - ร้อนมากจริง ๆ → พักคิวทั้งหมดจนเครื่องเย็นลง
//   - โปรแกรมที่ VeloAgent เปิด (Claude Code, Antigravity, Python, Ollama) รันด้วยความสำคัญต่ำกว่าปกติ → Windows ให้โปรแกรมของผู้ใช้ก่อนเสมอ
import os from 'os';
import { createRequire } from 'module';
import { localCallActive } from './quota.js';

const require = createRequire(import.meta.url);
let procEnum = null;

export const LIMITS = { foreignGpu: 40, gpuTemp: 80, cpuTemp: 90, ram: 92, hotGpu: 87, hotCpu: 95 };
export const hw = { localOk: true, why: '', until: 0, hot: false, hotWhy: '', foreignHits: 0, last: null };

// ความสำคัญต่ำกว่าปกติ (BELOW_NORMAL) — ใช้กับทุกโปรแกรมที่ VeloAgent สั่งรัน
export function lowPriority(child) {
  try { if (child?.pid) os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* โปรแกรมจบไปแล้ว */ }
  return child;
}

// เรียกทุก ~15 วิ ด้วยค่าจาก getSystemStats() ของ server.js
export function hwUpdate(stats, now = Date.now()) {
  hw.last = { ...stats, ts: now };
  const g = stats?.gpu, reasons = [];
  // GPU ถูกใช้หนักในขณะที่ AI ในเครื่องของเราไม่ได้ทำงาน = โปรแกรมอื่นกำลังใช้ (ต้องเจอ 2 ครั้งติด กันค่ากระชาก)
  if (g && Number.isFinite(g.pct) && !localCallActive() && g.pct >= LIMITS.foreignGpu) hw.foreignHits++;
  else if (g) hw.foreignHits = 0;
  if (hw.foreignHits >= 2) reasons.push(`GPU ${g.pct}% ถูกโปรแกรมอื่นใช้`);
  if (g?.temp >= LIMITS.gpuTemp) reasons.push(`GPU ${g.temp}°C`);
  if (stats?.cpu?.temp >= LIMITS.cpuTemp) reasons.push(`CPU ${stats.cpu.temp}°C`);
  if (stats?.ram?.pct >= LIMITS.ram) reasons.push(`RAM ${stats.ram.pct}%`);
  if (reasons.length) { hw.until = now + 5 * 60_000; hw.why = reasons.join(' · '); } // หลบอย่างน้อย 5 นาที (ไม่สลับไปมา)
  hw.localOk = now >= hw.until;
  if (hw.localOk) hw.why = '';
  const hot = [];
  if (g?.temp >= LIMITS.hotGpu) hot.push(`GPU ${g.temp}°C`);
  if (stats?.cpu?.temp >= LIMITS.hotCpu) hot.push(`CPU ${stats.cpu.temp}°C`);
  hw.hot = hot.length > 0;
  hw.hotWhy = hot.join(' · ');
  return hw;
}

export const localAllowed = () => hw.localOk;

// Ollama เป็นโปรแกรมแยก (ไม่ได้เปิดโดย VeloAgent เสมอไป) → ลดความสำคัญผ่าน Win32 API โดยตรง (ไม่เปิด PowerShell จึงไม่มีหน้าต่างเด้ง)
export function lowerOllamaPriority() {
  if (process.platform !== 'win32') return;
  try {
    if (!procEnum) {
      const koffi = require('koffi');
      const k32 = koffi.load('kernel32.dll');
      const PE32 = koffi.types.PROCESSENTRY32W || koffi.struct('PROCESSENTRY32W', {
        dwSize: 'uint32', cntUsage: 'uint32', th32ProcessID: 'uint32', th32DefaultHeapID: 'uintptr_t',
        th32ModuleID: 'uint32', cntThreads: 'uint32', th32ParentProcessID: 'uint32', pcPriClassBase: 'int32',
        dwFlags: 'uint32', szExeFile: koffi.array('uint16', 260),
      });
      procEnum = {
        sz: koffi.sizeof(PE32),
        snap: k32.func('intptr_t __stdcall CreateToolhelp32Snapshot(uint32, uint32)'),
        first: k32.func('bool __stdcall Process32FirstW(intptr_t, _Inout_ PROCESSENTRY32W*)'),
        next: k32.func('bool __stdcall Process32NextW(intptr_t, _Inout_ PROCESSENTRY32W*)'),
        close: k32.func('bool __stdcall CloseHandle(intptr_t)'),
      };
    }
    const h = procEnum.snap(2, 0);
    if (!h || h === -1) return;
    try {
      const entry = { dwSize: procEnum.sz };
      if (procEnum.first(h, entry)) {
        do {
          const name = Buffer.from(entry.szExeFile.buffer).toString('utf16le').replace(/\0.*/, '');
          if (/^ollama/i.test(name) && entry.th32ProcessID) {
            try { os.setPriority(entry.th32ProcessID, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* ignore */ }
          }
        } while (procEnum.next(h, entry));
      }
    } finally {
      procEnum.close(h);
    }
  } catch { /* ignore */ }
}
