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
  if (/Choose the text style|Choose your color scheme/i.test(tail)) return 'theme';
  if (/Press Enter to continue/i.test(tail)) return 'enter';
  if (/trust the files|Do you trust|trust this folder/i.test(tail)) return 'trust';
  if (/Select login method|log in|sign in/i.test(tail) && /❯|>/.test(tail)) return 'login';
  if (/Do you want to (create|make this edit|proceed|run|write)|Yes, and don't ask again|Allow .*\?/i.test(tail)) return 'permission';
  if (/esc to interrupt|✻|Thinking|Working|Reading|Writing|Creating|Editing|Running/i.test(tail)) return 'working';
  if (/\? for shortcuts|^\s*>\s*$/m.test(tail)) return 'idle';
  return 'unknown';
}

const termAction = (key) => `<button class="primary g-act" data-g="${key}">${t('g.btn.' + key)}</button>`;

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
  if (x.status === 'done') return { kind: 'ok', text: t('g.done'), btn: previewFile(x) ? `<button class="primary g-act" data-g="preview">${t('pv.open')}</button>` : '' };

  // ---- กำลังสร้างงาน ----
  if (!pane) return { kind: 'do', text: t('g.noPane', { app }), btn: `<button class="primary g-act" data-g="launch">▶ ${t('bd.launch', { app })}</button>` };
  if (last?.pass) return { kind: 'ok', text: t('g.passed'), btn: (previewFile(x) ? `<button class="primary g-act" data-g="preview">${t('pv.open')}</button> ` : '') + `<button class="g-act" data-g="finish">${t('bd.finish')}</button>` };
  if (pane.type === 'term') {
    const st = terminalState(termScreen(pane));
    if (['theme', 'enter', 'trust'].includes(st)) return { kind: 'do', text: t('g.term.' + st, { app }), btn: termAction('enter') };
    if (st === 'permission') return { kind: 'do', text: t('g.term.permission', { app }), btn: termAction('allowAll') + ' ' + termAction('enter') };
    if (st === 'login') return { kind: 'do', text: t('g.term.login', { app }) };
    if (st === 'working') return { kind: 'wait', text: t('g.term.working', { app }) };
  } else if (pane.type === 'dock' && !files) {
    return { kind: 'do', text: t('g.dock', { app }) };
  }
  if (last && !last.pass && last.dispatched && last.ts >= (x.observe?.lastChange || 0)) return { kind: 'wait', text: t('g.fixing', { app, n: last.round }) };
  if (last && !last.pass && !last.dispatched) {
    return last.issues.some(i => i.verified)
      ? { kind: 'wait', text: t('g.sendingFix') }
      : { kind: 'do', text: t('g.checkIssues'), btn: `<button class="primary g-act" data-g="sendFix">${t('sv.send')}</button>` };
  }
  if (!files) return { kind: 'wait', text: t('g.noFilesYet', { app }) };
  return { kind: 'wait', text: t('g.reviewSoon') };
}

function guideHtml(x) {
  const n = nextStep(x);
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
    if (g === 'finish') { $('#wFinish')?.click(); return; }
    if (g === 'sendFix') return dispatchRevision(x, x.reviews.at(-1));
    // ปุ่มกดแทนในช่อง Terminal (ผู้ใช้เป็นคนกดเอง)
    if (pane?.type === 'term') {
      if (g === 'enter') velo.term.write(pane.id, '\r');
      if (g === 'allowAll') velo.term.write(pane.id, '\x1b[B\r'); // เลื่อนลงไป "Yes, and don't ask again" แล้ว Enter
      WS.active[`task:${x.id}`] = pane.id;
      wsLayout();
      setTimeout(() => { pane.xterm?.focus(); refreshGuide(); }, 600);
    }
  };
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
