// VeloAgent — โหมดควบคุมคอมพิวเตอร์เต็มรูปแบบ (Computer Use): จับภาพหน้าจอ, จัดการหน้าต่าง, เปิดแอป/SPSS/เบราว์เซอร์, เมาส์/คีย์บอร์ด, และ Shell
import fs from 'fs';
import path from 'path';
import os from 'os';
import { createRequire } from 'module';
import { spawn } from 'child_process';
import { pyenvPython } from './pyenv.js';

const require = createRequire(import.meta.url);

let u32Api = null;
function win32() {
  if (u32Api) return u32Api;
  const koffi = require('koffi');
  const user32 = koffi.load('user32.dll');
  const kernel32 = koffi.load('kernel32.dll');
  try { user32.func('bool __stdcall SetProcessDPIAware()')(); } catch { /* ignore */ }

  const RECT = koffi.types.CC_RECT || koffi.struct('CC_RECT', { left: 'int32', top: 'int32', right: 'int32', bottom: 'int32' });
  const KEYBDINPUT = koffi.types.CC_KEYBDINPUT || koffi.struct('CC_KEYBDINPUT', { wVk: 'uint16', wScan: 'uint16', dwFlags: 'uint32', time: 'uint32', dwExtraInfo: 'uintptr_t' });
  const MOUSEINPUT = koffi.types.CC_MOUSEINPUT || koffi.struct('CC_MOUSEINPUT', { dx: 'int32', dy: 'int32', mouseData: 'uint32', dwFlags: 'uint32', time: 'uint32', dwExtraInfo: 'uintptr_t' });
  const HARDWAREINPUT = koffi.types.CC_HARDWAREINPUT || koffi.struct('CC_HARDWAREINPUT', { uMsg: 'uint32', wParamL: 'uint16', wParamH: 'uint16' });
  const INPUT_UNION = koffi.types.CC_INPUT_UNION || koffi.union('CC_INPUT_UNION', { mi: MOUSEINPUT, ki: KEYBDINPUT, hi: HARDWAREINPUT });
  const INPUT = koffi.types.CC_INPUT || koffi.struct('CC_INPUT', { type: 'uint32', u: INPUT_UNION });
  const EnumProc = koffi.types.CC_EnumWindowsProc || koffi.proto('bool __stdcall CC_EnumWindowsProc(intptr_t hwnd, intptr_t lParam)');
  void RECT;

  u32Api = {
    koffi,
    INPUT_SIZE: koffi.sizeof(INPUT),
    EnumWindows: user32.func('bool __stdcall EnumWindows(CC_EnumWindowsProc *cb, intptr_t lParam)'),
    IsWindowVisible: user32.func('bool __stdcall IsWindowVisible(intptr_t hwnd)'),
    GetWindowTextW: user32.func('int __stdcall GetWindowTextW(intptr_t hwnd, _Out_ uint16_t *buf, int max)'),
    GetWindowThreadProcessId: user32.func('uint32 __stdcall GetWindowThreadProcessId(intptr_t hwnd, _Out_ uint32 *pid)'),
    GetWindowRect: user32.func('bool __stdcall GetWindowRect(intptr_t hwnd, _Out_ CC_RECT *rect)'),
    ShowWindow: user32.func('bool __stdcall ShowWindow(intptr_t hwnd, int cmd)'),
    SetForegroundWindow: user32.func('bool __stdcall SetForegroundWindow(intptr_t hwnd)'),
    SetCursorPos: user32.func('bool __stdcall SetCursorPos(int x, int y)'),
    GetSystemMetrics: user32.func('int __stdcall GetSystemMetrics(int nIndex)'),
    mouse_event: user32.func('void __stdcall mouse_event(uint32 dwFlags, uint32 dx, uint32 dy, uint32 dwData, uintptr_t dwExtraInfo)'),
    keybd_event: user32.func('void __stdcall keybd_event(uint8 bVk, uint8 bScan, uint32 dwFlags, uintptr_t dwExtraInfo)'),
    SendInput: user32.func('uint32 __stdcall SendInput(uint32 cInputs, CC_INPUT *pInputs, int cbSize)'),
    OpenProcess: kernel32.func('intptr_t __stdcall OpenProcess(uint32 access, bool inherit, uint32 pid)'),
    CloseHandle: kernel32.func('bool __stdcall CloseHandle(intptr_t h)'),
    QueryFullProcessImageNameW: kernel32.func('bool __stdcall QueryFullProcessImageNameW(intptr_t h, uint32 flags, _Out_ uint16_t *buf, _Inout_ uint32 *size)'),
  };
  return u32Api;
}

export function listWindows() {
  const u = win32();
  const out = [];
  const cb = u.koffi.register((hwnd) => {
    try {
      if (!u.IsWindowVisible(hwnd)) return true;
      const tBuf = Buffer.alloc(512);
      const len = u.GetWindowTextW(hwnd, tBuf, 256);
      const title = len > 0 ? tBuf.toString('utf16le', 0, len * 2).trim() : '';
      if (!title) return true;
      const rect = {};
      u.GetWindowRect(hwnd, rect);
      const w = (rect.right || 0) - (rect.left || 0);
      const h = (rect.bottom || 0) - (rect.top || 0);
      if (w <= 0 || h <= 0) return true;
      const pidOut = [0];
      u.GetWindowThreadProcessId(hwnd, pidOut);
      let exe = '';
      if (pidOut[0]) {
        const hp = u.OpenProcess(0x1000, false, pidOut[0]);
        if (hp) {
          try {
            const pBuf = Buffer.alloc(1024);
            const sz = [512];
            if (u.QueryFullProcessImageNameW(hp, 0, pBuf, sz)) {
              exe = path.basename(pBuf.toString('utf16le', 0, sz[0] * 2));
            }
          } finally { u.CloseHandle(hp); }
        }
      }
      out.push({ hwnd: Number(hwnd), title, exe, rect: { x: rect.left, y: rect.top, w, h } });
    } catch { /* ignore */ }
    return true;
  }, u.koffi.pointer('CC_EnumWindowsProc'));
  try {
    u.EnumWindows(cb, 0);
  } finally {
    u.koffi.unregister(cb);
  }
  return out;
}

export function focusWindow(query) {
  const u = win32();
  const q = String(query || '').trim().toLowerCase();
  if (!q) return { ok: false, error: 'missing window query' };
  const wins = listWindows();
  const hit = wins.find(w => String(w.hwnd) === q)
    || wins.find(w => w.title.toLowerCase().includes(q) || w.exe.toLowerCase().includes(q));
  if (!hit) return { ok: false, error: `window not found: ${query}`, available: wins.slice(0, 12).map(w => `${w.title} (${w.exe})`) };
  u.ShowWindow(hit.hwnd, 9); // SW_RESTORE
  u.SetForegroundWindow(hit.hwnd);
  return { ok: true, window: hit };
}

function findSpssExe() {
  for (const base of ['C:\\Program Files\\IBM\\SPSS\\Statistics', 'C:\\Program Files (x86)\\IBM\\SPSS\\Statistics']) {
    if (!fs.existsSync(base)) continue;
    try {
      const vers = fs.readdirSync(base).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      for (const v of vers) {
        const exe = path.join(base, v, 'stats.exe');
        if (fs.existsSync(exe)) return exe;
      }
    } catch { /* ignore */ }
  }
  return null;
}

export function findInstalledApps() {
  const apps = [];
  const seen = new Set();
  const add = (name, target) => {
    const key = name.toLowerCase();
    if (!seen.has(key)) { seen.add(key); apps.push({ name, target }); }
  };
  const spss = findSpssExe();
  if (spss) add('IBM SPSS Statistics', spss);
  const dirs = [
    path.join(process.env.ProgramData || 'C:\\ProgramData', 'Microsoft\\Windows\\Start Menu\\Programs'),
    path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData\\Roaming'), 'Microsoft\\Windows\\Start Menu\\Programs'),
  ];
  const walk = d => {
    let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) { walk(full); continue; }
      if (/\.lnk$/i.test(e.name) && !/uninstall|readme|help|manual/i.test(e.name)) {
        add(e.name.replace(/\.lnk$/i, ''), full);
      }
    }
  };
  for (const d of dirs) walk(d);
  return apps;
}

export function resolveAppTarget(target) {
  const t = String(target || '').trim();
  const low = t.toLowerCase();
  if (/^https?:\/\//i.test(t)) return { kind: 'url', target: t };
  if (low === 'spss' || low === 'ibm spss' || low === 'stats' || low === 'spss statistics') {
    const p = findSpssExe();
    if (p) return { kind: 'exe', target: p };
  }
  const aliases = {
    edge: 'msedge.exe',
    msedge: 'msedge.exe',
    chrome: 'chrome.exe',
    excel: 'excel.exe',
    word: 'winword.exe',
    powerpoint: 'powerpnt.exe',
    notepad: 'notepad.exe',
    calc: 'calc.exe',
    explorer: 'explorer.exe',
  };
  if (aliases[low]) return { kind: 'exe', target: aliases[low] };
  if (fs.existsSync(t)) return { kind: 'path', target: t };
  const installed = findInstalledApps();
  const match = installed.find(a => a.name.toLowerCase() === low) || installed.find(a => a.name.toLowerCase().includes(low));
  if (match) return { kind: /\.exe$/i.test(match.target) ? 'exe' : 'path', target: match.target };
  return { kind: 'shell', target: t };
}

export function launchApp(target, args = []) {
  const resolved = resolveAppTarget(target);
  const argv = Array.isArray(args) ? args.map(String) : [];
  if (resolved.kind === 'exe') {
    const p = spawn(resolved.target, argv, { detached: true, stdio: 'ignore' });
    p.on('error', () => {});
    p.unref();
    return { ok: true, launched: resolved.target, pid: p.pid || null };
  }
  if (resolved.kind === 'url') {
    spawn('cmd.exe', ['/d', '/c', 'start', '""', resolved.target], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    return { ok: true, launched: resolved.target };
  }
  const quoted = `"${resolved.target}"${argv.length ? ' ' + argv.map(a => `"${a}"`).join(' ') : ''}`;
  spawn('cmd.exe', ['/d', '/c', `start "" ${quoted}`], { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true }).unref();
  return { ok: true, launched: resolved.target };
}

export async function captureScreen(outPath) {
  const dst = outPath || path.join(os.tmpdir(), `velo-screen-${Date.now()}.png`);
  if (typeof globalThis.veloCaptureScreen === 'function') {
    try {
      const r = await globalThis.veloCaptureScreen(dst);
      if (r && r.base64) return r;
    } catch { /* fallback to PIL */ }
  }
  const py = pyenvPython() || 'python';
  await new Promise((resolve, reject) => {
    const code = `from PIL import ImageGrab; img = ImageGrab.grab(); img.save(r'''${dst.replace(/'/g, "\\'")}'''); print(img.size[0], img.size[1])`;
    const p = spawn(py, ['-c', code], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { err += d; });
    p.on('error', reject);
    p.on('close', c => (c === 0 ? resolve(out) : reject(new Error(err || `screen capture failed (${c})`))));
  });
  const buf = fs.readFileSync(dst);
  const u = win32();
  return { path: dst, width: u.GetSystemMetrics(0), height: u.GetSystemMetrics(1), base64: buf.toString('base64') };
}

export function mouseMove(x, y) {
  const u = win32();
  u.SetCursorPos(Math.round(Number(x) || 0), Math.round(Number(y) || 0));
  return { ok: true, x: Math.round(Number(x) || 0), y: Math.round(Number(y) || 0) };
}

export function mouseClick(x, y, { button = 'left', double = false } = {}) {
  const u = win32();
  const px = Math.round(Number(x) || 0);
  const py = Math.round(Number(y) || 0);
  u.SetCursorPos(px, py);
  const [down, up] = button === 'right' ? [0x0008, 0x0010] : button === 'middle' ? [0x0020, 0x0040] : [0x0002, 0x0004];
  const count = double ? 2 : 1;
  for (let i = 0; i < count; i++) {
    u.mouse_event(down, 0, 0, 0, 0);
    u.mouse_event(up, 0, 0, 0, 0);
  }
  return { ok: true, x: px, y: py, button, double: Boolean(double) };
}

export function mouseScroll(delta = -3, x = null, y = null) {
  const u = win32();
  if (x != null && y != null) u.SetCursorPos(Math.round(Number(x)), Math.round(Number(y)));
  u.mouse_event(0x0800, 0, 0, Math.round(Number(delta) * 120), 0);
  return { ok: true, delta };
}

export function typeText(text) {
  const u = win32();
  const str = String(text ?? '');
  if (!str) return { ok: true, chars: 0 };
  const inputs = [];
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code === 10) {
      inputs.push({ type: 1, u: { ki: { wVk: 0x0D, wScan: 0, dwFlags: 0, time: 0, dwExtraInfo: 0 } } });
      inputs.push({ type: 1, u: { ki: { wVk: 0x0D, wScan: 0, dwFlags: 2, time: 0, dwExtraInfo: 0 } } });
    } else if (code === 9) {
      inputs.push({ type: 1, u: { ki: { wVk: 0x09, wScan: 0, dwFlags: 0, time: 0, dwExtraInfo: 0 } } });
      inputs.push({ type: 1, u: { ki: { wVk: 0x09, wScan: 0, dwFlags: 2, time: 0, dwExtraInfo: 0 } } });
    } else {
      inputs.push({ type: 1, u: { ki: { wVk: 0, wScan: code, dwFlags: 0x0004, time: 0, dwExtraInfo: 0 } } });
      inputs.push({ type: 1, u: { ki: { wVk: 0, wScan: code, dwFlags: 0x0006, time: 0, dwExtraInfo: 0 } } });
    }
  }
  const sent = u.SendInput(inputs.length, inputs, u.INPUT_SIZE);
  return { ok: sent > 0, chars: str.length };
}

const VK = {
  ctrl: 0x11, control: 0x11, alt: 0x12, shift: 0x10, win: 0x5B,
  enter: 0x0D, return: 0x0D, tab: 0x09, esc: 0x1B, escape: 0x1B, space: 0x20,
  backspace: 0x08, delete: 0x2E, del: 0x2E, home: 0x24, end: 0x23, pgup: 0x21, pgdn: 0x22,
  up: 0x26, down: 0x28, left: 0x25, right: 0x27,
  f1: 0x70, f2: 0x71, f3: 0x72, f4: 0x73, f5: 0x74, f6: 0x75, f7: 0x76, f8: 0x77, f9: 0x78, f10: 0x79, f11: 0x7A, f12: 0x7B,
};

export function hotkey(keys) {
  const u = win32();
  const parts = String(keys || '').toLowerCase().split('+').map(s => s.trim()).filter(Boolean);
  const vks = parts.map(p => VK[p] || (p.length === 1 ? p.toUpperCase().charCodeAt(0) : 0)).filter(Boolean);
  if (!vks.length) return { ok: false, error: `unknown hotkey: ${keys}` };
  for (const vk of vks) u.keybd_event(vk, 0, 0, 0);
  for (const vk of [...vks].reverse()) u.keybd_event(vk, 0, 2, 0);
  return { ok: true, keys: parts.join('+') };
}

const BLOCKED_CMD_RE = /(?:^|\s|;|&|\|)(format\s+[a-z]:|cipher\s+\/w|rd\s+\/s\s+\/q\s+[a-z]:\\windows|del\s+\/[a-z]*\s+[a-z]:\\windows|Remove-Item\s+.*C:\\Windows)/i;

export function runShell(command, { cwd = os.homedir(), timeoutMs = 120_000, signal } = {}) {
  const cmd = String(command || '').trim();
  if (!cmd) return Promise.resolve({ code: -1, output: 'empty command' });
  if (BLOCKED_CMD_RE.test(cmd)) return Promise.resolve({ code: -1, output: 'blocked: destructive OS command' });
  return new Promise(resolve => {
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], {
      cwd: cwd && fs.existsSync(cwd) ? cwd : os.homedir(),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
    });
    let out = '';
    const kill = () => { try { p.kill(); } catch { /* ignore */ } };
    const timer = setTimeout(kill, timeoutMs);
    signal?.addEventListener('abort', kill, { once: true });
    const add = d => { out += d; if (out.length > 24_000) out = out.slice(0, 12_000) + '\n…\n' + out.slice(-10_000); };
    p.stdout.on('data', add);
    p.stderr.on('data', add);
    p.on('error', e => { clearTimeout(timer); resolve({ code: -1, output: e.message }); });
    p.on('close', code => { clearTimeout(timer); resolve({ code, output: out.trim() }); });
  });
}
