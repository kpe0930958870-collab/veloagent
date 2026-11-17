// VeloAgent — ผู้คุม (AI ในเครื่อง): ประเมินแผน / ตรวจงาน / ส่งรายการแก้ให้ตัวสร้างงาน
const SV = { dispatching: new Set() };

// ---------- กล่องผลประเมินแผน (แสดงบนการ์ดแผนงาน) ----------
function supervisorPlanHtml(x) {
  const r = x.plan?.review;
  if (!r) return '';
  const list = (title, arr) => (arr?.length ? `<div class="sv-sub">${title}</div><ul>${arr.map(i => `<li>${esc(i)}</li>`).join('')}</ul>` : '');
  return `<div class="sv-box ${r.verdict === 'ok' ? 'ok' : 'warn'}">
    <div class="sv-head">🛡️ <b>${t('sv.planTitle')}</b> <span class="sv-score">${r.score}/10</span>
      <span class="pill ${r.verdict === 'ok' ? 'approved' : 'pending'}">${t(r.verdict === 'ok' ? 'sv.ok' : 'sv.improve')}</span>
      <span class="muted small-text">${esc(r.by || '')}</span></div>
    ${list(t('sv.missing'), r.missing)}${list(t('sv.risks'), r.risks)}${list(t('sv.suggest'), r.suggestions)}
  </div>`;
}

// ---------- กล่องผลตรวจงาน (แสดงในกล่องเฝ้าดู) ----------
function supervisorReviewHtml(x) {
  const reviews = x.reviews || [];
  const r = reviews.at(-1);
  const st = S.st?.settings || {};
  let h = `<div class="sv-review">`;
  if (r) {
    h += `<div class="sv-head">🛡️ <b>${t('sv.reviewTitle', { n: r.round })}</b> <span class="sv-score">${r.score}/100</span>
      <span class="pill ${r.pass ? 'approved' : 'pending'}">${t(r.pass ? 'sv.pass' : 'sv.fix')}</span>
      <span class="muted small-text">${esc(r.by || '')} · ${fmtTime(r.ts)}</span></div>`;
    if (r.issues.length) {
      h += `<ul class="sv-issues">${r.issues.map(i => `<li class="sev-${i.severity}">${i.verified ? '✔️' : '🤖'} <b>${esc(i.file !== '-' ? i.file : '')}</b> ${esc(i.problem)}<div class="muted small-text">→ ${esc(i.fix)}</div></li>`).join('')}</ul>`;
    }
    if (r.done.length) h += `<details><summary class="small-text">${t('sv.doneN', { n: r.done.length })}</summary><ul>${r.done.map(d => `<li>${esc(d)}</li>`).join('')}</ul></details>`;
    if (r.dispatched) h += `<div class="small-text ok">📤 ${t('sv.sent', { time: fmtTime(r.dispatched) })}</div>`;
  } else {
    h += `<div class="muted small-text">🛡️ ${t(S.st?.local?.model ? 'sv.waitAuto' : 'sv.noLocal')}</div>`;
  }
  h += `<div class="as-actions">
      <button id="svReview" class="primary">${t('sv.reviewNow')}</button>
      ${r && !r.pass && !r.dispatched && r.issues.length ? `<button id="svSend">${t('sv.send')}</button>` : ''}
    </div>
    <div class="muted small-text">${t(st.autoRevise !== false ? 'sv.autoOn' : 'sv.autoOff', { n: st.maxRounds || 3 })}</div>
  </div>`;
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
  if (!window.velo || !r || r.pass || r.dispatched || !r.issues.length) return;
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
    <div class="row"><b>Ollama</b><span>${loc.available ? `<span class="ok">✅ ${t('sv.running')}</span>` : loc.installed ? `<span class="bad">${t('sv.notRunning')}</span>` : `<span class="bad">${t('sv.notInstalled')}</span>`}</span></div>
    <div class="row"><b>${t('sv.model')}</b>
      <select id="svModel">${models.map(m => `<option value="${esc(m.id)}" ${m.id === (loc.model || st.localModel) ? 'selected' : ''}>${esc(m.id)} · ${(m.size / 1e9).toFixed(1)} GB</option>`).join('') || `<option>${t('sv.noModel')}</option>`}</select></div>
    <div class="row col"><b>${t('sv.download')}</b>
      <div class="inline">
        <select id="svPullName">
          <option value="qwen3:4b">qwen3:4b — ${t('sv.rec')} (~2.5 GB)</option>
          <option value="qwen3.5:2b">qwen3.5:2b — ${t('sv.small')} (~2.7 GB)</option>
          <option value="gemma3:4b">gemma3:4b (~3.3 GB)</option>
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
    const model = $('#svPullName').value;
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
      await loadState();
      renderLocalSettings();
    } catch (e) { status.textContent = e.message; }
    b.disabled = false;
  };
}
