// VeloAgent — แถบเครื่องมือ: เปิดแอปตัวจริงในเครื่องแบบเต็มจอ (Claude / Gemini / Antigravity IDE + โปรแกรมที่ผู้ใช้เพิ่ม เช่น Arduino IDE)
import { app, ipcMain, dialog, shell, clipboard } from 'electron';
import path from 'path';
import fs from 'fs';
import { spawn } from 'child_process';
import { APPS, findAppWindow, findWindowByName, waitFor, maximizeFocus, pasteInto, rescueOrphans } from './dock.js';

const START_DIRS = [
  path.join(process.env.ProgramData || 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
  path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
];
const SKIP = /uninstall|ถอนการติดตั้ง|readme|help|manual|documentation|license|release notes|website|command prompt|debug|safe mode/i;

function scanStartMenu() {
  const out = [];
  const walk = (dir, depth) => {
    if (depth > 3) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full, depth + 1);
      else if (/\.lnk$/i.test(e.name)) {
        const name = e.name.replace(/\.lnk$/i, '');
        if (!SKIP.test(name)) out.push({ name, path: full });
      }
    }
  };
  for (const d of START_DIRS) walk(d, 0);
  const seen = new Set();
  return out.filter(a => (seen.has(a.name.toLowerCase()) ? false : seen.add(a.name.toLowerCase()))).sort((a, b) => a.name.localeCompare(b.name));
}

function expandEnv(str) {
  if (!str || typeof str !== 'string') return '';
  return str.replace(/%([^%]+)%/g, (_, k) => process.env[k] || '').replace(/^["']|["']$/g, '').trim();
}

function resolveAppPath(p) {
  if (!p || typeof p !== 'string') return p;
  if (/\.lnk$/i.test(p)) {
    try {
      const s = shell.readShortcutLink(p);
      const target = expandEnv(s.target);
      if (target && fs.existsSync(target)) return target;
      if (s.icon) {
        const iconPath = expandEnv(s.icon.replace(/,\s*-?\d+$/, ''));
        if (iconPath && fs.existsSync(iconPath)) return iconPath;
      }
    } catch { /* ignore */ }
  }
  return p;
}

const ICON_CACHE = new Map();

async function iconOf(p) {
  if (!p || typeof p !== 'string') return '';
  if (ICON_CACHE.has(p)) return ICON_CACHE.get(p);
  try {
    const resolved = resolveAppPath(p);
    let icon = await app.getFileIcon(resolved, { size: 'large' });
    if ((!icon || icon.isEmpty()) && resolved !== p) {
      icon = await app.getFileIcon(p, { size: 'large' });
    }
    const dataUrl = icon && !icon.isEmpty() ? icon.toDataURL() : '';
    if (dataUrl) ICON_CACHE.set(p, dataUrl);
    return dataUrl;
  } catch {
    try {
      const fallback = await app.getFileIcon(p, { size: 'large' });
      const dataUrl = fallback && !fallback.isEmpty() ? fallback.toDataURL() : '';
      if (dataUrl) ICON_CACHE.set(p, dataUrl);
      return dataUrl;
    } catch {
      return '';
    }
  }
}

// เปิดแอปในตัว: ถ้าเปิดอยู่แล้ว → ขยายเต็มจอ+ดึงขึ้นมา / ยังไม่เปิด → สั่งเปิดแล้วรอหน้าต่าง
async function launchBuiltin(key, folder, kickoff) {
  const def = APPS[key];
  let w = key === 'antigravity' && folder ? findAppWindow(key, folder) : findAppWindow(key);
  let fresh = false;
  if (!w) {
    def.launch(folder);
    fresh = true;
    w = await waitFor(() => (key === 'antigravity' && folder ? findAppWindow(key, folder) : findAppWindow(key)), 40000);
  }
  if (!w) return { ok: false, error: 'window not found' };
  await maximizeFocus(w.hwnd);
  // Antigravity IDE: ส่งคำสั่งเริ่มงานเข้าแชทของเอเจนต์ ผ่านคำสั่ง "chat" ของตัว IDE
  if (key === 'antigravity' && kickoff && folder) {
    const cli = path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Antigravity IDE', 'bin', 'antigravity-ide.cmd');
    if (fs.existsSync(cli)) {
      setTimeout(() => spawn('cmd.exe', ['/d', '/c', `"${cli}" chat "${kickoff.replace(/"/g, "'")}"`], { cwd: folder, detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true }).unref(), fresh ? 4000 : 500);
    }
  }
  return { ok: true, fresh, title: w.title };
}

async function launchCustom(tool) {
  const target = resolveAppPath(tool.path);
  const exeName = /\.exe$/i.test(target)
    ? path.basename(target)
    : (/\.exe$/i.test(tool.path) ? path.basename(tool.path) : '');
  const existing = findWindowByName(tool.name, exeName);
  if (existing) { await maximizeFocus(existing.hwnd); return { ok: true, fresh: false }; }
  const err = await shell.openPath(tool.path);
  if (err) return { ok: false, error: err };
  const w = await waitFor(() => findWindowByName(tool.name, exeName), 20000);
  if (w) await maximizeFocus(w.hwnd);
  return { ok: true, fresh: true };
}

export function registerApps(trusted) {
  // กู้หน้าต่างที่ค้างจากระบบ Dock เดิม
  try { rescueOrphans(); } catch { /* ignore */ }

  ipcMain.handle('apps:startMenu', async e => {
    if (!trusted(e)) return [];
    return scanStartMenu();
  });
  ipcMain.handle('apps:icon', async (e, p) => (trusted(e) && p ? iconOf(p) : ''));
  ipcMain.handle('apps:pickExe', async e => {
    if (!trusted(e)) return null;
    const r = await dialog.showOpenDialog({ title: 'เลือกโปรแกรม', properties: ['openFile'], filters: [{ name: 'Programs', extensions: ['exe', 'lnk', 'bat', 'cmd'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    const p = r.filePaths[0];
    return { name: path.basename(p).replace(/\.(exe|lnk|bat|cmd)$/i, ''), path: p };
  });
  ipcMain.handle('apps:launch', async (e, spec) => {
    if (!trusted(e)) return { ok: false };
    try {
      if (spec.key && APPS[spec.key]) return await launchBuiltin(spec.key, spec.folder, spec.kickoff);
      if (spec.path) return await launchCustom(spec);
      return { ok: false, error: 'unknown app' };
    } catch (err) { return { ok: false, error: err.message }; }
  });
  // วางข้อความลงแอปในตัวที่เปิดอยู่ (ทำเฉพาะเมื่อผู้ใช้สั่งผ่าน VeloAgent)
  ipcMain.handle('apps:paste', async (e, key, text, autoSend) => {
    if (!trusted(e)) return { ok: false };
    const w = findAppWindow(key);
    if (!w) return { ok: false };
    await maximizeFocus(w.hwnd);
    const prev = clipboard.readText();
    clipboard.writeText(text);
    const ok = await pasteInto(w.hwnd, autoSend);
    setTimeout(() => clipboard.writeText(prev), 1500);
    return { ok };
  });
}
