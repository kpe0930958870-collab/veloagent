// VeloAgent — ผู้คุม (AI ในเครื่อง): ประเมินแผน / ตรวจงาน / ส่งรายการแก้ให้ตัวสร้างงาน
const SV = { dispatching: new Set() };

// ---------- กล่องผลประเมินแผน (แสดงบนการ์ดแผนงาน) ----------
function supervisorPlanHtml(x) {
  const r = x.plan?.review;
  if (!r) return '';
  const list = (title, arr) => (arr?.length ? `<div class="sv-sub">${title}</div><ul>${arr.map(i => `<li>${esc(i)}</li>`).join('')}</ul>` : '');
  return `<div class="sv-box ${r.verdict === 'ok' ? 'ok' : 'warn'}">
    <div class="sv-head"><b>${t('sv.planTitle')}</b> <span class="sv-score">${r.score}/10</span>
      <span class="pill ${r.verdict === 'ok' ? 'approved' : 'pending'}">${t(r.verdict === 'ok' ? 'sv.ok' : 'sv.improve')}</span>
      <span class="muted small-text">${esc(r.by || '')}</span></div>
    ${list(t('sv.missing'), r.missing)}${list(t('sv.risks'), r.risks)}${list(t('sv.suggest'), r.suggestions)}
  </div>`;
}

// ---------- กล่องผลตรวจงาน (แสดงในกล่องเฝ้าดู) ----------
function supervisorReviewHtml(x) {
  const reviews = x.reviews || [];
  const r = reviews.at(-1);
  let h = `<div class="sv-review">`;
  if (r) {
    h += `<div class="sv-head"><b>${t('sv.reviewTitle', { n: r.round })}</b> <span class="sv-score">${r.score}/100</span>
      <span class="pill ${r.pass ? 'approved' : 'pending'}">${t(r.pass ? 'sv.pass' : 'sv.fix')}</span>
      <span class="muted small-text">${esc(r.by || '')} · ${fmtTime(r.ts)}</span></div>`;
    if (r.issues.length) {
      h += `<ul class="sv-issues">${r.issues.map(i => `<li class="sev-${i.severity}">${i.verified ? '✓' : '◇'} <b>${esc(i.file !== '-' ? i.file : '')}</b> ${esc(i.problem)}<div class="muted small-text">→ ${esc(i.fix)}</div></li>`).join('')}</ul>`;
    }
    if (r.done.length) h += `<details><summary class="small-text">${t('sv.doneN', { n: r.done.length })}</summary><ul>${r.done.map(d => `<li>${esc(d)}</li>`).join('')}</ul></details>`;
    if (r.dispatched) h += `<div class="small-text ok">${t('sv.sent', { time: fmtTime(r.dispatched) })}</div>`;
  } else {
    h += `<div class="muted small-text">${t(S.st?.local?.model ? 'sv.waitAuto' : 'sv.noLocal')}</div>`;
  }
  h += `</div>`; // ไม่มีปุ่มตรวจ/ส่งแก้เอง — ศูนย์คุมงานตรวจและส่งแก้ให้ทุกรอบ
  return h;
}

function bindSupervisor(x) {
  $('#svReview') && ($('#svReview').onclick = async () => {
    const b = $('#svReview');
    b.disabled = true;
    b.textContent = t('sv.reviewing');
    try {
      const bp = window.velo ? wsFind(x.id, 'build') : null;
      const agentText = bp?.type === 'web' ? await velo.web.readText(bp.id) : '';
      const r = await api(`/api/tasks/${x.id}/review`, { method: 'POST', body: { agentText } });
      AS.task = r.task;
      renderTask();
      maybeAutoRevise(AS.task);
    } catch (e) { toast(e.message, true); b.disabled = false; b.textContent = t('sv.reviewNow'); }
  });
  $('#svSend') && ($('#svSend').onclick = () => dispatchRevision(x, x.reviews.at(-1)));
}

// ส่งรายการแก้เข้าช่องของตัวสร้างงาน (Terminal / แอปที่ Dock / เว็บ)
async function dispatchRevision(x, review, verifiedOnly = false) {
  if (!review || SV.dispatching.has(`${x.id}:${review.round}`)) return;
  // Claude Code: ส่งแก้แบบไม่มีหน้าต่างผ่านศูนย์คุมงาน (รู้ผลแน่นอนว่ารับคำสั่งแล้ว + ตรวจซ้ำเองเมื่อแก้เสร็จ)
  // เดิมวางข้อความลงช่อง Terminal ซึ่งบางครั้ง Claude Code ไม่รับ แล้วงานค้างรอไฟล์เปลี่ยนไม่รู้จบ (2026-11-25)
  if (x.plan?.builder === 'claude-code') {
    SV.dispatching.add(`${x.id}:${review.round}`);
    const { message } = await api(`/api/tasks/${x.id}/revised`, { method: 'POST', body: { round: review.round, verifiedOnly } });
    await startAutopilot(x, message);
    return;
  }
  const pane = window.velo ? wsFind(x.id, 'build') : null;
  if (!pane) { toast(t('sv.noPane'), true); return; }
  SV.dispatching.add(`${x.id}:${review.round}`);
  const { message } = await api(`/api/tasks/${x.id}/revised`, { method: 'POST', body: { round: review.round, verifiedOnly } });
  let ok = true;
  if (pane.type === 'term') {
    // วางแบบ bracketed paste (ข้อความหลายบรรทัดไม่ถูกส่งก่อนครบ) แล้วกด Enter
    velo.term.write(pane.id, `\x1b[200~${message}\x1b[201~`);
    setTimeout(() => velo.term.write(pane.id, '\r'), 400);
  } else if (pane.type === 'dock') {
    ok = (await velo.dock.paste(pane.id, message, true)).ok;
  } else if (pane.type === 'web') {
    ok = (await velo.web.inject(pane.id, message, true)).ok;
  }
  if (!ok) { await navigator.clipboard.writeText(message); toast(t('ws.injectFail'), true); }
  else toast(t('sv.sentToast', { n: review.round }));
  if (AS.task?.id === x.id) { AS.task = await api(`/api/tasks/${x.id}`); renderTask(); }
}

// ตรวจแล้วไม่ผ่าน → ส่งแก้อัตโนมัติ (ถ้าเปิดไว้ และยังไม่เกินจำนวนรอบ)
function maybeAutoRevise(x) {
  const st = S.st?.settings || {};
  const r = x?.reviews?.at(-1);
  if (st.autoPilot && x?.status === 'done' && !SV.doneNotified?.has(x.id)) {
    (SV.doneNotified ||= new Set()).add(x.id);
    attention(t('ap.done', { title: x.title }));
  }
  if (st.autoPilot && !x.mission && r && !r.pass && !r.issues.some(i => i.verified) && !r.dispatched) {
    const key = `${x.id}:r${r.round}`;
    if (!(SV.asked ||= new Set()).has(key)) { SV.asked.add(key); attention(t('ap.reviewNeedsYou', { title: x.title })); }
  }
  if (!window.velo || !r || r.pass || r.dispatched || !r.issues.length || x.mission) return; // ศูนย์คุมงานส่งแก้เอง
  if (!Object.keys(x.observe?.files || {}).length) return; // ยังไม่มีไฟล์งาน → ตัวสร้างงานยังไม่เริ่ม ไม่ส่งอะไรเข้าไป
  if (st.autoRevise === false || r.round > (st.maxRounds || 3)) return;
  // ส่งอัตโนมัติเฉพาะเมื่อปัญหายืนยันด้วยโค้ดแล้ว — ถ้ามาจากการตัดสินของโมเดลอย่างเดียว ให้ผู้ใช้กดส่งเอง (กันสั่งแก้ผิดวนซ้ำ)
  if (!r.issues.some(i => i.verified)) return;
  dispatchRevision(x, r, true);
}

// ---------- การ์ดตั้งค่า: ผู้คุมในเครื่อง ----------
async function renderLocalSettings() {
  const box = $('#localCard');
  if (!box) return;
  const st = S.st.settings;
  let loc = S.st.local || {};
  try { loc = await api('/api/local'); } catch { /* ignore */ }
  const models = loc.models || [];
  box.innerHTML = `<h3>${t('sv.cardTitle')}</h3>
    <p class="muted small-text">${t('sv.cardIntro')}</p>
    <div class="row"><b>Ollama</b><span>${loc.available ? `<span class="ok">✓ ${t('sv.running')}</span>` : loc.installed ? `<span class="bad">${t('sv.notRunning')}</span>` : `<span class="bad">${t('sv.notInstalled')}</span>`}</span></div>
    <div class="row"><b>${t('sv.model')}</b>
      <select id="svModel">${models.map(m => `<option value="${esc(m.id)}" ${m.id === (loc.model || st.localModel) ? 'selected' : ''}>${esc(m.id)} · ${(m.size / 1e9).toFixed(1)} GB</option>`).join('') || `<option>${t('sv.noModel')}</option>`}</select></div>
    <div class="row col"><b>${t('sv.download')}</b>
      <div class="inline">
        <select id="svPullName" style="max-width:320px">
          <optgroup label="${t('sv.grpReasoning')}">
            <option value="deepseek-r1:1.5b">deepseek-r1:1.5b — ${t('sv.r1_15b')} (~1.1 GB)</option>
            <option value="deepseek-r1:7b">deepseek-r1:7b — ${t('sv.r1_7b')} (~4.7 GB)</option>
            <option value="deepseek-r1:8b">deepseek-r1:8b — ${t('sv.r1_8b')} (~4.9 GB)</option>
          </optgroup>
          <optgroup label="${t('sv.grpGeneral')}">
            <option value="qwen2.5:3b" selected>qwen2.5:3b — ${t('sv.qwen_3b')} (~1.9 GB)</option>
            <option value="qwen2.5:1.5b">qwen2.5:1.5b — ${t('sv.qwen_15b')} (~1.0 GB)</option>
            <option value="qwen2.5:7b">qwen2.5:7b — ${t('sv.qwen_7b')} (~4.7 GB)</option>
            <option value="llama3.2:3b">llama3.2:3b — ${t('sv.llama_3b')} (~2.0 GB)</option>
            <option value="llama3.2:1b">llama3.2:1b — ${t('sv.llama_1b')} (~1.3 GB)</option>
            <option value="phi4-mini:3.8b">phi4-mini:3.8b — ${t('sv.phi4')} (~2.5 GB)</option>
            <option value="gemma2:2b">gemma2:2b — ${t('sv.gemma_2b')} (~1.6 GB)</option>
          </optgroup>
          <optgroup label="${t('sv.grpCoding')}">
            <option value="qwen2.5-coder:3b">qwen2.5-coder:3b — ${t('sv.coder_3b')} (~1.9 GB)</option>
            <option value="qwen2.5-coder:1.5b">qwen2.5-coder:1.5b — ${t('sv.coder_15b')} (~1.0 GB)</option>
            <option value="qwen2.5-coder:7b">qwen2.5-coder:7b — ${t('sv.coder_7b')} (~4.7 GB)</option>
          </optgroup>
          <optgroup label="${t('sv.grpOther')}">
            <option value="qwen3.5:2b">qwen3.5:2b (~2.7 GB)</option>
            <option value="custom">${t('sv.custom')}</option>
          </optgroup>
        </select>
        <button id="svPull" class="primary" ${loc.available ? '' : 'disabled'}>${t('sv.pull')}</button>
      </div>
      <div id="svPullStatus" class="muted small-text"></div>
    </div>
    <div class="row"><b>${t('sv.useLocal')}</b><input id="svUseLocal" type="checkbox" ${st.supervisor !== 'cloud' ? 'checked' : ''}></div>
    <div class="row"><b>${t('sv.autoReview')}</b><input id="svAutoReview" type="checkbox" ${st.autoReview !== false ? 'checked' : ''}></div>
    <div class="row"><b>${t('sv.autoRevise')}</b><input id="svAutoRevise" type="checkbox" ${st.autoRevise !== false ? 'checked' : ''}></div>
    <div class="row"><b>${t('sv.maxRounds')}</b><input id="svMax" type="number" min="1" max="10" value="${st.maxRounds || 3}" style="width:80px"></div>`;
  const save = body => api('/api/settings', { method: 'POST', body }).then(loadState);
  $('#svModel').onchange = e => save({ localModel: e.target.value });
  $('#svUseLocal').onchange = e => save({ supervisor: e.target.checked ? 'local' : 'cloud' });
  $('#svAutoReview').onchange = e => save({ autoReview: e.target.checked });
  $('#svAutoRevise').onchange = e => save({ autoRevise: e.target.checked });
  $('#svMax').onchange = e => save({ maxRounds: Math.max(1, Math.min(10, +e.target.value || 3)) });
  $('#svPull').onclick = async () => {
    let model = $('#svPullName').value;
    if (model === 'custom') {
      model = await ask(t('sv.customPrompt'));
      if (!model?.trim()) return;
      model = model.trim();
    }
    const b = $('#svPull');
    b.disabled = true;
    const status = $('#svPullStatus');
    try {
      const r = await fetch('/api/local/pull', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model }) });
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const ev = JSON.parse(buf.slice(0, i) || '{}');
          buf = buf.slice(i + 1);
          if (ev.error) { status.innerHTML = `<span class="bad">${esc(ev.error)}</span>`; continue; }
          status.textContent = ev.status === 'done' ? t('sv.pulled', { model }) : `${ev.status || ''} ${ev.percent != null ? ev.percent + '%' : ''}`;
        }
      }
      const localVal = `ollama:${model}`;
      S.model = localVal;
      localStorage.setItem('velo.model', localVal);
      await api('/api/settings', { method: 'POST', body: { localModel: model } }).catch(() => {});
      await loadState();
      renderLocalSettings();
      if ($('#modelSelect')) $('#modelSelect').value = localVal;
      if (typeof updateHint === 'function') updateHint();
      toast(t('sv.pulledAndSelected', { model }));
    } catch (e) { status.textContent = e.message; }
    b.disabled = false;
  };
}

// ---------- โหมดอัตโนมัติเต็มรูปแบบ ----------
function attention(body) { if (window.velo) velo.app.attention('VeloAgent', body); }

// หลังวางแผน: แผนผ่านเกณฑ์ → นับถอยหลัง 10 วิแล้วอนุมัติแทน / ไม่ผ่าน → เรียกผู้ใช้มาตรวจ
function maybeAutoApprove(x) {
  const st = S.st?.settings || {};
  if (!window.velo || !st.autoPilot || x?.status !== 'awaiting' || x.mission) return;
  const r = x.plan?.review;
  const ok = r && r.verdict === 'ok' && r.score >= (st.autoApproveScore || 7) && !(x.plan.questions || []).length;
  if (!ok) {
    attention(t('ap.needYou', { title: x.title, n: r ? r.score : '-' }));
    return;
  }
  clearInterval(SV.apTimer);
  SV.ap = { taskId: x.id, secs: 10 };
  const tick = () => {
    const el = document.getElementById('apBanner');
    if (el) el.innerHTML = `◇ ${t('ap.countdown', { n: SV.ap.secs })} <button id="apCancel" class="small">${t('ap.cancel')}</button>`;
    const c = document.getElementById('apCancel');
    if (c) c.onclick = () => { clearInterval(SV.apTimer); SV.ap = null; el.textContent = t('ap.cancelled'); };
  };
  tick();
  SV.apTimer = setInterval(async () => {
    if (!SV.ap) return clearInterval(SV.apTimer);
    SV.ap.secs--;
    tick();
    if (SV.ap.secs > 0) return;
    clearInterval(SV.apTimer);
    const id = SV.ap.taskId;
    SV.ap = null;
    if (AS.task?.id === id && AS.task.status === 'awaiting') approveTask();
  }, 1000);
}

function autoPilotBannerHtml(x) {
  if (!S.st?.settings?.autoPilot || x.status !== 'awaiting') return '';
  return `<div id="apBanner" class="ap-banner">◇ ${t('ap.on')}</div>`;
}

// การ์ดตั้งค่า: เพิ่มสวิตช์โหมดอัตโนมัติ
const _renderLocalSettings = renderLocalSettings;
renderLocalSettings = async function () {
  await _renderLocalSettings();
  const box = $('#localCard');
  if (!box) return;
  const st = S.st.settings;
  box.insertAdjacentHTML('beforeend', `<div class="row"><b>${t('rt.toggle')}</b><input id="rtOn" type="checkbox" ${st.autoRoute !== false ? 'checked' : ''}></div>
    <small class="muted">${t('rt.help')}</small>
    <div class="row"><b>${t('es.toggle')}</b><input id="esOn" type="checkbox" ${st.escalate !== false ? 'checked' : ''}></div>
    <small class="muted">${t('es.help', { n: (S.st.supervisorLessons ?? '—') })}</small>`);
  const save = body => api('/api/settings', { method: 'POST', body }).then(loadState);
  $('#rtOn').onchange = e => save({ autoRoute: e.target.checked });
  $('#esOn').onchange = e => save({ escalate: e.target.checked });
};

// เฝ้าดูภาพหน้าจอของแอป Gemini จนคำตอบนิ่ง แล้วส่งปุ่มลัดคัดลอกคำตอบล่าสุด (เฉพาะโหมดอัตโนมัติ)
async function imgDiff(a, b) {
  const load = src => new Promise(res => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = src; });
  const [ia, ib] = await Promise.all([load(a), load(b)]);
  if (!ia || !ib) return 1;
  const c = document.createElement('canvas');
  c.width = 96; c.height = 60;
  const g = c.getContext('2d');
  g.drawImage(ia, 0, 0, 96, 60); const da = g.getImageData(0, 0, 96, 60).data;
  g.drawImage(ib, 0, 0, 96, 60); const db = g.getImageData(0, 0, 96, 60).data;
  let sum = 0;
  for (let i = 0; i < da.length; i += 4) sum += Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]);
  return sum / (96 * 60 * 3 * 255);
}

async function autoCopyTick(taskId, st) {
  if (!S.st?.settings?.autoPilot || st.copySent) return;
  const pane = wsFind(taskId, 'research');
  if (!pane || pane.type !== 'dock') return;
  if (Date.now() - st.started < 20000) return; // ให้เวลา Gemini เริ่มตอบ
  const img = await velo.dock.capture(pane.id);
  if (!img) return;
  if (st.lastImg && (await imgDiff(st.lastImg, img)) < 0.004) st.still = (st.still || 0) + 1; else st.still = 0;
  st.lastImg = img;
  if (st.still < 3) return; // หน้าจอนิ่ง ~9 วินาที = ตอบเสร็จแล้ว
  st.copySent = Date.now();
  await velo.dock.combo(pane.id, 'copyLast');
  setTimeout(() => {
    if (COL[taskId] && COL[taskId].secs == null) attention(t('ap.copyYourself'));
  }, 15000);
}

// ---------- ดูชิ้นงาน: เปิดหน้าเว็บที่สร้างเสร็จเป็นช่องในโปรแกรม (รีเฟรชเองเมื่อไฟล์เปลี่ยน) ----------
function previewFile(x) {
  const files = Object.keys(x.observe?.files || {});
  return files.find(f => /^index\.html?$/i.test(f)) || files.find(f => /\.html?$/i.test(f)) || null;
}

async function openPreview(x) {
  const rel = previewFile(x);
  if (!rel || !x.workspace) return toast(t('pv.none'), true);
  const url = 'file:///' + encodeURI(`${x.workspace}\\${rel}`.replace(/\\/g, '/'));
  showView('assistant');
  const ex = wsFind(x.id, 'preview');
  if (ex) {
    WS.active[`task:${x.id}`] = ex.id;
    wsLayout();
    velo.web.nav(ex.id, 'reload');
    return;
  }
  await wsAdd({ type: 'web', title: `${rel}`, url, taskId: x.id, role: 'preview' });
}

function reloadPreviewIfChanged(prev, fresh) {
  if (!window.velo || !fresh || prev?.observe?.lastChange === fresh.observe?.lastChange) return;
  const pv = wsFind(fresh.id, 'preview');
  if (pv) velo.web.nav(pv.id, 'reload');
}
