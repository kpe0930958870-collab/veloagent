// VeloAgent — หน้าจอโหมดผู้ช่วยอัจฉริยะ (ใช้ตัวช่วยจาก app.js: t, api, esc, md, S, toast, fmtN, fmtTime, projName, openChat)
const AS = { task: null, creating: false, poll: 0, tab: 'brief.md', autoDone: new Set(), attachments: [] };
const COL = {}; // taskId -> ตัวเก็บคำตอบจาก Gemini อัตโนมัติ
const VIA_APP = {}; // taskId -> true เมื่อขั้นค้นคว้าใช้แอป Gemini ตัวจริง (รับคำตอบผ่านคลิปบอร์ด)
const STEP_ICON = { pending: '○', running: '◐', done: '✓', failed: '✗', waiting: '‖', manual: '…' };
const ROLE_OF = { research: 'research', compare: 'controller', brief: 'writer' };

function renderAsAttachList() {
  const box = $('#asAttachList');
  if (!box) return;
  if (!AS.attachments || !AS.attachments.length) {
    box.innerHTML = '';
    box.classList.add('hidden');
    return;
  }
  box.classList.remove('hidden');
  box.innerHTML = renderAttachItems(AS.attachments);
}

async function handleAsFiles(fileList) {
  for (const file of fileList) {
    const item = await parseFileAttachment(file);
    if (item) AS.attachments.push(item);
  }
  renderAsAttachList();
  autoGuessOutputs();
}

// เดาไฟล์ผลลัพธ์จากคำสั่ง + ชื่อไฟล์แนบ — หยุดเดาเมื่อผู้ใช้กดเลือกเอง
function autoGuessOutputs() {
  if (AS.outTouched || !$('#outPick')) return;
  const text = `${$('#goalInput')?.value || ''} ${(AS.attachments || []).map(a => a.name).join(' ')}`;
  const next = guessOutputs(text);
  if (next.join() === (AS.outputs || []).join()) return;
  AS.outputs = next;
  renderOutputPicker();
}

async function renderAssistant() {
  $('#asProject').textContent = projName(S.project);
  const list = (S.st.tasks || []).filter(x => x.projectId === S.project);
  const sel = $('#taskSelect');
  sel.innerHTML = `<option value="">${esc(list.length ? t('as.pickTask') : t('as.none'))}</option>` +
    list.map(x => `<option value="${x.id}" ${AS.task?.id === x.id ? 'selected' : ''}>${esc(x.title)} — ${t('st.' + x.status)} ${x.progress || 0}%</option>`).join('');
  sel.onchange = () => { if (sel.value) openTask(sel.value); else { AS.task = null; renderAssistant(); } };
  if (!AS.task) renderNewTask();
  if (typeof wsLayout === 'function') wsLayout();
}

function renderNewTask() {
  AS.task = null;
  AS.attachments = [];
  $('#taskView').innerHTML = `<div class="as-new">
    <p class="muted">${t('as.intro')}</p>
    <div class="composer-box as-composer-box" id="asComposerBox">
      <div id="asAttachList" class="attach-list hidden"></div>
      <textarea id="goalInput" rows="5" placeholder="${esc(t('as.goalPh'))}"></textarea>
      <div class="composer-row as-composer-row">
        <button id="asAttachBtn" class="icon-btn attach-btn" type="button" title="${esc(t('attachHint'))}">${svgIcon('paperclip')}</button>
        <button id="asScreenCapBtn" class="icon-btn attach-btn" type="button" title="${esc(t('capHint'))}">${svgIcon('capture')}</button>
        <input id="asFileAttachInput" type="file" multiple class="hidden" accept="image/*,.txt,.md,.json,.csv,.js,.py,.cpp,.h,.c,.ino,.html,.css,.ts,.xml,.yaml,.yml,.pdf,.docx,.doc,.xlsx,.xls,.xlsm,.ods">
      </div>
    </div>
    <section id="outPick" class="out-pick" aria-live="polite"></section>
    <button id="analyzeBtn" class="primary">${t('as.analyze')}</button>
  </div>`;
  AS.outputs = []; AS.outTouched = false;
  renderOutputPicker();
  $('#analyzeBtn').onclick = () => createTask();
  $('#goalInput').addEventListener('keydown', e => { if (e.key === 'Enter' && e.ctrlKey) createTask(); });
  $('#goalInput').addEventListener('input', autoGuessOutputs);

  const asAttachBtn = $('#asAttachBtn');
  const asFileInput = $('#asFileAttachInput');
  const asScreenCapBtn = $('#asScreenCapBtn');
  const asAttachList = $('#asAttachList');
  const asDropZone = $('#asComposerBox');

  if (asAttachBtn && asFileInput) asAttachBtn.onclick = () => asFileInput.click();
  if (asScreenCapBtn) asScreenCapBtn.onclick = () => captureScreenTo(AS.attachments, renderAsAttachList);
  if (asFileInput) asFileInput.onchange = e => {
    if (e.target.files?.length) handleAsFiles(e.target.files);
    e.target.value = '';
  };
  if (asAttachList) asAttachList.onclick = e => {
    const btn = e.target.closest('[data-att-del]');
    if (btn) {
      const idx = +btn.dataset.attDel;
      AS.attachments.splice(idx, 1);
      renderAsAttachList();
    }
  };
  if (asDropZone) {
    asDropZone.addEventListener('dragover', e => { e.preventDefault(); asDropZone.classList.add('drag-over'); });
    asDropZone.addEventListener('dragleave', e => { e.preventDefault(); asDropZone.classList.remove('drag-over'); });
    asDropZone.addEventListener('drop', e => {
      e.preventDefault();
      asDropZone.classList.remove('drag-over');
      if (e.dataTransfer.files?.length) handleAsFiles(e.dataTransfer.files);
    });
  }
}

// ---------- เลือกไฟล์ผลลัพธ์ก่อนเริ่ม (สร้างเฉพาะที่เลือก — ไม่ทำทุกแบบให้เปลือง token) ----------
const OUT_CHOICES = ['docx', 'pdf', 'xlsx', 'pptx', 'html', 'md', 'code'];
function guessOutputs(goal) {
  const g = String(goal || '');
  const out = new Set();
  if (/รายงาน|เอกสาร|คู่มือ|รูปเล่ม|บทความ|แผนการ(สอน|จัดการเรียนรู้)|ใบงาน|ใบความรู้|จดหมาย|หนังสือ|report|document|manual|\bword\b|docx/i.test(g)) { out.add('docx'); out.add('pdf'); }
  if (/\bpdf\b/i.test(g)) out.add('pdf');
  if (/สไลด์|นำเสนอ|presentation|slide|pptx|powerpoint/i.test(g)) out.add('pptx');
  if (/excel|xlsx|สเปรดชีต|spreadsheet|ตารางคำนวณ/i.test(g)) out.add('xlsx');
  if (/เว็บ|website|web\s?app|landing|html/i.test(g)) out.add('html');
  if (/markdown|\.md\b/i.test(g)) out.add('md');
  if (/โค้ด|โปรแกรม|code|script|arduino|esp32|firmware|\.ino|python|api|bot|แอป(?!พลิเคชัน)/i.test(g) && !out.has('html')) out.add('code');
  return [...out];
}

function renderOutputPicker() {
  const box = $('#outPick');
  if (!box) return;
  const sel = new Set(AS.outputs || []);
  box.innerHTML = `<div class="out-pick-head">
      <span class="out-pick-title">${t('op.title')}</span>
      <span class="muted small-text">${t('op.sub')}</span>
    </div>
    <div class="out-chips" role="group" aria-label="${esc(t('op.title'))}">
      ${OUT_CHOICES.map(k => `<button type="button" class="out-chip${sel.has(k) ? ' on' : ''}" data-out="${k}" aria-pressed="${sel.has(k)}"><span class="out-ext">${t('op.ext.' + k)}</span><span class="out-name">${t('op.name.' + k)}</span></button>`).join('')}
      <button type="button" class="out-chip auto${sel.size ? '' : ' on'}" data-out="auto" aria-pressed="${!sel.size}"><span class="out-ext">AI</span><span class="out-name">${t('op.auto')}</span></button>
    </div>
    <div class="out-pick-foot">
      <span class="muted small-text">${sel.size ? t('op.will', { list: [...sel].map(k => t('op.ext.' + k)).join(' + ') }) : t('op.willAuto')}</span>
    </div>`;
  box.querySelectorAll('.out-chip').forEach(b => b.onclick = () => {
    const k = b.dataset.out;
    AS.outTouched = true;
    if (k === 'auto') AS.outputs = [];
    else {
      const set = new Set(AS.outputs || []);
      set.has(k) ? set.delete(k) : set.add(k);
      AS.outputs = OUT_CHOICES.filter(x => set.has(x));
    }
    renderOutputPicker();
  });
}

async function createTask() {
  const goal = $('#goalInput').value.trim();
  const atts = [...(AS.attachments || [])];
  if ((!goal && !atts.length) || AS.creating) return;
  AS.creating = true;
  const b = $('#analyzeBtn');
  b.disabled = true;
  b.textContent = t('as.analyzing');
  try {
    const task = await api('/api/tasks', {
      method: 'POST',
      body: { goal: goal || (atts[0] ? `ไฟล์: ${atts[0].name}` : ''), projectId: S.project, attachments: atts, outputs: AS.outputs || [] }
    });
    AS.task = task;
    AS.attachments = [];
    await loadState();
    renderAssistant();
    renderTask();
    if (!task.mission) maybeAutoApprove(task); // โหมดอัตโนมัติ: เซิร์ฟเวอร์ส่งให้ศูนย์คุมงานแล้ว ไม่ต้องอนุมัติ/เปิดอะไรเอง
  } catch (e) {
    toast(e.message, true);
    b.disabled = false;
    b.textContent = t('as.analyze');
  }
  AS.creating = false;
}

async function openTask(id) {
  AS.task = await api(`/api/tasks/${id}`);
  renderAssistant();
  renderTask();
  if (AS.task.running) startPoll();
  // งานที่รอผลค้นคว้า และมีช่อง Gemini ของงานนี้อยู่แล้ว → เฝ้ารอคำตอบต่อ
  if (window.velo && AS.task.status === 'waiting_user' && (VIA_APP[AS.task.id] || wsFind(AS.task.id, 'research')) && !COL[AS.task.id]) startCollect(AS.task.id);
}

function logText(entry) {
  const [kind, ...restParts] = entry.text.split(':');
  const rest = restParts.join(':');
  if (kind === 'plan') return t('log.plan', { by: rest });
  if (kind === 'research') { const [title, n, by] = rest.split('|'); return t('log.research', { title, n, by }); }
  if (kind === 'compare') return t('log.compare', { by: rest });
  if (kind === 'brief') return t('log.brief', { by: rest });
  if (kind === 'ready') return t('log.ready', { app: t('builder.' + rest) });
  if (kind === 'error') return t('log.error', { msg: rest });
  if (kind === 'launch') { const [b, mode] = rest.split('|'); return t(mode === 'auto' ? 'log.launchAuto' : 'log.launchPaste', { app: t('builder.' + b) }); }
  if (kind === 'files') { const [a, m, r, names] = rest.split('|'); return t('log.files', { a, m, r, names }); }
  if (kind === 'summary') return t('log.summary', { n: rest });
  if (kind === 'finished') return t('log.finished');
  if (kind === 'manual') return t('log.manual');
  if (kind === 'planreview') { const [n, by] = rest.split('|'); return t('log.planreview', { n, by }); }
  if (kind === 'review') { const [round, score, res] = rest.split('|'); return t(res === 'pass' ? 'log.reviewPass' : 'log.reviewFix', { round, score, n: res }); }
  if (kind === 'revised') return t('log.revised', { round: rest });
  if (kind === 'manualdone') return t('log.manualdone', { n: rest });
  return entry.text;
}

// ขั้นของงานสำหรับแถบขั้นตอน (อ่านอย่างเดียว): 0 วางแผน · 1 ค้นคว้า · 2 เขียน brief · 3 สร้างงาน · 4 ตรวจงาน · 5 เสร็จ
const TK_STAGES = ['plan', 'research', 'brief', 'build', 'review', 'done'];
function tkStage(x) {
  const m = x.mission;
  if (x.status === 'done' || ['passed', 'accepted'].includes(m?.status)) return 5;
  if (!x.plan || m?.status === 'planning') return 0;
  if (m?.status === 'building' || m?.status === 'revising') return 3;
  if (m?.status === 'reviewing') return 4;
  const steps = x.plan.steps || [];
  const brief = steps.find(z => z.kind === 'brief');
  if (brief?.status === 'done') return (x.reviews || []).length ? 4 : 3;
  if (brief?.status === 'running') return 2;
  return steps.some(z => (z.kind === 'research' || z.kind === 'compare') && z.status !== 'done') ? 1 : 2;
}
function tkStagesHtml(x) {
  const cur = tkStage(x);
  const all = cur === 5;
  return `<ol class="tk-stages" aria-label="${esc(t('tk.stages'))}">${TK_STAGES.map((s, i) => {
    const st = all || i < cur ? 'past' : i === cur ? 'now' : 'next';
    return `<li class="tk-stage ${st}"${st === 'now' ? ' aria-current="step"' : ''}><span class="tk-dot"></span><span>${t('g.stage.' + s)}</span></li>`;
  }).join('')}</ol>`;
}

// ปิดช่องที่ผูกกับงานนี้ที่ระบบไม่ใช้แล้ว (Claude Code แบบมีหน้าต่าง / Gemini สำหรับค้นคว้า)
// ศูนย์คุมงานทำทุกขั้นเองแบบไม่มีหน้าต่าง — กันสองตัวแก้ไฟล์ชนกัน และผู้ใช้ไม่ต้องคอยดูหรือกดในช่องเหล่านั้น
const TK_CLOSED = new Set();
function tkClosePanes(x) {
  if (!window.velo || typeof WS === 'undefined' || !x.mission || TK_CLOSED.has(x.id)) return;
  if (!NS_ACTIVE.includes(x.mission.status)) return;
  TK_CLOSED.add(x.id);
  stopCollect(x.id);
  for (const pn of WS.panes.filter(p => p.taskId === x.id && ((p.role === 'build' && p.type === 'term') || p.role === 'research'))) wsClose(pn.id).catch(() => {});
}

// ช่อง "AI กำลังทำงาน": Terminal อ่านอย่างเดียว แสดง .velo/live.log ของงานนี้สด ๆ (ใครทำอะไร ไฟล์ไหน)
// เปิดเองครั้งเดียวต่องานเมื่อระบบเริ่มทำ — ผู้ใช้ปิดแล้วไม่เปิดซ้ำจนกว่าจะเปิดโปรแกรมใหม่
const TK_LIVE = new Set();
function tkLivePane(x) {
  if (!window.velo || typeof wsLaunchSpec !== 'function' || !x.workspace || !x.mission || TK_LIVE.has(x.id)) return;
  if (!NS_ACTIVE.includes(x.mission.status)) return;
  TK_LIVE.add(x.id);
  if (wsFind(x.id, 'live')) return;
  const file = `${x.workspace}\\.velo\\live.log`.replace(/'/g, "''");
  const script = `[Console]::OutputEncoding=[Text.Encoding]::UTF8; $f='${file}'; Write-Host '${t('tk.liveHead').replace(/'/g, "''")}' -ForegroundColor DarkGray; while(-not (Test-Path -LiteralPath $f)){ Start-Sleep 1 }; Get-Content -LiteralPath $f -Wait -Tail 200 -Encoding UTF8`;
  wsLaunchSpec({ type: 'term', title: t('tk.liveTitle'), file: 'powershell.exe', args: ['-NoLogo', '-NoProfile', '-Command', script], cwd: x.workspace, taskId: x.id, role: 'live' }).catch(() => {});
}

function renderTask() {
  const x = AS.task;
  if (!x) return renderNewTask();
  const p = x.plan;
  const v = $('#taskView');
  tkClosePanes(x);
  tkLivePane(x);
  let h = `<div class="tk">
    <header class="tk-head"><h2>${esc(x.title)}</h2></header>
    <p class="tk-goal">${esc(x.goal)}</p>`;
  if (x.attachments?.length) {
    h += `<div class="tk-atts">` + x.attachments.map(a => {
      if (a.isImage || a.type?.startsWith('image/')) {
        const src = a.preview || (a.data ? `data:${a.type || 'image/jpeg'};base64,${a.data}` : '');
        return `<img class="msg-att-img" src="${src}" alt="${esc(a.name)}" title="${esc(a.name)}">`;
      }
      const ext = (String(a.name || '').match(/\.(\w+)$/)?.[1] || 'FILE').toUpperCase().slice(0, 4);
      return `<span class="tk-att"><span class="att-kind">${esc(ext)}</span><span class="tk-att-name">${esc(a.name)}</span></span>`;
    }).join('') + `</div>`;
  }
  h += tkStagesHtml(x);
  // สถานะตอนนี้ + ชิ้นงาน — ผู้ใช้แค่ดู ไม่มีขั้นไหนต้องกด
  if (p) h += nowStripHtml(x);
  else if (x.status === 'planning') h += `<section class="ns ns-run"><div class="ns-top"><span class="ns-state">${t('ns.s.planning')}</span></div><div class="ns-live"><span class="ns-dot"></span><span class="ns-what">${t('tk.planning')}</span></div></section>`;
  else h += `<section class="ns ns-bad"><div class="ns-top"><span class="ns-state">${t('ns.failed')}</span></div><div class="ns-detail small-text">${esc(x.error || '')}</div></section>`;

  // ---- รายละเอียดทั้งหมด (พับไว้ — เปิดอ่านเมื่ออยากรู้เท่านั้น) ----
  h += `<details class="tk-more" ${AS.moreOpen ? 'open' : ''} id="tkMore"><summary>${t('tk.more')}</summary><div class="tk-more-body">`;
  if (p) {
    h += `<div class="tk-facts">
      <div><span>${t('as.deliverable')}</span><p>${esc(p.deliverable)}</p></div>
      ${p.audience ? `<div><span>${t('as.audience')}</span><p>${esc(p.audience)}</p></div>` : ''}
      ${p.deadline ? `<div><span>${t('as.deadline')}</span><p>${esc(p.deadline)}</p></div>` : ''}
      ${p.assumptions?.length ? `<div><span>${t('tk.assumed')}</span><p>${p.assumptions.map(a => `${esc(a.q)} → ${esc(a.a)}`).join('<br>')}</p></div>` : ''}
    </div>`;
    if (x.status === 'building' || x.status === 'done') h += renderWatch(x, t('builder.' + p.builder), ['claude-code', 'antigravity'].includes(p.builder));
    const r = p.review;
    if (r) h += `<details class="fold"><summary>${t('sv.planTitle')} <b>${r.score}/10</b></summary>${supervisorPlanHtml(x)}</details>`;
    h += `<details class="fold"><summary>${t('as.plan')} <span class="muted small-text">${t('as.foldSteps', { n: p.steps.length })} · ${t('as.plannedBy', { by: esc(p.plannedBy || '') })}</span></summary><div class="steps">`;
    p.steps.forEach((st, i) => {
      const role = ROLE_OF[st.kind];
      const who = st.by || (role ? (S.st.roles || {})[role] : t('builder.' + p.builder));
      h += `<div class="step st-${st.status}" data-id="${st.id}">
        <div class="step-top"><span class="ic">${STEP_ICON[st.status] || '○'}</span><b>${i + 1}. ${t('kind.' + st.kind)}</b> — ${esc(st.title)}<span class="who">${esc(who || '')}</span></div>
        ${st.detail ? `<div class="muted small-text">${esc(st.detail)}</div>` : ''}
        ${st.error ? `<div class="bad small-text">${esc(st.error)}</div>` : ''}
        ${st.output && st.kind !== 'brief' ? `<details><summary>${t('as.output')}</summary><div class="bubble">${md(st.output)}</div></details>` : ''}
      </div>`;
    });
    h += `</div></details>`;
  }
  if (x.files && Object.keys(x.files).length) {
    const tabs = [...Object.keys(x.files), 'sources'];
    if (!tabs.includes(AS.tab)) AS.tab = tabs[0];
    h += `<details class="fold" id="foldFiles" ${AS.filesOpen ? 'open' : ''}><summary>${t('as.foldFiles')}</summary>
      <div class="tabs">${tabs.map(tb => `<button class="tab ${tb === AS.tab ? 'active' : ''}" data-tab="${tb}">${tb === 'sources' ? t('as.sources', { n: x.research.sources.length }) : tb}</button>`).join('')}</div>
      <div class="tab-body bubble">${AS.tab === 'sources'
        ? `<ol>${x.research.sources.map(s => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a></li>`).join('')}</ol>`
        : md(x.files[AS.tab])}</div>
    </details>`;
  }
  h += `<details class="fold"><summary>${t('as.log')}</summary><div class="as-log">
    ${x.log.map(e => `<div><span class="muted">${fmtTime(e.ts)}</span> ${esc(logText(e))}</div>`).join('')}</div></details>`;
  h += `<div class="tk-tools">
    ${x.workspace ? `<button id="tFolder" class="ghost small-btn" title="${esc(x.workspace)}">${t('as.openFolder')}</button>` : ''}
    ${x.files?.['brief.md'] ? `<button id="tCopy" class="ghost small-btn">${t('as.copyBrief')}</button>` : ''}
    <span class="spacer"></span><button id="tDel" class="ghost small-btn danger">${t('as.delete')}</button></div>`;
  h += `</div></details></div>`;
  v.innerHTML = h;
  bindNowStrip(x);
  $('#tkMore') && ($('#tkMore').ontoggle = e => { AS.moreOpen = e.target.open; });

  // events
  $('#tApprove') && ($('#tApprove').onclick = approveTask);
  $('#tResume') && ($('#tResume').onclick = () => runTask());
  $('#tStop') && ($('#tStop').onclick = () => api(`/api/tasks/${x.id}/stop`, { method: 'POST' }));
  $('#tDel').onclick = deleteTask;
  $('#tFolder') && ($('#tFolder').onclick = async () => { const r = await api(`/api/tasks/${x.id}/open-folder`, { method: 'POST' }); if (!r.ok) toast(t('as.noFolder'), true); });
  $('#tCopy') && ($('#tCopy').onclick = async () => { await navigator.clipboard.writeText(x.files['brief.md'] || ''); toast(t('copied')); });
  v.querySelectorAll('.tab').forEach(b => b.onclick = () => { AS.tab = b.dataset.tab; AS.filesOpen = true; renderTask(); });
  $('#foldFiles') && ($('#foldFiles').ontoggle = e => { AS.filesOpen = e.target.open; });

  // เฟส 3: เปิดโปรแกรม / เฝ้าดู
  const launch = async () => {
    if (window.velo) { await launchEmbedded(x); return; }
    const r = await api(`/api/tasks/${x.id}/launch`, { method: 'POST', body: { builder: p.builder } }).catch(e => { toast(e.message, true); return null; });
    if (!r) return;
    if (r.clipboard) { await navigator.clipboard.writeText(r.clipboard); toast(t('bd.pasted', { app: t('builder.' + p.builder) })); }
    else toast(t('bd.launched', { app: t('builder.' + p.builder) }));
    AS.task = r.task;
    renderTask();
    loadState().then(renderAssistant);
  };
  $('#tLaunch') && ($('#tLaunch').onclick = launch);
  $('#wRelaunch') && ($('#wRelaunch').onclick = launch);
  $('#wSum') && ($('#wSum').onclick = async () => {
    const b = $('#wSum');
    b.disabled = true;
    b.textContent = t('bd.summarizing');
    try {
      // ถ้างานนี้เปิดเป็นช่องเว็บในโปรแกรม อ่านข้อความบนหน้านั้นมาประกอบการสรุป (อ่านอย่างเดียว)
      const bp = window.velo ? wsFind(x.id, 'build') : null;
      const pane = bp?.type === 'web' ? bp : null;
      const agentText = pane ? await velo.web.readText(pane.id) : '';
      const r = await api(`/api/tasks/${x.id}/summarize`, { method: 'POST', body: { agentText } });
      AS.task = r.task;
      renderTask();
      loadState().then(renderAssistant);
    } catch (e) { toast(e.message, true); b.disabled = false; b.textContent = t('bd.summarize'); }
  });
  $('#wFinish') && ($('#wFinish').onclick = async () => {
    const drive = S.st.storage?.kind === 'drive';
    if (!confirm(t(drive ? 'bd.confirmFinishDrive' : 'bd.confirmFinish'))) return;
    // ปิดช่องของงานนี้ก่อน (เช่น Claude Code / พรีวิว) — ไม่งั้นโฟลเดอร์ในเครื่องถูกใช้อยู่ ย้ายขึ้น Drive แล้วลบไม่ได้
    if (drive && window.velo && typeof WS !== 'undefined') {
      for (const pn of WS.panes.filter(p => p.taskId === x.id)) await wsClose(pn.id).catch(() => {});
      await new Promise(r => setTimeout(r, 800));
    }
    toast(t(drive ? 'bd.archiving' : 'bd.finishing'));
    AS.task = await api(`/api/tasks/${x.id}/finish`, { method: 'POST' });
    if (AS.task.archive) toast(t(AS.task.archive.removed ? 'bd.archived' : 'bd.archivedKept'));
    else if (AS.task.archiveError) toast(t('g.archiveFail'), true);
    renderTask();
    loadState().then(renderAssistant);
  });
  $('#wLearn') && ($('#wLearn').onclick = async () => {
    const b = $('#wLearn');
    b.disabled = true;
    try {
      const r = await api(`/api/tasks/${x.id}/learn`, { method: 'POST' });
      toast(r.added ? t('learnResult', { n: r.added }) : t('learnNone'));
      loadState();
    } catch (e) { toast(e.message, true); }
    b.disabled = false;
  });
  if (x.status === 'building') startWatchPoll();
  $('#wPreview') && ($('#wPreview').onclick = () => openPreview(x));
  $('#wDownload') && ($('#wDownload').onclick = () => downloadWork(x));
  bindSupervisor(x);

  // ค้นคว้าผ่านแอป Gemini (กึ่งอัตโนมัติ)
  if ($('#mOpen')) {
    const copyPrompt = async () => { await navigator.clipboard.writeText(x.manual.prompt); };
    $('#mOpen').onclick = async () => {
      if (window.velo) { await autoResearch(x); return; }
      await copyPrompt();
      const r = await api(`/api/tasks/${x.id}/open-gemini`, { method: 'POST' });
      toast(r.ok ? t('man.opened') : t('man.noApp'), !r.ok);
    };
    $('#mCopy').onclick = async () => { await copyPrompt(); toast(t('copied')); };
    $('#mSubmit').onclick = async () => {
      const text = $('#mResult').value.trim();
      if (!text) return toast(t('man.needPaste'), true);
      stopCollect(x.id);
      await submitResearch(x.id, text);
    };
    $('#mFetch') && ($('#mFetch').onclick = async () => {
      const pane = VIA_APP[x.id] ? { type: 'dock' } : wsFind(x.id, 'research');
      if (!pane) return toast(t('auto.noPane'), true);
      if (pane.type === 'dock') {
        const txt = await velo.clip.read();
        if (!txt || txt === x.manual.prompt) return toast(t('auto.copyFirst'), true);
        $('#mResult').value = txt;
        return;
      }
      const r = await velo.web.readResponse(pane.id);
      if (!r?.text) return toast(t('auto.noAnswer'), true);
      $('#mResult').value = r.text + (r.links.length ? `\n\n${t('auto.sources')}\n${r.links.join('\n')}` : '');
    });
    if (COL[x.id]?.result && !$('#mResult').value) $('#mResult').value = COL[x.id].result;
    if (COL[x.id]) setCollectMsg(x.id);
    $('#mAuto').onclick = async () => {
      AS.task = await api(`/api/tasks/${x.id}/research-auto`, { method: 'POST' });
      runTask();
    };
  }
}

async function approveTask() {
  const x = AS.task;
  const steps = [...document.querySelectorAll('.step')].map(el => ({ id: el.dataset.id, detail: el.querySelector('.detail')?.value }));
  AS.task = await api(`/api/tasks/${x.id}`, { method: 'PATCH', body: { steps, builder: $('#tBuilder').value } });
  runTask();
}

async function runTask() {
  const id = AS.task.id;
  AS.task.status = 'running';
  renderTask();
  try {
    const r = await fetch(`/api/tasks/${id}/run`, { method: 'POST' });
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (!line.trim()) continue;
        const ev = JSON.parse(line);
        if (ev.type === 'task' && AS.task?.id === id) { AS.task = ev.task; renderTask(); }
        else if (ev.type === 'error') toast(ev.text, true);
      }
    }
  } catch (e) {
    startPoll(); // ถ้าการเชื่อมต่อหลุด งานยังทำต่อที่เซิร์ฟเวอร์ — คอยดึงสถานะแทน
  }
  if (AS.task?.id === id) AS.task = await api(`/api/tasks/${id}`);
  await loadState();
  if (S.view === 'assistant') { renderAssistant(); renderTask(); }
  // โหมดโปรแกรม: เดินงานต่ออัตโนมัติ — ถึงขั้นค้นคว้าเปิด Gemini เอง / brief เสร็จเปิดตัวสร้างงานเอง
  if (AS.task?.id === id && S.st?.settings?.autoPilot && !AS.task.mission && ['waiting_user', 'ready'].includes(AS.task.status) && AS.task.plan?.builder !== 'chat') {
    // โหมดอัตโนมัติ: ไม่ต้องเปิดแอป Gemini/Terminal ให้กดเอง — ศูนย์คุมงานค้นคว้าผ่าน API แล้วสร้างแบบไม่มีหน้าต่างต่อเลย
    await startAutopilot(AS.task);
  } else if (window.velo && AS.task?.id === id) {
    const x = AS.task;
    if (x.status === 'waiting_user' && x.manual && !AS.autoDone.has(id + ':research')) {
      AS.autoDone.add(id + ':research');
      await autoResearch(x);
    } else if (x.status === 'ready' && x.plan.builder !== 'chat' && !AS.autoDone.has(id + ':build')) {
      AS.autoDone.add(id + ':build');
      await launchEmbedded(x);
    }
  }
}

// ---------- โหมดโปรแกรม: เปิดช่องและเดินงานอัตโนมัติ ----------
async function launchEmbedded(x) {
  const r = await api(`/api/tasks/${x.id}/launch`, { method: 'POST', body: { builder: x.plan.builder, embedded: true } }).catch(e => { toast(e.message, true); return null; });
  if (!r) return;
  if (r.mode !== 'embedded') { handoffTask(); return; }
  AS.task = r.task;
  showView('assistant');
  renderTask();
  await wsLaunchSpec({ ...r.spec, title: `${r.spec.title} — ${x.title}`.slice(0, 70), taskId: x.id, role: 'build' });
  toast(t('bd.launched', { app: t('builder.' + x.plan.builder) }));
  loadState().then(renderAssistant);
}

async function autoResearch(x) {
  showView('assistant');
  const r = await wsLaunchSpec({ type: 'dock', app: 'gemini', title: 'Gemini', paste: x.manual.prompt, taskId: x.id, role: 'research' });
  if (!r) return;
  VIA_APP[x.id] = true;
  startCollect(x.id);
}

function setCollectMsg(taskId) {
  const st = COL[taskId];
  const el = AS.task?.id === taskId ? $('#mCollect') : null;
  if (!el || !st) return;
  if (st.secs != null) {
    el.innerHTML = `✓ ${t('auto.countdown', { n: st.secs })} <button id="mCancelAuto" class="small">${t('auto.cancel')}</button>`;
    $('#mCancelAuto').onclick = () => { stopCollect(taskId); el.textContent = t('auto.cancelled'); };
  } else el.textContent = st.msg || '';
}

function stopCollect(taskId) {
  const st = COL[taskId];
  if (!st) return;
  clearInterval(st.timer);
  clearInterval(st.cd);
  delete COL[taskId];
}

// เฝ้ารอคำตอบของ Gemini ในช่องของงาน (อ่านอย่างเดียว) → ได้คำตอบครบแล้วนับถอยหลังส่งต่ออัตโนมัติ
function startCollect(taskId) {
  stopCollect(taskId);
  const st = { last: '', stable: 0, msg: t('auto.waiting'), started: Date.now() };
  COL[taskId] = st;
  setCollectMsg(taskId);
  st.timer = setInterval(async () => {
    const pane = VIA_APP[taskId] ? { type: 'dock' } : wsFind(taskId, 'research');
    if (!pane || Date.now() - st.started > 30 * 60_000) { stopCollect(taskId); return; }
    if (pane.type === 'dock') {
      // แอปตัวจริงอ่านหน้าแชทไม่ได้ → รอให้ผู้ใช้กด "คัดลอก" ใต้คำตอบ แล้วรับจากคลิปบอร์ด
      autoCopyTick(taskId, st).catch(() => {});
      const txt = (await velo.clip.read()) || '';
      if (st.clipBase === undefined) { st.clipBase = txt; st.msg = t('auto.waitingCopy'); setCollectMsg(taskId); return; }
      const prompt = AS.task?.id === taskId ? AS.task.manual?.prompt : null;
      if (txt === st.clipBase || txt.trim().length < 200 || txt === prompt) return; // ข้อความสั้น = ไม่ใช่คำตอบค้นคว้า
      clearInterval(st.timer);
      beginCountdown(taskId, st, txt);
      return;
    }
    const r = await velo.web.readResponse(pane.id);
    if (!r) return;
    const fresh = r.text && r.count > (pane.baseline || 0);
    if (!fresh || r.busy) { st.stable = 0; st.last = r.text; st.msg = t('auto.waiting'); setCollectMsg(taskId); return; }
    if (r.text === st.last) st.stable++; else { st.stable = 0; st.last = r.text; st.msg = t('auto.typing'); setCollectMsg(taskId); }
    if (st.stable < 2) return;
    clearInterval(st.timer);
    beginCountdown(taskId, st, r.text + (r.links.length ? `\n\n${t('auto.sources')}\n${r.links.join('\n')}` : ''));
  }, 3000);
}

// ได้คำตอบแล้ว → ใส่ในช่อง แล้วนับถอยหลังส่งต่อขั้นถัดไป (กดยกเลิกเพื่อตรวจก่อนได้)
function beginCountdown(taskId, st, result) {
  {
    st.result = result;
    if (AS.task?.id === taskId && $('#mResult')) $('#mResult').value = st.result;
    st.secs = 8;
    setCollectMsg(taskId);
    st.cd = setInterval(async () => {
      st.secs--;
      setCollectMsg(taskId);
      if (st.secs > 0) return;
      const text = (AS.task?.id === taskId && $('#mResult')?.value.trim()) || st.result;
      stopCollect(taskId);
      await submitResearch(taskId, text);
    }, 1000);
  }
}

async function submitResearch(taskId, text) {
  const task = await api(`/api/tasks/${taskId}/manual-result`, { method: 'POST', body: { text } }).catch(e => { toast(e.message, true); return null; });
  if (!task) return;
  if (AS.task?.id !== taskId) await openTask(taskId);
  AS.task = task;
  runTask();
}

function renderWatch(x, appName, auto) {
  const o = x.observe || {};
  const files = Object.entries(o.files || {}).sort((a, b) => b[1].mtime - a[1].mtime);
  const last = (x.progressNotes || []).at(-1);
  let h = `<div class="watch">
    <div class="watch-head"><b>${x.status === 'done' ? '✓ ' + t('bd.doneTitle') : '◎ ' + t('bd.watching', { app: appName })}</b>
      <span class="muted small-text">${t('bd.readonly')}</span></div>`;
  if (last) {
    h += `<div class="pnote"><div class="bar"><i style="width:${last.percent}%"></i></div>
      <div><b>${last.percent}%</b> — ${esc(last.note)} <span class="muted small-text">(${fmtTime(last.ts)})</span></div>
      ${last.done.length ? `<div class="small-text">✓ ${last.done.map(esc).join(' · ')}</div>` : ''}
      ${last.next.length ? `<div class="small-text">→ ${last.next.map(esc).join(' · ')}</div>` : ''}</div>`;
  }
  if (o.agent?.lastText) {
    h += `<div class="agent-last"><div class="muted small-text">${t('bd.agentLast', { app: appName, n: o.agent.turns, tools: o.agent.tools })}</div><div class="bubble">${md(o.agent.lastText)}</div></div>`;
  }
  h += `<div class="muted small-text">${t('bd.files', { n: files.length })}${o.lastChange ? ' · ' + t('bd.lastChange', { time: fmtTime(o.lastChange) }) : ''}</div>`;
  if (files.length) h += `<div class="file-list">${files.slice(0, 14).map(([k, v]) => `<div><code>${esc(k)}</code><span class="muted">${fmtN(v.size)} B · ${fmtTime(v.mtime)}</span></div>`).join('')}</div>`;
  h += supervisorReviewHtml(x);
  h += `<div class="as-actions">`;
  if (window.velo && previewFile(x) && !x.archive?.removed) h += `<button id="wPreview" class="small-btn">${t('pv.open')}</button>`;
  if (Object.keys(x.observe?.files || {}).length) h += `<button id="wDownload" class="small-btn">${t('g.btn.download')}</button>`;
  // ไม่มีปุ่มสั่งงาน — ระบบสรุป/ตรวจ/แก้/ปิดงานเอง เหลือแค่ปุ่มเปิดดู
  h += `</div></div>`;
  return h;
}

let watchPoll = 0;
function startWatchPoll() {
  if (watchPoll) return;
  watchPoll = setInterval(async () => {
    if (!AS.task || AS.task.status !== 'building' || S.view !== 'assistant') { clearInterval(watchPoll); watchPoll = 0; return; }
    if (document.activeElement && ['TEXTAREA', 'INPUT', 'SELECT'].includes(document.activeElement.tagName)) return;
    const fresh = await api(`/api/tasks/${AS.task.id}`).catch(() => null);
    if (fresh && fresh.updated !== AS.task.updated) { reloadPreviewIfChanged(AS.task, fresh); AS.task = fresh; renderTask(); maybeAutoRevise(fresh); }
  }, 15_000);
}

function startPoll() {
  clearInterval(AS.poll);
  AS.poll = setInterval(async () => {
    if (!AS.task) return clearInterval(AS.poll);
    AS.task = await api(`/api/tasks/${AS.task.id}`).catch(() => AS.task);
    if (S.view === 'assistant') renderTask();
    if (!AS.task.running) { clearInterval(AS.poll); loadState().then(renderAssistant); }
  }, 2500);
}

async function deleteTask() {
  if (!confirm(t('as.confirmDel', { name: AS.task.title }))) return;
  const id = AS.task.id;
  stopCollect(id);
  if (typeof WS !== 'undefined') for (const p of WS.panes.filter(x => x.taskId === id)) await wsClose(p.id);
  await api(`/api/tasks/${id}`, { method: 'DELETE' });
  AS.task = null;
  await loadState();
  renderAssistant();
}

async function handoffTask() {
  const x = AS.task;
  const r = await api(`/api/tasks/${x.id}/handoff`, { method: 'POST' });
  await loadState();
  await openChat(r.chatId);
  $('#input').value = `${t('as.handoffIntro')}\n\n${r.text}`;
  autoGrow();
  $('#input').focus();
  toast(t('as.handoffDone'));
}

$('#newTaskBtn').onclick = () => { AS.task = null; renderAssistant(); };

$('#taskView') && $('#taskView').addEventListener('click', e => {
  const img = e.target.closest('.msg-att-img');
  if (img) showImageModal(img.src, img.alt || img.title || 'Image');
});

// กดการแจ้งเตือน "งานเสร็จแล้ว" บนเครื่อง → เปิดงานนั้นให้ตรวจรับ (electron/main.js เรียก)
async function openTaskFromNotice(id) {
  showView('assistant');
  await loadState().catch(() => {});
  await openTask(id).catch(() => {});
}
