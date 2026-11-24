// VeloAgent — Dock: ดึงหน้าต่างแอปตัวจริงในเครื่อง (Claude Desktop / Gemini / Antigravity IDE) มาวางในช่องของ VeloAgent
// วิธีการ: ตั้ง VeloAgent เป็น "เจ้าของ" หน้าต่าง (อยู่ด้านบน VeloAgent เสมอ และย่อ/ซ่อนไปพร้อมกัน) แล้วย้าย/ปรับขนาดให้พอดีช่อง
// ไม่ได้ฝังหรือแก้โปรแกรมของแอป — ปิดช่องหรือปิด VeloAgent แล้วหน้าต่างจะกลับเป็นปกติ
import { createRequire } from 'module';
import path from 'path';
import fs from 'fs';
import { spawn } from 'child_process';

const require = createRequire(import.meta.url);
const koffi = require('koffi');

const user32 = koffi.load('user32.dll');
const kernel32 = koffi.load('kernel32.dll');
const dwmapi = koffi.load('dwmapi.dll');

const RECT = koffi.struct('RECT', { left: 'int32', top: 'int32', right: 'int32', bottom: 'int32' });
const EnumProc = koffi.proto('bool __stdcall EnumWindowsProc(intptr_t hwnd, intptr_t lParam)');

const EnumWindows = user32.func('bool __stdcall EnumWindows(EnumWindowsProc *cb, intptr_t lParam)');
const IsWindow = user32.func('bool __stdcall IsWindow(intptr_t hwnd)');
const IsWindowVisible = user32.func('bool __stdcall IsWindowVisible(intptr_t hwnd)');
const IsZoomed = user32.func('bool __stdcall IsZoomed(intptr_t hwnd)');
const IsIconic = user32.func('bool __stdcall IsIconic(intptr_t hwnd)');
const GetWindow = user32.func('intptr_t __stdcall GetWindow(intptr_t hwnd, uint32 cmd)');
const GetWindowTextW = user32.func('int __stdcall GetWindowTextW(intptr_t hwnd, _Out_ uint16_t *buf, int max)');
const GetWindowThreadProcessId = user32.func('uint32 __stdcall GetWindowThreadProcessId(intptr_t hwnd, _Out_ uint32 *pid)');
const GetWindowRect = user32.func('bool __stdcall GetWindowRect(intptr_t hwnd, _Out_ RECT *rect)');
const SetWindowPos = user32.func('bool __stdcall SetWindowPos(intptr_t hwnd, intptr_t after, int x, int y, int cx, int cy, uint32 flags)');
const ShowWindow = user32.func('bool __stdcall ShowWindow(intptr_t hwnd, int cmd)');
const SetWindowLongPtrW = user32.func('intptr_t __stdcall SetWindowLongPtrW(intptr_t hwnd, int index, intptr_t value)');
const SetForegroundWindow = user32.func('bool __stdcall SetForegroundWindow(intptr_t hwnd)');
const GetForegroundWindow = user32.func('intptr_t __stdcall GetForegroundWindow()');
const BringWindowToTop = user32.func('bool __stdcall BringWindowToTop(intptr_t hwnd)');
const keybd_event = user32.func('void __stdcall keybd_event(uint8 vk, uint8 scan, uint32 flags, uintptr_t extra)');
const OpenProcess = kernel32.func('intptr_t __stdcall OpenProcess(uint32 access, bool inherit, uint32 pid)');
const CloseHandle = kernel32.func('bool __stdcall CloseHandle(intptr_t h)');
const QueryFullProcessImageNameW = kernel32.func('bool __stdcall QueryFullProcessImageNameW(intptr_t h, uint32 flags, _Out_ uint16_t *buf, _Inout_ uint32 *size)');
const DwmGetWindowAttribute = dwmapi.func('long __stdcall DwmGetWindowAttribute(intptr_t hwnd, uint32 attr, _Out_ RECT *rect, uint32 size)');

const GetWindowLongPtrW = user32.func('intptr_t __stdcall GetWindowLongPtrW(intptr_t hwnd, int index)');
const PostMessageW = user32.func('bool __stdcall PostMessageW(intptr_t hwnd, uint32 msg, uintptr_t wp, intptr_t lp)');
const WinEventProc = koffi.proto('void __stdcall WinEventProc(intptr_t hook, uint32 event, intptr_t hwnd, int32 idObject, int32 idChild, uint32 thread, uint32 time)');
const SetWinEventHook = user32.func('intptr_t __stdcall SetWinEventHook(uint32 eMin, uint32 eMax, intptr_t hmod, WinEventProc *cb, uint32 pid, uint32 tid, uint32 flags)');
const UnhookWinEvent = user32.func('bool __stdcall UnhookWinEvent(intptr_t hook)');
const GWL_STYLE = -16, WS_MAXIMIZEBOX = 0x10000, WS_MINIMIZEBOX = 0x20000, WS_SYSMENU = 0x80000;
const SWP_FRAMECHANGED = 0x20, SWP_NOMOVE = 0x2, SWP_NOSIZE = 0x1;
const WM_CANCELMODE = 0x1f, WM_SYSCOMMAND = 0x112, WM_CLOSE = 0x10;
const EVENT_SYSTEM_MOVESIZESTART = 0x000a, EVENT_SYSTEM_MINIMIZESTART = 0x0016, EVENT_OBJECT_LOCATIONCHANGE = 0x800b;

const SW_HIDE = 0, SW_SHOW = 5, SW_SHOWNOACTIVATE = 4, SW_RESTORE = 9;
const SWP_NOZORDER = 0x4, SWP_NOACTIVATE = 0x10, SWP_NOOWNERZORDER = 0x200, SWP_SHOWWINDOW = 0x40;
const GWLP_HWNDPARENT = -8, GW_OWNER = 4;

const LOCAL = process.env.LOCALAPPDATA || '';
export const APPS = {
  gemini: {
    exe: path.join(LOCAL, 'Google', 'Gemini', 'Gemini.exe'),
    // แอปรันจากโฟลเดอร์ตามรุ่น เช่น ...\Google\Gemini\app-1.19.0\Gemini.exe
    match: p => /\\google\\gemini\\(app-[^\\]+\\)?gemini\.exe$/i.test(p) || /\\windowsapps\\[^\\]*gemini[^\\]*\\/i.test(p),
    launch() {
      if (fs.existsSync(this.exe)) spawn(this.exe, [], { detached: true, stdio: 'ignore' }).unref();
      else spawn('explorer.exe', ['shell:AppsFolder\\com.google.gemini.windows'], { detached: true, stdio: 'ignore' }).unref();
    },
  },
  claude: {
    match: p => /\\windowsapps\\claude_[^\\]*\\.*claude\.exe$/i.test(p) || /\\anthropicclaude\\.*claude\.exe$/i.test(p),
    launch() { spawn('explorer.exe', ['shell:AppsFolder\\Claude_pzs8sxrjxfjjc!Claude'], { detached: true, stdio: 'ignore' }).unref(); },
  },
  antigravity: {
    exe: path.join(LOCAL, 'Programs', 'Antigravity IDE', 'Antigravity IDE.exe'),
    match: p => /\\antigravity ide\.exe$/i.test(p),
    launch(folder) {
      const args = folder && fs.existsSync(folder) ? ['-n', folder] : ['-n'];
      spawn(this.exe, args, { detached: true, stdio: 'ignore' }).unref();
    },
  },
};

function exePath(pid) {
  const h = OpenProcess(0x1000, false, pid); // PROCESS_QUERY_LIMITED_INFORMATION
  if (!h) return '';
  try {
    const buf = new Uint16Array(1024);
    const size = [1024];
    return QueryFullProcessImageNameW(h, 0, buf, size) ? String.fromCharCode(...buf.slice(0, size[0])) : '';
  } finally { CloseHandle(h); }
}

function titleOf(hwnd) {
  const buf = new Uint16Array(512);
  const n = GetWindowTextW(hwnd, buf, 512);
  return String.fromCharCode(...buf.slice(0, n));
}

function rectOf(hwnd) {
  const r = {};
  GetWindowRect(hwnd, r);
  return r;
}

// หน้าต่างหลัก (มองเห็นได้ มีชื่อ ไม่ได้เป็นหน้าต่างย่อยของใคร) ของทุกโปรแกรม
export function listWindows() {
  const out = [];
  const cache = new Map();
  const cb = koffi.register((hwnd) => {
    // หน้าต่างปกติ: มองเห็นได้และไม่มีเจ้าของ / หน้าต่างที่เคยถูก Dock แล้วค้าง (ซ่อน + มีเจ้าของ) ก็รับกลับมาได้
    const owner = GetWindow(hwnd, GW_OWNER);
    const visible = IsWindowVisible(hwnd);
    if (visible ? owner : !owner) return true;
    const title = titleOf(hwnd);
    if (!title) return true;
    const pidBox = [0];
    GetWindowThreadProcessId(hwnd, pidBox);
    const pid = pidBox[0];
    if (!cache.has(pid)) cache.set(pid, exePath(pid));
    const r = rectOf(hwnd);
    if (r.right - r.left < 300 || r.bottom - r.top < 200) return true;
    out.push({ hwnd: Number(hwnd), pid, title, exe: cache.get(pid) });
    return true;
  }, koffi.pointer(EnumProc));
  try { EnumWindows(cb, 0); } finally { koffi.unregister(cb); }
  return out;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

// ทำให้หน้าต่างแอปอยู่ด้านหน้าจริงๆ ก่อนส่งปุ่มลัด — ถ้าไม่สำเร็จ จะไม่ส่งปุ่มเลย (กันปุ่มไปตกที่ VeloAgent หรือโปรแกรมอื่น)
async function focusWindow(hwnd) {
  for (let i = 0; i < 6; i++) {
    if (Number(GetForegroundWindow()) === Number(hwnd)) return true;
    BringWindowToTop(hwnd);
    SetForegroundWindow(hwnd);
    await sleep(120);
  }
  return Number(GetForegroundWindow()) === Number(hwnd);
}

// ---------------- เปิดแอปตัวจริงแบบเต็มจอ (ไม่ Dock) ----------------
const SW_MAXIMIZE = 3;

// หาหน้าต่างหลักของแอปในตัว (Claude / Gemini / Antigravity) — ถ้ามี folder จะหาหน้าต่างที่เปิดโฟลเดอร์นั้น
export function findAppWindow(key, folder) {
  const def = APPS[key];
  if (!def) return null;
  const wins = listWindows().filter(w => def.match(w.exe));
  if (folder) {
    const base = path.basename(folder).toLowerCase();
    return wins.find(w => w.title.toLowerCase().includes(base)) || null;
  }
  return wins[0] || null;
}

// หาหน้าต่างของโปรแกรมที่ผู้ใช้เพิ่มเอง (จากชื่อหน้าต่าง หรือชื่อไฟล์โปรแกรม)
export function findWindowByName(name, exeHint) {
  const n = String(name || '').toLowerCase();
  const e = String(exeHint || '').toLowerCase();
  return listWindows().find(w => (n && w.title.toLowerCase().includes(n)) || (e && w.exe.toLowerCase().endsWith(e))) || null;
}

export async function waitFor(fn, ms = 30000) {
  for (let t = 0; t < ms; t += 500) {
    const r = fn();
    if (r) return r;
    await sleep(500);
  }
  return null;
}

// ขยายเต็มจอ + ดึงมาด้านหน้า (ถ้าเคยถูก Dock แล้วค้าง จะคืนเป็นหน้าต่างปกติก่อน)
export async function maximizeFocus(hwnd) {
  if (!IsWindow(hwnd)) return false;
  if (GetWindow(hwnd, GW_OWNER)) SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, 0);
  ShowWindow(hwnd, IsIconic(hwnd) ? SW_RESTORE : SW_SHOW);
  ShowWindow(hwnd, SW_MAXIMIZE);
  return focusWindow(hwnd);
}

// วางข้อความจากคลิปบอร์ด (Ctrl+V) และกด Enter — ส่งเฉพาะเมื่อแอปเป้าหมายอยู่ด้านหน้าจริง
export async function pasteInto(hwnd, autoSend) {
  if (!(await focusWindow(hwnd))) return false;
  await sleep(250);
  const VK_CONTROL = 0x11, VK_V = 0x56, VK_RETURN = 0x0d, KEYUP = 0x2;
  keybd_event(VK_CONTROL, 0, 0, 0); keybd_event(VK_V, 0, 0, 0);
  keybd_event(VK_V, 0, KEYUP, 0); keybd_event(VK_CONTROL, 0, KEYUP, 0);
  if (autoSend) {
    await sleep(700);
    if (Number(GetForegroundWindow()) !== Number(hwnd)) return true;
    keybd_event(VK_RETURN, 0, 0, 0); keybd_event(VK_RETURN, 0, KEYUP, 0);
  }
  return true;
}

// กู้หน้าต่างแอปที่ค้างจากระบบ Dock เดิม (ซ่อน + มีเจ้าของ) ให้กลับเป็นหน้าต่างปกติ
export function rescueOrphans() {
  let n = 0;
  for (const w of listWindows()) {
    if (!Object.values(APPS).some(d => d.match(w.exe))) continue;
    if (!GetWindow(w.hwnd, GW_OWNER)) continue;
    SetWindowLongPtrW(w.hwnd, GWLP_HWNDPARENT, 0);
    ShowWindow(w.hwnd, SW_SHOW);
    n++;
  }
  return n;
}

export class Dock {
  constructor(getOwner, getScreenRect, onGone, getRefWidth) {
    this.getOwner = getOwner;           // () => HWND ของ VeloAgent (number)
    this.getScreenRect = getScreenRect; // (rect DIP ภายในหน้าต่าง) => rect พิกเซลจริงบนจอ
    this.onGone = onGone || (() => {}); // แอปถูกปิด → แจ้งหน้าจอให้เอาช่องออก
    this.getRefWidth = getRefWidth;     // () => ความกว้างจอ (DIP) — ซูมให้แอปในช่องจัดหน้าแบบเดียวกับเปิดเต็มจอ
    this.zoomQueue = Promise.resolve(); // ซูมทีละแอป ไม่ซ้อนกัน
    this.openQueue = Promise.resolve(); // ดึงแอปเข้าช่องทีละตัว (กันแย่งหน้าต่างเดียวกัน)
    this.suspended = false;             // VeloAgent ถูกย่อ → ไม่ต้องล็อกตำแหน่ง
    this.onSurface = () => {};          // แอปที่ซ่อนอยู่ถูกเปิดจากทางอื่น → ให้หน้าจอสลับไปที่ช่องนั้น
    this.docks = new Map();             // paneId -> { hwnd, app, rect, visible, inset, expect }
    // ล็อกหน้าต่างไว้ในช่อง: ถ้าแอปถูกกดขยายเต็มจอ ย่อ หรือถูกลากออก → ดึงกลับเข้าช่องทันที
    this.guard = setInterval(() => this.enforce(), 250);
  }

  enforce() {
    if (this.suspended) return;
    for (const [id, d] of this.docks) {
      if (!IsWindow(d.hwnd)) { this.docks.delete(id); this.unlock(d); this.onGone(id); continue; }
      if (!d.visible) {
        // ช่องนี้ไม่ได้แสดงอยู่ แต่หน้าต่างโผล่ขึ้นมาเอง (เช่น ผู้ใช้คลิกจากที่อื่น) → ซ่อนกลับแล้วพาไปที่ช่องนั้น
        if (IsWindowVisible(d.hwnd)) { ShowWindow(d.hwnd, SW_HIDE); this.onSurface(id); }
        continue;
      }
      // แอปถูกปิดด้วยปุ่มของตัวเอง (บางแอป เช่น Claude Desktop ซ่อนตัวไปถาด แทนการปิดจริง) → เอาช่องออก ไม่ให้เหลือกรอบค้าง
      if (!IsWindowVisible(d.hwnd)) {
        if ((d.hiddenTicks = (d.hiddenTicks || 0) + 1) >= 2) { this.drop(id); this.onGone(id); }
        continue;
      }
      d.hiddenTicks = 0;
      if (!d.rect || !d.expect) continue;
      if (IsZoomed(d.hwnd) || IsIconic(d.hwnd)) { ShowWindow(d.hwnd, SW_RESTORE); this.apply(d); continue; }
      const r = rectOf(d.hwnd);
      const e = d.expect;
      const off = Math.abs(r.left - e.x) > 2 || Math.abs(r.top - e.y) > 2 || Math.abs(r.right - r.left - e.w) > 2 || Math.abs(r.bottom - r.top - e.h) > 2;
      if (!off) { d.tries = 0; continue; }
      // โปรแกรมที่มีขนาดขั้นต่ำใหญ่กว่าช่อง ดึงให้พอดีไม่ได้ — หยุดพยายามหลัง 5 ครั้ง (กันหน้าต่างกระพริบ)
      if ((d.tries = (d.tries || 0) + 1) <= 5) this.apply(d);
    }
  }

  isDocked(hwnd) { return [...this.docks.values()].some(d => d.hwnd === hwnd); }

  // หาหน้าต่างของแอป (ถ้ายังไม่เปิด จะสั่งเปิด) แล้วผูกกับช่อง
  open(paneId, opts) {
    const job = this.openQueue.then(() => this.openNow(paneId, opts));
    this.openQueue = job.catch(() => {});
    return job;
  }

  // (7) จอเปลี่ยน (ย้ายจอ / เปลี่ยนขนาดการแสดงผล) → วัดขอบหน้าต่างใหม่
  resetInsets() { for (const d of this.docks.values()) d.inset = null; }

  async openNow(paneId, { app, folder, path: toolPath, name }) {
    let def = APPS[app];
    if (!def && toolPath) {
      const exeName = /\.exe$/i.test(toolPath) ? path.basename(toolPath).toLowerCase() : '';
      const nm = String(name || '').toLowerCase();
      def = {
        match: () => true,
        pickFrom: wins => wins.find(w => (exeName && w.exe.toLowerCase().endsWith('\\' + exeName)) || (nm && w.title.toLowerCase().includes(nm))),
        launch: () => spawn('cmd.exe', ['/d', '/c', `start "" "${toolPath}"`], { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true }).unref(),
      };
    }
    if (!def) throw new Error(`unknown app ${app}`);
    const ownerHwnd = Number(this.getOwner());
    const pick = () => {
      const wins = listWindows().filter(w => def.match(w.exe) && !this.isDocked(w.hwnd) && w.hwnd !== ownerHwnd);
      if (def.pickFrom) return def.pickFrom(wins);
      if (folder) {
        const base = path.basename(folder).toLowerCase();
        return wins.find(w => w.title.toLowerCase().includes(base));
      }
      return wins[0];
    };
    let w = pick();
    if (!w) {
      def.launch(folder);
      for (let i = 0; i < 60 && !w; i++) { await sleep(500); w = pick(); }
    }
    if (!w) throw new Error('window not found');
    const owner = this.getOwner();
    if (IsZoomed(w.hwnd) || IsIconic(w.hwnd)) ShowWindow(w.hwnd, SW_RESTORE);
    SetWindowLongPtrW(w.hwnd, GWLP_HWNDPARENT, owner); // อยู่เหนือ VeloAgent และย่อไปพร้อมกัน
    const d = { hwnd: w.hwnd, pid: w.pid, app, rect: null, visible: false, inset: null, autoZoom: true, zoomN: undefined };
    this.docks.set(paneId, d);
    this.lock(d);
    return { title: w.title, hwnd: w.hwnd };
  }

  // ---------- ล็อกหน้าต่างในช่อง: ลาก/ขยายเต็มจอ/ย่อ ไม่ได้ ----------
  lock(d) {
    // 1) เอาปุ่มขยายเต็มจอ/ย่อ/ปิด ของแอปออก (คืนค่าเดิมตอนปล่อย) — ให้เหลือปุ่มปิดของ VeloAgent ปุ่มเดียว
    try {
      d.origStyle = Number(GetWindowLongPtrW(d.hwnd, GWL_STYLE));
      const st = d.origStyle & ~WS_MAXIMIZEBOX & ~WS_MINIMIZEBOX & ~WS_SYSMENU;
      if (st !== d.origStyle) {
        SetWindowLongPtrW(d.hwnd, GWL_STYLE, st);
        SetWindowPos(d.hwnd, 0, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_FRAMECHANGED);
      }
    } catch { /* ignore */ }
    // 2) ดักเหตุการณ์ของ Windows สำหรับโปรแกรมนี้: เริ่มลาก/ย่อ → ยกเลิกทันที / ตำแหน่งเปลี่ยน → ดึงกลับทันที
    if (!this.hooks) this.hooks = new Map(); // pid -> { hook, cb, n }
    const h = this.hooks.get(d.pid);
    if (h) { h.n++; return; }
    const cb = koffi.register((hook, event, hwnd, idObject) => {
      if (idObject !== 0) return; // เฉพาะตัวหน้าต่าง (ไม่ใช่เคอร์เซอร์/ข้อความ)
      const dd = [...this.docks.values()].find(x => Number(x.hwnd) === Number(hwnd));
      if (!dd || this.suspended) return;
      if (event === EVENT_SYSTEM_MOVESIZESTART) {
        PostMessageW(hwnd, WM_CANCELMODE, 0, 0); // ยกเลิกการลาก/ปรับขนาดตั้งแต่เริ่ม
        setImmediate(() => this.apply(dd));
      } else if (event === EVENT_SYSTEM_MINIMIZESTART) {
        setImmediate(() => { if (dd.visible) { ShowWindow(dd.hwnd, SW_RESTORE); this.apply(dd); } });
      } else if (event === EVENT_OBJECT_LOCATIONCHANGE && dd.visible && dd.expect && !dd.snapping) {
        dd.snapping = true;
        setImmediate(() => {
          dd.snapping = false;
          if (!IsWindow(dd.hwnd) || !dd.visible) return;
          if (IsZoomed(dd.hwnd) || IsIconic(dd.hwnd)) { ShowWindow(dd.hwnd, SW_RESTORE); this.apply(dd); return; }
          const r = rectOf(dd.hwnd), e = dd.expect;
          if (Math.abs(r.left - e.x) > 2 || Math.abs(r.top - e.y) > 2 || Math.abs(r.right - r.left - e.w) > 2 || Math.abs(r.bottom - r.top - e.h) > 2) this.apply(dd);
        });
      }
    }, koffi.pointer(WinEventProc));
    // WINEVENT_OUTOFCONTEXT (0) + WINEVENT_SKIPOWNPROCESS (2)
    const hook1 = SetWinEventHook(EVENT_SYSTEM_MOVESIZESTART, EVENT_SYSTEM_MOVESIZESTART, 0, cb, d.pid, 0, 2);
    const hook2 = SetWinEventHook(EVENT_SYSTEM_MINIMIZESTART, EVENT_SYSTEM_MINIMIZESTART, 0, cb, d.pid, 0, 2);
    const hook3 = SetWinEventHook(EVENT_OBJECT_LOCATIONCHANGE, EVENT_OBJECT_LOCATIONCHANGE, 0, cb, d.pid, 0, 2);
    this.hooks.set(d.pid, { hooks: [hook1, hook2, hook3], cb, n: 1 });
  }

  unlock(d) {
    try {
      if (d.origStyle != null && IsWindow(d.hwnd)) {
        // คืนเฉพาะปุ่ม — คงสถานะซ่อน/แสดงปัจจุบันไว้ (origStyle มี WS_VISIBLE ติดมา ถ้าคืนตรงๆ แอปที่ซ่อนตัวไปถาดจะโผล่กลับมาลอยค้าง)
        const WS_VISIBLE = 0x10000000;
        const cur = Number(GetWindowLongPtrW(d.hwnd, GWL_STYLE));
        SetWindowLongPtrW(d.hwnd, GWL_STYLE, (d.origStyle & ~WS_VISIBLE) | (cur & WS_VISIBLE));
        SetWindowPos(d.hwnd, 0, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_FRAMECHANGED);
      }
    } catch { /* ignore */ }
    const h = this.hooks?.get(d.pid);
    if (h && --h.n <= 0) {
      for (const x of h.hooks) if (x) UnhookWinEvent(x);
      koffi.unregister(h.cb);
      this.hooks.delete(d.pid);
    }
  }

  // ขอบโปร่งใสรอบหน้าต่าง (Windows 10/11) — ชดเชยให้ภาพหน้าต่างพอดีช่อง
  measureInset(d) {
    const wr = rectOf(d.hwnd);
    const fr = {};
    if (DwmGetWindowAttribute(d.hwnd, 9, fr, 16) !== 0) return { l: 0, t: 0, r: 0, b: 0 };
    return { l: fr.left - wr.left, t: fr.top - wr.top, r: wr.right - fr.right, b: wr.bottom - fr.bottom };
  }

  place(paneId, rect, visible) {
    const d = this.docks.get(paneId);
    if (!d) return;
    if (!IsWindow(d.hwnd)) { this.docks.delete(paneId); return 'gone'; }
    d.rect = rect;
    d.visible = visible;
    d.tries = 0;
    this.apply(d);
    this.scheduleAutoZoom(d);
  }

  apply(d) {
    if (!d.visible || !d.rect) { ShowWindow(d.hwnd, SW_HIDE); return; }
    if (IsZoomed(d.hwnd)) ShowWindow(d.hwnd, SW_RESTORE);
    const s = this.getScreenRect(d.rect);
    if (!d.inset) {
      SetWindowPos(d.hwnd, 0, s.x, s.y, s.width, s.height, SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_SHOWWINDOW);
      d.inset = this.measureInset(d);
    }
    const i = d.inset;
    d.expect = { x: s.x - i.l, y: s.y - i.t, w: s.width + i.l + i.r, h: s.height + i.t + i.b };
    SetWindowPos(d.hwnd, 0, d.expect.x, d.expect.y, d.expect.w, d.expect.h, SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_SHOWWINDOW);
    ShowWindow(d.hwnd, SW_SHOWNOACTIVATE);
  }

  reapplyAll() { if (this.suspended) return; for (const d of this.docks.values()) if (IsWindow(d.hwnd)) this.apply(d); }
  hideAll() { for (const d of this.docks.values()) if (IsWindow(d.hwnd)) ShowWindow(d.hwnd, SW_HIDE); }

  // คืนหน้าต่างให้เป็นปกติ (ไม่ได้ปิดแอป)
  release(paneId) {
    const d = this.docks.get(paneId);
    if (!d) return;
    this.docks.delete(paneId);
    this.unlock(d);
    if (!IsWindow(d.hwnd)) return;
    clearTimeout(d.zt);
    SetWindowLongPtrW(d.hwnd, GWLP_HWNDPARENT, 0);
    ShowWindow(d.hwnd, SW_SHOW);
    // คืนขนาดตัวหนังสือเป็นปกติ เพื่อให้ตอนใช้แอปเต็มจอเองไม่เล็กค้าง
    if (d.zoomed || d.zoomN > 0) {
      SetForegroundWindow(d.hwnd);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
      if (Number(GetForegroundWindow()) === Number(d.hwnd)) this.key(this.zoomModel(d.app).resetVk);
    }
  }
  releaseAll() { for (const id of [...this.docks.keys()]) this.release(id); }

  // ปิดแอปที่อยู่ในช่อง (ปุ่ม ✕ ของช่อง / ปิด VeloAgent) — ส่ง WM_CLOSE ให้แอปปิดตัวเองตามปกติ (ถ้ามีงานค้าง แอปจะถามบันทึกเอง)
  close(paneId) {
    const d = this.docks.get(paneId);
    if (!d) return;
    this.release(paneId);
    if (IsWindow(d.hwnd)) PostMessageW(d.hwnd, WM_CLOSE, 0, 0);
  }
  closeAll() { for (const id of [...this.docks.keys()]) this.close(id); }

  // แอปปิด/ซ่อนตัวเองแล้ว → ปลดออกจากช่องเงียบๆ (ไม่ต้องแสดงหน้าต่างกลับขึ้นมา)
  drop(paneId) {
    const d = this.docks.get(paneId);
    if (!d) return;
    this.docks.delete(paneId);
    clearTimeout(d.zt);
    this.unlock(d);
    if (IsWindow(d.hwnd)) SetWindowLongPtrW(d.hwnd, GWLP_HWNDPARENT, 0);
  }

  hwndOf(paneId) { return this.docks.get(paneId)?.hwnd; }

  // ส่งปุ่มลัดผสม เช่น Ctrl+Shift+C (คัดลอกคำตอบล่าสุดของ Gemini) — ส่งเฉพาะเมื่อแอปอยู่ด้านหน้าจริง
  async combo(paneId, vks) {
    const d = this.docks.get(paneId);
    if (!d || !IsWindow(d.hwnd) || !d.visible) return false;
    if (!(await focusWindow(d.hwnd))) return false;
    for (const vk of vks) keybd_event(vk, 0, 0, 0);
    for (const vk of [...vks].reverse()) keybd_event(vk, 0, 0x2, 0);
    return true;
  }

  // ---------- ซูมหน้าตาของแอป ----------
  // แอปจัดหน้าตามความกว้างของตัวเอง ช่องแคบ = หน้าตาแบบจอเล็ก → ย่อการแสดงผลให้แอป "เห็น" ความกว้างเท่าจอเต็ม
  // Electron (Claude, Gemini): 1 ขั้น ≈ ×0.913 รีเซ็ต Ctrl+0 / VS Code (Antigravity IDE): 1 ขั้น ≈ ×0.833 รีเซ็ต Ctrl+Numpad0
  zoomModel(app) {
    return app === 'antigravity' ? { step: Math.pow(1.2, -1), resetVk: 0x60 } : { step: Math.pow(1.2, -0.5), resetVk: 0x30 };
  }

  key(vk) {
    const VK_CONTROL = 0x11, KEYUP = 0x2;
    keybd_event(VK_CONTROL, 0, 0, 0); keybd_event(vk, 0, 0, 0);
    keybd_event(vk, 0, KEYUP, 0); keybd_event(VK_CONTROL, 0, KEYUP, 0);
  }

  // จำนวนขั้นที่ต้องย่อ: ให้ ความกว้างช่อง / ซูม ≈ ความกว้างจอ แต่ไม่ย่อเกิน 67% (ยังอ่านออก)
  zoomSteps(d) {
    // เทียบทั้งกว้างและสูงกับจอเต็ม แล้วใช้ค่าที่น้อยกว่า → หน้าตาแอปเหมือนตอนเปิดเต็มจอ แค่ย่อลงทั้งภาพ
    const ref = this.getRefWidth?.() || { width: 1920, height: 1040 };
    const rw = ref.width || 1920, rh = ref.height || 1040;
    const ratio = Math.min((d.rect?.w || rw) / rw, (d.rect?.h || rh) / rh);
    const target = Math.max(0.67, Math.min(1, ratio));
    const { step } = this.zoomModel(d.app);
    let n = Math.round(Math.log(target) / Math.log(step));
    while (n > 0 && Math.pow(step, n) < 0.66) n--;
    return Math.max(0, n);
  }

  scheduleAutoZoom(d) {
    if (d.autoZoom === false || !d.visible || !d.rect) return;
    const n = this.zoomSteps(d);
    if (n === d.zoomN) return;
    clearTimeout(d.zt);
    d.zt = setTimeout(() => {
      this.zoomQueue = this.zoomQueue.then(async () => {
        if (!d.visible || d.autoZoom === false || n === d.zoomN) return;
        const fg = Number(GetForegroundWindow());
        const ours = fg === Number(this.getOwner()) || [...this.docks.values()].some(x => Number(x.hwnd) === fg);
        if (!ours) { d.zt = setTimeout(() => this.scheduleAutoZoom(d), 2000); return; } // ผู้ใช้อยู่ในโปรแกรมอื่น → ไว้ทีหลัง
        await this.applyZoom(d, n);
      }).catch(() => {});
    }, 900); // รอให้ขนาดช่องนิ่งก่อน
  }

  async applyZoom(d, n) {
    if (!d.visible || !IsWindow(d.hwnd)) return;
    if (!(await focusWindow(d.hwnd))) return; // สลับไปที่แอปไม่สำเร็จ → ไม่ส่งปุ่ม
    const { resetVk } = this.zoomModel(d.app);
    this.key(resetVk);
    for (let i = 0; i < n; i++) {
      await sleep(70);
      if (Number(GetForegroundWindow()) !== Number(d.hwnd)) return; // ผู้ใช้สลับหน้าต่างระหว่างทาง → หยุด
      this.key(0xbd); // Ctrl+−
    }
    d.zoomN = n;
  }

  // ปุ่มบนหัวช่อง: − / + = ปรับเอง (หยุดซูมอัตโนมัติ) / Aa = กลับไปซูมอัตโนมัติ
  async zoom(paneId, action) {
    const d = this.docks.get(paneId);
    if (!d || !IsWindow(d.hwnd)) return false;
    if (action === 'reset') {
      d.autoZoom = true;
      d.zoomN = undefined;
      d.zoomed = false;
      await this.applyZoom(d, this.zoomSteps(d));
      return true;
    }
    d.autoZoom = false;
    if (!(await focusWindow(d.hwnd))) return false;
    this.key(action === 'in' ? 0xbb : 0xbd);
    d.zoomed = true;
    return true;
  }

  // วางข้อความ (จากคลิปบอร์ด) ลงแอป แล้วกด Enter ถ้าขอ — ทำเฉพาะเมื่อผู้ใช้สั่งผ่าน VeloAgent
  async paste(paneId, autoSend) {
    const d = this.docks.get(paneId);
    if (!d || !IsWindow(d.hwnd)) return false;
    d.visible = true;
    this.apply(d);
    if (!(await focusWindow(d.hwnd))) return false; // ไม่วางข้อความลงโปรแกรมอื่นโดยไม่ตั้งใจ
    await sleep(200);
    const VK_CONTROL = 0x11, VK_V = 0x56, VK_RETURN = 0x0d, KEYUP = 0x2;
    keybd_event(VK_CONTROL, 0, 0, 0); keybd_event(VK_V, 0, 0, 0);
    keybd_event(VK_V, 0, KEYUP, 0); keybd_event(VK_CONTROL, 0, KEYUP, 0);
    if (autoSend) {
      await sleep(600);
      keybd_event(VK_RETURN, 0, 0, 0); keybd_event(VK_RETURN, 0, KEYUP, 0);
    }
    return true;
  }
}
