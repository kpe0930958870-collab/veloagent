// VeloAgent — หน้า "ศูนย์คุมงาน": คิวภารกิจที่ AI ในเครื่องเดินเอง + กล่องสั่งงานด้วยภาษาพูด + บันทึกกิจกรรม
const CD = { st: null, timer: null, open: new Set(), lastStatus: new Map(), pending: null, reply: '', cps: new Map(), tasks: new Map(), attachments: [] };

function renderCdAttachList() {
  const box = $('#cdAttachList');
  if (!box) return;
  if (!CD.attachments || !CD.attachments.length) {
    box.innerHTML = '';
    box.classList.add('hidden');
    return;
  }
  box.classList.remove('hidden');
  box.innerHTML = renderAttachItems(CD.attachments);
}

async function handleCdFiles(fileList) {
  for (const file of fileList) {
    const item = await parseFileAttachment(file);
    if (item) CD.attachments.push(item);
  }
  renderCdAttachList();
}

const CD_ACTIVE = ['planning', 'researching', 'building', 'reviewing', 'revising'];
const CD_STAGES = ['planning', 'approve', 'researching', 'building', 'reviewing', 'passed'];

function cdStageIndex(m) {
  const s = m.status;
  if (s === 'queued') return m.taskId ? 2 : -1;
  if (s === 'planning') return 0;
  if (s === 'needs_you' && /^(ask|score|questions)/.test(m.reason || '')) return 1;
  if (s === 'researching') return 2;
  if (s === 'building' || s === 'revising') return 3;
  if (s === 'reviewing' || s === 'needs_you') return 4;
  if (s === 'passed' || s === 'accepted') return 5;
  return -1;
}

function cdReason(m) {
  const r = m.reason || '';
  if (!r || r === 'resume') return '';
  const [k, v] = r.split(':');
  const key = `cd.why.${k}`;
  const txt = t(key, { v: v || '' });
  return txt === key ? r : txt;
}

function cdTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const today = new Date().toDateString() === d.toDateString();
  return (today ? '' : `${d.getDate()}/${d.getMonth() + 1} `) + d.toTimeString().slice(0, 5);
}

async function cdLoad() {
  try { CD.st = await api('/api/conductor'); } catch { return; }
  // แจ้งเตือนเมื่อภารกิจเปลี่ยนเป็น "ผ่าน" หรือ "รอคุณ"
  for (const m of CD.st.missions) {
    const prev = CD.lastStatus.get(m.id);
    if (prev && prev !== m.status && ['passed', 'needs_you', 'failed'].includes(m.status)) {
      const msg = t(`cd.notify.${m.status}`, { no: m.no, title: m.title || m.goal.slice(0, 40) });
      toast(msg, m.status === 'failed');
      if (document.hidden && 'Notification' in window) { try { new Notification('VeloAgent', { body: msg }); } catch { /* ignore */ } }
    }
    CD.lastStatus.set(m.id, m.status);
  }
  const need = CD.st.missions.filter(m => m.status === 'needs_you' || m.status === 'passed').length;
  const b = $('#cdBadge');
  if (b) { b.textContent = need; b.classList.toggle('hidden', !need); }
}

function cdGateText(st) {
  const g = st.gate || {};
  if (!st.enabled) return { cls: 'off', text: t('cd.gate.off') };
  if (st.active) {
    const m = st.missions.find(x => x.id === st.active);
    return { cls: 'run', text: t('cd.gate.running', { no: m?.no ?? '', st: t(`cd.st.${m?.status}`) }) };
  }
  if (g.ok) return { cls: 'ok', text: st.missions.some(m => m.status === 'queued') ? t('cd.gate.starting') : t('cd.gate.ready') };
  if (g.why === 'limit') return { cls: 'wait', text: t('cd.gate.limit', { time: cdTime(g.until) }) };
  if (g.why === 'user-active') return { cls: 'wait', text: t('cd.gate.idle', { n: Math.ceil((g.need - g.idle) / 60) }) };
  if (g.why === 'hours') return { cls: 'wait', text: t('cd.gate.hours', { a: g.from, b: g.to }) };
  return { cls: 'wait', text: t(`cd.gate.${g.why}`) };
}

function cdAppNames() {
  const names = (typeof BUILTIN_TOOLS !== 'undefined' ? BUILTIN_TOOLS.map(b => b.name) : []);
  if (typeof userTools === 'function') names.push(...userTools().map(u => u.name));
  return names;
}

async function renderConductor() {
  await Promise.all([cdLoad(), cdQuotas()]);
  const st = CD.st;
  const host = $('#cdBody');
  if (!st || !host) return;
  const g = cdGateText(st);
  $('#cdGate').className = `cd-gate ${g.cls}`;
  $('#cdGate').textContent = g.text;
  $('#cdPauseBtn').textContent = st.paused ? t('cd.resume') : t('cd.pause');

  const since = Number(localStorage.getItem('velo.cdSeen') || 0);
  const fresh = st.missions.filter(m => m.updated > since && ['passed', 'needs_you', 'failed'].includes(m.status));
  const digest = since && fresh.length ? `<div class="card cd-digest"><b>${t('cd.digest.title')}</b>
      <div class="cd-digest-row">${['passed', 'needs_you', 'failed'].map(s => {
        const n = fresh.filter(m => m.status === s).length;
        return n ? `<span class="pill cd-st-${s}">${t(`cd.st.${s}`)} ${n}</span>` : '';
      }).join('')}<button class="ghost small" id="cdSeenBtn">${t('cd.digest.seen')}</button></div></div>` : '';

  const ready = `<div class="cd-ready">
      <span class="${st.localReady ? 'ok' : 'bad'}">${st.localReady ? '●' : '○'} ${t('cd.ready.local')}${st.localModel ? ` (${esc(st.localModel)})` : ''}</span>
      <span class="${st.builderReady ? 'ok' : 'bad'}">${st.builderReady ? '●' : '○'} ${t('cd.ready.builder')}</span>
      <span class="${st.checkpoints ? 'ok' : 'bad'}">${st.checkpoints ? '●' : '○'} ${t('cd.ready.git')}</span>
      <span class="${st.runtimeCheck ? 'ok' : 'bad'}">${st.runtimeCheck ? '●' : '○'} ${t('cd.ready.runtime')}</span>
    </div>`;

  const s = S.st?.settings || {};
  const panel = `<div class="card cd-settings">
      <h3>${t('cd.set.title')}</h3>
      <div class="row"><b>${t('cd.set.on')}</b><input id="cdOn" type="checkbox" ${st.enabled ? 'checked' : ''}></div>
      <div class="row"><b>${t('cd.set.bg')}</b><input id="cdBg" type="checkbox" ${s.bgStart !== false ? 'checked' : ''}></div>
      <div class="row"><b>${t('cd.set.hours')}</b><select id="cdHours">
        ${['always', 'idle', 'night'].map(h => `<option value="${h}" ${st.hours === h ? 'selected' : ''}>${t(`cd.hours.${h}`)}</option>`).join('')}</select></div>
      <div class="row ${st.hours === 'idle' ? '' : 'hidden'}"><b>${t('cd.set.idleMin')}</b><input id="cdIdle" type="number" min="1" max="240" value="${st.idleMinutes}" style="width:80px"></div>
      <div class="row ${st.hours === 'night' ? '' : 'hidden'}"><b>${t('cd.set.night')}</b><span><input id="cdNa" type="number" min="0" max="23" value="${st.nightStart}" style="width:64px"> – <input id="cdNb" type="number" min="0" max="23" value="${st.nightEnd}" style="width:64px"></span></div>
      <div class="row"><b>${t('cd.set.model')}</b><select id="cdModel">
        ${['auto', 'haiku', 'sonnet', 'opus'].map(x => `<option value="${x}" ${st.model === x ? 'selected' : ''}>${t(`cd.model.${x}`)}</option>`).join('')}</select></div>
      <div class="row"><b>${t('cd.set.quality')}</b><select id="cdQuality">
        ${['max', 'standard'].map(x => `<option value="${x}" ${st.quality === x ? 'selected' : ''}>${t(`cd.quality.${x}`)}</option>`).join('')}</select></div>
      <div class="row"><b>${t('cd.set.judge')}</b><input id="cdJudge" type="checkbox" ${s.conductorJudge !== false ? 'checked' : ''}></div>
      <div class="row ${s.conductorJudge !== false ? '' : 'hidden'}"><b>${t('cd.set.judgeMin')}</b><input id="cdJudgeMin" type="number" min="50" max="100" value="${st.judgeMin}" style="width:80px"></div>
      <div class="row"><b>${t('cd.set.shell')}</b><input id="cdShell" type="checkbox" ${st.shell ? 'checked' : ''}></div>
      <div class="row"><b>${t('cd.set.proof')}</b><input id="cdProof" type="checkbox" ${s.proofGate !== false ? 'checked' : ''}></div>
      <div class="row"><b>${t('cd.set.score')}</b><input id="cdScore" type="number" min="1" max="10" value="${s.autoApproveScore || 7}" style="width:80px"></div>
      <small class="muted">${t('cd.set.help')}</small>
      ${ready}
      ${cdStatsHtml(st.stats)}
    </div>`;

  const log = `<div class="card cd-log"><h3>${t('cd.log.title')}</h3>
      ${st.log.length ? [...st.log].reverse().slice(0, 60).map(l => `<div class="cd-log-row"><span class="muted">${cdTime(l.ts)}</span> ${l.mission ? `<b>#${l.mission}</b> ` : ''}${esc(cdLogText(l.text))}</div>`).join('') : `<div class="muted">${t('cd.log.empty')}</div>`}
    </div>`;

  const list = st.missions.length ? st.missions.map(cdMissionHtml).join('') : `<div class="card muted cd-empty">${t('cd.empty')}</div>`;
  const draft = $('#cdInput')?.value || '';

  host.innerHTML = `<div class="cd-main">
      <div class="card cd-cmd" id="cdDropZone">
        <div id="cdAttachList" class="attach-list cd-attach-list hidden"></div>
        <div class="cd-cmd-row">
          <div class="cd-cmd-input">
            <textarea id="cdInput" rows="2" placeholder="${esc(t('cd.cmd.ph'))}"></textarea>
            <div class="cd-cmd-tools">
              <button id="cdAttachBtn" class="icon-btn attach-btn" type="button" title="${esc(t('attachHint'))}">${svgIcon('paperclip')}</button>
              <button id="cdScreenCapBtn" class="icon-btn attach-btn" type="button" title="${esc(t('capHint'))}">${svgIcon('capture')}</button>
              <input id="cdFileAttachInput" type="file" multiple class="hidden" accept="image/*,.txt,.md,.json,.csv,.js,.py,.cpp,.h,.c,.ino,.html,.css,.ts,.tsx,.jsx,.sql,.log,.ini,.toml,.xml,.yaml,.yml,.pdf,.docx,.doc,.xlsx,.xls,.xlsm,.ods">
            </div>
          </div>
          <div class="cd-cmd-side">
            <select id="cdApprove" title="${esc(t('cd.approve.title'))}">
              <option value="auto">${t('cd.approve.auto')}</option><option value="ask">${t('cd.approve.ask')}</option></select>
            <button id="cdSend" class="primary">${t('cd.cmd.send')}</button>
          </div>
        </div>
        <small class="muted">${t('cd.cmd.help')}</small>
        <div id="cdReply" class="cd-reply ${CD.reply || CD.pending ? '' : 'hidden'}">${CD.reply}</div>
      </div>
      ${digest}
      <div id="cdList">${list}</div>
    </div>
    <div class="cd-side">${cdQuotaHtml(CD.q)}${cdTierHtml(CD.q)}${cdPerfHtml(st)}${panel}${log}</div>`;

  if (draft && $('#cdInput')) $('#cdInput').value = draft;
  renderCdAttachList();
  cdBind();
  for (const id of CD.open) cdLoadDetails(id);
}

// ---------- ประสิทธิภาพ (คำนวณจากภารกิจจริง) ----------
function cdPerf(missions) {
  const done = missions.filter(m => ['passed', 'accepted'].includes(m.status));
  const ended = missions.filter(m => ['passed', 'accepted', 'needs_you', 'failed'].includes(m.status) && m.rounds);
  const avg = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  const mins = done.filter(m => m.startedAt && m.passedAt).map(m => (m.passedAt - m.startedAt) / 60000);
  return {
    total: missions.length, done: done.length, accepted: missions.filter(m => m.status === 'accepted').length,
    passRate: ended.length ? Math.round((done.length / ended.length) * 100) : null,
    score: avg(done.map(m => m.score).filter(x => x != null)),
    judge: avg(done.map(m => m.judge?.score).filter(x => x != null)),
    rounds: avg(done.map(m => m.rounds)),
    firstTry: done.length ? Math.round((done.filter(m => m.rounds === 1).length / done.length) * 100) : null,
    minutes: avg(mins),
    tokens: missions.reduce((a, m) => a + (m.usage?.in || 0) + (m.usage?.out || 0), 0),
  };
}

function cdPerfHtml(st) {
  const p = cdPerf(st.missions);
  const f = (v, d = 0, unit = '') => (v == null ? '—' : `${v.toFixed ? v.toFixed(d) : v}${unit}`);
  const kpi = (label, value) => `<div class="cd-kpi"><span>${label}</span><b>${value}</b></div>`;
  return `<div class="card cd-perf">
      <h3>${t('cd.perf.title')}</h3>
      <div class="cd-kpis">
        ${kpi(t('cd.perf.done'), `${p.done}/${p.total}`)}
        ${kpi(t('cd.perf.passRate'), f(p.passRate, 0, '%'))}
        ${kpi(t('cd.perf.score'), f(p.score))}
        ${kpi(t('cd.perf.judge'), f(p.judge))}
        ${kpi(t('cd.perf.rounds'), f(p.rounds, 1))}
        ${kpi(t('cd.perf.time'), f(p.minutes, 0, ' ' + t('cd.perf.min')))}
      </div>
      <button id="cdExport" class="ghost small" ${st.missions.length ? '' : 'disabled'}>${t('cd.perf.export')}</button>
    </div>`;
}

// รายงานประสิทธิภาพสำหรับทีม (Markdown) → บันทึกลงเครื่อง
function cdExportReport() {
  const st = CD.st;
  const p = cdPerf(st.missions);
  const en = S.lang === 'en';
  const L = (th, e) => (en ? e : th);
  const d = ts => (ts ? new Date(ts).toISOString().slice(0, 16).replace('T', ' ') : '-');
  const rows = st.missions.map(m => `| #${m.no} | ${(m.title || m.goal).replace(/\|/g, '/').slice(0, 60)} | ${m.mode} | ${t(`cd.st.${m.status}`)} | ${m.score ?? '-'} | ${m.judge?.score ?? '-'} | ${m.rounds || 0} | ${[...new Set(m.models || [])].join(', ') || '-'} | ${m.startedAt && m.passedAt ? Math.round((m.passedAt - m.startedAt) / 60000) : '-'} | ${Math.round(((m.usage?.in || 0) + (m.usage?.out || 0)) / 1000)}k |`);
  const md = [
    `# VeloAgent — ${L('รายงานประสิทธิภาพศูนย์คุมงาน', 'Mission Control performance report')}`, '',
    `${L('ออกรายงาน', 'Generated')}: ${d(Date.now())}`, '',
    `## ${L('ภาพรวม', 'Overview')}`, '',
    `| ${L('ตัวชี้วัด', 'Metric')} | ${L('ค่า', 'Value')} |`, '|---|---|',
    `| ${L('ภารกิจทั้งหมด', 'Missions')} | ${p.total} |`,
    `| ${L('ผ่านการตรวจ', 'Passed review')} | ${p.done} (${L('รับงานแล้ว', 'accepted')} ${p.accepted}) |`,
    `| ${L('อัตราผ่าน (จากภารกิจที่จบแล้ว)', 'Pass rate (finished missions)')} | ${p.passRate ?? '-'}% |`,
    `| ${L('คะแนนคุณภาพเฉลี่ย', 'Average quality score')} | ${p.score != null ? p.score.toFixed(1) : '-'} |`,
    `| ${L('คะแนนผู้ตรวจคุณภาพเฉลี่ย', 'Average senior review score')} | ${p.judge != null ? p.judge.toFixed(1) : '-'} |`,
    `| ${L('รอบสร้าง/แก้เฉลี่ย', 'Average build rounds')} | ${p.rounds != null ? p.rounds.toFixed(1) : '-'} |`,
    `| ${L('ผ่านในรอบแรก', 'Passed on first round')} | ${p.firstTry ?? '-'}% |`,
    `| ${L('เวลาเฉลี่ยต่อภารกิจ', 'Average time per mission')} | ${p.minutes != null ? p.minutes.toFixed(0) + ' ' + L('นาที', 'min') : '-'} |`,
    `| Tokens ${L('รวม', 'total')} | ${Math.round(p.tokens / 1000)}k |`, '',
    `## ${L('ภารกิจ', 'Missions')}`, '',
    `| # | ${L('งาน', 'Task')} | ${L('ประเภท', 'Type')} | ${L('สถานะ', 'Status')} | ${L('คะแนน', 'Score')} | ${L('ผู้ตรวจ', 'Review')} | ${L('รอบ', 'Rounds')} | ${L('โมเดล', 'Models')} | ${L('นาที', 'Min')} | Tokens |`,
    '|---|---|---|---|---|---|---|---|---|---|', ...rows, '',
    `## ${L('วิธีตรวจคุณภาพ', 'How quality is verified')}`, '',
    L('1. ตรวจเช็กลิสต์ตรวจรับใน brief.md ด้วยโค้ด (ไม่ใช้ความเห็นของ AI)', '1. Acceptance checklist from brief.md verified in code (not AI opinion)'),
    L('2. ด่านพิสูจน์งาน: ไวยากรณ์, JSON, ไฟล์ที่อ้างถึง, ไฟล์ว่าง, ร่องรอยงานไม่เสร็จ', '2. Proof gate: syntax, JSON, file references, empty files, unfinished markers'),
    L('3. รันจริง: เปิดหน้าเว็บ ตรวจ JS error ไฟล์หาย หน้าว่าง และการแสดงผลบนมือถือ 390px พร้อมภาพหน้าจอ', '3. Runtime: page opened and checked for JS errors, missing files, blank render and 390px mobile layout, with screenshots'),
    L('4. ผู้ตรวจคุณภาพอาวุโส (Claude Opus) อ่านไฟล์จริงและดูภาพหน้าจอ ให้คะแนน 5 เกณฑ์: ครบตามโจทย์, ความถูกต้อง, คุณภาพโค้ด, UX, เอกสาร', '4. Senior reviewer (Claude Opus) reads the files and screenshots and scores requirements, correctness, code quality, UX and docs'),
    L('5. ส่งแก้อัตโนมัติจนผ่านเกณฑ์ ทุกรอบมีจุดบันทึก git ย้อนกลับได้ และสรุปผลใน DELIVERY.md ของแต่ละงาน', '5. Automatic fix rounds until the bar is met; every round is a git checkpoint; each deliverable ships with DELIVERY.md'),
    '',
  ].join('\n');
  downloadFile(md, `VeloAgent-performance-${new Date().toISOString().slice(0, 10)}.md`, 'text/markdown;charset=utf-8');
}

function cdStatsHtml(stats) {
  const rows = Object.entries(stats || {}).filter(([, v]) => v.runs);
  if (!rows.length) return '';
  return `<div class="cd-stats"><b>${t('cd.stats.title')}</b>${rows.map(([k, v]) => {
    const [cx, model] = k.split(':');
    return `<div class="muted">${t(`cd.cx.${cx}`)} · ${esc(model)}: ${v.pass}/${v.runs} ${t('cd.stats.pass')} · ${(v.rounds / v.runs).toFixed(1)} ${t('cd.stats.rounds')}</div>`;
  }).join('')}</div>`;
}

function cdLogText(text) {
  const [k, rest = ''] = text.split(':');
  const parts = rest.split('|');
  const key = `cd.log.${k}`;
  const s = t(key, { a: parts[0] || '', b: parts[1] || '', c: parts[2] || '', d: parts[3] || '' });
  return s === key ? text : s;
}

function cdMissionHtml(m) {
  const idx = cdStageIndex(m);
  const stages = CD_STAGES.map((s, i) => `<span class="cd-stage ${i < idx ? 'done' : i === idx ? (m.status === 'needs_you' ? 'warn' : m.status === 'failed' ? 'bad' : 'now') : ''}">${t(`cd.stage.${s}`)}</span>`).join('<span class="cd-arrow">›</span>');
  const active = CD_ACTIVE.includes(m.status);
  const btn = (act, label, cls = 'ghost') => `<button class="${cls} small" data-cd="${act}" data-id="${m.id}">${label}</button>`;
  const acts = [];
  if (m.status === 'queued') acts.push(btn('stop', t('cd.btn.cancel')));
  if (active) acts.push(btn('stop', t('cd.btn.stop')));
  if (m.status === 'needs_you' && /^(ask|score|questions)/.test(m.reason || '')) acts.push(btn('view', t('cd.btn.plan')), btn('approve', t('cd.btn.approve'), 'primary'));
  else if (m.status === 'needs_you') acts.push(btn('accept', t('cd.btn.accept'), 'primary'), btn('instruct', t('cd.btn.instruct')), btn('retry', t('cd.btn.retry')), btn('view', t('cd.btn.view')));
  if (m.status === 'passed') {
    if (m.mode === 'research') acts.push(btn('folder', t('cd.btn.research'), 'primary'), btn('accept', t('cd.btn.accept')));
    else acts.push(btn('accept', t('cd.btn.accept'), 'primary'), btn('folder', t('cd.btn.folder')), btn('instruct', t('cd.btn.instruct')), btn('reject', t('cd.btn.reject')), btn('view', t('cd.btn.view')));
  }
  if (m.status === 'accepted') acts.push(btn('instruct', t('cd.btn.instruct')), btn('view', t('cd.btn.view')));
  if (['failed', 'stopped'].includes(m.status)) acts.push(btn('retry', t('cd.btn.retry')), ...(m.taskId ? [btn('view', t('cd.btn.view'))] : []));
  if (m.taskId && m.status !== 'passed') acts.push(btn('folder', t('cd.btn.folder')));
  if (!active) acts.push(btn('delete', t('delete'), 'ghost danger'));
  const score = m.score != null ? `<div class="cd-score" title="${esc(t('cd.score'))}"><div style="width:${Math.max(3, m.score)}%" class="${m.score >= 90 ? 'ok' : m.score >= 60 ? 'mid' : 'low'}"></div><span>${m.score}</span></div>` : '';
  const meta = [
    m.rounds ? t('cd.meta.rounds', { n: m.rounds }) : '',
    m.models?.length ? [...new Set(m.models)].join('→') : '',
    m.usage?.in || m.usage?.out ? t('cd.meta.tokens', { n: Math.round(((m.usage.in || 0) + (m.usage.out || 0)) / 1000) }) : '',
    cdTime(m.updated),
  ].filter(Boolean).join(' · ');
  const open = CD.open.has(m.id);
  return `<div class="card cd-mission st-${m.status}" data-mid="${m.id}">
      <div class="cd-m-head">
        <span class="cd-no">#${m.no}</span>
        <span class="cd-mode">${m.mode === 'research' ? 'RES' : 'BLD'}${m.urgent ? ' · !' : ''}${m.approve === 'ask' ? ' · ASK' : ''}</span>
        <span class="cd-title">${esc(m.title || m.goal)}</span>
        <span class="pill cd-st-${m.status}">${t(`cd.st.${m.status}`)}</span>
      </div>
      ${m.title && m.title !== m.goal ? `<div class="muted cd-goal">${esc(m.goal.slice(0, 200))}</div>` : ''}
      ${m.attachments?.length ? `<div class="cd-atts">${m.attachments.map(a => `<span class="cd-att-tag">${esc(a.name)}</span>`).join('')}</div>` : ''}
      <div class="cd-stages">${stages}</div>
      ${score}
      ${cdReason(m) ? `<div class="cd-reason">${esc(cdReason(m))}</div>` : ''}
      <div class="cd-m-foot"><span class="muted">${esc(meta)}</span><span class="cd-acts">${acts.join('')}<button class="ghost small" data-cd="more" data-id="${m.id}">${open ? '▴' : '▾'}</button></span></div>
      <div class="cd-details ${open ? '' : 'hidden'}" id="cdd-${m.id}"></div>
    </div>`;
}

async function cdLoadDetails(id) {
  const m = CD.st?.missions.find(x => x.id === id);
  const box = document.getElementById(`cdd-${id}`);
  if (!m || !box) return;
  let html = `<div class="cd-timeline">${(m.timeline || []).slice(-12).map(x => `<div><span class="muted">${cdTime(x.ts)}</span> ${t(`cd.st.${x.status}`)}${x.reason && x.reason !== 'resume' ? ` <span class="muted">(${esc(cdReason({ reason: x.reason }) || x.reason)})</span>` : ''}</div>`).join('')}</div>`;
  if (m.taskId) {
    try {
      const [task, cps] = await Promise.all([api(`/api/tasks/${m.taskId}`), api(`/api/tasks/${m.taskId}/checkpoints`)]);
      const r = (task.reviews || []).at(-1);
      const j = (task.reviews || []).map(x => x.judge).filter(Boolean).at(-1);
      if (j) html += `<div class="cd-sub"><b>${t('cd.d.judge', { s: j.score, m: esc(j.model || '') })}</b><div>${esc(j.summary)}</div>
        <div class="cd-rubric">${Object.entries(j.scores || {}).map(([k, v]) => `<span>${t(`cd.rubric.${k}`)} <b>${v}</b></span>`).join('')}</div>
        ${j.issues.map(i => `<div class="${i.severity === 'high' ? 'bad' : 'warn'}">${i.severity === 'low' ? '·' : '!'} ${esc(i.problem)}</div>`).join('')}</div>`;
      const rtv = (task.reviews || []).map(x => x.runtime).filter(Boolean).at(-1);
      if (rtv) html += `<div class="cd-sub"><b>${t('cd.d.runtime', { f: esc(rtv.entry || '') })}</b><div class="${rtv.errors || rtv.failed ? 'bad' : 'ok'}">${t('cd.d.runtimeLine', { e: rtv.errors, f: rtv.failed, m: rtv.views.find(v => v.width < 600)?.overflowX ? t('cd.d.overflow') : t('cd.d.fits') })}</div></div>`;
      if (m.delivery) html += `<div class="cd-sub"><b>${t('cd.d.delivery')}</b><div>${t('cd.d.deliveryLine', { n: m.delivery.shots })}</div></div>`;
      if (task.plan?.assumptions?.length) html += `<div class="cd-sub"><b>${t('cd.d.assume')}</b>${task.plan.assumptions.map(a => `<div>• ${esc(a.q)} → <b>${esc(a.a)}</b></div>`).join('')}</div>`;
      if (r) {
        html += `<div class="cd-sub"><b>${t('cd.d.review', { n: r.round, s: r.score })}</b> <span class="muted">${esc(r.by || '')}</span>`;
        if (r.proof) html += `<div>${t('cd.d.proof', { n: r.proof.checked, s: r.proof.score })}</div>${r.proof.failures.map(f => `<div class="bad">✗ ${esc(f.file)} — ${esc(f.kind)} ${esc(f.detail)}</div>`).join('')}${r.proof.warnings.map(f => `<div class="warn">⚠ ${esc(f.file)} — ${esc(f.detail)}</div>`).join('')}`;
        html += (r.issues || []).map(i => `<div class="${i.verified === false ? 'warn' : 'bad'}">${i.verified === false ? '◇' : '✗'} ${esc(i.problem)}</div>`).join('');
        html += (r.checklist || []).filter(c => c.met).slice(0, 12).map(c => `<div class="ok">✓ ${esc(c.item)}</div>`).join('');
        html += `</div>`;
      }
      if (task.observe?.agent?.lastText) html += `<div class="cd-sub"><b>${t('cd.d.agent')}</b><div class="cd-agent">${esc(task.observe.agent.lastText)}</div></div>`;
      if (cps.length) {
        html += `<div class="cd-sub"><b>${t('cd.d.cps')}</b>${cps.map((c, i) => `<div class="cd-cp"><code>${esc(c.hash)}</code> <span class="muted">${cdTime(c.ts)}</span> ${esc(c.msg)} <span class="muted">${esc(c.stat)}</span>${i ? ` <button class="ghost small" data-cp="${esc(c.hash)}" data-task="${m.taskId}">${t('cd.d.rollback')}</button>` : ''}</div>`).join('')}</div>`;
      }
    } catch { /* งานถูกลบ */ }
  }
  box.innerHTML = html;
  box.querySelectorAll('[data-cp]').forEach(b => {
    b.onclick = async () => {
      if (!confirm(t('cd.d.confirmRollback', { h: b.dataset.cp }))) return;
      try { await api(`/api/tasks/${b.dataset.task}/rollback`, { method: 'POST', body: { hash: b.dataset.cp } }); toast(t('cd.d.rolledBack')); cdLoadDetails(id); }
      catch (e) { toast(e.message, true); }
    };
  });
}

function cdBind() {
  const save = async body => { await api('/api/settings', { method: 'POST', body }); await loadState(); renderConductor(); };
  $('#cdOn').onchange = e => save({ conductor: e.target.checked });
  $('#cdBg') && ($('#cdBg').onchange = e => save({ bgStart: e.target.checked }));
  document.querySelectorAll('#cdBody details.fold-card').forEach(d => { d.ontoggle = () => localStorage.setItem(`velo.fold.${d.dataset.fold}`, d.open ? '1' : '0'); });
  $('#cdQRefresh') && ($('#cdQRefresh').onclick = async e => { e.target.disabled = true; e.target.textContent = t('q.refreshing'); await cdQuotas(true); renderConductor(); });
  $('#cdCodexModel') && ($('#cdCodexModel').onchange = async e => { await save({ codexModel: e.target.value }); CD.qAt = 0; });
  $('#cdLocalWriter') && ($('#cdLocalWriter').onchange = async e => { await save({ localWriter: e.target.value }); CD.qAt = 0; renderConductor(); });
  $('#cdHours').onchange = e => save({ conductorHours: e.target.value });
  $('#cdIdle') && ($('#cdIdle').onchange = e => save({ conductorIdleMinutes: Math.max(1, Math.min(240, +e.target.value || 10)) }));
  $('#cdNa') && ($('#cdNa').onchange = e => save({ conductorNightStart: Math.max(0, Math.min(23, +e.target.value || 0)) }));
  $('#cdNb') && ($('#cdNb').onchange = e => save({ conductorNightEnd: Math.max(0, Math.min(23, +e.target.value || 0)) }));
  $('#cdModel').onchange = e => save({ conductorModel: e.target.value });
  $('#cdProof').onchange = e => save({ proofGate: e.target.checked });
  $('#cdQuality').onchange = e => save({ conductorQuality: e.target.value });
  $('#cdJudge').onchange = e => save({ conductorJudge: e.target.checked });
  $('#cdJudgeMin') && ($('#cdJudgeMin').onchange = e => save({ conductorJudgeMin: Math.max(50, Math.min(100, +e.target.value || 85)) }));
  $('#cdShell').onchange = e => save({ conductorShell: e.target.checked });
  $('#cdExport') && ($('#cdExport').onclick = cdExportReport);
  $('#cdScore').onchange = e => save({ autoApproveScore: Math.max(1, Math.min(10, +e.target.value || 7)) });
  $('#cdSeenBtn') && ($('#cdSeenBtn').onclick = () => { localStorage.setItem('velo.cdSeen', String(Date.now())); renderConductor(); });
  $('#cdWorkspacesBtn') && ($('#cdWorkspacesBtn').onclick = () => api('/api/workspaces/open', { method: 'POST' }).catch(e => toast(e.message, true)));
  $('#cdSend').onclick = () => cdCommand();
  $('#cdInput').addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || !e.shiftKey) && !e.isComposing) { e.preventDefault(); cdCommand(); } });
  $('#cdInput').addEventListener('paste', e => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const files = [];
    for (const item of items) {
      if (item.kind === 'file') { const f = item.getAsFile(); if (f) files.push(f); }
    }
    if (files.length) { e.preventDefault(); handleCdFiles(files); }
  });
  const cdAttachBtn = $('#cdAttachBtn');
  const cdFileInput = $('#cdFileAttachInput');
  const cdScreenCapBtn = $('#cdScreenCapBtn');
  const cdAttachList = $('#cdAttachList');
  const cdDropZone = $('#cdDropZone');
  if (cdAttachBtn && cdFileInput) cdAttachBtn.onclick = () => cdFileInput.click();
  if (cdScreenCapBtn) cdScreenCapBtn.onclick = () => captureScreenTo(CD.attachments, renderCdAttachList);
  if (cdFileInput) cdFileInput.onchange = e => {
    if (e.target.files?.length) handleCdFiles(e.target.files);
    e.target.value = '';
  };
  if (cdAttachList) cdAttachList.onclick = e => {
    const btn = e.target.closest('[data-att-del]');
    if (btn) { CD.attachments.splice(+btn.dataset.attDel, 1); renderCdAttachList(); }
  };
  if (cdDropZone) {
    cdDropZone.addEventListener('dragover', e => { e.preventDefault(); cdDropZone.classList.add('drag-over'); });
    cdDropZone.addEventListener('dragleave', e => { e.preventDefault(); cdDropZone.classList.remove('drag-over'); });
    cdDropZone.addEventListener('drop', e => {
      e.preventDefault();
      cdDropZone.classList.remove('drag-over');
      if (e.dataTransfer.files?.length) handleCdFiles(e.dataTransfer.files);
    });
  }
  $('#cdReply').querySelectorAll('[data-confirm]').forEach(b => {
    b.onclick = () => { const it = CD.pending; CD.pending = null; CD.reply = ''; if (b.dataset.confirm === 'yes' && it) cdCommand(it.text, it.intent, it.attachments); else renderConductor(); };
  });
  $('#cdList').querySelectorAll('[data-cd]').forEach(b => { b.onclick = () => cdAction(b.dataset.id, b.dataset.cd); });
}

async function cdAction(id, act) {
  const m = CD.st.missions.find(x => x.id === id);
  if (!m) return;
  try {
    if (act === 'more') { CD.open.has(id) ? CD.open.delete(id) : CD.open.add(id); return renderConductor(); }
    if (act === 'view') { showView('assistant'); return openTask(m.taskId); }
    if (act === 'folder') return api(`/api/tasks/${m.taskId}/open-folder`, { method: 'POST' });
    if (act === 'delete') { if (!confirm(t('cd.confirmDelete', { no: m.no }))) return; await api(`/api/conductor/missions/${id}`, { method: 'DELETE' }); return renderConductor(); }
    let body = {};
    if (act === 'instruct') {
      const res = await askWithFiles(t('cd.instructPrompt'));
      if (!res) return;
      body = res;
    }
    if (act === 'accept' && !confirm(t(S.st?.storage?.kind === 'drive' ? 'cd.confirmAcceptDrive' : 'cd.confirmAccept', { no: m.no }))) return;
    await api(`/api/conductor/missions/${id}/${act}`, { method: 'POST', body });
    if (act === 'accept') toast(t('cd.accepted'));
    renderConductor();
  } catch (e) { toast(e.message, true); }
}

async function cdCommand(textArg, intent, attsArg) {
  const input = $('#cdInput');
  const text = (textArg ?? input?.value ?? '').trim();
  const atts = attsArg ?? [...(CD.attachments || [])];
  if (!text && !intent && !atts.length) return;
  $('#cdSend').disabled = true;
  if (!textArg && input) input.value = '';
  CD.reply = esc(t('cd.cmd.sending'));
  $('#cdReply') && ($('#cdReply').innerHTML = CD.reply, $('#cdReply').classList.remove('hidden'));
  try {
    const r = await api('/api/conductor/command', { method: 'POST', body: { text, apps: cdAppNames(), intent, projectId: S.project, approve: $('#cdApprove')?.value || 'auto', attachments: atts } });
    if (!textArg && input) input.value = '';
    if (!attsArg) { CD.attachments = []; renderCdAttachList(); }
    if (r.needConfirm) {
      CD.pending = { text, intent: r.intent, attachments: atts };
      CD.reply = `${esc(cdIntentText(r.intent))}<div class="cd-confirm"><button class="primary small" data-confirm="yes">${t('cd.cmd.yes')}</button><button class="ghost small" data-confirm="no">${t('cd.cmd.no')}</button></div>`;
      return renderConductor();
    }
    CD.reply = esc(await cdRunClient(r.intent, r.result, atts));
    renderConductor();
  } catch (e) {
    toast(e.message, true);
    if (!textArg && input && !input.value) input.value = text; // ส่งไม่สำเร็จ → คืนข้อความให้ ไม่หาย
    CD.reply = '';
  } finally { const b = $('#cdSend'); if (b) b.disabled = false; }
}

function cdIntentText(it) {
  const a = it.args || {};
  return t(`cd.intent.${it.action}`, { goal: a.goal || '', name: a.name || '', view: a.view || '', no: a.no || '', text: a.text || '' }) + (it.by && it.by !== 'rule' ? ` · ${t('cd.cmd.by', { by: it.by })}` : '');
}

async function cdRunClient(it, result, atts = []) {
  const a = it.args || {};
  switch (it.action) {
    case 'add_mission': return t('cd.say.added', { no: result?.no ?? '?' });
    case 'open_app': {
      const all = [...(typeof BUILTIN_TOOLS !== 'undefined' ? BUILTIN_TOOLS.map(b => ({ ...b, builtin: true })) : []), ...(typeof userTools === 'function' ? userTools() : [])];
      const tool = all.find(x => x.name === a.name);
      if (tool && typeof launchTool === 'function') { await launchTool(tool); return t('cd.say.opened', { name: a.name }); }
      return t('cd.say.noApp', { name: a.name || '' });
    }
    case 'open_view': showView(a.view); return t('cd.say.view');
    case 'open_task': if (result?.taskId) { showView('assistant'); await openTask(result.taskId); return t('cd.say.view'); } return t('cd.say.noMission');
    case 'chat': showView('chat'); $('#input').value = a.text || ''; if (atts.length) { S.attachments.push(...atts); renderAttachList(); } $('#input').focus(); return t('cd.say.chat');
    case 'stop_mission': return result ? t('cd.say.stopped', { no: result.no }) : t('cd.say.noMission');
    case 'pause': return t('cd.say.paused');
    case 'resume': return t('cd.say.resumed');
    case 'status': case 'report': {
      const d = result?.digest || {};
      return t(it.action === 'report' ? 'cd.say.report' : 'cd.say.status', { passed: d.passed || 0, need: d.needsYou || 0, failed: d.failed || 0, running: d.running || 0, queued: d.queued || 0 });
    }
    default: return '';
  }
}

function cdTick() {
  clearTimeout(CD.timer);
  const fast = S.view === 'conductor' && !document.hidden;
  const busy = document.activeElement?.closest?.('#view-conductor input, #view-conductor textarea, #view-conductor select') || CD.attachments.length || CD.pending;
  const go = fast && !busy ? renderConductor() : cdLoad();
  Promise.resolve(go).finally(() => { CD.timer = setTimeout(cdTick, fast ? 5000 : 20000); });
}

$('#cdPauseBtn') && ($('#cdPauseBtn').onclick = async () => {
  await api(`/api/conductor/${CD.st?.paused ? 'resume' : 'pause'}`, { method: 'POST' }).catch(e => toast(e.message, true));
  renderConductor();
});
setTimeout(cdTick, 1500);

// ================= AI และโควตา + ระบบแบ่งงานอัตโนมัติ (2026-11-26) =================
// ดึงโควตาไม่เกินทุก 30 วิ (หน้านี้วาดใหม่ทุก 5 วิ) — กด "อัปเดต" = ขอตัวเลข Claude ล่าสุดจริง
async function cdQuotas(force = false) {
  if (!force && CD.q && Date.now() - CD.qAt < 30_000) return CD.q;
  try { CD.q = await api('/api/quotas', { method: force ? 'POST' : 'GET' }); CD.qAt = Date.now(); } catch { /* เซิร์ฟเวอร์ยังไม่พร้อม */ }
  return CD.q;
}

const cdClock = ts => (ts ? new Date(ts).toLocaleString(S.st?.settings?.uiLang === 'en' ? 'en-GB' : 'th-TH', { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const cdWin = mins => (mins === 300 ? t('q.win.5h') : mins === 10080 ? t('q.win.week') : mins === 43200 ? t('q.win.month') : mins ? t('q.win.min', { n: mins }) : '');

function cdBar(label, util, resetsAt) {
  const pct = Math.max(0, Math.min(100, Math.round((util || 0) * 100)));
  return `<div class="q-bar">
      <div class="q-bar-top"><span>${esc(label)}</span><b>${pct}%</b></div>
      <div class="q-track"><i class="${pct >= 90 ? 'hot' : ''}" style="width:${pct}%"></i></div>
      ${resetsAt ? `<div class="q-reset">${t('q.resets', { time: cdClock(resetsAt) })}</div>` : ''}
    </div>`;
}

function cdAiRow(name, role, x, body) {
  const st = !x?.ready ? ['off', t('q.st.off')] : x.limitedUntil ? ['limit', t('q.st.limit', { time: cdClock(x.limitedUntil) })] : ['ok', t('q.st.ok')];
  return `<div class="q-ai">
      <div class="q-ai-head"><span class="q-dot ${st[0]}"></span><b>${esc(name)}</b><span class="q-state ${st[0]}">${esc(st[1])}</span></div>
      <div class="q-role">${esc(role)}</div>
      ${x?.ready ? body : ''}
    </div>`;
}

function cdUseLine(u) {
  if (!u) return '';
  const parts = [t('q.useToday', { n: u.ok || 0 })];
  if (u.limit) parts.push(t('q.limitToday', { n: u.limit }));
  const last = u.lastLimit ? `<div class="q-reset">${t('q.lastLimit', { time: cdClock(u.lastLimit) })}</div>` : '';
  return `<div class="q-use">${parts.join(' · ')}</div>${last}`;
}

function cdQuotaHtml(q) {
  if (!q) return `<div class="card q-card"><h3>${t('q.title')}</h3><div class="muted small-text">${t('q.loading')}</div></div>`;
  const c = q.claude, g = q.chatgpt;
  const claudeBody = c.quota
    ? `${c.quota.fiveHour ? cdBar(t('q.win.5h'), c.quota.fiveHour.util, c.quota.fiveHour.resetsAt) : ''}${c.quota.sevenDay ? cdBar(t('q.win.week'), c.quota.sevenDay.util, c.quota.sevenDay.resetsAt) : ''}<div class="q-asof">${t('q.asof', { time: cdClock(c.quota.ts) })}</div>`
    : `<div class="q-use">${t('q.noData')}</div>`;
  const gq = g.quota;
  const gptBody = gq
    ? `${gq.primary ? cdBar(cdWin(gq.primary.windowMinutes) || t('q.win.main'), gq.primary.util, gq.primary.resetsAt) : ''}${gq.secondary ? cdBar(cdWin(gq.secondary.windowMinutes), gq.secondary.util, gq.secondary.resetsAt) : ''}
       <div class="q-asof">${gq.plan ? `${t('q.plan')} ${esc(gq.plan)} · ` : ''}${t('q.asofCodex', { time: cdClock(gq.ts) })}</div>${cdUseLine(g.use)}`
    : `<div class="q-use">${t('q.noCodexData')}</div>${cdUseLine(g.use)}`;
  const googleNote = `<div class="q-asof">${t('q.googleNote')}</div>`;
  const local = q.local;
  const guard = local.guard;
  const localBody = `${guard && !guard.localOk ? `<div class="q-use q-yield">${t('q.yield', { why: esc(guard.why) })}</div>` : ''}${guard?.hot ? `<div class="q-use q-yield">${t('q.hot', { why: esc(guard.hotWhy) })}</div>` : ''}<div class="q-use">${t('q.unlimited')} · ${t('q.writer')} <code>${esc(local.writer || '—')}</code></div>
      ${local.loaded?.length ? `<div class="q-asof">${t('q.loaded')} ${local.loaded.map(m => `${esc(m.id)} (${(m.vram / 1e9).toFixed(1)} GB)`).join(', ')}</div>` : ''}`;
  const pct = x => `${Math.round((x || 0) * 100)}%`;
  const mini = [
    c.quota?.fiveHour || c.quota?.sevenDay ? `Claude ${[c.quota.fiveHour && pct(c.quota.fiveHour.util), c.quota.sevenDay && pct(c.quota.sevenDay.util)].filter(Boolean).join(' / ')}` : '',
    gq?.primary ? `ChatGPT ${pct(gq.primary.util)}` : '',
    ...[['Claude', c], ['ChatGPT', g], ['Antigravity', q.agy], ['Gemini API', q.gemini]].filter(([, x]) => x?.limitedUntil).map(([n]) => `${n} ${t('q.limited')}`),
  ].filter(Boolean);
  const hot = (c.quota?.sevenDay?.util >= 0.9 || c.quota?.fiveHour?.util >= 0.9 || gq?.primary?.util >= 0.9) || [c, g, q.agy, q.gemini].some(x => x?.limitedUntil);
  return `<details class="card q-card fold-card" data-fold="quota" ${cdFoldOpen('quota') ? 'open' : ''}>
      <summary><span class="fold-title">${t('q.title')}</span><span class="fold-mini ${hot ? 'hot' : ''}">${esc(mini.join(' · '))}</span></summary>
      <div class="q-tools"><button id="cdQRefresh" class="ghost small" title="${esc(t('q.refreshHint'))}">${t('q.refresh')}</button></div>
      ${cdAiRow('Claude', t('q.role.claude'), c, claudeBody)}
      ${cdAiRow('ChatGPT', t('q.role.chatgpt'), g, gptBody)}
      ${cdAiRow('Gemini Pro (Antigravity)', t('q.role.agy'), q.agy, cdUseLine(q.agy.use) + googleNote)}
      ${cdAiRow('Gemini API', t('q.role.gemini'), q.gemini, cdUseLine(q.gemini.use) + googleNote)}
      ${cdAiRow(t('q.local'), t('q.role.local'), local, localBody)}
    </details>`;
}

function cdTierHtml(q) {
  const s = S.st?.settings || {};
  const tiers = ['t1', 't2', 't3'].map((k, i) => `<div class="tier">
      <div class="tier-head"><span class="tier-no">${i + 1}</span><b>${t(`tier.name.${k}`)}</b></div>
      <div class="tier-when">${t(`tier.when.${k}`)}</div>
      <ol class="tier-flow">${t(`tier.flow.${k}`).split('|').map(x => `<li>${esc(x)}</li>`).join('')}</ol>
    </div>`).join('');
  const gptModels = q?.chatgpt?.models || [];
  const localModels = q?.local?.models || [];
  return `<details class="card tier-card fold-card" data-fold="tiers" ${cdFoldOpen('tiers') ? 'open' : ''}>
      <summary><span class="fold-title">${t('tier.title')}</span><span class="fold-mini">${t('tier.mini')}</span></summary>
      <div class="tier-how">${t('tier.how')}</div>
      ${tiers}
      <div class="tier-fail"><b>${t('tier.fail.title')}</b><span>${t('tier.fail.body')}</span></div>
      <div class="row"><b>${t('tier.set.gpt')}</b><select id="cdCodexModel" ${gptModels.length ? '' : 'disabled'}>
        ${gptModels.length ? gptModels.map(m => `<option value="${esc(m)}" ${m === q.chatgpt.model ? 'selected' : ''}>${esc(m)}</option>`).join('') : `<option>${t('q.st.off')}</option>`}</select></div>
      <div class="row"><b>${t('tier.set.writer')}</b><select id="cdLocalWriter" ${localModels.length ? '' : 'disabled'}>
        ${localModels.map(m => `<option value="${esc(m)}" ${m === q.local.writer ? 'selected' : ''}>${esc(m)}${/deepseek-r1/i.test(m) ? ` — ${t('tier.notThai')}` : ''}</option>`).join('')}</select></div>
      <div class="row"><b>${t('tier.set.bar')}</b><span class="muted">${t('tier.set.barNote', { n: s.conductorJudgeMin || 90 })}</span></div>
    </details>`;
}

// การ์ดพับได้: ค่าเริ่มต้น = พับไว้ · จำสถานะที่ผู้ใช้เปิด/ปิดไว้
const cdFoldOpen = key => localStorage.getItem(`velo.fold.${key}`) === '1';
