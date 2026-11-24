// VeloAgent — ตรวจหน้าเว็บตอนรันจริงด้วย Electron (ใช้จาก electron/main.js → globalThis.veloRenderCheck)
import { BrowserWindow, session } from 'electron';
import fs from 'fs';
import path from 'path';

// ---------- ตรวจหน้าเว็บที่ตัวสร้างงานทำ "ตอนรันจริง" (ศูนย์คุมงาน / ด่านพิสูจน์งาน) ----------
// เปิดไฟล์ HTML ในหน้าต่างซ่อน (sandbox, ไม่มีสิทธิ์ Node, ห้ามเปลี่ยนหน้า/เปิดหน้าต่างใหม่) ที่ความกว้างจอคอมและมือถือ
// เก็บ: error ของ JS, console.error, ไฟล์ในเครื่องที่โหลดไม่ได้, หน้าว่าง, เนื้อหาล้นจอแนวนอน และภาพหน้าจอ
export async function renderCheck(file, { outDir, widths = [1280, 390], wait = 1800 } = {}) {
  const out = { file, pageErrors: [], consoleErrors: [], failed: [], views: [] };
  const ses = session.fromPartition('velo-rendercheck');
  const failed = new Set();
  ses.webRequest.onErrorOccurred(d => { if (/^file:/i.test(d.url)) failed.add(`${decodeURIComponent(d.url.replace(/^file:\/+/i, '').split(/[?#]/)[0])} (${d.error})`); });
  for (const width of widths) {
    const height = width < 600 ? 844 : 800;
    const w = new BrowserWindow({ show: false, width, height, useContentSize: true, paintWhenInitiallyHidden: true,
      webPreferences: { partition: 'velo-rendercheck', sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
    const wc = w.webContents;
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-navigate', e => e.preventDefault());
    wc.on('console-message', (...a) => {
      const ev = a[0] || {};
      const level = ev.level ?? a[1];
      const message = ev.message ?? a[2];
      if (level === 'error' || level === 3) out.consoleErrors.push(String(message).slice(0, 300));
    });
    try {
      await Promise.race([w.loadFile(file), new Promise((_, rej) => setTimeout(() => rej(new Error('load timeout')), 15000))]);
      await new Promise(r => setTimeout(r, wait));
      const info = await wc.executeJavaScript(`(() => {
        const b = document.body || document.documentElement;
        return { title: document.title, text: (b.innerText || '').trim().length, nodes: b.querySelectorAll('*').length,
          media: b.querySelectorAll('canvas,svg,img,video').length,
          scrollW: document.documentElement.scrollWidth, innerW: window.innerWidth };
      })()`, true);
      const view = { width, ...info, overflowX: info.scrollW > info.innerW + 2 };
      if (outDir) {
        const img = await w.webContents.capturePage();
        if (!img.isEmpty()) {
          fs.mkdirSync(outDir, { recursive: true });
          view.shot = path.join(outDir, `${width < 600 ? 'mobile' : 'desktop'}.png`);
          fs.writeFileSync(view.shot, img.toPNG());
        }
      }
      out.views.push(view);
    } catch (e) {
      out.pageErrors.push(`load failed at ${width}px: ${e.message}`);
    } finally {
      w.destroy();
    }
  }
  // error ที่ไม่ถูกจับ (Uncaught …) ถือเป็นข้อผิดของหน้าเว็บ
  out.consoleErrors = [...new Set(out.consoleErrors)];
  out.pageErrors.push(...out.consoleErrors.filter(m => /uncaught|is not defined|is not a function|cannot read|syntaxerror|typeerror|referenceerror/i.test(m)));
  out.pageErrors = [...new Set(out.pageErrors)];
  out.failed = [...failed];
  ses.webRequest.onErrorOccurred(null);
  return out;
}

