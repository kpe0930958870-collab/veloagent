// VeloAgent — โปรแกรมหลัก (Electron): เซิร์ฟเวอร์เดิม + หน้าต่างเดียว + ช่องเว็บ (WebContentsView) + ช่อง Terminal (node-pty)
import { app, BrowserWindow, WebContentsView, ipcMain, session, shell, clipboard, screen, desktopCapturer, Notification, dialog, powerMonitor, powerSaveBlocker, Tray, Menu } from 'electron';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import pty from '@lydell/node-pty';
import fs from 'fs';
import { spawn } from 'child_process';
import { Dock } from './dock.js';
import { registerApps } from './apps.js';
import { renderCheck } from './rendercheck.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const ORIGIN = 'http://127.0.0.1:4790';
const PART = 'persist:velo-web'; // ที่เก็บการล็อกอินของช่องเว็บ (แยกจากข้อมูล VeloAgent)

process.env.VELO_EMBEDDED = '1';

// ล้างตัวแปรของ "เซสชัน Claude Code ที่เปิด VeloAgent ขึ้นมา" (เช่น ตอนรีสตาร์ตจากหน้าต่าง Claude Code)
// ถ้าหลุดเข้าไป Claude Code ในช่องจะคิดว่าเป็นเซสชันลูก → ไม่บันทึกประวัติแชท (ย้อนกลับมาแก้ต่อไม่ได้) และเชื่อมไปหาเซสชันอื่น
// เก็บไว้เฉพาะค่าตั้งค่าที่ผู้ใช้ตั้งเอง เช่น CLAUDE_CODE_GIT_BASH_PATH, CLAUDE_CODE_USE_*
for (const k of Object.keys(process.env)) {
  if (/^(CLAUDECODE|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_AGENT_SDK_VERSION)$/.test(k) ||
      (/^CLAUDE_CODE_/.test(k) && !/^CLAUDE_CODE_(GIT_BASH_PATH|USE_|MAX_OUTPUT_TOKENS|API_KEY_HELPER|DISABLE_|SKIP_)/.test(k))) {
    delete process.env[k];
  }
}
app.setAppUserModelId('VeloAgent');

// ไอคอนบนแถบงาน: Windows ใช้ไอคอนจาก shortcut ที่มี AppUserModelID เดียวกับแอป
// ถ้าไม่มี (เช่น เปิดจากคำสั่ง/สคริปต์) จะขึ้นไอคอนอะตอมของ electron.exe → สร้าง/อัปเดต shortcut ให้ผูก ID นี้เสมอ
function ensureShortcuts() {
  if (process.platform !== 'win32') return;
  const opts = {
    target: path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'wscript.exe'),
    args: `"${path.join(ROOT, 'VeloAgent.vbs')}"`,
    cwd: ROOT,
    icon: path.join(ROOT, 'VeloAgent.ico'),
    iconIndex: 0,
    description: 'VeloAgent',
    appUserModelId: 'VeloAgent',
  };
  const links = [path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'VeloAgent.lnk')];
  const desktop = path.join(app.getPath('desktop'), 'VeloAgent.lnk');
  if (fs.existsSync(desktop)) links.push(desktop); // มีอยู่แล้วเท่านั้น — ไม่สร้างไอคอนเพิ่มบนเดสก์ท็อปเอง
  // shortcut อื่นใน Start Menu ที่แอบใช้ ID เดียวกัน (เช่น Electron.lnk ที่ชี้ไป electron.exe เปล่าๆ) ทำให้ Windows
  // หยิบไอคอนอะตอมมาใช้ → ย้ายไปถังขยะ (กู้คืนได้)
  const programs = path.dirname(links[0]);
  try {
    for (const name of fs.readdirSync(programs)) {
      if (!name.toLowerCase().endsWith('.lnk') || name.toLowerCase() === 'veloagent.lnk') continue;
      const full = path.join(programs, name);
      try {
        const l = shell.readShortcutLink(full);
        if (l.appUserModelId === opts.appUserModelId) shell.trashItem(full).catch(() => {});
      } catch { /* ไม่ใช่ shortcut ที่อ่านได้ */ }
    }
  } catch { /* ignore */ }
  for (const lnk of links) {
    try {
      const cur = fs.existsSync(lnk) ? shell.readShortcutLink(lnk) : null;
      if (cur && cur.appUserModelId === opts.appUserModelId && cur.icon === opts.icon && cur.target.toLowerCase() === opts.target.toLowerCase()) continue;
      shell.writeShortcutLink(lnk, cur ? 'update' : 'create', opts);
    } catch (e) { console.error('shortcut', lnk, e.message); }
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

let win = null;
const views = new Map(); // paneId -> WebContentsView
const terms = new Map(); // paneId -> pty
// หน้าต่างแอปตัวจริงที่ดึงมาวางในช่อง
const dock = new Dock(
  () => Number(win.getNativeWindowHandle().readBigUInt64LE(0)),
  r => {
    const cb = win.getContentBounds();
    const z = win.webContents.getZoomFactor() || 1; // ตำแหน่งจากหน้าจอเป็นหน่วย CSS — แปลงเป็น DIP เผื่อหน้าจอถูกซูม
    return screen.dipToScreenRect(win, { x: Math.round(cb.x + r.x * z), y: Math.round(cb.y + r.y * z), width: Math.round(r.w * z), height: Math.round(r.h * z) });
  },
  id => send('dock:gone', id), // แอปถูกปิด → เอาช่องออก
  () => (win ? screen.getDisplayMatching(win.getBounds()).workAreaSize : { width: 1920, height: 1040 }),
);

// อนุญาตเฉพาะหน้าของ VeloAgent เองให้เรียก IPC (กันเว็บอื่นสั่งเปิด Terminal)
const trusted = e => (e.senderFrame?.url || '').startsWith(ORIGIN);

// รอเซิร์ฟเวอร์พร้อม (ตอนเก็บข้อมูลบน Drive อาจนาน 10–30 วิ ถ้าเน็ตช้า) — เดิมรอแค่ 15 วิ แล้วโหลดหน้าไม่ขึ้น
async function waitServer() {
  for (let i = 0; i < 360; i++) {
    try { const r = await fetch(`${ORIGIN}/api/ping`, { method: 'POST' }); if (r.ok) return; } catch { /* not yet */ }
    await new Promise(r => setTimeout(r, 250));
  }
}

// หน้า "กำลังเปิด…" แสดงทันทีที่กดไอคอน (ก่อนหน้านี้หน้าต่างไม่โผล่จนกว่าเซิร์ฟเวอร์+Drive จะพร้อม → ผู้ใช้กดซ้ำหลายครั้ง)
const SPLASH = `<!doctype html><meta charset="utf-8"><title>VeloAgent</title>
<style>html,body{margin:0;height:100%;background:#0B0F17;color:#94A3B8;font:13px Inter,"Segoe UI","Leelawadee UI",sans-serif}
body{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;text-align:center}
b{color:#F8FAFC;font-size:20px;font-weight:600;letter-spacing:-.01em}
.l{width:220px;height:2px;background:#1E293B;border-radius:2px;overflow:hidden}.l::before{content:"";display:block;width:60px;height:100%;background:#3B82F6;border-radius:2px;animation:m 1.1s ease-in-out infinite alternate}
@keyframes c{50%{opacity:0}}@keyframes m{from{transform:translateX(0)}to{transform:translateX(160px)}}</style>
<b>VeloAgent</b><div class="l"></div><div>กำลังเปิด…</div>`;

function cleanUA(ua) {
  return ua.replace(/\s*(Electron|VeloAgent|veloagent)\/[\d.]+/gi, '');
}

// เปิดเครื่อง/ล็อกอิน Windows → เปิด VeloAgent แบบเบื้องหลัง (ไม่มีหน้าต่าง) เพื่อทำคิวงานต่อ — ปิดได้ด้วย settings.bgStart = false
const BG = process.argv.includes('--background');
function ensureStartup() {
  if (process.platform !== 'win32') return;
  const lnk = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'VeloAgent (background).lnk');
  let on = true;
  try { on = JSON.parse(fs.readFileSync(path.join(app.getPath('appData'), 'VeloAgent', 'settings.json'), 'utf-8')).bgStart !== false; } catch { /* ค่าเริ่มต้น: เปิด */ }
  try {
    if (!on) { if (fs.existsSync(lnk)) fs.unlinkSync(lnk); return; }
    shell.writeShortcutLink(lnk, fs.existsSync(lnk) ? 'update' : 'create', {
      target: path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'wscript.exe'),
      args: `"${path.join(ROOT, 'VeloAgent.vbs')}" --background`, cwd: ROOT,
      icon: path.join(ROOT, 'VeloAgent.ico'), iconIndex: 0, description: 'VeloAgent (ทำคิวงานเบื้องหลัง)', appUserModelId: 'VeloAgent',
    });
  } catch (e) { console.error('startup shortcut', e.message); }
}
globalThis.veloStartup = ensureStartup; // เปลี่ยนค่าในหน้าตั้งค่าแล้วเรียกใหม่ได้

function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) { win.maximize(); win.show(); }
  win.focus();
}
// ไอคอนที่ถาดนาฬิกา: เห็นว่า VeloAgent ทำงานเบื้องหลังอยู่ · กดเพื่อเปิด / ออก
let tray = null;
function ensureTray() {
  if (tray) return;
  try {
    tray = new Tray(path.join(ROOT, 'VeloAgent.ico'));
    tray.setToolTip('VeloAgent — ทำงานเบื้องหลัง');
    tray.setContextMenu(Menu.buildFromTemplate([{ label: 'เปิด VeloAgent', click: showWindow }, { type: 'separator' }, { label: 'ออกจากโปรแกรม', click: () => app.quit() }]));
    tray.on('click', showWindow);
  } catch (e) { console.error('tray', e.message); }
}
// แจ้งเตือนบนเครื่อง (ใช้ได้แม้หน้าต่างซ่อน) — กดแล้วเปิดหน้างานนั้นให้ตรวจรับ
globalThis.veloNotify = (title, body, taskId) => {
  try {
    if (!Notification.isSupported()) return;
    const n = new Notification({ title: title || 'VeloAgent', body: body || '', icon: path.join(ROOT, 'public', 'icon.png') });
    n.on('click', () => {
      showWindow();
      if (taskId && /^[\w-]+$/.test(taskId)) win?.webContents.executeJavaScript(`typeof openTaskFromNotice === 'function' && openTaskFromNotice('${taskId}')`).catch(() => {});
    });
    n.show();
    if (win && !win.isFocused()) win.flashFrame(true);
  } catch { /* ignore */ }
};

function send(channel, ...args) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args);
}

app.on('second-instance', () => showWindow()); // กดไอคอน VeloAgent ตอนที่ทำงานเบื้องหลังอยู่ = เปิดหน้าต่างขึ้นมา

app.whenReady().then(async () => {
  ensureShortcuts();
  ensureStartup();
  if (BG) ensureTray();
  const ses = session.fromPartition(PART);
  ses.setUserAgent(cleanUA(ses.getUserAgent()));

  win = new BrowserWindow({
    width: 1500, height: 950, show: false,
    backgroundColor: '#0f1117', title: 'VeloAgent',
    icon: path.join(ROOT, 'VeloAgent.ico'),
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: false },
  });
  win.once('ready-to-show', () => { if (!BG) { win.maximize(); win.show(); } }); // เบื้องหลัง: ไม่โชว์หน้าต่าง
  // ปิดหน้าต่าง (✕) ตอนที่ยังมีงานในคิว = ซ่อนไว้แล้วทำต่อเบื้องหลัง (ไม่ปิดโปรแกรม) · ไม่มีงาน = ปิดตามปกติ
  win.on('close', e => {
    if (app._veloQuitting || !globalThis.veloHasWork?.()) return;
    e.preventDefault();
    win.hide();
    ensureTray();
    if (!app._veloBgNoticed) { app._veloBgNoticed = true; globalThis.veloNotify?.('VeloAgent ทำงานต่อเบื้องหลัง', 'ยังมีงานในคิว — เสร็จแล้วจะแจ้งเตือน · กดไอคอนที่ถาดนาฬิกาเพื่อเปิด'); }
  });
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  // ล็อกหน้าจอ VeloAgent ไว้ที่ 100% (กันปุ่มลัดซูมที่ตั้งใจส่งให้แอปอื่นมาย่อหน้าจอ VeloAgent)
  win.webContents.on('before-input-event', (ev, input) => {
    if ((input.control || input.meta) && ['-', '=', '+', '0', 'Minus', 'Equal', 'Digit0', 'NumpadAdd', 'NumpadSubtract', 'Numpad0'].includes(input.key) ) ev.preventDefault();
  });
  win.webContents.on('zoom-changed', () => win.webContents.setZoomFactor(1));
  win.webContents.on('did-finish-load', () => { win.webContents.setZoomFactor(1); win.webContents.setVisualZoomLevelLimits(1, 1); });
  win.on('closed', () => { win = null; });
  win.on('focus', () => win.flashFrame(false));
  // หน้าต่างแอปที่ Dock ไว้ ไหลตาม VeloAgent
  for (const ev of ['move', 'resize', 'restore', 'maximize', 'unmaximize']) win.on(ev, () => { dock.suspended = false; dock.reapplyAll(); });
  win.on('minimize', () => { dock.suspended = true; dock.hideAll(); });
  // (7) ย้ายจอ / เปลี่ยนขนาดการแสดงผล → วัดขอบหน้าต่างใหม่
  screen.on('display-metrics-changed', () => { dock.resetInsets(); dock.reapplyAll(); });
  // (4) แอปที่ซ่อนอยู่ถูกเปิดจากทางอื่น → พา VeloAgent ขึ้นมาและสลับไปที่ช่องนั้น
  dock.onSurface = id => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } send('dock:surface', id); };

  // โชว์หน้าต่างพร้อมหน้า "กำลังเปิด…" ก่อน แล้วค่อยเริ่มเซิร์ฟเวอร์ (เชื่อม Drive ฯลฯ) — โหลดหน้าจริงเมื่อพร้อม
  win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(SPLASH));
  // ศูนย์คุมงานใช้ดูว่าผู้ใช้ไม่ได้แตะเครื่องมากี่วินาที (โหมด 'ตอนฉันไม่อยู่')
  globalThis.veloIdleSeconds = () => powerMonitor.getSystemIdleTime();
  globalThis.veloRenderCheck = renderCheck;
  globalThis.veloCaptureScreen = async outPath => {
    const disp = screen.getPrimaryDisplay();
    const sz = disp.size;
    const sf = disp.scaleFactor || 1;
    const w = Math.round(sz.width * sf), h = Math.round(sz.height * sf);
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: w, height: h } });
    const src = sources[0];
    if (!src || src.thumbnail.isEmpty()) throw new Error('screen capture empty');
    const buf = src.thumbnail.toPNG();
    if (outPath) { fs.mkdirSync(path.dirname(outPath), { recursive: true }); fs.writeFileSync(outPath, buf); }
    const imgSz = src.thumbnail.getSize();
    return { path: outPath || null, width: imgSz.width, height: imgSz.height, logicalWidth: sz.width, logicalHeight: sz.height, scaleFactor: sf, base64: buf.toString('base64') };
  };
  // ศูนย์คุมงานทำงานในโปรเซสหลัก — พับ/ซ่อนหน้าต่างได้ งานไม่หยุด; แต่ถ้าคอมเข้าโหมด Sleep ทุกอย่างหยุด → กันไว้ตอนมีภารกิจ
  let awakeId = null;
  globalThis.veloKeepAwake = on => {
    if (on && awakeId == null) awakeId = powerSaveBlocker.start('prevent-app-suspension');
    else if (!on && awakeId != null) { powerSaveBlocker.stop(awakeId); awakeId = null; }
  };
  await import(pathToFileURL(path.join(ROOT, 'server.js')).href);
  await waitServer();
  if (win) win.loadURL(`${ORIGIN}/`);
});

app.on('window-all-closed', () => app.quit());
process.on('uncaughtException', err => {
  console.error('uncaught', err);
  try { dock.releaseAll(); } catch { /* ignore */ }
});
// ให้เซิร์ฟเวอร์สั่งปิดโปรแกรมแบบปกติได้ (คืนหน้าต่างแอป + บันทึกข้อมูลก่อนปิด)
globalThis.veloAppQuit = () => app.quit();
// รีสตาร์ทเพื่อโหลดโค้ดใหม่ (POST /api/app/restart)
globalThis.veloAppRestart = () => { app.relaunch(); app.quit(); };
// เปิดแบบเบื้องหลังแล้วไม่มีงาน (หรืองานหมดแล้ว) และหน้าต่างไม่ได้เปิด → ปิดตัวเองหลังว่าง 5 นาที (ไม่กินเครื่องเปล่า ๆ)
let idleMin = 0;
setInterval(() => {
  const hidden = !win || !win.isVisible();
  idleMin = hidden && globalThis.veloHasWork && !globalThis.veloHasWork() ? idleMin + 1 : 0;
  if (idleMin >= 5 && (BG || tray)) app.quit();
}, 60_000).unref();

app.on('before-quit', async e => {
  app._veloQuitting = true;
  if (app._veloFlushed) return;
  e.preventDefault();
  app._veloFlushed = true;
  for (const p of terms.values()) { try { p.kill(); } catch { /* ignore */ } }
  try { dock.closeAll(); } catch { /* ignore */ } // ปิดแอปที่เรียกมาไว้ในช่องไปพร้อมกัน (ไม่ให้ค้างบนจอ)
  try { await globalThis.veloShutdown?.(false); } catch { /* ignore */ }
  app.quit();
});

// ---------------- ช่องเว็บ ----------------
ipcMain.handle('web:open', (e, id, url) => {
  if (!trusted(e) || !win) return false;
  if (views.has(id)) return true;
  const view = new WebContentsView({ webPreferences: { partition: PART, sandbox: true, contextIsolation: true } });
  view.setBackgroundColor('#ffffff');
  view.setVisible(false);
  win.contentView.addChildView(view);
  const wc = view.webContents;
  // ป๊อปอัปล็อกอิน (Google / Anthropic) เปิดเป็นหน้าต่างย่อยที่ใช้ที่เก็บเดียวกัน ส่วนลิงก์อื่นเปิดในเบราว์เซอร์ปกติ
  wc.setWindowOpenHandler(({ url: u }) => {
    if (/accounts\.google\.com|google\.com\/(signin|o\/oauth)|claude\.ai|anthropic\.com|appleid\.apple\.com|login\.microsoftonline/i.test(u)) {
      return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, width: 520, height: 720, webPreferences: { partition: PART } } };
    }
    shell.openExternal(u);
    return { action: 'deny' };
  });
  wc.on('page-title-updated', (_ev, title) => send('web:title', id, title));
  wc.on('page-favicon-updated', (_ev, icons) => { if (icons?.[0]) send('web:favicon', id, icons[0]); });
  wc.on('did-navigate', (_ev, u) => send('web:url', id, u));
  wc.loadURL(url);
  views.set(id, view);
  return true;
});

ipcMain.on('web:layout', (e, rects) => {
  if (!trusted(e)) return;
  const seen = new Set();
  for (const r of rects) {
    if (dock.docks.has(r.id)) {
      const ok = r.visible && r.w > 20 && r.h > 20;
      if (dock.place(r.id, ok ? r : null, ok) === 'gone') send('dock:gone', r.id);
      continue;
    }
    const v = views.get(r.id);
    if (!v) continue;
    seen.add(r.id);
    if (r.visible && r.w > 20 && r.h > 20) {
      v.setBounds({ x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.w), height: Math.round(r.h) });
      // ย่อการแสดงผลอัตโนมัติ: ให้เว็บ "เห็น" ความกว้างราว 1280px เหมือนจอคอม (แถบด้านข้างจะไม่ใหญ่เกินจริง)
      const autoZoom = Math.max(0.6, Math.min(1, r.w / 1280));
      const z = v._zoomManual ?? autoZoom;
      if (Math.abs((v._zoom || 1) - z) > 0.01) {
        v.webContents.setZoomFactor(z);
        v._zoom = z;
        send('web:zoom', r.id, Math.round(z * 100), v._zoomManual == null);
      }
      v.setVisible(true);
      v._veloVisible = true;
    } else { v.setVisible(false); v._veloVisible = false; }
  }
  for (const [id, v] of views) if (!seen.has(id)) { v.setVisible(false); v._veloVisible = false; }
});

ipcMain.handle('web:close', (e, id) => {
  if (!trusted(e)) return;
  const v = views.get(id);
  if (!v) return;
  win?.contentView.removeChildView(v);
  v.webContents.close();
  views.delete(id);
});

ipcMain.handle('web:zoom', (e, id, action) => {
  if (!trusted(e)) return;
  const v = views.get(id);
  if (!v) return;
  if (action === 'auto') v._zoomManual = null;
  else {
    const cur = v._zoomManual ?? v._zoom ?? 1;
    v._zoomManual = Math.max(0.4, Math.min(1.5, Math.round((cur + (action === 'in' ? 0.1 : -0.1)) * 10) / 10));
    v.webContents.setZoomFactor(v._zoomManual);
    v._zoom = v._zoomManual;
  }
  send('web:zoom', id, Math.round((v._zoomManual ?? v._zoom ?? 1) * 100), v._zoomManual == null);
});

ipcMain.handle('web:nav', (e, id, action) => {
  if (!trusted(e)) return;
  const wc = views.get(id)?.webContents;
  if (!wc) return;
  if (action === 'reload') wc.reload();
  if (action === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
});

// วางข้อความลงช่องพิมพ์ของเว็บแชท (และกดส่งถ้าขอ) — ทำเฉพาะเมื่อผู้ใช้กดปุ่มใน VeloAgent
ipcMain.handle('web:inject', async (e, id, text, autoSend) => {
  if (!trusted(e)) return { ok: false };
  const v = views.get(id);
  if (!v) return { ok: false };
  const wc = v.webContents;
  if (wc.isLoading()) await new Promise(r => wc.once('did-stop-loading', r));
  const focusJs = `(() => {
    const sel = ['div.ProseMirror[contenteditable="true"]', 'rich-textarea [contenteditable="true"]', '[contenteditable="true"][role="textbox"]', 'div[contenteditable="true"]', 'textarea'];
    for (const s of sel) { const el = document.querySelector(s); if (el && el.offsetParent !== null) { el.focus(); return true; } }
    return false; })()`;
  let ok = false;
  for (let i = 0; i < 20 && !ok; i++) {
    ok = await wc.executeJavaScript(focusJs).catch(() => false);
    if (!ok) await new Promise(r => setTimeout(r, 500));
  }
  if (!ok) return { ok: false };
  const prev = clipboard.readText();
  clipboard.writeText(text);
  wc.focus();
  wc.paste();
  await new Promise(r => setTimeout(r, 700));
  clipboard.writeText(prev);
  if (autoSend) {
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
    wc.sendInputEvent({ type: 'char', keyCode: '\r' });
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
  }
  return { ok: true };
});

// อ่านข้อความบนหน้าเว็บ (อ่านอย่างเดียว — ใช้สรุปความคืบหน้า)
ipcMain.handle('web:readText', async (e, id) => {
  if (!trusted(e)) return '';
  const wc = views.get(id)?.webContents;
  if (!wc) return '';
  return wc.executeJavaScript('document.body ? document.body.innerText.slice(-15000) : ""').catch(() => '');
});

// อ่านคำตอบล่าสุดของ AI บนหน้าแชท + ลิงก์ในคำตอบ + สถานะกำลังพิมพ์ (อ่านอย่างเดียว)
const READ_RESPONSE_JS = `(() => {
  const h = location.host;
  let nodes = [];
  if (h.includes('gemini.google.com')) nodes = [...document.querySelectorAll('model-response')];
  else if (h.includes('claude.ai')) nodes = [...document.querySelectorAll('.font-claude-response, [data-is-streaming]')];
  else if (h.includes('aistudio.google.com')) nodes = [...document.querySelectorAll('ms-chat-turn .chat-turn-container.model, ms-chat-turn')];
  const busy = !!document.querySelector('[data-is-streaming="true"], button[aria-label*="Stop" i], button[aria-label*="หยุด"], mat-icon[fonticon="stop"], .stop-icon');
  const last = nodes[nodes.length - 1];
  if (!last) return { text: '', links: [], busy, count: 0 };
  const links = [...new Set([...last.querySelectorAll('a[href^="http"]')].map(a => a.href))];
  return { text: (last.innerText || '').trim(), links, busy, count: nodes.length };
})()`;
ipcMain.handle('web:readResponse', async (e, id) => {
  if (!trusted(e)) return null;
  const wc = views.get(id)?.webContents;
  if (!wc) return null;
  return wc.executeJavaScript(READ_RESPONSE_JS).catch(() => null);
});

// ภาพย่อของช่องเว็บ (สำหรับแถบเลือกช่องแบบสไลด์)
ipcMain.handle('web:capture', async (e, id) => {
  if (!trusted(e)) return null;
  const v = views.get(id);
  if (!v || !v._veloVisible) return null;
  try {
    const img = await v.webContents.capturePage();
    if (img.isEmpty()) return null;
    return img.resize({ width: 360, quality: 'good' }).toDataURL();
  } catch { return null; }
});

// เปิด Antigravity IDE (โปรแกรมจริง) ที่โฟลเดอร์งาน — IDE ฝังเป็นช่องไม่ได้ จึงเปิดเป็นหน้าต่างของมันเอง
ipcMain.handle('app:openIde', (e, dir) => {
  if (!trusted(e)) return false;
  const ide = path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Antigravity IDE', 'Antigravity IDE.exe');
  if (!fs.existsSync(ide)) return false;
  const args = dir && fs.existsSync(dir) ? [dir] : [];
  spawn(ide, args, { detached: true, stdio: 'ignore' }).unref();
  return true;
});

// ---------------- แถบเครื่องมือ: เปิดแอปตัวจริงเต็มจอ ----------------
app.whenReady().then(() => registerApps(trusted));

// ---------------- ช่องแอปตัวจริง (Dock — เลิกใช้แล้ว เก็บไว้เพื่อคืนหน้าต่างที่ค้าง) ----------------
ipcMain.handle('dock:open', async (e, id, opts) => {
  if (!trusted(e)) return { ok: false };
  try {
    const r = await dock.open(id, opts);
    // Antigravity IDE: ส่งคำสั่งเริ่มงานเข้าแชทของ IDE ด้วยคำสั่ง "chat" ของตัว IDE เอง
    if (opts.app === 'antigravity' && opts.kickoff && opts.folder) {
      const cli = path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Antigravity IDE', 'bin', 'antigravity-ide.cmd');
      if (fs.existsSync(cli)) {
        setTimeout(() => spawn('cmd.exe', ['/d', '/c', `"${cli}" chat "${opts.kickoff.replace(/"/g, "'")}"`], { cwd: opts.folder, detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true }).unref(), 3000);
      }
    }
    return { ok: true, title: r.title };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

// ปุ่ม ✕ ของช่อง = ปิดแอปนั้นด้วย (เดิมแค่ปล่อยหน้าต่างออกมาค้างบนจอ)
ipcMain.handle('dock:close', (e, id) => { if (trusted(e)) dock.close(id); });
const COMBOS = { copyLast: [0x11, 0x10, 0x43] }; // Ctrl+Shift+C
ipcMain.handle('dock:combo', (e, id, name) => (trusted(e) && COMBOS[name] ? dock.combo(id, COMBOS[name]) : false));
// เรียกผู้ใช้: ไอคอนบนแถบงานกะพริบ + แจ้งเตือนของ Windows
ipcMain.handle('app:attention', (e, title, body) => {
  if (!trusted(e) || !win) return;
  if (!win.isFocused()) win.flashFrame(true);
  try { if (Notification.isSupported()) new Notification({ title: title || 'VeloAgent', body: body || '', icon: path.join(ROOT, 'public', 'icon.png') }).show(); } catch { /* ignore */ }
});
ipcMain.handle('app:reset', e => {
  if (!trusted(e)) return false;
  dock.releaseAll();
  for (const [id, v] of views) { try { win?.contentView.removeChildView(v); v.webContents.close(); } catch { /* ignore */ } views.delete(id); }
  for (const [id, p] of terms) { try { p.kill(); } catch { /* ignore */ } terms.delete(id); }
  return true;
});
ipcMain.handle('dock:zoom', (e, id, action) => (trusted(e) ? dock.zoom(id, action) : false));

// วางข้อความลงแอป: ใส่คลิปบอร์ด → โฟกัสหน้าต่าง → Ctrl+V (และ Enter)
ipcMain.handle('dock:paste', async (e, id, text, autoSend) => {
  if (!trusted(e)) return { ok: false };
  const prev = clipboard.readText();
  clipboard.writeText(text);
  const ok = await dock.paste(id, autoSend);
  setTimeout(() => clipboard.writeText(prev), 1500);
  return { ok };
});

ipcMain.handle('dock:capture', async (e, id) => {
  if (!trusted(e)) return null;
  const hwnd = dock.hwndOf(id);
  if (!hwnd || !dock.docks.get(id)?.visible) return null;
  try {
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 360, height: 225 } });
    const src = sources.find(x => x.id.startsWith(`window:${hwnd}:`));
    return src && !src.thumbnail.isEmpty() ? src.thumbnail.toDataURL() : null;
  } catch { return null; }
});

// อ่านคลิปบอร์ด (ใช้รับคำตอบที่ผู้ใช้กด "คัดลอก" ในแอป)
ipcMain.handle('clip:read', e => (trusted(e) ? clipboard.readText() : ''));

// ---------------- ช่อง Terminal ----------------
ipcMain.handle('term:open', (e, id, opts) => {
  if (!trusted(e)) return false;
  if (terms.has(id)) return true;
  const p = pty.spawn(opts.file || 'powershell.exe', opts.args || [], {
    name: 'xterm-256color',
    cols: opts.cols || 100, rows: opts.rows || 30,
    cwd: opts.cwd || process.env.USERPROFILE,
    env: process.env,
  });
  p.onData(d => send('term:data', id, d));
  p.onExit(({ exitCode }) => { terms.delete(id); send('term:exit', id, exitCode); });
  terms.set(id, p);
  return true;
});
ipcMain.on('term:write', (e, id, data) => { if (trusted(e)) terms.get(id)?.write(data); });
ipcMain.on('term:resize', (e, id, cols, rows) => { if (trusted(e)) { try { terms.get(id)?.resize(cols, rows); } catch { /* ignore */ } } });
ipcMain.handle('term:kill', (e, id) => { if (trusted(e)) { try { terms.get(id)?.kill(); } catch { /* ignore */ } terms.delete(id); } });

// ---------------- ส่งออกเป็น PDF โดยตรง (บันทึกไฟล์โดยตรง ไม่ผ่านหน้าต่างเครื่องพิมพ์) ----------------
ipcMain.handle('pdf:save', async (e, { html, title }) => {
  if (!trusted(e) || !win) return { ok: false, error: 'Unauthorized' };
  const safeName = (title || 'document').replace(/[^\w\s\u0E00-\u0E7F.-]/g, '_').trim() + '.pdf';
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: 'บันทึกเอกสารเป็น PDF',
    defaultPath: path.join(app.getPath('documents'), safeName),
    filters: [{ name: 'PDF Document (*.pdf)', extensions: ['pdf'] }],
  });
  if (canceled || !filePath) return { ok: false, canceled: true };

  const printWin = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: false, contextIsolation: true },
  });

  try {
    const fullHtml = `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>${title || 'PDF'}</title>
  <link rel="stylesheet" href="${ORIGIN}/vendor/katex.min.css">
  <style>
    @page { size: A4; margin: 18mm 15mm; }
    body { font-family: 'Sarabun', 'Segoe UI', system-ui, -apple-system, sans-serif; font-size: 13.5pt; line-height: 1.7; color: #111; background: #fff; margin: 0; padding: 20px; }
    h1, h2, h3, h4 { color: #0f172a; margin-top: 1.1em; margin-bottom: 0.4em; }
    h1 { font-size: 19pt; border-bottom: 2px solid #3b82f6; padding-bottom: 6px; }
    h2 { font-size: 15pt; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; }
    p { margin: 0.8em 0; }
    .math-block { margin: 1em 0; text-align: center; }
    .katex-display { margin: 0.8em 0 !important; }
    .katex { font-size: 1.18em !important; color: #000; }
    table { width: 100%; border-collapse: collapse; margin: 1.2em 0; }
    th, td { border: 1px solid #cbd5e1; padding: 7px 11px; text-align: left; }
    th { background: #f8fafc; font-weight: 600; }
    pre { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 10px 12px; font-size: 11pt; overflow-x: auto; }
    code { font-family: 'Consolas', 'Courier New', monospace; background: #f1f5f9; padding: 2px 5px; border-radius: 4px; font-size: 11pt; }
    ol, ul { padding-left: 24px; margin: 0.8em 0; }
    li { margin-bottom: 0.35em; }
    .doc-head { border-bottom: 1px solid #cbd5e1; padding-bottom: 8px; margin-bottom: 18px; display: flex; justify-content: space-between; align-items: baseline; }
    .doc-title { font-size: 17pt; font-weight: bold; color: #1e293b; }
    .doc-date { font-size: 10pt; color: #64748b; }
    .codeblock { margin: 12px 0; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden; }
    .codeblock .bar { background: #f1f5f9; padding: 4px 10px; font-size: 10pt; color: #64748b; border-bottom: 1px solid #e2e8f0; }
    .codeblock .bar button { display: none; }
  </style>
</head>
<body>
  <div class="doc-head">
    <div class="doc-title">${title || 'PDF'}</div>
    <div class="doc-date">${new Date().toLocaleString('th-TH')} · VeloAgent</div>
  </div>
  <div class="doc-body">${html}</div>
</body>
</html>`;

    await printWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(fullHtml)}`);
    await new Promise(r => setTimeout(r, 450));
    const pdfBuffer = await printWin.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      margins: { top: 0.6, bottom: 0.6, left: 0.6, right: 0.6 },
    });
    await fs.promises.writeFile(filePath, pdfBuffer);
    return { ok: true, filePath };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    try { printWin.destroy(); } catch { /* ignore */ }
  }
});

// ---------------- ส่งออกเป็น DOCX โดยตรง ----------------
ipcMain.handle('docx:save', async (e, { buffer, title }) => {
  if (!trusted(e) || !win) return { ok: false, error: 'Unauthorized' };
  const safeName = (title || 'document').replace(/[^\w\s\u0E00-\u0E7F.-]/g, '_').trim() + '.docx';
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: 'บันทึกเอกสารเป็น Word (.docx)',
    defaultPath: path.join(app.getPath('documents'), safeName),
    filters: [{ name: 'Word Document (*.docx)', extensions: ['docx'] }],
  });
  if (canceled || !filePath) return { ok: false, canceled: true };
  try {
    const data = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    await fs.promises.writeFile(filePath, data);
    return { ok: true, filePath };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
