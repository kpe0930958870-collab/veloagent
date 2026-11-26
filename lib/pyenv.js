// VeloAgent — Python กลางสำหรับสร้างไฟล์เอกสาร (Word/PDF/Excel/PowerPoint/กราฟ) ที่เตรียมไว้ล่วงหน้า
// ตัวสร้างงานสำรอง (Gemini API) ใช้ได้ทันทีโดยไม่ต้องสร้าง .venv + pip install ใหม่ทุกงาน (ช้าและเปลือง token)
// อยู่ที่ %LOCALAPPDATA%\VeloAgent\pyenv — สร้างครั้งแรกตอนเปิดโปรแกรม (เบื้องหลัง) แล้วใช้ซ้ำทุกงาน
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { LOCAL_DIR, log } from './config.js';

export const PYENV_DIR = path.join(LOCAL_DIR, 'pyenv');
// python-docx = Word · docx2pdf = แปลง docx→PDF ผ่าน Microsoft Word (ฟอนต์ไทยตรงกับ Word) · reportlab = PDF สำรอง
// openpyxl = Excel · python-pptx = PowerPoint · matplotlib = กราฟ
export const PY_PACKAGES = ['python-docx', 'docx2pdf', 'reportlab', 'openpyxl', 'python-pptx', 'matplotlib'];
const MARKER = path.join(PYENV_DIR, 'velo-packages.json');

export const pyenv = { status: 'idle', error: '', python: null, packages: [] };

export function pyenvPython() {
  const p = path.join(PYENV_DIR, process.platform === 'win32' ? 'Scripts\\python.exe' : 'bin/python');
  return fs.existsSync(p) ? p : null;
}

function run(cmd, args, timeout = 15 * 60_000) {
  return new Promise(resolve => {
    let out = '';
    let p;
    try { p = spawn(cmd, args, { windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8', PIP_DISABLE_PIP_VERSION_CHECK: '1' } }); } catch (e) { return resolve({ code: -1, out: e.message }); }
    const t = setTimeout(() => { try { p.kill(); } catch { /* ignore */ } }, timeout);
    p.stdout.on('data', d => (out += d)); p.stderr.on('data', d => (out += d));
    p.on('error', e => { clearTimeout(t); resolve({ code: -1, out: e.message }); });
    p.on('close', code => { clearTimeout(t); resolve({ code, out: out.slice(-3000) }); });
  });
}

// หา python ของระบบที่ใช้สร้าง venv ได้ (py launcher ก่อน เพราะ python.exe อาจเป็นตัวเปิด Microsoft Store)
async function findSystemPython() {
  for (const [cmd, args] of [['py', ['-3']], ['python', []], ['python3', []]]) {
    const r = await run(cmd, [...args, '-c', 'import sys,venv;print(sys.version_info[:2])'], 60_000);
    if (r.code === 0 && /\(3, \d+\)/.test(r.out)) return [cmd, args];
  }
  return null;
}

let running = null;
// เตรียม Python กลาง (ไม่ทำซ้ำถ้าพร้อมแล้ว) — เรียกได้หลายครั้ง คืน promise เดียวกันขณะกำลังทำ
export function ensurePyEnv({ force = false } = {}) {
  if (running) return running;
  running = (async () => {
    try {
      const have = (() => { try { return JSON.parse(fs.readFileSync(MARKER, 'utf-8')).packages || []; } catch { return []; } })();
      if (!force && pyenvPython() && PY_PACKAGES.every(p => have.includes(p))) {
        Object.assign(pyenv, { status: 'ready', python: pyenvPython(), packages: have, error: '' });
        return pyenv;
      }
      pyenv.status = 'installing';
      if (!pyenvPython()) {
        const sys = await findSystemPython();
        if (!sys) throw new Error('ไม่พบ Python 3 ในเครื่อง (ติดตั้งจาก python.org แล้วเปิดโปรแกรมใหม่)');
        const r = await run(sys[0], [...sys[1], '-m', 'venv', PYENV_DIR], 5 * 60_000);
        if (r.code !== 0 || !pyenvPython()) throw new Error(`สร้าง venv ไม่สำเร็จ: ${r.out.slice(-400)}`);
      }
      const py = pyenvPython();
      const r = await run(py, ['-m', 'pip', 'install', '--upgrade', ...PY_PACKAGES]);
      if (r.code !== 0) throw new Error(`pip install ไม่สำเร็จ: ${r.out.slice(-600)}`);
      fs.writeFileSync(MARKER, JSON.stringify({ packages: PY_PACKAGES, at: new Date().toISOString() }, null, 2));
      Object.assign(pyenv, { status: 'ready', python: py, packages: PY_PACKAGES, error: '' });
      log('pyenv ready', py);
    } catch (e) {
      Object.assign(pyenv, { status: 'error', error: e.message });
      log('pyenv', e.message);
    } finally { running = null; }
    return pyenv;
  })();
  return running;
}
