// VeloAgent — กล่อง "ตอนนี้ต้องทำอะไร": บอกผู้ใช้ตรงๆ ว่าขั้นนี้ต้องกดอะไร หรือแค่รอ
// อ่านสถานะงาน + ข้อความบนหน้าจอช่อง Terminal (Claude Code / agy) เพื่อรู้ว่าตัวสร้างงานกำลังรออะไรอยู่
const GUIDE = { last: '' };

const STAGES = ['plan', 'research', 'brief', 'build', 'review', 'done'];
function stageOf(x) {
  if (x.status === 'done') return 'done';
  if (x.status === 'planning' || x.status === 'awaiting') return 'plan';
  if (x.status === 'waiting_user') return 'research';
  if (x.status === 'running' || x.status === 'awaiting_continue') {
    const cur = x.plan?.steps?.find(s => s.status === 'running');
    return cur?.kind === 'research' || cur?.kind === 'compare' ? 'research' : 'brief';
  }
  if (x.status === 'ready') return 'build';
  if (x.status === 'building') return (x.reviews || []).length ? 'review' : 'build';
  return 'plan';
}

function stepperHtml(x) {
  const cur = STAGES.indexOf(stageOf(x));
  return `<div class="stepper">${STAGES.map((s, i) => `<span class="st ${i < cur ? 'past' : i === cur ? 'now' : ''}">${i < cur ? '✓ ' : ''}${t('g.stage.' + s)}</span>`).join('<span class="arrow">›</span>')}</div>`;
}

// ข้อความล่าสุดบนหน้าจอช่อง Terminal
function termScreen(pane, lines = 40) {
  try {
    const b = pane.xterm.buffer.active;
    const out = [];
    for (let i = Math.max(0, b.length - lines); i < b.length; i++) out.push(b.getLine(i)?.translateToString(true) || '');
    return out.join('\n');
  } catch { return ''; }
}

// อ่านว่า Claude Code / agy กำลังรออะไร
function terminalState(text) {
  const tail = text.split('\n').slice(-25).join('\n');
  if (/\[(โปรแกรมจบการทำงาน รหัส|process exited with code) -?\d+\]\s*$/.test(text.trimEnd())) return 'exited';
  if (/Choose the text style|Choose your color scheme/i.test(tail)) return 'theme';
  if (/Press Enter to continue/i.test(tail)) return 'enter';
  if (/trust the files|Do you trust|trust this folder/i.test(tail)) return 'trust';
  if (/Select login method|log in|sign in/i.test(tail) && /❯|>/.test(tail)) return 'login';
  if (/Do you want to (create|make this edit|proceed|run|write)|Yes, and don't ask again|Allow .*\?/i.test(tail)) return 'permission';
  // ดูเฉพาะบรรทัดล่างสุด (ข้อความเก่าที่เลื่อนขึ้นไปมีคำว่า Write/Running อยู่แล้ว ทำให้เข้าใจผิดว่ายังทำงาน)
  const bottom = text.trimEnd().split('\n').slice(-8).join('\n');
  if (/esc to interrupt|ctrl\+c to (interrupt|cancel)/i.test(bottom)) return 'working';
  if (/\? for shortcuts|shift\+tab to cycle|auto mode on|^\s*[>❯]\s*$/im.test(bottom)) return 'idle';
  return 'unknown';
}

const termAction = (key) => `<button class="primary g-act" data-g="${key}">${t('g.btn.' + key)}</button>`;

// คำนวณปุ่มลูกศรที่ต้องกดเพื่อเลื่อนจากตัวเลือกที่ถูกเลือกอยู่ (> หรือ ❯) ไปยังตัวเลือกเป้าหมาย แล้วกด Enter
// เช่น หน้าถาม trust ตัวเลือกเริ่มต้นคือ "No, exit" ต้องเลื่อนลงไป "Yes" ก่อน
function menuKeys(text, target) {
  const lines = text.split('\n').slice(-25);
  const sel = lines.findIndex(l => /^\s*[❯>]\s+\S/.test(l));
  if (sel < 0) return null;
  let tgt = -1;
  for (let d = 0; d <= 8 && tgt < 0; d++) {
    for (const i of [sel + d, sel - d]) if (lines[i] !== undefined && target.test(lines[i].replace(/^\s*[❯>]?\s*/, ''))) { tgt = i; break; }
  }
  if (tgt < 0) return null;
  // นับเฉพาะบรรทัดตัวเลือก (ไม่ว่าง) ระหว่างตัวที่เลือกอยู่กับเป้าหมาย
  const [a, b] = sel < tgt ? [sel, tgt] : [tgt, sel];
  const moves = lines.slice(a + 1, b + 1).filter(l => l.trim()).length;
  return (sel < tgt ? '\x1b[B' : '\x1b[A').repeat(moves) + '\r';
}
const YES = /^(\d+\.\s*)?Yes\b(?!, and don)/i;
const YES_ALL = /^(\d+\.\s*)?Yes, and don'?t ask again/i;

function nextStep(x) {
  const p = x.plan || {};
  const app = t('builder.' + (p.builder || 'claude-code'));
  const files = Object.keys(x.observe?.files || {}).length;
  const last = (x.reviews || []).at(-1);
  const pane = window.velo && typeof wsFind === 'function' ? wsFind(x.id, 'build') : null;

  if (x.status === 'planning') return { kind: 'wait', text: t('g.planning') };
  if (x.status === 'awaiting') return { kind: 'do', text: t('g.approve'), btn: `<button class="primary g-act" data-g="approve">${t('as.approve')}</button>` };
  if (x.status === 'running' || x.status === 'awaiting_continue') {
    const cur = p.steps?.find(s => s.status === 'running');
    return { kind: 'wait', text: t('g.running', { step: cur ? t('kind.' + cur.kind) : '…' }) };
  }
  if (x.status === 'waiting_user') return { kind: 'do', text: t('g.research') };
  if (x.status === 'failed' || x.status === 'stopped') return { kind: 'do', text: t('g.failed'), btn: `<button class="primary g-act" data-g="resume">${t('as.resume')}</button>` };
  if (x.status === 'ready') {
    if (p.builder === 'chat') return { kind: 'do', text: t('g.readyChat'), btn: `<button class="primary g-act" data-g="handoff">${t('as.handoff')}</button>` };
    return { kind: 'do', text: t('g.ready', { app }), btn: `<button class="primary g-act" data-g="launch">▶ ${t('bd.launch', { app })}</button>` };
  }
  if (x.status === 'done') {
    // ย้ายขึ้น Drive แล้ว → เปิดดูใน Drive / ดาวน์โหลด (ไม่มีไฟล์ในเครื่องให้พรีวิว)
    if (x.archive?.folderId) return { kind: 'ok', text: t(x.archive.removed ? 'g.doneDrive' : 'g.doneDriveKept', { cat: t('g.cat.' + x.archive.cat) }), btn: `<button class="primary g-act" data-g="drive">${t('g.btn.drive')}</button>` };
    return { kind: 'ok', text: t('g.done') + (x.archiveError ? ` (${t('g.archiveFail')})` : ''), btn: previewFile(x) ? `<button class="primary g-act" data-g="preview">${t('pv.open')}</button>` : '' };
  }

  // ---- กำลังสร้างงาน ----
  if (!pane) return { kind: 'do', text: t('g.noPane', { app }), btn: `<button class="primary g-act" data-g="launch">▶ ${t('bd.launch', { app })}</button>` };
  if (last?.pass) return { kind: 'ok', text: t('g.passed'), btn: (previewFile(x) ? `<button class="primary g-act" data-g="preview">${t('pv.open')}</button> ` : '') + `<button class="g-act" data-g="finish">${t('bd.finish')}</button>` };
  if (pane.type === 'term') {
    const st = pane.exited ? 'exited' : terminalState(termScreen(pane));
    if (st === 'exited') return { kind: 'do', text: t('g.term.exited', { app }), btn: `<button class="primary g-act" data-g="launch">↻ ${t('bd.relaunch', { app })}</button>` };
    if (['theme', 'enter'].includes(st)) return { kind: 'do', text: t('g.term.' + st, { app }), btn: termAction('enter') };
    if (st === 'trust') return { kind: 'do', text: t('g.term.trust', { app }), btn: termAction('yes') };
    if (st === 'permission') return { kind: 'do', text: t('g.term.permission', { app }), btn: termAction('allowAll') + ' ' + termAction('yes') };
    if (st === 'login') return { kind: 'do', text: t('g.term.login', { app }) };
    if (st === 'working') return { kind: 'wait', text: t('g.term.working', { app }) };
  } else if (pane.type === 'dock' && !files) {
    return { kind: 'do', text: t('g.dock', { app }) };
  }
  if (last && !last.pass && last.dispatched && last.ts >= (x.observe?.lastChange || 0)) return { kind: 'wait', text: t('g.fixing', { app, n: last.round }) };
  if (last && !last.pass && !last.dispatched) {
    return last.issues.some(i => i.verified)
      ? { kind: 'wait', text: t('g.sendingFix'), btn: `<button class="g-act" data-g="sendFix">${t('sv.send')}</button>` }
      : { kind: 'do', text: t('g.checkIssues'), btn: `<button class="primary g-act" data-g="finish">${t('g.btn.goodEnough')}</button> <button class="g-act" data-g="sendFix">${t('sv.send')}</button>` };
  }
  if (!files) return { kind: 'wait', text: t('g.noFilesYet', { app }) };
  return { kind: 'wait', text: t('g.reviewSoon') };
}

function guideHtml(x) {
  const n = nextStep(x);
  // ปุ่มดูชิ้นงานอยู่ในกล่องตลอดเมื่อมีไฟล์แล้ว — ดูเองก่อนตัดสินใจส่งแก้ (ประหยัดโทเคน)
  if (x.status === 'building' && previewFile(x) && !String(n.btn || '').includes('data-g="preview"')) {
    n.btn = `<button class="g-act" data-g="preview">${t('pv.open')}</button>` + (n.btn ? ' ' + n.btn : '');
  }
  // ปุ่มดาวน์โหลดไฟล์งาน (.zip) — มีเมื่อมีไฟล์งานแล้ว
  if ((x.status === 'building' || x.status === 'done') && Object.keys(x.observe?.files || {}).length) {
    n.btn = (n.btn ? n.btn + ' ' : '') + `<button class="g-act" data-g="download">${t('g.btn.download')}</button>`;
  }
  const icon = n.kind === 'do' ? '👉' : n.kind === 'ok' ? '✅' : '⏳';
  return `${stepperHtml(x)}<div id="nextStep" class="next-step ${n.kind}"><div class="ns-title">${icon} ${t(n.kind === 'do' ? 'g.youDo' : n.kind === 'ok' ? 'g.ok' : 'g.wait')}</div>
    <div class="ns-text">${n.text}</div>${n.btn ? `<div class="ns-actions">${n.btn}</div>` : ''}</div>`;
}

function bindGuide(x) {
  const box = document.getElementById('nextStep');
  if (!box) return;
  box.onclick = async e => {
    const g = e.target.closest('[data-g]')?.dataset.g;
    if (!g) return;
    const pane = wsFind(x.id, 'build');
    if (g === 'approve') return approveTask();
    if (g === 'resume') return runTask();
    if (g === 'handoff') return handoffTask();
    if (g === 'launch') return launchEmbedded(x);
    if (g === 'preview') return openPreview(x);
    if (g === 'download') return downloadWork(x);
    if (g === 'drive') return window.open(`https://drive.google.com/drive/folders/${x.archive.folderId}`);
    if (g === 'finish') { $('#wFinish')?.click(); return; }
    if (g === 'sendFix') return dispatchRevision(x, x.reviews.at(-1));
    // ปุ่มกดแทนในช่อง Terminal (ผู้ใช้เป็นคนกดเอง)
    if (pane?.type === 'term' && !pane.exited) {
      // อ่านหน้าจอ ณ ตอนกด เพื่อเลื่อนไปตัวเลือกที่ถูกต้องก่อนกด Enter — ถ้าหาไม่เจอจะไม่กดอะไรเลย
      const screen = termScreen(pane);
      const keys = g === 'enter' ? '\r' : menuKeys(screen, g === 'allowAll' ? YES_ALL : YES);
      if (!keys) { toast(t('g.cantFind'), true); return; }
      velo.term.write(pane.id, keys);
      WS.active[`task:${x.id}`] = pane.id;
      wsLayout();
      setTimeout(() => { pane.xterm?.focus(); refreshGuide(); }, 600);
    }
  };
}

// ดาวน์โหลดไฟล์งานเป็น .zip ลงโฟลเดอร์ Downloads
async function downloadWork(x) {
  const r = await api(`/api/tasks/${x.id}/download`, { method: 'POST' }).catch(e => ({ ok: false, error: e.message }));
  if (r.ok) toast(t('g.downloaded', { n: r.count, file: r.file.split(/[\\/]/).pop() }));
  else toast(t('g.downloadFail') + (r.error ? ` (${r.error})` : ''), true);
}

// อัปเดตกล่องทุก 2 วินาที (เฉพาะกล่อง ไม่วาดทั้งหน้าใหม่)
function refreshGuide() {
  const x = AS.task;
  const box = document.getElementById('nextStep');
  if (!x || !box || S.view !== 'assistant') return;
  const html = guideHtml(x);
  if (html === GUIDE.last) return;
  GUIDE.last = html;
  const wrap = document.createElement('div');
  wrap.innerHTML = html;
  box.previousElementSibling?.classList.contains('stepper') && box.previousElementSibling.replaceWith(wrap.firstElementChild);
  box.replaceWith(wrap.lastElementChild);
  bindGuide(x);
}
setInterval(refreshGuide, 2000);

// ป้าย "เก็บบน Google Drive" ด้านล่างแถบซ้าย → คลิกเปิดโฟลเดอร์ ชิ้นงาน บน Drive
document.addEventListener('click', e => {
  if (!e.target.closest('#storageInfo')) return;
  const u = S.st?.storage?.worksUrl;
  if (u) window.open(u);
});
setInterval(() => {
  const el = document.getElementById('storageInfo');
  if (el && S.st?.storage?.worksUrl) { el.title = t('g.openWorks'); el.style.cursor = 'pointer'; }
}, 3000);
