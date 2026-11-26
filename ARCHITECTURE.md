# VeloAgent — สถาปัตยกรรมและระบบการทำงาน (เวอร์ชันปัจจุบัน)

> **เวอร์ชันแพ็กเกจ:** `0.4.0` (Node.js ESM + Electron `45.3.2`)  
> **ที่ตั้งซอร์สโค้ด:** `C:\Users\HP\VeloAgent\`  
> **พอร์ตเซิร์ฟเวอร์ภายในเครื่อง:** `http://127.0.0.1:4790`

---

## 1. ภาพรวมสถาปัตยกรรมระบบ

VeloAgent ทำงานแบบ **Single-Process Desktop Hub** โดย Electron Main Process โหลด HTTP Server (`server.js`) ขึ้นมาในโปรเซสเดียวกัน ไม่ใช้เว็บเฟรมเวิร์กภายนอก (Node.js `http` ล้วน + Vanilla JS ฝั่งหน้าจอ)

```
VeloAgent.vbs (WScript launcher — ล้าง ELECTRON_RUN_AS_NODE, รันแบบซ่อนคอนโซล)
 └─ electron/main.js (Electron Main Process, SingleInstanceLock, Tray, Background Autostart)
     ├─ import server.js (HTTP Server 127.0.0.1:4790)
     │   ├─ lib/config.js        ตั้งค่า (settings.json), ความลับ (DPAPI via crypt32.dll), paths
     │   ├─ lib/storage.js       LocalStore / DriveStore / Repo (Outbox + Mirror บน D:\VeloAgentData)
     │   ├─ lib/providers.js     เชื่อมต่อ AI: Claude CLI, Gemini API, Antigravity (agy.exe), Ollama
     │   ├─ lib/codex.js         เชื่อมต่อ ChatGPT (codex.exe)
     │   ├─ lib/engine.js        แชทหลัก, ส่งต่อบริบทข้ามค่าย, failover, ระบบความจำ (Memory)
     │   ├─ lib/assistant.js     โหมดผู้ช่วยอัจฉริยะ (วางแผน → ค้นคว้า → brief → ตรวจ/แก้)
     │   ├─ lib/conductor.js     ศูนย์คุมงานอัตโนมัติ (คิวภารกิจ, แบ่งงาน 3 ระดับ, ตรวจคุณภาพ, กู้คืนงานค้าง)
     │   ├─ lib/apibuilder.js    ตัวสร้างงานผ่าน Gemini API (Function Calling + Multimodal Computer Use)
     │   ├─ lib/agybuilder.js    ตัวสร้างงานผ่าน Antigravity CLI (agy.exe)
     │   ├─ lib/computer.js      โหมดควบคุมคอมพิวเตอร์ (จับภาพจอ, จัดการหน้าต่าง, เปิดแอป/SPSS/เบราว์เซอร์, เมาส์/คีย์บอร์ด, Shell)
     │   ├─ lib/computer-cli.mjs CLI สำหรับให้ Claude Code / agy สั่งควบคุมเครื่องผ่าน Bash
     │   ├─ lib/hwguard.js       ดูแลฮาร์ดแวร์ (หลบให้โปรแกรมอื่นเมื่อ GPU/RAM สูง, ลด priority Ollama ผ่าน Win32 API)
     │   ├─ lib/quota.js         ติดตามโควตาและสัญญาณชีพการทำงานจริงของ AI (activityState / pulse)
     │   ├─ lib/verify.js        ด่านพิสูจน์งาน (ตรวจ syntax, JSON, ลิงก์ไฟล์, รันหน้าเว็บจริง)
     │   ├─ lib/checkpoint.js    จุดบันทึกและย้อนกลับด้วย Git ในโฟลเดอร์งาน
     │   ├─ lib/pyenv.js         Python กลาง (%LOCALAPPDATA%\VeloAgent\pyenv) สำหรับสร้าง Word/PDF/Excel/PPTX/กราฟ
     │   ├─ lib/illustrate.js    สร้างภาพประกอบตาม manifest (images.json)
     │   ├─ lib/works.js         จัดหมวดและอัปโหลดชิ้นงานขึ้น Google Drive (ชิ้นงาน/<หมวด>/)
     │   ├─ lib/builders.js      สแกนไฟล์งาน, ตัวเฝ้าดูไฟล์ (Observer), เปิดเทอร์มินัล/แอป
     │   ├─ lib/claudetools.js   เลือก MCP/Skill เฉพาะงานที่ต้องใช้
     │   ├─ lib/memexport.js     ส่งออกความจำที่อนุมัติแล้วไป CLAUDE.md / GEMINI.md
     │   ├─ lib/toolsync.js      ซิงก์เครื่องมือ/ค่าตั้งค่าขึ้น Drive
     │   ├─ lib/operator.js      ตีความคำสั่งภาษาพูดในศูนย์คุมงาน
     │   ├─ lib/zip.js           อ่านข้อความจาก .docx / .xlsx / .pdf
     │   └─ lib/i18n.js          ข้อความฝั่งเซิร์ฟเวอร์ (th/en)
     ├─ BrowserWindow            แสดง UI (public/*) + แถบสถานะฮาร์ดแวร์ (#sysMonitorBar)
     ├─ WebContentsView          ช่องเว็บฝังในหน้าต่าง (partition: persist:velo-web)
     ├─ node-pty                 ช่อง Terminal ฝังในหน้าต่าง (xterm.js)
     ├─ electron/dock.js         ควบคุมหน้าต่างแอปตัวจริงด้วย Win32 API (koffi)
     ├─ electron/apps.js         รายการแอปจาก Start Menu + เปิดแอป/ส่งข้อความ
     └─ electron/rendercheck.js  เปิดเว็บตรวจสอบ JS error / layout มือถือ 390px + แคปภาพหน้าจอ
```

---

## 2. ตำแหน่งไฟล์และโครงสร้างพื้นที่เก็บข้อมูล (หลังย้ายไปไดรฟ์ D:)

| ประเภทข้อมูล | ตำแหน่งจริง | หมายเหตุ |
|---|---|---|
| **ซอร์สโค้ดโปรแกรม** | `C:\Users\HP\VeloAgent\` | เก็บไว้ที่ `C:` เพื่อความเร็วในการโหลด |
| **โฟลเดอร์งานทั้งหมด (`WORKSPACE_ROOT`)** | `D:\VeloAgent Workspaces\` | ย้ายจาก `C:\Users\HP\Documents\VeloAgent Workspaces` แล้วทำ Directory Junction เชื่อมไว้ที่เดิม |
| **โมเดล AI ในเครื่อง (Ollama)** | `D:\.ollama\models\` | ย้ายจาก `C:\Users\HP\.ollama` พร้อม Junction และตั้งค่า `OLLAMA_MODELS=D:\.ollama\models` |
| **คิวออฟไลน์ & Mirror (`OUTBOX_DIR`, `MIRROR_DIR`)** | `D:\VeloAgentData\` | สำรองข้อมูลเมื่อ Google Drive ขัดข้อง |
| **การตั้งค่า (`settings.json`)** | `%APPDATA%\VeloAgent\settings.json` | ไม่มีข้อมูลลับ |
| **คีย์ลับ (`secrets.dat`)** | `%APPDATA%\VeloAgent\secrets.dat` | เข้ารหัส Windows DPAPI ผ่าน `crypt32.dll` (`koffi`) |
| **Python กลาง (`pyenv`)** | `%LOCALAPPDATA%\VeloAgent\pyenv\` | ติดตั้ง `python-docx`, `docx2pdf`, `reportlab`, `openpyxl`, `python-pptx`, `matplotlib` |
| **Log เซิร์ฟเวอร์** | `%LOCALAPPDATA%\VeloAgent\server.log` | หมุนไฟล์อัตโนมัติ |
| **พื้นที่เก็บหลัก (`storage: drive`)** | Google Drive โฟลเดอร์ `VeloAgent` | แยกชิ้นงานที่กดรับแล้วไว้ใน `ชิ้นงาน/<หมวด>/` |

---

## 3. ระบบหลักและการทำงาน

### 3.1 ศูนย์คุมงานอัตโนมัติ (`lib/conductor.js`)
เดินคิวภารกิจแบบอัตโนมัติตั้งแต่รับคำสั่งจนได้ชิ้นงานพร้อมส่งมอบ:
1. **รับงานและวางแผน (`planning`):** แนบไฟล์ (ภาพ, PDF, Word, Excel, โค้ด) → Claude/Gemini วิเคราะห์และเขียนแผน + `brief.md`
2. **ประตูอนุมัติ (`approveGate`):** ผู้คุมในเครื่องประเมินแผนและเติมสมมติฐานให้คำถามที่ขาด เพื่อไม่ให้งานหยุดรอผู้ใช้กลางทาง
3. **ค้นคว้า (`researching`):** ค้นคว้าและสรุปลง `research.md`
4. **แบ่งระดับการทำงาน (3 Tiers):**
   - **ระดับ 1 (`t1`):** Gemini วางโครง → Ollama (`qwen3.5:2b` / `deepseek-r1:7b`) เขียนทีละส่วน → Gemini ตรวจ → VeloAgent ประกอบไฟล์ (`md2docx.py`)
   - **ระดับ 2 (`t2`):** Claude วางแผน → Antigravity (`agy.exe`) หรือ Gemini API (`apibuilder.js`) สร้างงาน → Claude ตรวจ
   - **ระดับ 3 (`t3`):** Claude Code (`claude.exe`) สร้าง → ChatGPT (`codex.exe`) ให้ feedback → Claude แก้ → Claude Opus ตรวจให้คะแนน
   - หากระดับล่างทำไม่คืบหน้า หรือตัวหลักติดโควตา/ลิมิต ระบบจะ **ยกระดับ (escalate)** หรือ **สลับตัวสำรอง (failover)** ให้อัตโนมัติทันที
5. **กันค้างและกู้คืนอัตโนมัติ:**
   - ตัดรอบเมื่อเงียบเกิน `SILENT_LIMIT` (12 นาที) แล้วสลับตัวสำรอง
   - `tick()` ตรวจทุก 20 วินาที: หากไม่มีโปรเซสทำงานจริงแต่มีภารกิจค้างในสถานะ `ACTIVE` ระบบจะกู้คืนกลับเข้าคิว (`recover`) ให้อัตโนมัติ
   - กด **สั่งต่อ (`instruct`)** หรือ **ลองใหม่ (`retry`)** จะรีเซ็ต `startedAt`, ตั้ง `forceRun = true` และสั่ง `tick()` ทันที

### 3.2 ระบบทำงานเบื้องหลัง (`electron/main.js`)
- สร้างทางลัด `VeloAgent (background).lnk` ใน Windows Startup (`--background`) เมื่อเปิดเครื่องจะรันแบบซ่อนหน้าต่างพร้อมไอคอนที่ถาดนาฬิกา (System Tray)
- เมื่อกดปิดหน้าต่าง (`✕`) ขณะยังมีงานค้างในคิว (`globalThis.veloHasWork()`) โปรแกรมจะซ่อนลงถาดนาฬิกาและทำงานต่อจนเสร็จ พร้อมแจ้งเตือน Windows (`veloNotify`) และกันเครื่อง Sleep (`powerSaveBlocker`) ระหว่างรันภารกิจ

### 3.3 ระบบตรวจวัดฮาร์ดแวร์และหลีกทาง (`server.js` + `lib/hwguard.js` + `public/sysmon.js`)
- **อ่านค่าโดยตรงผ่าน Native DLL (ไม่เปิด PowerShell/CMD จึงไม่มีหน้าต่าง Run เด้ง):**
  - **GPU:** `nvml.dll` ผ่าน `koffi` (รองรับการสลับโหมดพัก Optimus และ fallback ไป `nvidia-smi.exe` แบบ `windowsHide: true`)
  - **CPU % และความถี่:** `os.cpus()`
  - **อุณหภูมิ CPU:** `pdh.dll` ผ่าน `koffi` อ่าน `\Thermal Zone Information(\_TZ.THRM)\High Precision Temperature`
  - **RAM:** `os.totalmem()` / `os.freemem()`
  - **ลด Priority Ollama:** ใช้ `kernel32.dll` (`CreateToolhelp32Snapshot`) + `os.setPriority()` ผ่าน `koffi`
- แสดงผลบนแถบ `#sysMonitorBar` ด้านบนสุดของหน้าจอ (สีเขียว `<72°C`, เหลือง `72–84°C`, แดง `>=85°C`)

### 3.4 โหมดควบคุมคอมพิวเตอร์เต็มรูปแบบและปลั๊กอิน (`lib/computer.js` + `lib/computer-cli.mjs`)
เปิด-ปิดได้ที่เมนู **ตั้งค่า → โหมดควบคุมคอมพิวเตอร์และปลั๊กอิน** (`settings.computerControl`, `settings.computerPlugins`):
- **ค้นหาและเปิดแอปในเครื่อง:** `findInstalledApps()` สแกน Start Menu + โปรแกรมเฉพาะ (เช่น `IBM SPSS Statistics 25`, `Excel`, `Word`, `Edge`, `Chrome`, `Arduino IDE`, `Git Bash`) และเปิด URL ด้วยโปรไฟล์เบราว์เซอร์หลักที่ผู้ใช้ล็อกอินไว้ (เช่น Canva, GitHub)
- **มองเห็นหน้าจอและควบคุม GUI:** จับภาพหน้าจอ (`desktopCapturer` / `PIL.ImageGrab`), รายการหน้าต่าง (`listWindows`), ดึงโฟกัส (`focusWindow`), คลิก/เลื่อนเมาส์ (`mouseClick`, `mouseScroll`), พิมพ์ข้อความไทย/อังกฤษ (`SendInput` Unicode), และกดคีย์ลัด (`hotkey`)
- **เชื่อมต่อปลั๊กอิน / MCP:** เมื่อเปิด `computerPlugins` Claude Code จะสามารถใช้ MCP server จาก `~/.claude.json` (เช่น `scrapling`, `rea`, หรือปลั๊กอินอื่นที่ติดตั้งเพิ่ม) ร่วมกับสิทธิ์ `Bash` เต็มรูปแบบได้

### 3.5 การป้องกันหน้าต่าง Command Prompt / PowerShell เด้ง
- ถอดการเรียก `powershell.exe` ออกจากจุดที่รันตอนเปิดแอปและรอบวนซ้ำ:
  - DPAPI เข้ารหัส/ถอดรหัสคีย์ลับใน `lib/config.js` → ใช้ `crypt32.dll` ผ่าน `koffi` โดยตรง
  - ค้นหา `codex.exe` ใน `lib/codex.js` → แคชตำแหน่งไว้ใน `codex-path.txt`
  - ลดความสำคัญ Ollama ใน `lib/hwguard.js` → ใช้ `kernel32.dll` ผ่าน `koffi`

---

## 4. ส่วนติดต่อผู้ใช้ (Frontend `public/`)

| ไฟล์ | หน้าที่ |
|---|---|
| `index.html` + `style.css` | โครงสร้างหน้าต่างหลัก (แถบฮาร์ดแวร์บนสุด + แถบข้าง + 6 มุมมอง: แชท, ผู้ช่วยอัจฉริยะ, ศูนย์คุมงาน, พื้นที่ทำงาน, Artifacts, ความจำ, ตั้งค่า) |
| `sysmon.js` | แสดงผล GPU / CPU / RAM แบบเรียลไทม์ + Modal รายละเอียดฮาร์ดแวร์ |
| `app.js` | ตัวจัดการสถานะหลัก (`S`), หน้าแชท, หน้าตั้งค่า (รวมโหมดควบคุมคอมพิวเตอร์), กล่องสั่งงาน `askWithFiles()` |
| `conductor.js` | หน้าศูนย์คุมงาน: กล่องสั่งงาน + แนบไฟล์, การ์ดภารกิจ + ปุ่มเปิดโฟลเดอร์ทุกสถานะ, สถิติและโควตา AI |
| `assistant.js` + `nowstrip.js` + `supervisor.js` | หน้าโหมดผู้ช่วยอัจฉริยะ, แถบสถานะ "ตอนนี้" + ไอคอนสมองตรวจค้าง, สั่งงานต่อพร้อมแนบไฟล์ |
| `workspace.js` + `tools.js` + `guide.js` | ช่อง Terminal (`xterm.js`), ช่องเว็บ, การ Dock แอปจริง, ตัวช่วยแนะนำ |
| `i18n.js` + `i18n-conductor.js` | พจนานุกรมภาษาไทย / อังกฤษ |
