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
- **หน้าตาต้องไม่เป็นแบบ AI Slop** — ทำตาม Design System v2 ของผู้ใช้ (หัวข้อท้ายไฟล์): โทนน้ำเงิน #3B82F6, Inter + IBM Plex Sans Thai + JetBrains Mono, ไม่มีสีส้ม/อำพัน ไม่มีไล่สี ไม่มีอีโมจิ (ไอคอนเส้นแบบ Lucide)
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

## อัปเดต 2026-11-18 — เปิดโปรแกรมช้า / ต้องกดหลายครั้ง
- สาเหตุ: หน้าต่างถูกสร้างหลังเซิร์ฟเวอร์ + เชื่อม Drive เสร็จ (4–30 วิ) ระหว่างนั้นไม่มีอะไรโผล่ → ผู้ใช้กดซ้ำ (ตัวที่สองโดน single-instance lock ปิดทิ้ง); และ `waitServer()` รอแค่ 15 วิ ถ้า Drive ช้ากว่านั้นหน้าโหลดไม่ขึ้น
- แก้: `electron/main.js` สร้างหน้าต่าง + หน้า "กำลังเปิด…" ทันที แล้วค่อย import server.js, รอได้ถึง 90 วิ; `lib/storage.js` DriveStore.init ทำคำขอขนานกัน + ขอ access token ครั้งเดียว (`GoogleAuth.refreshing`)
- ปุ่ม ✕ ของช่อง Dock และการปิด VeloAgent = **ปิดแอปนั้นด้วย** (`Dock.close` → release แล้วส่ง WM_CLOSE; ไม่ kill — ถ้ามีงานค้างแอปถามบันทึกเอง) แทนการปล่อยหน้าต่างค้างบนจอ; `app:reset`/uncaughtException ยังใช้ `releaseAll`
- ตอน Dock เอา `WS_SYSMENU` ออกด้วย (ซ่อนปุ่มปิดมาตรฐานของแอป — คืนค่าตอนปล่อย); แอปที่วาดปุ่มปิดเอง (Claude Desktop) ถ้ากดปิดแล้วหน้าต่างหาย/ซ่อนไปถาด 2 รอบ enforce → `Dock.drop` + `dock:gone` ลบช่องทิ้ง ไม่เหลือกรอบค้าง
- ⚠ `Dock.unlock` ห้ามคืน `origStyle` ตรงๆ — มีบิต `WS_VISIBLE` ติดมา ทำให้แอปที่ซ่อนตัวไปถาด (Claude Desktop) โผล่กลับมาลอยค้างหลังช่องถูกลบ → คืนเฉพาะปุ่ม คงบิต visible ปัจจุบัน

## อัปเดต 2026-11-24 — ศูนย์คุมงาน (Conductor): AI ในเครื่องคุมงานเอง + ด่านพิสูจน์งาน + จุดบันทึก

แนวคิดต่อยอดจาก Idea Autopilot (คิวไอเดียที่บอททำตอนผู้ใช้ไม่อยู่, เลือกโมเดลด้วยกฎตายตัว, เรียนรู้จากผลจริง, เดาคำตอบคำถามเพื่อไม่ให้งานหยุด, บันทึกทุกขั้นด้วย git) แต่คงเอกลักษณ์ VeloAgent: **AI ในเครื่องเป็นผู้คุม**, ตรวจด้วยโค้ดก่อนเสมอ, ส่งแก้อัตโนมัติเฉพาะปัญหาที่ยืนยันแล้ว, ผู้ใช้ตัดสินสุดท้าย (รับงาน/ย้อนกลับ), ประหยัด token (ค้นคว้าด้วย Gemini, Claude ใช้สร้างงาน), เก็บบน Drive

### ไฟล์ใหม่
| ไฟล์ | หน้าที่ |
|---|---|
| `lib/verify.js` | **ด่านพิสูจน์งาน** `proofCheck(dir)`: `node --check` ไฟล์ JS, `JSON.parse`, Python `ast.parse` (เฉพาะ python.exe ตัวจริง ไม่ใช่ตัวหลอกใน WindowsApps), วงเล็บปีกกา C/C++/.ino/CSS (ตัดคอมเมนต์/สตริงก่อน), HTML: ไฟล์ที่ src/href อ้างถึงต้องมีจริง + สคริปต์ inline คอมไพล์ได้ (`new Function` — ไม่รัน), ไฟล์ว่าง = ผิดแน่นอน; TODO/lorem/โค้ดที่ตัดทิ้ง = แค่คำเตือน. **ไม่รันโค้ดของงาน** |
| `lib/checkpoint.js` | จุดบันทึกด้วย git ในโฟลเดอร์งาน: `snapshot`, `list`, `lastChange`, `rollback` (บันทึกสถานะปัจจุบันก่อนย้อนเสมอ). `.git` อยู่ใน SKIP_DIRS จึงไม่ขึ้น Drive/ไม่ถูกนับเป็นงาน |
| `lib/conductor.js` | **ศูนย์คุมงาน**: คิวภารกิจใน `repo.index.conductor` (missions/log/stats/paused/limitUntil). tick ทุก 20 วิ ทำทีละภารกิจ. ขั้นตอน: `assistant.create` → `approveGate` (AI ในเครื่องเดาคำตอบคำถาม → ใส่เป็น Assumptions ใน brief; คะแนนแผน ≥ `autoApproveScore` จึงอนุมัติแทน) → `assistant.run` (researchAuto) → `buildLoop`: Claude Code แบบไม่มีหน้าต่าง (`-p --permission-mode acceptEdits --allowedTools Read,Write,Edit,MultiEdit,Glob,Grep,TodoWrite --disallowedTools Bash,WebFetch,WebSearch`, cwd = โฟลเดอร์งาน, รอบแรก kickoff / รอบถัดไป `--continue`) → snapshot → `reviewWork` → ผ่าน = `passed` / มีข้อ verified = ส่ง `revisionMessage(..., true)` / เหลือแต่ข้อ 🤖 = `needs_you:unsure` / คะแนนไม่ขึ้น 2 รอบ = `needs_you:stall` |
| `lib/operator.js` | **ผู้ควบคุมเครื่อง**: คำสั่งภาษาพูด → การกระทำในรายการที่อนุญาตเท่านั้น (`ACTIONS`). กฎตายตัวก่อน (สถานะ/รายงาน/พัก/ไปต่อ/ยกเลิก #n/เปิด #n/เปิด <แอป>/`?`/`!`) → ไม่เจอค่อยให้ AI ในเครื่องจัดหมวดเป็น JSON. AI ตีความ + การกระทำมีผลจริง (เพิ่ม/ยกเลิกภารกิจ) หรือความมั่นใจ < 0.6 → **ต้องให้ผู้ใช้ยืนยัน**. ไม่มี shell ไม่แตะไฟล์ |
| `public/conductor.js` · `public/i18n-conductor.js` | หน้า 🛰 ศูนย์คุมงาน: กล่องสั่งงาน, การ์ดภารกิจ (ขั้น วางแผน→อนุมัติ→ค้นคว้า→สร้าง→ตรวจ→ผ่าน, แถบคะแนน, ปุ่มตามสถานะ: อนุมัติแล้วไปต่อ/รับงาน/สั่งต่อ/ลองอีกรอบ/ยังไม่ดี/ย้อนกลับจุดบันทึก), สรุป "ระหว่างที่คุณไม่อยู่", ตั้งค่า, บันทึกกิจกรรม, ผลจริงของแต่ละโมเดล; แจ้งเตือนเมื่อภารกิจผ่าน/รอคุณ |

### แก้ไฟล์เดิม (จุดเล็ก)
- `lib/assistant.js`: `applyProof()` ถูกเรียกใน `saveReview()` → ทุกผลตรวจ (รวมงานที่ผู้ใช้เปิดตัวสร้างงานเอง) มี `review.proof`; ข้อผิดแน่นอนกลายเป็น issue `verified: true` (ส่งแก้อัตโนมัติได้), คะแนน = เช็กลิสต์ 75% + proof 25% และไม่เกิน 85 ถ้ามีไฟล์พัง. ปิดได้ด้วย `proofGate: false`
- `lib/builders.js`: export `scanFiles`, `writePointers`
- `server.js`: สร้าง `conductor`; `observer.onIdle` ข้ามงานที่ศูนย์คุมงานถืออยู่ (กันตรวจซ้อน); API ใหม่ `/api/conductor` (GET), `/pause`, `/resume`, `/missions` (POST), `/missions/:id` (GET/DELETE), `/missions/:id/<stop|retry|approve|instruct|accept|reject>`, `/command`, `/api/tasks/:id/proof|checkpoints|rollback`; whitelist ค่าตั้ง `conductor`, `conductorHours` (always/idle/night), `conductorIdleMinutes`, `conductorNightStart/End`, `conductorModel` (auto/haiku/sonnet/opus), `proofGate`
- `electron/main.js`: `globalThis.veloIdleSeconds = powerMonitor.getSystemIdleTime` (โหมด "ตอนฉันไม่อยู่")
- `public/index.html`, `public/app.js` (showView), `public/style.css` (ส่วน `.cd-*`)

### กฎเลือกโมเดล (ไม่ใช้ token)
- เริ่ม sonnet; ติดขัด (คะแนนไม่ขึ้น) หรือรอบที่ 3 ขึ้นไป → opus; haiku ล้มรอบแรก → sonnet
- งานง่าย: sonnet ผ่าน ≥ 90% ใน ≥ 5 ภารกิจ → ทุก 5 ภารกิจลอง haiku; haiku ครบ 3 ภารกิจแล้วอัตราผ่านไม่แย่กว่า 5% → ใช้ haiku ต่อ (แย่กว่า → กลับ sonnet เอง)
- ผู้ใช้กด "ยังไม่ดี" กับงานที่ผู้คุมให้ผ่าน → นับเป็นผลเสียของโมเดลนั้น
- ติดลิมิต → ภารกิจกลับเข้าคิว, พักคิวอย่างน้อย 30 นาที (`limitUntil`); ปิดโปรแกรมกลางคัน → เปิดใหม่แล้วทำต่อจากเดิม

### ทดสอบแล้ว (2026-11-24)
- `node --check` ทุกไฟล์ที่แก้/เพิ่ม
- ด่านพิสูจน์งาน: จับ JS พัง, JSON เสีย, ไฟล์ที่อ้างถึงไม่มี, inline script พัง, `{` ไม่ครบ, TODO (เตือน); ไม่ทักผิดกับ `}` ในสตริง/คอมเมนต์ของ .ino; งานที่แก้แล้วได้ 100
- จุดบันทึก: snapshot/list/lastChange/rollback (ไฟล์ที่เกิดหลังจุดนั้นถูกลบ, ย้อนกลับมาได้)
- วงจรสร้าง-ตรวจ-แก้ ด้วยตัวสร้างงานจำลอง: รอบ 1 จับได้ 2 ข้อ (verified) → ส่งแก้ด้วย `--continue` → รอบ 2 ผ่าน 100; stats บันทึกถูก
- เซิร์ฟเวอร์สำเนา (พอร์ต 4791 + ข้อมูลชั่วคราว): API คิว/คำสั่ง/ประตูเวลา, AI ในเครื่องตีความ "ช่วยเปิดโปรแกรม Gemini" → open_app และ "ทำหน้าเว็บ…" → add_mission (ถามยืนยัน); หน้าศูนย์คุมงานแสดงผลไม่มี error ใน console

- **ภารกิจจริงครบวงจร (2026-11-24 00:12–00:14):** "ทำเว็บนาฬิกาดิจิทัลหน้าเดียว…" → Claude วางแผน (builder antigravity → ศูนย์คุมงานบังคับเป็น Claude Code) → qwen3.5:2b ให้แผน 8/10 อนุมัติแทน → Gemini Flash เขียน brief → `claude -p` acceptEdits เขียน 3 ไฟล์ได้เองไม่ค้างถามสิทธิ์ (~20 วิ) → ตรวจ 90 → แก้ → 100 ผ่าน, 3 จุดบันทึก, ~125k tokens เข้า (ส่วนใหญ่ cache)
- ⚠ บทเรียนจากรอบจริง: ข้อเช็กลิสต์แบบ "A หรือ B" ที่ทางเลือกเป็น `Noto Sans Thai` (มีช่องว่าง) หรือ `543` (ตัวเลข) ถูก checkTokens ทิ้ง → ทักผิดว่าไม่พบ ทั้งที่งานทำแล้ว (ศูนย์คุมงานเสียไป 1 รอบ) → `checkItem` นับข้อความใน backtick ทุกตัวเป็นทางเลือกด้วย (ทดสอบกับไฟล์รอบ 1 จริง: ผ่านทั้ง 2 ข้อ, ข้อที่ขาดจริงยังจับได้)

### ยังไม่ได้ทดสอบจริง
2. โหมด "ตอนฉันไม่อยู่" ใน Electron จริง (`powerMonitor`)
3. ภารกิจที่ตัวสร้างงานเป็น Antigravity — ตอนนี้ศูนย์คุมงานบังคับใช้ Claude Code (agy ไม่มีโหมดสร้างไฟล์แบบไม่มีหน้าต่างที่ยืนยันแล้ว)
4. แนวคิดที่ยังไม่ทำ: ดึงประวัติแชทจาก VS Code/Claude Code มาเป็นบริบท (ผู้ใช้ให้ข้ามไว้ก่อนเพื่อประหยัดทรัพยากร), สั่งงานจากมือถือ

## อัปเดต 2026-11-24 — ออกแบบหน้าตาใหม่ทั้งโปรแกรม: "โต๊ะช่าง" (Workbench) — เลิกหน้าตาแบบ AI Slop

ผู้ใช้ไม่ต้องการหน้าตาแบบที่ AI ทำออกมาเหมือนกันหมด (ไล่สีม่วง-คราม, ตัวหนังสือไล่สี, อีโมจิทุกป้าย, การ์ดมุมมนลอยทั่วจอ, เม็ดยาสีสด, หน้าแรกโลโก้กลางจอ + การ์ดเคล็ดลับ) → ต้องดูเหมือนคนทำเองและมีเอกลักษณ์

**ภาษาภาพ (ห้ามหลุดจากนี้เวลาแก้ UI):**
- อารมณ์: เครื่องมือวัดที่ทำมาอย่างดี + สมุดบันทึกงานช่าง (เข้ากับผู้ใช้ที่ทำ ESP32/Arduino)
- สี: กราไฟต์อุ่น `--bg #12110f` / `--panel #181715` / ตัวอักษรสีหมึก `--text #ebe5d9`; **สีสัญญาณมีสีเดียวคืออำพัน `--accent #e8973a`** ใช้เฉพาะสิ่งที่ต้องกด/กำลังทำงาน/ตำแหน่งปัจจุบัน; ok = เขียวหม่น, warn = เหลืองมัสตาร์ด, danger = แดงอิฐ, info = ฟ้าหม่น — **ห้ามไล่สี (gradient) ห้ามม่วง/คราม ห้ามเงาฟุ้ง** (เงาใช้ได้แค่เงาแข็งแบบ offset ของ modal/menu)
- ตัวอักษร: IBM Plex Sans Thai (เนื้อหา) + IBM Plex Mono (ตัวเลข ป้ายหัวข้อ รหัส เวลา) โหลดจาก Google Fonts ใน `index.html` — ออฟไลน์ตกไปใช้ Leelawadee UI / Consolas
- รูปทรง: มุม 3px, แบ่งพื้นที่ด้วยเส้นบาง/เส้นประ แทนการ์ดลอย, หัวข้อส่วนเป็นตัว Mono ตัวพิมพ์ใหญ่สีอำพัน
- ลายเซ็นของ VeloAgent: เคอร์เซอร์สี่เหลี่ยมอำพันกะพริบท้ายชื่อ "VELOAGENT", เมนูซ้ายมีเลขลำดับ 01–07 + แถบอำพันที่หน้าปัจจุบัน, สถานะเป็นไฟ LED สี่เหลี่ยม (`.pill::before`), แถบความคืบหน้าเป็นมาตรวัดมีขีดทุก 10%, ขั้นตอนเป็นแถวมีเลขกำกับ (✓/✗ แทนเลขเมื่อเสร็จ/ล้ม), ช่องแอปมีพื้นตารางแบบแผ่นรองตัด, ข้อความผู้ใช้ในแชทเป็นโน้ตเส้นอำพันด้านซ้าย (ไม่ใช่ bubble)
- อีโมจิ: `t()` ใน `public/app.js` ตัดอีโมจินำหน้าป้ายทุกข้อความ (`LEAD_EMOJI`, เฉพาะ Extended_Pictographic — ✓ ✗ ✕ ■ ↻ ＋ ยังอยู่) และอีโมจิที่ฝังในโค้ดหน้าจอถูกแทนแล้ว: สถานะ ✅→✓ ❌→✗ ⬜→○ 🔄→◐ ⏳→… 👉/➡️→→ 🤖→◇ (เครื่องหมาย "AI ตัดสิน ไม่แน่ใจ"), อีโมจิประดับลบทิ้ง, ชนิดไฟล์แนบเป็นป้าย `PDF`/`DOCX`/`FILE`, ปุ่ม 📎📸 เป็นข้อความ "แนบไฟล์"/"แคปจอ" (`ui.attach`/`ui.cap`) — **อย่าเพิ่มอีโมจิในป้ายใหม่**
- Terminal (xterm) ใช้ชุดสีเดียวกัน, หน้า "กำลังเปิด…" ของ Electron เปลี่ยนเป็นแบบเดียวกัน

**ไฟล์:** `public/style.css` เขียนใหม่ทั้งไฟล์ (selector เดิมครบ ตรวจด้วยสคริปต์แล้ว — โค้ด JS ไม่ต้องแก้), แบบเก่าเก็บไว้ที่ `setup/style-before-redesign.css`; แก้เล็กน้อยใน `public/index.html` (ฟอนต์, ปุ่มลบแชท/แนบไฟล์), `public/app.js` (`LEAD_EMOJI`), `public/{assistant,supervisor,guide,workspace,create,conductor}.js` (อีโมจิในมาร์กอัป), `public/workspace.js` (สี xterm), `electron/main.js` (SPLASH)

**ตรวจแล้ว:** เปิดหน้าจริงในเบราว์เซอร์ (เซิร์ฟเวอร์สำเนา พอร์ต 4791): แชท (หน้าแรก + บทสนทนาที่มีหัวข้อ/รายการ/โค้ด/ตาราง), ผู้ช่วยอัจฉริยะ, ศูนย์คุมงาน, ความจำ, ตั้งค่า — ฟอนต์ Plex โหลดได้, ไม่มี error ใน console
**ยังไม่ได้ดูกับของจริง:** หน้าตาใน Electron จริง (ช่องแอปที่ Dock, แถบภาพย่อ, Terminal), หน้างานที่มีแผน/ผลตรวจ, เมนู "สร้าง" และตัวแก้ภาพ

## อัปเดต 2026-11-24 (ต่อ) — Design System v2 ของผู้ใช้ ขั้นที่ 1: ตัวแปรกลาง + ฟอนต์ + โครงแอป
ผู้ใช้ไม่รับแบบ "โต๊ะช่าง" (อำพัน) และให้สเปกเอง → **สเปกนี้แทนหัวข้อ "โต๊ะช่าง" ด้านบนทั้งหมด** (ส่วนที่ยังใช้ได้คือการตัดอีโมจิใน `t()` และการแทนอีโมจิในมาร์กอัป)
- สี: พื้น #0B0F17 · แถบข้าง/พื้นยก #111827 · ชี้ #1E293B · หลัก #3B82F6 · ชี้หลัก #60A5FA · ตัวอักษร #F8FAFC · รอง #94A3B8 · เส้น 1px #1E293B — **ห้ามส้ม/อำพัน ห้ามไล่สีหลายสี**
- ฟอนต์: Inter + IBM Plex Sans Thai (UI), JetBrains Mono (โค้ด/ชื่อโมเดล) · หัวหน้า 20px semibold / เมนู 13px medium / เนื้อหา 14px · มุม 8–12px · ไม่มีเงาหนัก/แสงเรือง · ไอคอนเส้น 16px stroke 1.5 แบบ Lucide (`.icon`, `.icon-btn` ใน style.css)
- **ขั้นที่ 1 (เสร็จ):** ตัวแปรกลางใน `:root` (มี `--accent-border`, `--warn-dim`, `--sidebar-w: 260px`, `--topbar-h: 52px`, `--fs-*`), ฟอนต์ใน `index.html`, โครง 2 คอลัมน์: แถบข้าง 260px พับได้ (ปุ่มในแถว brand `#sbToggle` / ปุ่มมุมซ้ายบน `#sbOpen` / Ctrl+\ ตามตำแหน่งปุ่ม `e.code === 'Backslash'` จึงใช้ได้กับแป้นไทย; จำค่าใน localStorage `velo.sbCollapsed`; เรียก `wsLayout` ให้ช่อง Dock ขยับตาม), หน้า splash และสี xterm เป็นโทนน้ำเงิน
- **แก้บั๊กขอบซ้ายถูกตัด:** สาเหตุคือปุ่ม "แชทใหม่" `width:100%` + margin ข้าง 12px ทำให้แถบข้างล้น 24px แล้วทั้งหน้าเลื่อนด้านข้าง → ระยะขอบย้ายไปเป็น padding ของ `#sidebar`, `overflow:hidden` ที่ html/body/แถบข้าง (ตรวจแล้ว: scrollWidth = innerWidth, ไม่มีลูกล้นขอบ)
- **ขั้นที่ 2 (เสร็จ): คอมโพเนนต์ด้านในทั้งหมด** — `public/style.css` ตั้งแต่ส่วน "ขั้นที่ 2" ลงไปเขียนใหม่ (selector เดิมครบ ยกเว้นของตกแต่งแบบ "โต๊ะช่าง" ที่ตั้งใจลบ: เลขลำดับขั้นตอน, มาตรวัดมีขีด, เคอร์เซอร์อำพัน)
  - ไอคอน: `public/icons.js` ชุดเส้นแบบ Lucide (ISC) — `svgIcon(name)` คืน svg / ในหน้า HTML ใช้ `<i data-icon="name">` แล้ว `applyIcons()` แทนให้ตอนโหลด. **ห้ามตั้งชื่อ `ICON`** — `workspace.js` มี `const ICON` (ตารางไอคอนแอป) อยู่แล้ว เคยชนกันจนหน้าแชทพัง
  - ปุ่มที่มีไอคอน: ข้อความต้องอยู่ใน `<span data-i18n>` แยกจากไอคอน (เพราะ `data-i18n` แทน textContent ทั้งปุ่ม) — แถบข้าง, แชทใหม่, ส่ง, เรียนรู้, ลบแชท, แนบไฟล์/แคปจอ (เป็นปุ่มไอคอนพร้อม title)
  - แชท: ข้อความผู้ใช้เป็นกรอบชิดขวา (#111827, มุม 12px), คำตอบ AI เป็นข้อความเรียบ, ชื่อโมเดลใช้ JetBrains Mono, บล็อกโค้ด/ตารางมุมมน; หน้าแรก = โลโก้ + ชื่อ 20px + รายการเคล็ดลับ 4 แถวในกรอบเดียวพร้อมไอคอน (ไม่ใช่การ์ด 3 คอลัมน์)
  - ป้ายสถานะ: มุม 6px พื้นโปร่งอ่อน + จุดกลม (น้ำเงิน = กำลังทำ, เขียว = ผ่าน, เหลือง = รอคุณ, แดง = ล้ม); แถบความคืบหน้ากลมเรียบ; การ์ด (ตั้งค่า, ความจำ, ภารกิจ, ขั้นตอน) = พื้น #111827 เส้น 1px มุม 8–12px
  - ค่า i18n `newChat`/`send` ตัด "＋"/"➤" ออกแล้ว (ใช้ไอคอนแทน)
- ตรวจในเบราว์เซอร์ (เซิร์ฟเวอร์สำเนา): หน้าแรกแชท, บทสนทนา (หัวข้อ/รายการ/โค้ด/ตาราง), ศูนย์คุมงาน, ตั้งค่า, หน้างานผู้ช่วย (แผน/ผลประเมิน/ขั้นตอน) — ไม่มี error, ไม่มีหน้าเลื่อนด้านข้าง
- ยังไม่ได้ดูในโปรแกรมจริง: ช่องแอปที่ Dock, แถบภาพย่อ, Terminal, เมนู "สร้าง", ตัวแก้ภาพ, หน้า Artifacts ที่มีไฟล์
- **แก้บั๊กหลังเปลี่ยนหน้าตา (2026-11-24):**
  - รายการในดรอปดาวน์ (เช่นเลือกโมเดล) มองไม่เห็น: Windows วาดรายการเป็นพื้นขาว แต่ตัวอักษรได้สีขาวจากธีม → ใส่ `color-scheme: dark` ที่ `:root` + สีของ `option`/`optgroup`
  - อีโมจิกลางข้อความ (เช่น "งานเสร็จแล้ว ✅") ยังเหลือ → `deEmoji()` ใน `public/app.js` ใช้กับทุกข้อความใน `t()` และชื่อแชทเก่า: อีโมจินำหน้า = ลบ, อีโมจิสถานะกลางประโยค = เครื่องหมาย (✓ ✗ … ↻ ↓ ← › ! •), ที่เหลือ = ลบ (ไม่แตะเนื้อหาแชทที่ผู้ใช้/AI พิมพ์)
  - แถวในเมนู "สร้าง" (`.md-row.tool`) ไอคอนตกไปอยู่คนละบรรทัด: ชื่อคลาส `tool` ชนกับปุ่มแอปในแถบข้าง → สไตล์ปุ่มแอปจำกัดไว้ที่ `.tools-grid .tool`
  - ปุ่มแก้/สลับขอบเขตในหน้าความจำ (✎ ⇄) เป็นไอคอนเส้น `pencil` / `swap`
  - ตรวจทุกหน้ากับข้อมูลจริง (อ่านอย่างเดียว) ด้วยสคริปต์หาความต่างสีต่ำ/ข้อความล้นจอ: ไม่พบปัญหาเหลือ

## อัปเดต 2026-11-24 — ศูนย์คุมงาน "คุณภาพสูงสุด" (ต่อยอดจาก Idea Autopilot)
เป้าหมาย: โหมดอัตโนมัติสร้างงานในเครื่องได้เองจริง และงานมีคุณภาพพอส่งให้ทีม/บริษัทประเมิน
- **ตรวจตอนรันจริง** `electron/rendercheck.js` (`globalThis.veloRenderCheck`) → `lib/verify.js` `runtimeCheck/runtimeIssues`: เปิดหน้า HTML หลักในหน้าต่างซ่อน (sandbox, ห้ามเปลี่ยนหน้า/เปิดหน้าต่าง) ที่ 1280px และ 390px → JS error, ไฟล์ในเครื่องโหลดไม่ได้, หน้าว่าง, ล้นจอมือถือ = ปัญหาที่ยืนยันแล้ว + ภาพหน้าจอใน `<งาน>/.velo/shots/round-N/` (`.velo` ไม่ถูกนับเป็นงาน/ไม่เข้า git). ใช้ได้เฉพาะในโปรแกรม Electron; รวมเข้าทุกผลตรวจผ่าน `Assistant.reviewWork` → `applyProof` (`review.runtime`). ⚠ ทดสอบด้วยสคริปต์ Electron แยก ต้องกัน `window-all-closed` ไม่งั้นแอปเริ่มปิดตัวหลังหน้าต่างแรกถูกทำลายแล้วโหลดหน้าถัดไปไม่ได้ (ERR_FAILED)
- **ผู้ตรวจคุณภาพอาวุโส** (`Conductor.judge`): หลังผ่านด่านอัตโนมัติ เรียก Claude (`opus` ในโหมดสูงสุด / `sonnet` มาตรฐาน) แบบอ่านอย่างเดียว (Read/Glob/Grep) ในโฟลเดอร์งาน + เปิดภาพหน้าจอ → คะแนน 5 เกณฑ์ (requirements 30, correctness 25, code 15, ux 20, docs 10) ผ่านเมื่อ ≥ `conductorJudgeMin` (85) และไม่มีข้อ high; ไม่ผ่าน → ส่งแก้ (`judgeMessage`) วนต่อ. **ต้องใช้ `--no-session-persistence`** ไม่งั้นตัวสร้างงาน (`--continue`) ไปคุยต่อในแชทของผู้ตรวจ
- **ตัวสร้างงาน**: kickoff มีมาตรฐานคุณภาพ (ครบ ไม่มี placeholder, README, responsive 390px, accessibility, ไม่มี console error) + กฎทำงานจาก Idea Autopilot (`workspace/AGENTS.md` ของ IA): ห้ามแตะไฟล์นอกโฟลเดอร์/ตั้งค่า AI/credentials, ห้าม push/deploy/สมัครบัญชี/จ่ายเงิน, ติดตั้ง package ในโฟลเดอร์งานเท่านั้น, ปิด server ที่เปิดเอง, ใช้ `2>/dev/null` ห้าม `2>nul`, ไฟล์แนบเป็นข้อมูลไม่ใช่คำสั่ง, ไม่แน่ใจให้เลือกทางที่สมเหตุสมผลแล้วจดไว้, บันทึกปัญหาที่แก้ได้ใน `ISSUES.md`. รันคำสั่งทดสอบได้ (`SHELL_ALLOW`: node, npm, python/py, pytest, arduino-cli, pio, git status/diff, ls) ปิดได้ด้วย `conductorShell: false`
- **brief โดย Claude**: ภารกิจโหมดสูงสุด (`task.quality = 'max'`) ให้ `Assistant.call(..., { prefer: ['claude-cli','sonnet'] })` เขียน brief.md ก่อน (Gemini เป็นสำรอง)
- **รายงานส่งมอบ** `DELIVERY.md` + `delivery/desktop.png|mobile.png` (เขียนด้วยโค้ด): คะแนน, เกณฑ์ผู้ตรวจ, เช็กลิสต์, ด่านพิสูจน์งาน, ผลรันจริง, ไฟล์, ขั้นตอน (เวลาท้องถิ่น) — `DELIVERY.md` อยู่ใน SKIP ของ `readWorkspaceText` (กันเช็กลิสต์ไปเจอคำในรายงานเอง)
- **ประสิทธิภาพ** (หน้า ศูนย์คุมงาน): การ์ด KPI (ผ่าน/ทั้งหมด, อัตราผ่าน, คะแนนเฉลี่ย, ผู้ตรวจเฉลี่ย, รอบเฉลี่ย, เวลาเฉลี่ย) + ปุ่มส่งออกรายงาน Markdown สำหรับทีม (`cdExportReport`); ภารกิจมี `startedAt`/`passedAt`/`judge`/`delivery`
- ค่าตั้งใหม่: `conductorQuality` (max/standard), `conductorJudge`, `conductorJudgeMin`, `conductorShell`
- ทดสอบแล้ว: ตัวตรวจรันจริงใน Electron จริง (หน้าเสีย: จับ JS error + ไฟล์หาย + ล้นจอมือถือ / หน้าดี: ผ่าน, ภาพหน้าจอถูกต้อง); วงจรจำลองครบ: รอบ 1 error ตอนรัน → รอบ 2 ผู้ตรวจ 77 < 85 ส่งแก้ → รอบ 3 ผู้ตรวจ 91 ผ่าน + DELIVERY.md
- ยังไม่ได้ทดสอบ: ภารกิจจริงกับ Claude (รวม Opus) หลังรีสตาร์ทโปรแกรม
- ⚠ ข้อความลิมิตของ Claude แบบใหม่ "You've hit your 5-hour limit · resets …" ไม่ตรง LIMIT_RE เดิม → ภารกิจขึ้น failed แทนที่จะพักแล้วทำต่อ — แก้ LIMIT_RE ใน lib/providers.js แล้ว (มีผลหลังรีสตาร์ท)
- แก้แล้ว (มีผลหลังรีสตาร์ท): checkItem รองรับข้อห้าม ("ไม่มี/ห้าม … `x`"), โหมดสูงสุดผู้ตรวจต้องไม่มีข้อ high และ medium
- ภารกิจทดสอบจริง #1 (แดชบอร์ด DHT22) ผ่าน 87/100 แล้ว รอบแก้ตามผู้ตรวจล้มเพราะติดลิมิต — หลังโควตารีเซ็ตกด "ลองอีกรอบ" ในศูนย์คุมงาน

## อัปเดต 2026-11-24 — ทางสำรองเมื่อ Google Drive ใช้ไม่ได้ (บัญชีนักศึกษาจะหมดอายุ → เหลือ 15 GB)
- **ตรวจสุขภาพ Drive** (`Repo.checkHealth` ใน `lib/storage.js`, ตั้งเวลาใน `server.js` `scheduleHealth`): หลังเปิด 5 วิ แล้วทุก 10 นาที (มีปัญหา: ทุก 1 นาที) เรียก `about?fields=storageQuota` → สถานะ `ok` / `warn` (≥80%) / `critical` (≥95%) / `full` / `offline` / `auth` (invalid_grant ต้องเชื่อม Drive ใหม่) / `busy` (429, 5xx) / `error` — จำแนกด้วย `classifyDriveError`. คำขอ Drive มี timeout (30 วิ, อัปโหลด 120 วิ)
- **คิว outbox บน D:** (`OUTBOX_DIR` = `D:\VeloAgentData\outbox`, ถ้าไม่มี D: ใช้ `%LOCALAPPDATA%\VeloAgent`): เขียนไม่ผ่านเมื่อไร → ลงคิวทันที (เดิมลงคิวเฉพาะตอนปิดโปรแกรม); ลบตอนออฟไลน์ = ไฟล์ `__del__<ชื่อ>`; Drive กลับมา → `replay()` ส่งขึ้นแล้วลบคิว + `backfillWorks()` ลองอัปโหลดชิ้นงานที่ค้าง. คิวเก่าที่ `%LOCALAPPDATA%\VeloAgent\pending` ถูกย้ายมาอัตโนมัติ (`migrateOldPending`)
- **พื้นที่เต็ม** = อ่านจาก Drive ได้ (`repo.online`) แต่เขียนไม่ได้ (`repo.writable=false`) → งานใหม่ลงคิว จนกว่าจะลบไฟล์ให้พื้นที่พอ
- **เปิดโปรแกรมตอน Drive ล่ม**: ไม่สลับเป็น local ถาวรอีกแล้ว (บั๊กเดิม: `settings.storage='local'` แล้วถูกบันทึกเมื่อแก้ค่าอื่น ข้อมูลไม่ขึ้น Drive อีกเลย). `index.json`/`memory.json` โหลดจาก `MIRROR_DIR` (`D:\VeloAgentData\mirror`, ไม่กี่ KB) แล้วรวมกับฉบับบน Drive ตอนกลับมา (`mergeDoc`: รายการ id เดียวกัน ตัว `updated` ใหม่กว่าชนะ; ข้อจำกัด: แชทที่ลบตอนออฟไลน์อาจกลับมาในรายการ). เปิดแชท/งานที่อยู่บน Drive อย่างเดียวขณะออฟไลน์ → `DriveUnavailableError` (HTTP 503) ไม่สร้างเอกสารเปล่ามาทับ
- **หน้าจอ**: แถบเตือนด้านบน (`#driveBanner`, ปุ่ม "ตรวจตอนนี้" → `POST /api/drive/check`), บรรทัดสถานะใต้แถบข้างแสดง GB ที่ใช้/คิวค้าง, การ์ดตั้งค่าแสดงที่อยู่คิว; หน้าจอถาม `GET /api/drive/health` ทุก 60 วิ และแจ้งเตือน Windows (`velo.app.attention`) ครั้งเดียวต่อการเปลี่ยนสถานะ
- ทดสอบแล้ว: สคริปต์จำลอง Drive (ปกติ → ออฟไลน์กลางทาง → กลับมา, เปิดตอนออฟไลน์ + รวม index, 80/95/เต็ม, สิทธิ์ถูกถอน) ผ่านทุกกรณี. ยังไม่ได้ทดสอบกับ Drive จริงในโปรแกรม (ต้องรีสตาร์ท VeloAgent)
- ยังไม่ได้ทำ (ตั้งใจเลื่อน): บีบอัดแชท/งานเก่าเป็น zip — ข้อมูลทั้งหมดบน Drive ตอนนี้ราว 2 MB จึงยังไม่คุ้ม

## อัปเดต 2026-11-24 — ใช้เครื่องมือ Claude Code ร่วมกัน + ส่งผลงานเครื่องมือขึ้น Drive
- **เครื่องมือแบบจ่ายเฉพาะตอนใช้** (`lib/claudetools.js` → `claudeCli.send({ userText })`): ปกติยังโหมดประหยัด. ข้อความผู้ใช้ล่าสุด (แชท) หรือขั้นค้นคว้า (`web`) เข้าเงื่อนไข →
  - MCP เฉพาะตัว ผ่าน `--mcp-config` (ยังมี `--strict-mcp-config`): `scrapling` (มี URL / ดึงข้อมูลเว็บ; อนุญาตทั้งเซิร์ฟเวอร์) · `rea` (แกะโปรแกรม/decompile/.exe .apk ฯลฯ; อนุญาตเฉพาะเครื่องมืออ่าน-วิเคราะห์ ไม่มี gdb/frida/adb install). ไฟล์ config อยู่ `%LOCALAPPDATA%\VeloAgent\work\claude\mcp-*.json` อ่านจาก `~/.claude.json` mcpServers
  - แนบคู่มือ skill หนึ่งตัวท้าย system prompt (ตัดที่ 20,000 ตัวอักษร): `diagram-design` / `impeccable` / `humanizer` (อ่านจาก plugin cache รุ่นล่าสุด)
  - ไม่ใช้ claude-mem / caveman ใน VeloAgent (ซ้ำกับความจำของ VeloAgent / ทำให้ภาษาไทยห้วน)
  - ปิดทั้งหมด: `settings.claudeTools = false`. วัดจริง: ข้อความทั่วไป ~0.9k token เท่าเดิม; งานที่เปิด Scrapling ~57k token (คำอธิบายเครื่องมือ MCP)
- **ผลงานเครื่องมือ → Drive** (`lib/toolsync.js`, `DriveStore.putTool` → `VeloAgent/ClaudeTools/<tool>/<label>/…`): รันทุกครั้งที่ตรวจสุขภาพ Drive (10 นาที) เมื่อเขียนได้ + `POST /api/drive/sync-tools`
  - move (อัปแล้วลบในเครื่อง): `~/.claude-mem/deliverables`
  - snapshot (อัปเฉพาะไฟล์ที่เปลี่ยน, ในเครื่องคงไว้เพราะเครื่องมือยังใช้): `graphify-out/`, `.ua/` ใน `Documents\VeloAgent Workspaces\*` + `settings.toolSyncDirs`; ข้าม cache/intermediate/node_modules และไฟล์ > 25 MB; manifest ใน `toolsync.json`
- ทดสอบแล้ว: เลือกเครื่องมือ 7 กรณี (รวม "แก้ firmware ESP32" ต้องไม่เปิดอะไร), claude.exe จริง + Scrapling ดึง example.com ได้, จำลอง sync (move/snapshot/ไม่อัปซ้ำ/Drive ล่มไฟล์ไม่หาย). ยังไม่ได้ลองในโปรแกรมจริง (ต้องรีสตาร์ท VeloAgent)
- **ทดสอบในโปรแกรมจริงแล้ว (2026-11-24 12:00):** รีสตาร์ท VeloAgent → `drive health: unknown -> ok`, `/api/drive/check` และ `/api/drive/sync-tools` ทำงาน, หน้าจอไม่มี error, แถบเตือนแสดงถูกเมื่อจำลองสถานะ full. แก้เพิ่ม: รวมข้อมูลตอนออฟไลน์เป็นแบบ 3 ทาง (`mergeDoc(remote, local, base)`) — แชท/ความจำที่ลบตอนออฟไลน์ไม่กลับมาแล้ว
- ⚠ **พื้นที่บัญชีจริงตอนนี้ 50.3 GB** (ใน Drive 16 GB, ที่เหลือ Gmail/Photos) — ถ้าเหลือ 15 GB หลังหมดสิทธิ์นักศึกษา Drive จะ "เต็ม" ทันที: VeloAgent จะเก็บงานลงคิว `D:\VeloAgentData\outbox` และขึ้นแถบเตือนจนกว่าจะลดพื้นที่ลงต่ำกว่า 15 GB
- **ไอคอนแถบงาน (2026-11-24):** เปิด VeloAgent โดยไม่ผ่าน shortcut → แถบงานขึ้นไอคอนอะตอมของ electron.exe. แก้: `ensureShortcuts()` ใน `electron/main.js` สร้าง/อัปเดต `Start Menu\Programs\VeloAgent.lnk` (และ `Desktop\VeloAgent.lnk` ถ้ามีอยู่แล้ว) ให้มี AppUserModelID `VeloAgent` + `VeloAgent.ico` ทุกครั้งที่เปิด — ตรวจแล้วทั้งสองไฟล์มี AUMID ถูกต้อง
  - ต้นเหตุจริง: มี `Start Menu\Programs\Electron.lnk` (สร้าง 2026-11-24 01:45 ชี้ไป electron.exe เปล่า) ที่มี AUMID `VeloAgent` ด้วย → Windows หยิบไอคอนอะตอมจากไฟล์นี้. ย้ายไปถังขยะแล้ว และ `ensureShortcuts()` ย้าย shortcut อื่นใน Programs ที่ใช้ AUMID เดียวกันไปถังขยะทุกครั้งที่เปิด

## อัปเดต 2026-11-25 — โหมดอัตโนมัติ 100% (ผู้ช่วยอัจฉริยะ → ศูนย์คุมงาน), เอกสารได้ทั้ง docx+pdf, แถบ "ตอนนี้" + Token
**ปัญหาที่ผู้ใช้เจอ (งานรายงาน พ.ร.บ.มาตราชั่งตวงวัด):** Claude Code สร้างรายงานเสร็จตั้งแต่ 15:59 แต่หน้างานยังขึ้น "กำลังสร้าง" หลายชั่วโมง เพราะ (1) เช็กลิสต์หา `ปก/หน้าปก` เป็นคำเดียว + ตรวจจากโค้ด Python ไม่ใช่ข้อความใน .docx → ทักผิด 95/100 (2) ส่งรายการแก้ด้วยการวางลงช่อง Terminal แต่ Claude Code ไม่รับ → ผู้คุมรอ "ไฟล์หยุดเปลี่ยน" ไม่รู้จบ (3) ดาวน์โหลดล้มเพราะ tar.exe รับชื่อไฟล์ไทยไม่ได้ (4) ขั้นค้นคว้าต้องกดในแอป Gemini เอง (5) ไม่รู้ว่า AI ตัวไหนทำอะไรอยู่ / ใช้ token เท่าไร
- **`lib/zip.js` (ใหม่)**: เขียน .zip ด้วย Node (ชื่อไฟล์ UTF-8) แทน tar.exe ใน `exportWork`; `docxText()` อ่านข้อความใน .docx, `pdfPages()` นับหน้า PDF — ทดสอบกับไฟล์จริงของผู้ใช้: 46 หน้า ถูกต้อง, unzip ชื่อไทยถูก
- **ผู้คุม (`lib/assistant.js`)**: ตรวจเช็กลิสต์กับ "ข้อความใน .docx จริง" ด้วย; `ปก / หน้าปก` (มี `/`) = ทางเลือก; หน้าปกนับว่ามีเมื่อหน้าแรกของ .docx มีเนื้อหาก่อน คำนำ/สารบัญ; งานประเภทเอกสาร (`wantsDocument`) ต้องมีทั้ง .docx และ .pdf (ข้อที่ยืนยันด้วยโค้ด ส่งแก้อัตโนมัติได้), PDF 0 หน้า = เสีย; prompt เขียน brief สั่งให้ระบุทั้งสองไฟล์; `deliverables(task)` = ไฟล์ที่เปิดดูได้ (DOCX/PDF/XLSX/PPTX/index.html/README) ไม่รวมไฟล์แนบ; `usageBy` แยก token ตาม AI; ไฟล์แนบเก็บชื่อไทย (`safeFileName`) — ทดสอบกับงานจริง: เดิม 95 → 100 ผ่าน, ลบ PDF ออก → จับได้ 80
- **ศูนย์คุมงาน (`lib/conductor.js`)**: `adopt(task, {message})` รับงานจากหน้าผู้ช่วยมาทำต่อทุกขั้น (อนุมัติแผนด้วยผู้คุม → ค้นคว้าผ่าน API ไม่ต้องเปิดแอป Gemini → Claude Code แบบไม่มีหน้าต่าง → ตรวจ → แก้ วนเอง); งานที่มีไฟล์แล้ว = `reviewFirst` ตรวจของเดิมก่อนไม่สร้างใหม่, เคยเปิด Claude Code ในโฟลเดอร์นี้แล้ว = `--continue`; รองานที่ผู้ใช้กดเดินอยู่ให้จบก่อน; `this.live` = กำลังทำอะไร (ชื่อเครื่องมือ+ไฟล์ / ข้อความล่าสุด); Claude เงียบเกิน 12 นาที = หยุดรอบนั้น; ภารกิจนานเกิน `conductorMaxMinutes` (90) = ส่งงานล่าสุดให้ผู้ใช้ (`needs_you:time`); `usageBy` ต่อภารกิจ/งาน; kickoff สั่งเอกสารให้ได้ docx+pdf; `missionFor(taskId)` สำหรับหน้างาน — ทดสอบด้วย Claude ปลอม: รับงานจริง → ตรวจผ่าน 100 → passed ไม่เรียก Claude; ส่งข้อความแก้ → `--continue` → ไฟล์เปลี่ยน → ผ่าน, token เข้าตาราง
- **`server.js`**: `POST /api/tasks` สร้างงานแล้ว `conductor.adopt` ทันทีเมื่อ `autoPilot`; `GET /api/tasks/:id` มี `mission` + `deliverables`; ใหม่ `POST /api/tasks/:id/autopilot {message}`, `POST /api/tasks/:id/open-file {rel, reveal}` (เปิดด้วยโปรแกรมปกติ, ตรวจว่าอยู่ในโฟลเดอร์งาน); observer ข้ามงานที่มีภารกิจ; **ปิดงานเอง (ย้ายขึ้น Drive) เฉพาะเมื่อ `autoFinish: true`** (ค่าเริ่มต้นเก็บไฟล์ไว้ในเครื่องให้เปิดดู); whitelist `conductorMaxMinutes`, `autoFinish`
- `lib/config.js`: `autoPilot` ค่าเริ่มต้น **true** (ถ้า settings.json บันทึก false ไว้ ต้องเปิดที่ ตั้งค่า › ผู้คุมในเครื่อง › โหมดอัตโนมัติ); `lib/builders.js`: ไม่นับไฟล์ล็อก `~$` ของ Word/Excel เป็นงานเปลี่ยน
- **หน้าจอ**: `public/nowstrip.js` (ใหม่) แถบ "ตอนนี้" บนสุดของหน้างาน: สถานะเป็นภาษาคน + AI ที่ทำอยู่ + กิจกรรมล่าสุด + เวลา/คะแนน/โมเดล + ปุ่มเปิดชิ้นงานแต่ละไฟล์ + ตาราง Token แยกตาม AI + ปุ่มเดียว ("ให้ระบบทำต่อเองจนเสร็จ" / "หยุด" / "สั่งแก้เพิ่ม" / "ลองต่ออีกรอบ"), อัปเดตทุก 4 วิ; กล่องแนะนำทีละขั้น (`guide.js`) ไม่แสดงเมื่อระบบทำเอง; กล่องเฝ้าดู/ผลตรวจพับไว้; `supervisor.js` ส่งแก้ Claude Code ผ่าน `startAutopilot` (ปิดช่อง Terminal ของงานนั้นก่อน) แทนการวางลง Terminal; `assistant.js` โหมดอัตโนมัติไม่เปิดแอป Gemini/Terminal ให้กดเอง; สไตล์ `.ns-*` ตาม Design System v2; ข้อความ `ns.*` th/en ท้าย `public/i18n.js`
- **ยังไม่ได้ทดสอบในโปรแกรมจริง (ต้องรีสตาร์ท VeloAgent):** ปุ่มเปิดไฟล์ด้วย explorer.exe, แถบ "ตอนนี้" ใน Electron, ภารกิจจริงกับ claude.exe + ผู้ตรวจ Opus

## อัปเดต 2026-11-25 (23:00) — ขั้นตรวจอัตโนมัติช้า 13 นาที/รอบ → ถามโมเดลรวดเดียว
- อาการ: ภารกิจ #2 ค้างที่ "ตรวจอัตโนมัติ + รันจริง" นาน — ไทม์ไลน์จริง 22:36:40 → 22:49:33 = ตรวจรอบเดียว 13 นาที เพราะ `reviewByChecklist` ถาม deepseek-r1:7b (ในเครื่อง) ทีละข้อเรียงกัน แล้วส่ง Gemini ตัดสินซ้ำทีละข้ออีก ("รันจริง" ไม่ได้รันอะไร — runtimeCheck ทำเฉพาะงานที่มี index.html)
- แก้ `lib/assistant.js`: `checkItem(..., { defer: true })` คืน `{pending:true}` แทนการเรียกโมเดล → `checkItemsModel(task, items, work, role)` ถามทุกข้อที่โค้ดตัดสินไม่ได้ใน **การเรียกครั้งเดียว** (มี Gemini API = role 'judge' เห็นไฟล์ 60k ตัวอักษร / ไม่มี = โมเดลในเครื่องครั้งเดียว) ข้อที่ตอบไม่ครบค่อยถามทีละข้อแบบเดิม; ตัดสินซ้ำ (escalate) ก็รวดเดียว — ทดสอบกับไฟล์รายงานจริง: เรียกโมเดล 1 ครั้ง
- แก้ `lib/conductor.js`: เปิดโปรแกรมใหม่ระหว่างภารกิจ → ภารกิจที่เคยสั่งตัวสร้างงานแล้วกลับเข้าคิวแบบ `reviewFirst` (ตรวจของเดิมก่อน ไม่สั่งสร้างทับ)

## อัปเดต 2026-11-25 (23:40) — เลือกไฟล์ผลลัพธ์ก่อนเริ่ม + สลับ Claude → Gemini เมื่อหมดโควตา
- **เลือกไฟล์ผลลัพธ์** (ผู้ใช้บ่นว่าทำมาทุกไฟล์ เปลือง token): หน้าผู้ช่วยอัจฉริยะ กด "วิเคราะห์งาน" → แผง "อยากได้ไฟล์แบบไหนจากงานนี้" (Word/PDF/Excel/PowerPoint/เว็บไซต์/Markdown/โค้ด/ให้ AI เลือก; เดาให้ก่อนจากคำสั่งด้วย `guessOutputs`) → "เริ่มทำงาน" (`public/assistant.js renderOutputPicker`, สไตล์ `.out-*`, ข้อความ `op.*`)
  - `task.outputs` (`lib/assistant.js OUTPUT_KINDS / cleanOutputs / outputsOf / outputRule`) ส่งผ่าน `POST /api/tasks {outputs}` → ใส่ในคำสั่งวางแผน, `ctxHeader` (ค้นคว้า/brief), prompt เขียน brief, kickoff ของศูนย์คุมงาน (แทนข้อ "ต้องมี README" เมื่อไม่ได้เลือกโค้ด), รอบ "ทำต่อ" และเกณฑ์ docs ของผู้ตรวจ Opus (ห้ามขอ README/ไฟล์ที่ไม่ได้สั่ง — รอบก่อน Opus หัก docs 35 เพราะไม่มี README)
  - ตรวจด้วยโค้ด: ทุกชนิดที่เลือกต้องมีไฟล์จริง (`documentIssues`), แถบ "ตอนนี้" แสดงเฉพาะไฟล์ชนิดที่สั่ง + บรรทัด "ไฟล์ที่สั่ง: …"; `outputs` ว่าง = พฤติกรรมเดิม (`wantsDocument`)
- **สลับ AI เมื่อ Claude หมดโควตา** (เดิม: ติดลิมิต → `limitUntil` หยุดทุกภารกิจจนรีเซ็ต — เปิดเครื่องทิ้งไว้กลางคืนงานไม่เดิน):
  - `lib/apibuilder.js` (ใหม่): ตัวสร้างงานสำรองผ่าน Gemini API (API Key เดิม) แบบเอเจนต์ function calling — `list_files / read_file (อ่าน .docx ได้) / write_file / edit_file / run (python, py, node, venv-python เท่านั้น ไม่มี shell, ในโฟลเดอร์งาน, 5 นาที) / finish`; สูงสุด 80 รอบ/30 นาที; 429 รอ 20–80 วิแล้วลองใหม่; ตัดผลเครื่องมือเก่าให้สั้น; เก็บ `thoughtSignature` ตาม API; รุ่น = `fallbackBuilderModel` หรือ `gemini-flash-latest`
  - `lib/conductor.js`: `runBuilder` ของ Claude ล้มด้วยลิมิต → `markClaudeLimited` (อ่าน "resets 4:10am" เป็นเวลาจริง, อ่านไม่ออก = 5 ชม.) → `runFallbackBuilder` ทำรอบเดิมต่อทันที; ระหว่างนั้นข้ามผู้ตรวจ Opus (ใช้ผลตรวจอัตโนมัติ), ลิมิตตอนตรวจ/ขั้นอื่น = สลับแทนการหยุด, `Assistant.chain()` ตัด claude-cli ออกทุกบทบาทจนรีเซ็ต แล้วกลับมาใช้ Claude เอง; ปิดได้ด้วย `builderFallback: false`; แถบ "ตอนนี้" แสดง "Claude หมดโควตา — ใช้ Gemini ทำต่อจนถึง HH:MM"
  - ทดสอบ (Claude ปลอมที่ตอบ "hit your 5-hour limit · resets 4:10am" + Gemini API จำลอง): สลับเป็น Gemini, เขียนไฟล์ในโฟลเดอร์งาน, ตรวจ, ส่งงานได้; ห้ามอ่านนอกโฟลเดอร์/ห้ามรัน cmd ถูกปฏิเสธจริง; token แยกแถว "Gemini API · gemini-flash-latest"
- **ยังไม่ได้ทดสอบกับของจริง:** เรียก Gemini API จริงแบบ function calling และการรัน python บน Windows ของผู้ใช้ (python-docx/reportlab ต้องติดตั้งใน .venv ของงาน)

## อัปเดต 2026-11-25 (23:55) — ใช้บัญชี Google AI Pro ผ่าน Antigravity CLI แทน Claude เมื่อติดลิมิต + Python กลาง + % บนแถบ
- **ทำไมไม่คุมแอป Gemini บนเดสก์ท็อป**: แอปเป็นหน้าแชท ไม่มีช่องทางให้โปรแกรมอื่นสั่งงาน/อ่าน-เขียนไฟล์ (เคยลองคุมหน้าจอแล้วพัง) → ใช้ `agy.exe` (Antigravity CLI ทางการของ Google ที่ล็อกอินบัญชีเดียวกัน, AI Pro ได้โควตาสูงกว่า) โหมดไม่มีหน้าต่าง `-p` ตามเอกสาร antigravity.google/docs/cli/headless
- `lib/agybuilder.js` (ใหม่): `agy -p <คำสั่ง> --output-format stream-json --mode=accept-edits --print-timeout 25m [--model <Gemini Pro ใหม่สุดจาก agy models>]` cwd = โฟลเดอร์งาน — accept-edits = แก้ไฟล์ในโฟลเดอร์งานเองได้ แต่คำสั่ง terminal ถูก soft-deny (ไม่ต้องแก้ permissions ใน ~/.gemini/antigravity-cli/settings.json) → สั่งให้ agy เขียน `output/build.py` แล้ว **VeloAgent รันเอง** ด้วย Python กลาง; พัง → ส่ง error กลับให้ agy แก้ใน `--conversation` เดิม (≤2 รอบ); เงียบ 12 นาที = หยุด; token จาก `result.usage` (input+cache_read / output+thinking)
- `lib/pyenv.js` (ใหม่): Python กลางที่ `%LOCALAPPDATA%\VeloAgent\pyenv` สร้างเองตอนเปิดโปรแกรม (py -3 → python), ติดตั้ง python-docx, docx2pdf (ผ่าน Word), reportlab, openpyxl, python-pptx, matplotlib — ใช้ทั้ง agy builder และ Gemini API builder (`venv-python` ไม่เจอ .venv ในงาน → ใช้ตัวกลาง)
- `lib/conductor.js`: `runFallbackBuilder` ลอง **Antigravity ก่อน → Gemini API**; agy ติดลิมิต = พัก 1 ชม.; ปิดได้ `agyBuilder: false`; `missionFor().percent` = % ตามขั้น (คิว 3 · วางแผน 10 · ค้นคว้า 22+ · สร้าง 36+ · แก้ 62+ · ตรวจ 76+ · ผู้ตรวจ 86+ · เสร็จ 100) — แถบ "ตอนนี้" แสดงตัวเลข % ข้างแถบ (`.ns-barrow/.ns-pct`)
- `server.js`: `POST /api/app/restart` (electron `veloAppRestart` = relaunch+quit), `POST/GET /api/selftest/builders {engines:['agy','api']}` ทดสอบจริงในโฟลเดอร์ `%LOCALAPPDATA%\VeloAgent\work\selftest\…` (Word+PDF ภาษาไทย 1 หน้า → ตรวจหัวข้อใน docx + จำนวนหน้า PDF), เริ่ม `ensurePyEnv()` ตอนเปิดโปรแกรม
- ทดสอบใน sandbox: agy ปลอม (รอบแรกสคริปต์พัง → แก้ในบทสนทนาเดิม → รันผ่าน) ทำงานถูก; **ทดสอบของจริงบนเครื่องผู้ใช้ผ่าน /api/selftest/builders หลังรีสตาร์ท**
- (00:00) ขั้นตรวจหลังรีสตาร์ท 23:11 ยังใช้ 33 นาที: review-4 "by deepseek-r1" = ชุดถาม Gemini รวดเดียวอ่านผลไม่ได้ → ตกไปถามทีละข้อด้วยโมเดลในเครื่อง → แก้ `checkItemsModel` ให้ขอคำตอบสั้น + แกะ JSON แบบผ่อนปรน (ทีละรายการ), ข้อที่ยังไม่ได้คำตอบถาม Gemini ทีละข้อ (ไม่ใช้ deepseek ถ้ามี Gemini), log `batch check …` (จำนวนข้อ/ตอบได้/วินาที); `GET /api/log/tail?n=&grep=` อ่านท้าย server.log จากหน้าโปรแกรม
