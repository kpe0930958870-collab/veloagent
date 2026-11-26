// VeloAgent — แถบ "ตอนนี้" บนสุดของหน้างาน: ตอบคำถามเดียวให้ชัด "ใครกำลังทำอะไร งานอยู่ไหน ใช้ไปเท่าไร"
// + ปุ่มเปิดชิ้นงาน (Word/PDF/…) ทันทีที่มีไฟล์ + ตาราง Token แยกตาม AI + ปุ่มเดียว "ให้ระบบทำต่อเองจนเสร็จ"
const NS = { timer: 0, taskId: null, openTok: false };

const tOr = (key, fallback) => { const v = t(key); return v === key ? fallback : v; };
const NS_ACTIVE = ['queued', 'planning', 'researching', 'building', 'reviewing', 'revising'];
const fmtK = n => (n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1000 ? Math.round(n / 1000) + 'k' : String(n || 0));
const fmtAgo = ts => {
  if (!ts) return '';
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  return s < 60 ? t('ns.secAgo', { n: s }) : s < 3600 ? t('ns.minAgo', { n: Math.round(s / 60) }) : t('ns.hrAgo', { n: (s / 3600).toFixed(1) });
};
const fmtDur = ms => { const m = Math.max(0, Math.round(ms / 60000)); return m < 60 ? t('ns.min', { n: m }) : t('ns.hr', { h: Math.floor(m / 60), m: m % 60 }); };

// ข้อความสถานะเป็นภาษาคน
function nsHeadline(x) {
  const m = x.mission;
  if (m) {
    if (m.status === 'queued') {
      if (m.gate && !m.gate.ok) return { tone: 'wait', title: t('ns.q.' + (m.gate.why || 'wait'), { time: m.gate.until ? new Date(m.gate.until).toTimeString().slice(0, 5) : '' }) };
      return { tone: 'wait', title: m.queuePos ? t('ns.queuedN', { n: m.queuePos }) : t('ns.queued') };
    }
    if (NS_ACTIVE.includes(m.status)) {
      const who = m.live?.who || (m.status === 'planning' || m.status === 'researching' ? 'Gemini / Claude' : 'Claude Code');
      const what = t('ns.s.' + m.status) + (m.rounds ? ` · ${t('ns.round', { n: m.rounds + (m.status === 'reviewing' ? 0 : 1) })}` : '');
      return { tone: 'run', title: `${what}`, who };
    }
    if (m.status === 'passed') return m.caveat
      ? { tone: 'ok', title: t('ns.passedBest', { score: m.score ?? '-' }) }
      : { tone: 'ok', title: t('ns.passed', { score: m.score ?? '-' }) };
    if (m.status === 'accepted') return { tone: 'ok', title: t('ns.accepted') };
    if (m.status === 'needs_you') {
      const [k, ...rest] = String(m.reason || '').split(':');
      return { tone: 'warn', title: tOr('ns.needs.' + k, t('ns.needsYou')).replace('{v}', rest.join(':')) };
    }
    if (m.status === 'failed') return { tone: 'bad', title: t('ns.failed'), detail: m.reason };
    if (m.status === 'stopped') return { tone: 'wait', title: t('ns.stopped') };
  }
  // ยังไม่ได้ให้ศูนย์คุมงานรับไป — บอกตามสถานะงานเดิม
  if (x.status === 'done') return { tone: 'ok', title: t('ns.doneManual') };
  if (x.status === 'running' || x.status === 'planning') return { tone: 'run', title: t('ns.manualRunning') };
  return { tone: 'wait', title: t('ns.handing') }; // เปิดงานแล้วเซิร์ฟเวอร์ส่งให้ศูนย์คุมงานเอง
}

function nsLive(m) {
  if (!m?.live || !NS_ACTIVE.includes(m.status)) return '';
  const raw = m.live.text || '';
  const key = 'ns.live.' + raw;
  const text = tOr(key, raw);
  return `<div class="ns-live"><span class="ns-dot"></span><span class="ns-who">${esc(m.live.who || '')}</span><span class="ns-what">${esc(text)}</span><span class="ns-ago">${fmtAgo(m.live.ts)}</span></div>`;
}

function nsFiles(x) {
  const list = x.deliverables || [];
  const head = `<div class="ns-files-head"><span>${t('ns.filesTitle')}</span>${list.length ? `<button class="ns-file-link" data-rel="${esc(list[0].rel)}" data-reveal="1">${t('ns.showInFolder')}</button>` : ''}</div>`;
  if (!list.length) return `<div class="ns-files">${head}<div class="ns-empty">${t('ns.noFilesYet')}</div></div>`;
  return `<div class="ns-files">${head}<div class="ns-file-grid">${list.map(f => `<button class="ns-file" data-rel="${esc(f.rel)}" title="${esc(f.rel)}"><span class="att-kind">${f.kind}</span><span class="ns-fname">${esc(f.rel.split('/').pop())}</span><span class="ns-fsize">${fmtN(f.size)}B · ${fmtTime(f.mtime)}</span></button>`).join('')}</div></div>`;
}

function nsTokens(x) {
  const by = { ...(x.usageBy || {}) };
  const rows = Object.entries(by).sort((a, b) => (b[1].in + b[1].out) - (a[1].in + a[1].out));
  const tin = x.usage?.in || 0, tout = x.usage?.out || 0;
  if (!tin && !tout) return '';
  return `<details class="ns-tok" ${NS.openTok ? 'open' : ''}><summary><span>${t('ns.tokens')}</span><b>${fmtK(tin + tout)}</b><span class="muted">${t('ns.inOut', { in: fmtK(tin), out: fmtK(tout) })}</span></summary>
    ${rows.length ? `<table><thead><tr><th>${t('ns.tokAi')}</th><th>${t('ns.tokCalls')}</th><th>${t('ns.tokIn')}</th><th>${t('ns.tokOut')}</th></tr></thead><tbody>
      ${rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${v.calls}</td><td>${fmtK(v.in)}</td><td>${fmtK(v.out)}</td></tr>`).join('')}</tbody></table>
      <div class="muted small-text">${t('ns.tokNote')}</div>` : ''}
  </details>`;
}

// ไม่มีปุ่มที่ "ต้อง" กด — หยุด/สั่งแก้เพิ่ม เป็นทางเลือก; ปุ่มหลักขึ้นเฉพาะตอนผู้ใช้กดหยุดเองหรือระบบล้มซ้ำจนเลิกลองแล้ว
function nsActions(x) {
  const m = x.mission;
  if (!x.plan || !m) return '';
  if (NS_ACTIVE.includes(m.status)) return `<button class="ghost small-btn" id="nsStop">${t('ns.stop')}</button>`;
  if (m.status === 'passed' || m.status === 'accepted') return `<button class="ghost small-btn" id="nsMore">${t('ns.more')}</button>`;
  if (['failed', 'stopped'].includes(m.status)) return `<button class="primary" id="nsGo">${t('ns.retry')}</button>`;
  return '';
}

function nowStripHtml(x) {
  if (!x.plan) return '';
  const h = nsHeadline(x);
  const m = x.mission;
  const meta = [];
  if (m?.startedAt && NS_ACTIVE.includes(m.status)) meta.push(t('ns.elapsed', { d: fmtDur(Date.now() - m.startedAt) }));
  if (m?.score != null) meta.push(t('ns.score', { n: m.score }));
  if (m?.models?.length) meta.push([...new Set(m.models)].join(', '));
  if (m?.claudeLimitUntil && m.claudeLimitUntil > Date.now()) meta.push(t('ns.switched', { time: new Date(m.claudeLimitUntil).toTimeString().slice(0, 5) }));
  if (m?.tier) meta.push(t('tier.' + m.tier)); // ระดับงาน → AI ที่ได้รับมอบหมาย (ขยับขึ้นเองเมื่อตรวจไม่ผ่าน)
  if (x.outputs?.length) meta.push(t('op.ordered', { list: x.outputs.map(k => t('op.ext.' + k)).join(' + ') }));
  const pct = h.tone === 'ok' ? 100 : Math.max(2, Math.min(99, m?.percent ?? x.progress ?? 0));
  return `<section id="nowStrip" class="ns ns-${h.tone}" aria-live="polite">
    <div class="ns-top">
      <span class="ns-state">${esc(h.title)}</span>
      ${h.who ? `<span class="ns-by">${esc(h.who)}</span>` : ''}
      <span class="spacer"></span>
      ${nsActions(x)}
    </div>
    <div class="ns-barrow">${nsBrain(x)}<div class="ns-bar" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i></div><span class="ns-pct">${pct}%</span></div>
    ${h.tone === 'run' || h.tone === 'wait' ? `<div class="ns-hint">${t('ns.hint')}</div>` : ''}
    ${h.detail ? `<div class="ns-detail bad small-text">${esc(String(h.detail).slice(0, 300))}</div>` : ''}
    ${nsLive(m)}
    ${meta.length ? `<div class="ns-meta">${meta.map(esc).join(' · ')}</div>` : ''}
    ${nsFiles(x)}
    ${nsTokens(x)}
  </section>`;
}

function bindNowStrip(x) {
  const box = document.getElementById('nowStrip');
  if (!box) return;
  box.querySelectorAll('.ns-file, .ns-file-link').forEach(b => b.onclick = async () => {
    const r = await api(`/api/tasks/${x.id}/open-file`, { method: 'POST', body: { rel: b.dataset.rel, reveal: Boolean(b.dataset.reveal) } }).catch(e => ({ error: e.message }));
    if (!r.ok) toast(t('ns.openFail'), true);
  });
  const tok = box.querySelector('.ns-tok');
  if (tok) tok.ontoggle = () => { NS.openTok = tok.open; };
  const go = box.querySelector('#nsGo');
  if (go) go.onclick = () => startAutopilot(x);
  const stop = box.querySelector('#nsStop');
  if (stop) stop.onclick = async () => {
    if (!x.mission) return;
    await api(`/api/conductor/missions/${x.mission.id}/stop`, { method: 'POST' }).catch(e => toast(e.message, true));
    nsRefresh(true);
  };
  const more = box.querySelector('#nsMore');
  if (more) more.onclick = async () => {
    const res = await askWithFiles(t('ns.moreAsk'));
    if (!res || !x.mission) return;
    await api(`/api/conductor/missions/${x.mission.id}/instruct`, { method: 'POST', body: res }).catch(e => toast(e.message, true));
    nsRefresh(true);
    setTimeout(() => nsRefresh(true), 400);
    setTimeout(() => nsRefresh(true), 1200);
  };
  nsPoll(x);
}

// ส่งงานให้ศูนย์คุมงานทำต่อเอง (message = รายการแก้ที่จะส่งให้ตัวสร้างงาน ถ้ามี)
async function startAutopilot(x, message = '') {
  // ปิดช่อง Claude Code แบบมีหน้าต่างของงานนี้ก่อน (ศูนย์คุมงานคุยต่อจากประวัติเดิมเองแบบไม่มีหน้าต่าง — กันสองตัวแก้ไฟล์ชนกัน)
  if (window.velo && typeof WS !== 'undefined') {
    for (const pn of WS.panes.filter(p => p.taskId === x.id && p.role === 'build' && p.type === 'term')) await wsClose(pn.id).catch(() => {});
  }
  const r = await api(`/api/tasks/${x.id}/autopilot`, { method: 'POST', body: { message } }).catch(e => { toast(e.message, true); return null; });
  if (!r) return;
  toast(t('ns.started'));
  nsRefresh(true);
}

async function nsRefresh(full = false) {
  const id = AS.task?.id;
  if (!id) return;
  NS.busy = true;
  const fresh = await api(`/api/tasks/${id}`).catch(() => null);
  NS.busy = false;
  if (!fresh) { NS.failSince ||= Date.now(); nsWatch(); return; } // ติดต่อระบบไม่ได้จริง
  NS.failSince = 0;
  NS.okAt = Date.now();
  if (AS.task?.id !== id) return;
  const prev = AS.task;
  AS.task = fresh;
  const changed = full || prev.mission?.status !== fresh.mission?.status || prev.status !== fresh.status || (prev.reviews || []).length !== (fresh.reviews || []).length;
  if (changed && S.view === 'assistant') { renderTask(); return; }
  const box = document.getElementById('nowStrip');
  if (box && S.view === 'assistant') {
    const wrap = document.createElement('div');
    wrap.innerHTML = nowStripHtml(fresh);
    if (wrap.firstElementChild && box.innerHTML !== wrap.firstElementChild.innerHTML) {
      box.replaceWith(wrap.firstElementChild);
      bindNowStrip(fresh);
    }
  }
}

// ตัวดึงสถานะ: รอบเดียวทุก 4 วิ ตลอดเวลาที่เปิดหน้างานที่กำลังทำ — ไม่ผูกกับการวาดหน้าใหม่
// (เดิมแต่ละรอบตั้งรอบถัดไปเฉพาะตอนแถบเปลี่ยน → แถบไม่เปลี่ยน = หยุดดึง → ขึ้น "ขาดการติดต่อ" ผิด ๆ ทั้งที่ระบบทำงานอยู่)
function nsPoll() {
  if (NS.poller) return;
  NS.poller = setInterval(() => {
    const m = AS.task?.mission;
    if (!AS.task || S.view !== 'assistant' || document.hidden || NS.busy) return;
    if (!m || !NS_ACTIVE.includes(m.status)) return;
    nsRefresh();
  }, 4000);
}
// กลับมาที่หน้าต่าง → ดึงทันที (ระหว่างซ่อน หยุดดึงเพื่อประหยัด ข้อมูลจึงเก่า)
document.addEventListener('visibilitychange', () => { if (!document.hidden && AS.task?.mission && S.view === 'assistant') nsRefresh(); });

// ================= ไอคอนสมอง: กระพริบ = ระบบทำงานอยู่จริง · นิ่ง = ค้าง/รอ =================
// เซิร์ฟเวอร์ตัดสินจากหลักฐาน (สัญญาณจาก AI ไม่เกิน 2 นาที หรือมีการเรียก AI ที่ยังไม่เกินเพดานเวลา)
// หน้านี้ยังตรวจซ้ำเอง: ดึงข้อมูลจากระบบไม่ได้เกิน 20 วิ = หยุดกระพริบทันที (กันไอคอนกระพริบค้างตอนโปรแกรมหลังบ้านตาย)
const BRAIN_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z"/><path d="M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z"/><path d="M15 13a4.5 4.5 0 0 1-3-4 4.5 4.5 0 0 1-3 4"/><path d="M17.599 6.5a3 3 0 0 0 .399-1.375"/><path d="M6.003 5.125A3 3 0 0 0 6.401 6.5"/><path d="M3.477 10.896a4 4 0 0 1 .585-.396"/><path d="M19.938 10.5a4 4 0 0 1 .585.396"/><path d="M6 18a4 4 0 0 1-1.967-.516"/><path d="M19.967 17.484A4 4 0 0 1 18 18"/></svg>';
NS.okAt = Date.now();

function nsBrainState(x) {
  const m = x.mission;
  if (!m || !NS_ACTIVE.includes(m.status)) return null;
  if (m.status === 'queued') return { cls: 'wait', text: t('br.wait') };
  const p = m.pulse;
  if (!p) return { cls: 'stall', text: t('br.notRunning') };                  // สถานะบอกว่าทำอยู่ แต่ไม่มีใครรันจริง
  if (p.overdue?.length && !p.waitingOn) return { cls: 'stall', text: t('br.overdue', { who: p.overdue[0].who, n: p.overdue[0].mins }) };
  if (p.alive) {
    const text = p.waitingOn ? t('br.waiting', { who: p.waitingOn.who, n: fmtSecs(p.waitingOn.secs) }) : t('br.signal', { who: p.lastWho || 'AI', n: fmtSecs(Math.round((p.sinceSignal || 0) / 1000)) });
    return { cls: 'alive', text };
  }
  return { cls: 'stall', text: t('br.stall', { n: Math.max(1, Math.round((p.sinceSignal || 0) / 60000)) }) };
}
const fmtSecs = s => (s < 60 ? t('br.secs', { n: s }) : t('br.mins', { n: Math.round(s / 60) }));

function nsBrain(x) {
  const st = nsBrainState(x);
  if (!st) return '';
  // ต่อเฟสการกระพริบตามนาฬิกา — แถบถูกวาดใหม่ทุก 4 วิ จะได้ไม่สะดุด
  return `<span class="ns-brain ${st.cls}" role="img" aria-label="${esc(st.text)}" title="${esc(st.text)}" style="animation-delay:-${Date.now() % 1600}ms">${BRAIN_SVG}</span><span class="ns-brain-text ${st.cls}">${esc(st.text)}</span>`;
}

// เฝ้าความสดของข้อมูล (ทุก 2 วิ):
//   ติดต่อระบบไม่ได้จริงเกิน 15 วิ  → แดงนิ่ง "ขาดการติดต่อ"
//   ข้อมูลเก่าเกิน 15 วิ (ยังไม่ได้ดึง) → เทานิ่ง "กำลังตรวจสอบ" — ไม่กระพริบบนข้อมูลที่ไม่สด
function nsWatch() {
  const el = document.querySelector('#nowStrip .ns-brain');
  if (!el || el.classList.contains('wait')) return;
  const tx = document.querySelector('#nowStrip .ns-brain-text');
  const now = Date.now();
  let cls = null, msg = '';
  if (NS.failSince && now - NS.failSince > 15_000) { cls = 'lost'; msg = t('br.lost', { n: Math.round((now - NS.failSince) / 1000) }); }
  else if (el.classList.contains('alive') && now - NS.okAt > 15_000) { cls = 'stale'; msg = t('br.stale'); }
  if (!cls) return;
  el.className = `ns-brain ${cls}`;
  el.title = msg; el.setAttribute('aria-label', msg);
  if (tx) { tx.className = `ns-brain-text ${cls}`; tx.textContent = msg; }
}
setInterval(nsWatch, 2000);
