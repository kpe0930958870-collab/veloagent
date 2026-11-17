# VeloAgent — เอกสารส่งมอบงาน (Handoff)

> สำหรับ AI agent (เช่น Antigravity) หรือนักพัฒนาที่จะทำงานต่อ — อ่านไฟล์นี้ให้จบก่อนแก้โค้ด
> อัปเดตล่าสุด: 2026-11-17 · เวอร์ชัน 0.4.0 · ผู้ใช้ (เจ้าของโปรเจกต์) สื่อสารภาษาไทย ให้ตอบเป็นภาษาไทย

---

## 1. VeloAgent คืออะไร

โปรแกรม Desktop ส่วนตัว (Windows) ที่รวม AI หลายค่ายไว้ในหน้าต่างเดียว โดยใช้ **บัญชีที่ผู้ใช้จ่ายอยู่แล้ว** แทน API key เป็นหลัก

ความสามารถหลัก:

1. **แชทหลายค่าย + สลับโมเดลกลางบทสนทนาโดยไม่ต้องพิมพ์ใหม่** — ระบบส่งบริบทให้โมเดลใหม่เอง (Claude ผ่าน `claude.exe`, Gemini ผ่าน API key, Antigravity ผ่าน `agy.exe`, AI ในเครื่องผ่าน Ollama)
2. **สลับตัวสำรองอัตโนมัติเมื่อติดลิมิต** — ตัวสำรองสุดท้ายคือ AI ในเครื่อง (ไม่ใช้ token)
3. **โหมดผู้ช่วยอัจฉริยะ** — พิมพ์เป้าหมาย → วางแผน → ผู้คุมประเมินแผน → ผู้ใช้อนุมัติ → ค้นคว้า (แอป Gemini ของผู้ใช้) → เทียบแหล่งข้อมูล → เขียน `brief.md` + `research.md` → เปิดตัวสร้างงานพร้อม brief → ผู้คุมตรวจงานและส่งรายการแก้
4. **ช่องแอป (Panes)** — Terminal (Claude Code / agy / PowerShell), เว็บ (AI Studio ฯลฯ) และ **แอปตัวจริงที่ Dock เข้ามาในช่อง** (Claude Desktop, Gemini Desktop, Antigravity IDE, Arduino IDE และโปรแกรมที่ผู้ใช้เพิ่มเอง)
5. **ผู้คุมในเครื่อง (Local supervisor)** — Ollama + `qwen3.5:2b` ประเมินแผน, สรุปความคืบหน้า, ตรวจงานตามเช็กลิสต์, ส่งรายการแก้, บันทึกบทเรียน
6. **ความจำ/ทักษะ** — สกัดบทเรียนจากแชท/งาน (รออนุมัติ) แล้วแนบให้ AI อัตโนมัติเมื่อเกี่ยวข้อง
7. **เก็บข้อมูลบน Google Drive** (หรือในเครื่อง) + API key เข้ารหัสด้วย Windows DPAPI

---

## 2. ตำแหน่งไฟล์และข้อมูล

| อะไร | ที่อยู่ |
|---|---|
| **ซอร์สโค้ดโปรเจกต์** | `C:\Users\HP\VeloAgent\` |
| ทางลัดบนเดสก์ท็อป | `C:\Users\HP\Desktop\VeloAgent.lnk` → `wscript.exe VeloAgent.vbs` |
| การตั้งค่า (ไม่มีความลับ) | `%APPDATA%\VeloAgent\settings.json` |
| ความลับ (Gemini API key, Drive token) — เข้ารหัส DPAPI | `%APPDATA%\VeloAgent\secrets.dat` |
| แคชของ Electron (การล็อกอินช่องเว็บ ฯลฯ) | `%APPDATA%\VeloAgent\` (Partitions, Local Storage, …) |
| ข้อมูลแชท/งาน/ความจำ เมื่อเก็บในเครื่อง | `%LOCALAPPDATA%\VeloAgent\data\` |
| ข้อมูลเมื่อเก็บบน Drive | Google Drive โฟลเดอร์ `VeloAgent` (ปัจจุบันผู้ใช้ตั้งเป็น `storage: drive`) |
| คิวรออัปโหลด Drive ตอนออฟไลน์ | `%LOCALAPPDATA%\VeloAgent\pending\` |
| โฟลเดอร์ทำงานของ CLI | `%LOCALAPPDATA%\VeloAgent\work\` |
| Log ของเซิร์ฟเวอร์ | `%LOCALAPPDATA%\VeloAgent\server.log` (หมุนไฟล์ที่ 1 MB) |
| โฟลเดอร์งานของโหมดผู้ช่วย (brief.md, research.md, review-N.md, ไฟล์ที่ตัวสร้างงานเขียน) | `C:\Users\HP\Documents\VeloAgent Workspaces\<วันที่>_<ชื่อ>_<taskId>\` |
| โมเดล Ollama | `C:\Users\HP\.ollama\models\` |
| ต้นแบบเก่า (เลิกใช้แล้ว ไม่ต้องแตะ) | `C:\Users\HP\Documents\temp-humid-project\esp32-firmware\openbot\` |

> ⚠️ ห้ามย้าย API key / token ไปไว้ในโฟลเดอร์ซอร์สโค้ดหรือบน Drive

---

## 3. วิธีรันและอัปเดต

```powershell
# เปิดแบบโปรแกรม (ปกติ) — หรือกดไอคอนบนเดสก์ท็อป
cd C:\Users\HP\VeloAgent
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue   # สำคัญ! (ดูข้อ 9)
.\node_modules\electron\dist\electron.exe .

# รันเฉพาะเซิร์ฟเวอร์ (ไม่มีหน้าต่าง) สำหรับทดสอบ API
node server.js --no-window        # http://127.0.0.1:4790

# ติดตั้งไลบรารีใหม่ (npm 11 บล็อก install script → electron ต้องดาวน์โหลดเอง)
npm install
node node_modules\electron\install.js

# สร้างไอคอน/ทางลัดบนเดสก์ท็อปใหม่
npm run install-shortcut
```

**การอัปเดตโค้ด:** ไม่มีตัวติดตั้ง — แก้ไฟล์แล้วปิด/เปิดโปรแกรมใหม่ (แก้เฉพาะ `public/*` กด Ctrl+R ได้)

**ปิดโปรแกรมแบบปลอดภัย (ใช้ทุกครั้งก่อนรีสตาร์ท):**
```powershell
Invoke-RestMethod -Method Post http://127.0.0.1:4790/api/app/quit
```
จะคืนหน้าต่างแอปที่ Dock ไว้ + บันทึกข้อมูลก่อนปิด — **ห้าม `Stop-Process -Force` electron** ถ้าไม่จำเป็น (หน้าต่างแอปจะค้างซ่อน — แม้ระบบมี `rescueOrphans()` กู้ได้ตอนเปิดใหม่)

ก่อนรีสตาร์ท ควรเช็กว่าไม่มีข้อมูลค้างเขียน: `GET /api/state` → `storage.pendingWrites` ต้องเป็น 0

---

## 4. สถาปัตยกรรม

```
Electron main (electron/main.js)
 ├─ import server.js  → HTTP server 127.0.0.1:4790 (Node ล้วน, ไม่มี framework)
 │    ├─ lib/engine.js     แชท + ส่งต่อบริบทข้ามค่าย + failover + ความจำ
 │    ├─ lib/assistant.js  โหมดผู้ช่วยอัจฉริยะ + ผู้คุม (ประเมินแผน/ตรวจงาน/สั่งแก้)
 │    ├─ lib/builders.js   สเปกตัวสร้างงาน + ตัวเฝ้าดูไฟล์ (Observer)
 │    ├─ lib/providers.js  claude.exe / Gemini API / agy.exe / Ollama
 │    ├─ lib/storage.js    LocalStore / DriveStore / Repo (แคช + เขียนเป็นชุด)
 │    ├─ lib/config.js     settings + DPAPI secrets + log
 │    └─ lib/i18n.js       ข้อความฝั่งเซิร์ฟเวอร์ (th/en)
 ├─ BrowserWindow → โหลด http://127.0.0.1:4790/ (public/*)
 ├─ WebContentsView  = ช่องเว็บ (partition persist:velo-web)
 ├─ node-pty         = ช่อง Terminal (renderer ใช้ xterm.js)
 ├─ electron/dock.js = Dock หน้าต่างแอปตัวจริงด้วย Win32 API (koffi)
 └─ electron/apps.js = แถบเครื่องมือ: รายการโปรแกรมจาก Start Menu, ไอคอน, เลือก .exe
preload.cjs → window.velo.{web,term,dock,apps,clip,app,reset}  (เฉพาะ origin 127.0.0.1:4790)
```

**ความปลอดภัย:** เซิร์ฟเวอร์ตรวจ `Host` (127.0.0.1/localhost:4790) และ `Origin` ทุกคำขอ; IPC ใน main ตรวจ `senderFrame.url` (ฟังก์ชัน `trusted()`) — ห้ามเปิด CORS `*` และห้ามเปิด IPC ให้ origin อื่น

---

## 5. แผนที่ไฟล์

| ไฟล์ | หน้าที่ |
|---|---|
| `server.js` | เส้นทาง API ทั้งหมด, static files (`/vendor/*` = xterm จาก node_modules), OAuth Drive, auto-shutdown (เฉพาะโหมดเบราว์เซอร์), `/api/app/quit` |
| `lib/engine.js` | `CONNS` (claude-cli / gemini-api / agy / ollama), `buildPrompt` (resume / handoff / compact), `send` (failover ตาม `BACKUP`), ความจำ `selectMemories`, `learn`, `resolveClaudeAliases` (หาเลขรุ่นจริง) |
| `lib/assistant.js` | `create` (วางแผน + `reviewPlan`), `run` (research/compare/brief/build), ค้นคว้าผ่านแอป Gemini (`pauseForGeminiApp`/`submitManual`), `summarizeProgress`, **ผู้คุม**: `checklistOf`, `checkTokens`, `checkItem` (ตรวจด้วยโค้ดก่อน), `reviewByChecklist`, `reviewHolistic`, `revisionMessage`, `learnFromTask` |
| `lib/builders.js` | `builderSpec` (spec สำหรับเปิดเป็นช่อง), `launchBuilder` (โหมดเบราว์เซอร์), `Observer` (สแกนไฟล์ทุก 15 วิ, อ่าน transcript ของ Claude Code, `onIdle` → ตรวจงานอัตโนมัติ) |
| `lib/providers.js` | ตัวเชื่อมต่อทุกค่าย + `LIMIT_RE` ตรวจข้อความติดลิมิต + `ollama.{ensure,loadModels,pull,send,stream}` |
| `lib/storage.js` | ไฟล์ JSON แบบแบน: `index.json`, `memory.json`, `chat_<id>.json`, `task_<id>.json`, `artifact_<id>.json` |
| `electron/main.js` | หน้าต่าง, IPC ช่องเว็บ/Terminal/Dock, ล็อกซูมหน้า VeloAgent ที่ 100%, `app:reset` |
| `electron/dock.js` | `listWindows`, `APPS` (gemini/claude/antigravity), `Dock` class: open (คิวทีละตัว), place/apply/enforce, `lock` (WinEvent hook + เอาปุ่ม max/min ออก), zoom อัตโนมัติ, paste, release, `rescueOrphans` |
| `electron/apps.js` | แถบเครื่องมือ: สแกน Start Menu, ไอคอน, เลือก .exe, เปิดเต็มจอ (สำรอง) |
| `public/app.js` | UI หลัก: แชท, markdown, Artifacts, ความจำ, ตั้งค่า, `ask()` (แทน `prompt()`), เริ่มที่แชทใหม่ทุกครั้ง |
| `public/assistant.js` | UI ผู้ช่วยอัจฉริยะ: การ์ดแผน, เดินงานอัตโนมัติ, รับคำตอบ Gemini จากคลิปบอร์ด/DOM, เปิดตัวสร้างงาน |
| `public/workspace.js` | ระบบช่อง: โหมดสไลด์ (ช่องหลัก + แถบภาพย่อ) / ตาราง, ช่องผูกกับงาน (`taskId`/`role`), กู้ช่อง `wsRestore` |
| `public/supervisor.js` | UI ผู้คุม: กล่องประเมินแผน, กล่องผลตรวจ, ส่งรายการแก้ (bracketed paste ใน Terminal), การ์ดตั้งค่า Ollama + ดาวน์โหลดโมเดล |
| `public/tools.js` | แถบเครื่องมือด้านซ้าย (Dock แอปตัวจริงเข้าช่อง), เพิ่มโปรแกรมจาก Start Menu / .exe |
| `public/i18n.js` | ข้อความหน้าจอ th/en (ต่อท้ายด้วย `Object.assign` เป็นส่วนๆ) |
| `setup/install.ps1` | สร้างไอคอน + ทางลัด (ไฟล์ .ps1 ต้องเป็น ASCII ในส่วนที่ไม่ใช่คอมเมนต์ — PS 5.1 อ่าน ANSI) |

---

## 6. API หลัก (http://127.0.0.1:4790)

| Method | Path | หน้าที่ |
|---|---|---|
| GET | `/api/state` | สถานะรวม: settings, connections, catalog, projects, chats, tasks, roles, local, apps |
| POST | `/api/chats` · `/api/chats/:id/send` (NDJSON stream) | สร้างแชท / ส่งข้อความ (`{text, model:"conn:model"}`) |
| POST | `/api/chats/:id/learn` | สกัดบทเรียน → ความจำ (pending) |
| POST | `/api/tasks` | สร้างงาน + วางแผน + ผู้คุมประเมินแผน |
| POST | `/api/tasks/:id/run` (NDJSON) | เดินแผน |
| POST | `/api/tasks/:id/manual-result` · `/research-auto` | ส่งผลค้นคว้าจากแอป Gemini / เปลี่ยนเป็นค้นอัตโนมัติ |
| POST | `/api/tasks/:id/launch` `{builder, embedded}` | เปิดตัวสร้างงาน (embedded → คืน spec ให้หน้าจอเปิดเป็นช่อง) |
| POST | `/api/tasks/:id/review` · `/revised` `{round, verifiedOnly}` | ผู้คุมตรวจงาน / บันทึกว่าส่งแก้แล้ว + คืนข้อความสั่งแก้ |
| POST | `/api/tasks/:id/summarize` · `/finish` · `/learn` | สรุปความคืบหน้า / ปิดงาน / เรียนรู้จากงาน |
| GET/POST | `/api/local` · `/api/local/pull` | สถานะ Ollama / ดาวน์โหลดโมเดล (NDJSON progress) |
| POST | `/api/settings` | บันทึกค่าตั้ง (มี whitelist ใน server.js) |
| POST | `/api/app/quit` | ปิดโปรแกรมแบบปลอดภัย |

---

## 7. การตั้งค่าสำคัญ (`settings.json`)

`storage` (local/drive) · `defaultModel` · `failover` · `cooldownMinutes` · `uiLang`/`replyLang` (th) · `researchVia` (`gemini-app` = ใช้แอป Gemini ของผู้ใช้เป็นด่านแรก) · `supervisor` (`local`) · `localModel` (`qwen3.5:2b`) · `autoReview` · `autoRevise` · `maxRounds` (3) · `tools` (โปรแกรมที่ผู้ใช้เพิ่ม) · `resolved` (ชื่อย่อ → รุ่นจริง)

---

## 8. ความต้องการ/ความชอบของผู้ใช้ (ต้องเคารพ)

- ภาษาไทยที่เป็นธรรมชาติ ศัพท์เทคนิคคงภาษาอังกฤษ
- **ใช้แอปตัวจริงในเครื่อง** (Claude Desktop, Gemini Desktop, Antigravity IDE) แทนเวอร์ชันเว็บ — เพราะแอปจริงคุมเครื่อง/ไฟล์/MCP ได้
- **Dock แอปเข้าช่องในโปรแกรม** ให้หน้าตาเหมือนเปิดเต็มจอแต่ย่อลง และ **ต้องไม่หลุด** (ลาก/ขยายเต็มจอ/ย่อ ไม่ได้) — อยากใช้แยกจะเปิดเองนอกโปรแกรม
- จัดช่องแบบ Canva: ช่องหลักใหญ่ + แถบภาพย่อด้านล่าง
- ประหยัด token: ใช้แอป Gemini (บัญชี Pro นักศึกษา) เป็นด่านค้นคว้า, เก็บโควตา Claude ไว้เขียนโปรแกรม, งานผู้คุมใช้ AI ในเครื่อง
- กังวลเรื่องพื้นที่/การสึกหรอของ SSD (เครื่องมี SSD ลูกเดียว 512GB) → เขียนเป็นชุด, เก็บบน Drive
- ผู้ใช้ไม่ชอบการเปลี่ยนแนวทางไปมา — **แก้ตรงจุดที่พัง อย่ารื้อส่วนที่ทำงานได้ดีแล้ว** และอธิบายก่อนทำเรื่องใหญ่
- เปิดโปรแกรมแล้วเริ่มที่ **แชทใหม่** เสมอ
- **สิทธิ์:** AI/ผู้คุมห้ามแก้ไฟล์งานเอง — ทำได้แค่อ่าน, สรุป, ส่งข้อความสั่งแก้ให้ตัวสร้างงาน; การเปิดโปรแกรม/ส่งคำสั่งเกิดจากผู้ใช้กดหรือแผนที่ผู้ใช้อนุมัติแล้ว

---

## 9. บทเรียนสำคัญ / กับดักที่เคยเจอ (อ่านก่อนแก้!)

1. **`ELECTRON_RUN_AS_NODE=1`** (VS Code ตั้งไว้ใน env) ทำให้ `electron.exe` รันเป็น Node ธรรมดา → `VeloAgent.vbs` ลบตัวแปรนี้ก่อนเปิด ถ้าเปิดจาก terminal ต้องลบเองด้วย
2. **Electron ไม่รองรับ `window.prompt()`** → ใช้ `ask()` ใน `public/app.js`; `confirm()` ถูกห่อให้ซ่อนแอปที่ Dock ระหว่างถาม
3. **ซูมอัตโนมัติของแอปที่ Dock ใช้การส่งปุ่มลัด** (Ctrl+−/Ctrl+0; Antigravity/VS Code รีเซ็ตด้วย Ctrl+Numpad0) — เคยพังเพราะ `SetForegroundWindow` ไม่สำเร็จแล้วปุ่มไปตกที่ VeloAgent ทำให้หน้า VeloAgent ย่อและตำแหน่งช่องเพี้ยน → ตอนนี้: `focusWindow()` ตรวจ foreground ก่อนส่งทุกครั้ง, หน้า VeloAgent ล็อกซูม 100% (`before-input-event`), แปลงพิกัดด้วย zoomFactor, ซูมทีละแอปและเฉพาะตอนผู้ใช้อยู่ใน VeloAgent — **ห้ามส่ง keystroke โดยไม่ตรวจ foreground**
4. **Dock = ตั้ง owner (`GWLP_HWNDPARENT`) + SetWindowPos** ไม่ใช่ SetParent (SetParent กับแอป Chromium พัง). ล็อกด้วย WinEvent hook ต่อ process (`MOVESIZESTART` → `WM_CANCELMODE`, `LOCATIONCHANGE` → ดึงกลับ), เอา `WS_MAXIMIZEBOX/WS_MINIMIZEBOX` ออก (คืนค่าตอน release), `enforce()` ทุก 250ms เป็นตัวสำรอง (หยุดหลัง 5 ครั้งถ้าแอปมีขนาดขั้นต่ำใหญ่กว่าช่อง)
5. แอป Gemini รันจาก `...\Google\Gemini\app-<version>\Gemini.exe` (โฟลเดอร์ตามรุ่น) — regex ใน `APPS.gemini.match` ต้องรองรับ
6. **โมเดลเล็ก (qwen3.5:2b) ตรวจงานแบบรวดเดียวไม่แม่น** (หลุดปัญหาและกล่าวหาผิด) → ใช้ `checkItem()` ตรวจด้วยโค้ดจากคำในเช็กลิสต์ก่อน, ให้โมเดลตัดสินเฉพาะข้อที่ไม่มีคำให้ตรวจ, **ส่งแก้อัตโนมัติเฉพาะปัญหาที่ยืนยันด้วยโค้ด** (`verified`) — อย่ากลับไปให้โมเดลเล็กตัดสินทั้งหมด
7. qwen3.5:2b ภาษาไทยดีแต่ **ข้อเท็จจริง/ตัวเลขผิดบ่อย** — ใช้เป็นตัวสำรอง/ผู้คุม ไม่ใช่ผู้ให้ความรู้หลัก
8. Gemini API ของผู้ใช้เป็น **ระดับฟรี**: โควตา Pro = 0 และ Google Search grounding ถูกปฏิเสธ → ใช้ Flash/Flash-Lite, ค้นคว้าผ่านแอป Gemini
9. `agy.exe` มี overhead ~25k tokens ต่อครั้ง; `claude.exe` โหมดประหยัด (`--tools "" --strict-mcp-config --setting-sources ""`) ~1k
10. การ spawn ผ่าน `cmd /c start` กับเครื่องหมายคำพูดพังง่าย → spawn `wt.exe`/exe ตรงๆ หรือใช้ `windowsVerbatimArguments`
11. ภาษาไทยผ่าน `curl` ใน Git Bash กลายเป็น `???` — ทดสอบ API ด้วยไฟล์ UTF-8 หรือ PowerShell + `RawContentStream`
12. npm 11 ไม่รัน install script → `node node_modules\electron\install.js` เอง; `koffi` และ `@lydell/node-pty` มี prebuilt (N-API) ใช้ได้เลย
13. Ollama ติดตั้งผ่าน winget ค้าง (Delivery Optimization) → ให้ผู้ใช้ดาวน์โหลดจาก ollama.com เอง (ไม่ต้องสมัครบัญชี)
14. **ไฟล์ที่ VeloAgent เขียนเองในโฟลเดอร์งาน (brief.md, review-N.md, CLAUDE.md ฯลฯ) ต้องไม่ถูกนับเป็น "งานเปลี่ยน"** — เคยทำให้ผู้คุมตรวจวนไม่รู้จบ (`OWN_FILES` + regex `review-\d+.md` ใน `lib/builders.js`)
15. เช็กลิสต์ที่เขียนเป็นพฤติกรรม ("เดินทุก 1 วินาที") ตรวจด้วยโค้ดไม่ได้ → prompt เขียน brief บังคับให้ระบุชื่อเฉพาะใน backtick; `checkTokens()` รองรับ id/class, src/href, CSS declaration, การเรียกฟังก์ชัน, ทางเลือก "หรือ" — อย่าใส่ backtick ดิบลงใน template literal ของ prompt (ไวยากรณ์พัง)
16. PowerShell 5.1 + `ConvertTo-Json` กับภาษาไทยทำให้เซิร์ฟเวอร์ได้ JSON เสีย → สคริปต์ทดสอบ API ให้เขียนเป็น Node (`fetch`)
17. การแก้ไฟล์ผ่าน heredoc ของ bash/node ทำให้ `\n` และ `\d` ในโค้ดหาย → ใช้เครื่องมือ Edit หรือสคริปต์ .cjs ในไฟล์ แล้ว `node --check` ทุกครั้ง

---

## 10. วิธีทดสอบ

- **ไวยากรณ์:** `node --check <file>` ทุกไฟล์ที่แก้
- **API:** รัน `node server.js --no-window` แล้วเรียก endpoint (ใช้ไฟล์ UTF-8 สำหรับภาษาไทย)
- **ผู้คุม:** สคริปต์ทดสอบแบบ repo ชั่วคราว (สร้าง `Repo(new LocalStore(tmp))` + `Assistant`) — ทดสอบทั้ง "งานไม่ครบต้องจับได้" และ "งานครบต้องผ่าน 100"
- **Dock:** ใช้ `listWindows()` จาก `electron/dock.js` ดู owner/visible/style ของหน้าต่างแอป
- ลบข้อมูลทดสอบทุกครั้ง (แชท/งาน/artifacts/โฟลเดอร์งาน) — อย่าทิ้งไว้ในข้อมูลจริงของผู้ใช้

---

## 11. สถานะปัจจุบัน

| ส่วน | สถานะ |
|---|---|
| แชทหลายค่าย + สลับโมเดล + failover (+ Ollama เป็นตัวสำรองสุดท้าย, stream ได้) | ✅ ทดสอบแล้ว |
| โหมดผู้ช่วยอัจฉริยะ (แผน → ค้นคว้า → brief → เปิดตัวสร้างงาน) | ✅ ใช้งานจริงแล้ว |
| Dock แอปตัวจริง + แถบเครื่องมือ + ล็อกหน้าต่าง + ซูมอัตโนมัติ | ✅ ผู้ใช้พอใจหน้าตา; การล็อกด้วย WinEvent hook ยังไม่ได้ทดสอบกับหน้าต่างจริง |
| ผู้คุมในเครื่อง (ประเมินแผน, ตรวจงานตามเช็กลิสต์, ส่งแก้อัตโนมัติ) | ✅ **ทดสอบครบวงจรกับงานจริงแล้ว** (2026-11-17): Claude Code สร้างไฟล์ → ตรวจอัตโนมัติผ่าน 14/14 → จงใจทำพลาด → จับได้ 2 ข้อ (verified) → ส่งแก้ → แก้แล้ว → ตรวจซ้ำผ่าน 100 |
| โหมดอัตโนมัติเต็มรูปแบบ (`autoPilot`) | ✅ เขียนแล้ว (ปิดไว้เป็นค่าเริ่มต้น); การกดคัดลอกคำตอบแอป Gemini ด้วย Ctrl+Shift+C ยังไม่ได้ยืนยันกับแอปจริง (มี fallback แจ้งผู้ใช้) |
| สูตรคณิตศาสตร์ในแชท (KaTeX ออฟไลน์) | ✅ |
| ส่งออกความจำ → `~/.claude/CLAUDE.md`, `~/.gemini/GEMINI.md`, ไฟล์คำสั่งในโฟลเดอร์งาน | ✅ (เขียนเฉพาะส่วนที่มีเครื่องหมายกำกับ, สำรองไฟล์เดิม) |
| Google Drive storage | ✅ ใช้งานอยู่ |
| git | ✅ `C:\Users\HP\VeloAgent` เป็น git repo (branch `main`) |

## 12. งานที่ค้าง / แนวทางต่อไป

1. ยืนยันว่าแอป Gemini Desktop รองรับ Ctrl+Shift+C (คัดลอกคำตอบล่าสุด) — ถ้าไม่ ให้หาวิธีอื่น เช่น UI Automation
2. การตรวจงานของตัวสร้างงานแบบแอปแชท (Claude Desktop/Gemini) อ่านหน้าแชทไม่ได้ — พิจารณาให้ตัวสร้างงานบันทึกผลลงโฟลเดอร์งาน
3. ทดสอบการส่งรายการแก้เข้า "ช่อง Terminal" จริงใน UI (การทดสอบครบวงจรใช้ `claude -p --continue` แทนช่อง)
4. ทดสอบการล็อกหน้าต่าง Dock ด้วย WinEvent hook กับหน้าต่างจริง (ลาก/ดับเบิลคลิกแถบชื่อ/ปุ่มขยาย)

---

## 13. ข้อตกลงในโค้ด

- ESM (`"type": "module"`), Node 26, Electron 45; preload เป็น CommonJS (`.cjs`)
- ไม่มี framework ฝั่งหน้าจอ (Vanilla JS) — ตัวแปรกลาง `S` (app), `AS` (assistant), `WS` (workspace)
- คอมเมนต์ในโค้ดเป็นภาษาไทย; ข้อความที่ส่งให้ AI เป็นภาษาอังกฤษ (ประหยัด token + โมเดลทำตามแม่นกว่า) พร้อมสั่งให้ตอบภาษาไทย
- ข้อความหน้าจอทุกจุดผ่าน `t('key')` และเพิ่มทั้ง `th` และ `en`
- เขียนข้อมูลผ่าน `repo.set/touch` (เขียนเป็นชุดทุก 15 วิ) — อย่าเขียนไฟล์ข้อมูลตรงๆ

## อัปเดต 2026-11-17 (ช่วงบ่าย)
- กล่อง "ตอนนี้ต้องทำอะไร" (public/guide.js): อ่านสถานะงาน + หน้าจอ Terminal; ปุ่ม "ตอบ Yes" อ่านเมนูตอนกดแล้วเลื่อนลูกศรไปตัวเลือกที่ถูก (หน้า trust ของ Claude Code ตั้งค่าเริ่มต้นเป็น "No, exit" — ห้ามกด Enter เปล่า)
- ช่อง Terminal ที่โปรแกรมปิดแล้ว (pane.exited) → "เปิดใหม่" จะปิดช่องเก่าแล้วเปิดใหม่
- ตรวจด้วยโค้ดต้องใช้ไฟล์เต็ม (fullWork) — ห้ามใช้ข้อความที่ตัด 9000 ตัวอักษร (เคยทำให้ทักผิดว่า "ไม่พบ")
- ปุ่มดาวน์โหลด: POST /api/tasks/:id/download → zip ไฟล์งานไป ~/Downloads (tar.exe เปิดชื่อไทยไม่ได้ → บีบชื่อชั่วคราวแล้ว rename)
- autoRoute: Claude วางแผน (role 'planner') + qwen ประเมินความยาก → simple=Antigravity, complex=Claude Code
- escalate: ข้อ 🤖 ที่ qwen ว่าไม่ผ่าน → Gemini (role 'judge', ไม่ใช้ Claude) ตัดสินซ้ำด้วยไฟล์เต็ม
- ผู้คุมเรียนรู้: repo.index.supervisorLessons ← "ดีแล้ว งานเสร็จ" (ok) / ผู้ใช้กดส่งแก้เอง (fix); lessonsFor() ใส่ตัวอย่างที่ใกล้เคียงใน prompt
- ยังไม่ได้ทดสอบจริง: Antigravity IDE เป็นตัวสร้าง (dock + kickoff) ในงานจริง
- ⚠ รีสตาร์ต VeloAgent จากหน้าต่าง Claude Code เคยทำให้ตัวแปร CLAUDECODE / CLAUDE_CODE_* หลุดเข้าไป → Claude Code ในช่องไม่บันทึกประวัติ ("Transcript saving is off") — ตอนนี้ electron/main.js ล้างให้ตอนเริ่ม
- เปิด Claude Code ของงานเดิมซ้ำ: ถ้ามีประวัติ (~/.claude/projects/<โฟลเดอร์งาน>/*.jsonl) จะใช้ --continue คุยต่อจากเดิม
