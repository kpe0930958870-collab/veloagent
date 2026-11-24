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
  const r = S.st.roles || {};
  $('#taskView').innerHTML = `<div class="as-new">
    <p class="muted">${t('as.intro')}</p>
    <div class="composer-box as-composer-box" id="asComposerBox">
      <div id="asAttachList" class="attach-list hidden"></div>
      <textarea id="goalInput" rows="5" placeholder="${esc(t('as.goalPh'))}"></textarea>
      <div class="composer-row as-composer-row">
        <button id="asAttachBtn" class="icon-btn attach-btn" type="button" title="${esc(t('attachHint'))}">${svgIcon('paperclip')}</button>
        <button id="asScreenCapBtn" class="icon-btn attach-btn" type="button" title="${esc(t('capHint'))}">${svgIcon('capture')}</button>
        <input id="asFileAttachInput" type="file" multiple class="hidden" accept="image/*,.txt,.md,.json,.csv,.js,.py,.cpp,.h,.c,.ino,.html,.css,.ts,.xml,.yaml,.yml,.pdf,.docx,.doc">
      </div>
    </div>
    <div class="as-roles"><b>${t('as.roles')}</b>
      <div>${t('role.controller')}: <code>${esc(r.controller || '—')}</code></div>
      <div>${t('role.research')}: <code>${esc(r.research || '—')}</code></div>
      <div>${t('role.writer')}: <code>${esc(r.writer || '—')}</code></div>
      <div>${t('role.supervisor')}: <code>${esc(r.supervisor || '—')}</code></div>
    </div>
    <button id="analyzeBtn" class="primary">${t('as.analyze')}</button>
  </div>`;
  $('#analyzeBtn').onclick = createTask;
  $('#goalInput').addEventListener('keydown', e => { if (e.key === 'Enter' && e.ctrlKey) createTask(); });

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
      body: { goal: goal || (atts[0] ? `ไฟล์: ${atts[0].name}` : ''), projectId: S.project, attachments: atts }
    });
    AS.task = task;
    AS.attachments = [];
    await loadState();
    renderAssistant();
    renderTask();
    maybeAutoApprove(task);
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

function renderTask() {
  const x = AS.task;
  if (!x) return renderNewTask();
  const p = x.plan;
  const editable = x.status === 'awaiting';
  const v = $('#taskView');
  let h = `<div class="as-head"><h2>${esc(x.title)}</h2><span class="pill st-${x.status}">${t('st.' + x.status)}</span></div>
    <div class="bar"><i style="width:${x.progress || 0}%"></i></div>
    <div class="muted goal">“${esc(x.goal)}”</div>`;
  if (x.attachments?.length) {
    h += `<div class="msg-attachments as-task-attachments">` + x.attachments.map(a => {
      if (a.isImage || a.type?.startsWith('image/')) {
        const src = a.preview || (a.data ? `data:${a.type || 'image/jpeg'};base64,${a.data}` : '');
        return `<img class="msg-att-img" src="${src}" alt="${esc(a.name)}" title="${esc(a.name)}">`;
      }
      if (a.isWord || a.type?.includes('word')) {
        return `<div class="msg-att-file"><span class="att-icon att-kind">DOCX</span><span class="att-name">${esc(a.name)}</span><span class="att-size">${fmtN(a.size)}B</span></div>`;
      }
      if (a.isPdf || a.type === 'application/pdf') {
        return `<div class="msg-att-file"><span class="att-icon att-kind">PDF</span><span class="att-name">${esc(a.name)}</span><span class="att-size">${fmtN(a.size)}B</span></div>`;
      }
      return `<div class="msg-att-file"><span class="att-icon"></span><span class="att-name">${esc(a.name)}</span><span class="att-size">${fmtN(a.size)}B</span></div>`;
    }).join('') + `</div>`;
  }
  if (typeof guideHtml === 'function') h += guideHtml(x);
  if (!p) {
    h += x.status === 'planning' ? `<p>${t('as.analyzing')}</p>` : `<p class="bad">${esc(x.error || '')}</p>`;
    h += `<div class="as-actions"><button id="tDel" class="ghost danger">${t('as.delete')}</button></div>`;
    v.innerHTML = h;
  if (typeof bindGuide === 'function') { GUIDE.last = ''; bindGuide(x); }
    $('#tDel').onclick = deleteTask;
    return;
  }
  // ---- การ์ดสรุปสั้นๆ: ทำอะไร ให้ใคร ใครสร้าง ----
  h += `<div class="as-summary">
      <div><b>${t('as.deliverable')}:</b> ${esc(p.deliverable)}</div>
      ${p.audience ? `<div><b>${t('as.audience')}:</b> ${esc(p.audience)}</div>` : ''}
      ${p.deadline ? `<div><b>${t('as.deadline')}:</b> ${esc(p.deadline)}</div>` : ''}
      <div class="row"><b>${t('as.builder')}</b><select id="tBuilder" ${editable ? '' : 'disabled'}>
        ${['claude-code', 'antigravity', 'claude-desktop', 'gemini-app', 'chat'].map(b => `<option value="${b}" ${b === p.builder ? 'selected' : ''}>${t('builder.' + b)}</option>`).join('')}
      </select></div>${p.builderWhy ? `<div class="muted small-text">${esc(p.builderWhy)}</div>` : ''}
    </div>`;
  if (p.questions?.length && editable) h += `<div class="as-q"><b>${t('as.questions')}</b><ul>${p.questions.map(q => `<li>${esc(q)}</li>`).join('')}</ul></div>`;
  h += autoPilotBannerHtml(x);

  // ---- ค้นคว้าผ่านแอป Gemini (เป็นขั้นที่ต้องทำ จึงแสดงเต็ม) ----
  if (x.status === 'waiting_user' && x.manual) {
    h += `<div class="manual-box">
      <h3>${t('man.title')}</h3>
      <ol>
        <li>${t('man.s1')}</li>
        <li>${t('man.s2')}</li>
        <li>${t('man.s3')}</li>
      </ol>
      ${window.velo ? '<div id="mCollect" class="collect small-text"></div>' : ''}
      <div class="as-actions">
        <button id="mOpen" class="primary">${t(window.velo ? 'auto.openGemini' : 'man.open')}</button>
        ${window.velo ? `<button id="mFetch">${t('auto.fetchNow')}</button>` : ''}
        <button id="mCopy" class="small-btn">${t('man.copy')}</button>
      </div>
      <details><summary>${t('man.showPrompt')}</summary><pre class="prompt-pre">${esc(x.manual.prompt)}</pre></details>
      <textarea id="mResult" rows="8" placeholder="${esc(t('man.pastePh'))}"></textarea>
      <div class="as-actions">
        <button id="mSubmit" class="primary">${t('man.submit')}</button>
        <button id="mAuto" class="ghost">${t('man.auto')}</button>
      </div>
    </div>`;
  }

  const appName = t('builder.' + p.builder);
  const auto = ['claude-code', 'antigravity'].includes(p.builder);
  // ---- ช่วงสร้างงาน: กล่องเฝ้าดูชิ้นงาน + ผลตรวจ ----
  if (x.status === 'building' || x.status === 'done') h += renderWatch(x, appName, auto);

  // ---- รายละเอียด (พับไว้ เปิดเองเฉพาะตอนที่ต้องอ่าน) ----
  const r = p.review;
  if (r) {
    h += `<details class="fold" ${editable ? 'open' : ''}><summary>${t('sv.planTitle')} <b>${r.score}/10</b>
      <span class="pill ${r.verdict === 'ok' ? 'approved' : 'pending'}">${t(r.verdict === 'ok' ? 'sv.ok' : 'sv.improve')}</span></summary>${supervisorPlanHtml(x)}</details>`;
  }
  h += `<details class="fold" ${editable || x.status === 'running' ? 'open' : ''}><summary>${t('as.plan')} <span class="muted small-text">${t('as.foldSteps', { n: p.steps.length })} · ${t('as.plannedBy', { by: esc(p.plannedBy || '') })}</span></summary><div class="steps">`;
  p.steps.forEach((st, i) => {
    const role = ROLE_OF[st.kind];
    const who = st.by || (role ? (S.st.roles || {})[role] : t('builder.' + p.builder));
    h += `<div class="step st-${st.status}" data-id="${st.id}">
      <div class="step-top"><span class="ic">${STEP_ICON[st.status] || '○'}</span><b>${i + 1}. ${t('kind.' + st.kind)}</b> — ${esc(st.title)}
        <span class="who">${esc(who || '')}</span>
        ${editable && !['brief', 'build'].includes(st.kind) ? `<button class="ghost small danger rm" title="${esc(t('as.removeStep'))}">✕</button>` : ''}</div>
      ${editable ? `<textarea class="detail" rows="2">${esc(st.detail)}</textarea>` : (st.detail ? `<div class="muted small-text">${esc(st.detail)}</div>` : '')}
      ${st.error ? `<div class="bad small-text">${esc(st.error)}</div>` : ''}
      ${st.output && st.kind !== 'brief' ? `<details><summary>${t('as.output')}</summary><div class="bubble">${md(st.output)}</div></details>` : ''}
    </div>`;
  });
  h += `</div></details>`;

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

  // ---- แถบเครื่องมือเล็ก (ปุ่มหลักอยู่ในกล่อง "ตอนนี้ต้องทำอะไร" แล้ว) ----
  h += `<div class="as-tools">`;
  if (x.status === 'ready' && p.builder !== 'chat' && !window.velo) h += `<button id="tLaunch" class="small-btn">▶ ${t('bd.launch', { app: appName })}</button>`;
  if (x.status === 'running') h += `<button id="tStop" class="small-btn">${t('as.stop')}</button>`;
  if (x.workspace) h += `<button id="tFolder" class="small-btn" title="${esc(x.workspace)}">${t('as.openFolder')}</button>`;
  if (x.files?.['brief.md']) h += `<button id="tCopy" class="small-btn">${t('as.copyBrief')}</button>`;
  if (x.files?.['brief.md'] && p.builder !== 'chat' && x.status !== 'running') h += `<button id="tHandoff" class="small-btn">${t('as.handoff')}</button>`;
  h += `<span class="spacer"></span><button id="tDel" class="small-btn danger">${t('as.delete')}</button></div>`;


  h += `<details class="as-log" ${x.status === 'running' ? 'open' : ''}><summary>${t('as.log')}</summary>
    ${x.log.map(e => `<div><span class="muted">${fmtTime(e.ts)}</span> ${esc(logText(e))}</div>`).join('')}
    ${x.usage ? `<div class="muted">${t('as.usage', { in: fmtN(x.usage.in), out: fmtN(x.usage.out) })}</div>` : ''}
  </details>`;
  v.innerHTML = h;
  if (typeof bindGuide === 'function') { GUIDE.last = ''; bindGuide(x); }

  // events
  v.querySelectorAll('.step .rm').forEach(b => b.onclick = async () => {
    const id = b.closest('.step').dataset.id;
    AS.task = await api(`/api/tasks/${x.id}`, { method: 'PATCH', body: { steps: [{ id, remove: true }] } });
    renderTask();
  });
  $('#tApprove') && ($('#tApprove').onclick = approveTask);
  $('#tResume') && ($('#tResume').onclick = () => runTask());
  $('#tStop') && ($('#tStop').onclick = () => api(`/api/tasks/${x.id}/stop`, { method: 'POST' }));
  $('#tDel').onclick = deleteTask;
  $('#tHandoff') && ($('#tHandoff').onclick = handoffTask);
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
  if (window.velo && AS.task?.id === id) {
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
  if (x.status === 'building') {
    h += `<button id="wSum" class="small-btn">${t('bd.summarize')}</button>
      <button id="wRelaunch" class="small-btn">${t('bd.relaunch', { app: appName })}</button>
      <button id="wFinish" class="small-btn">${t('bd.finish')}</button>`;
  } else {
    h += `<button id="wLearn" class="primary">${t('bd.learn')}</button>`;
  }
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
