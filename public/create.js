// VeloAgent — เมนู "✨ สร้าง" ในช่องแชท: แยกหมวดว่าสร้างอะไรได้บ้าง และปิดตัวเลือกที่โมเดลที่เลือกอยู่ทำไม่ไหว
// + ปุ่ม "👁 พรีวิว" บนกล่องโค้ด HTML/SVG ในแชท (เปิดในกรอบแยกที่รันสคริปต์ได้แต่แตะข้อมูลโปรแกรมไม่ได้)
// ไฟล์นี้แยกจาก app.js โดยตั้งใจ: ผูกกับปุ่ม/ช่องพิมพ์เดิมจากภายนอก ไม่แก้โค้ดส่งข้อความเดิม
const CREATE = { sel: null };

// ระดับความสามารถที่ต้องใช้: 1 = เขียนสั้นๆ, 2 = เขียนยาว/จัดโครงสร้าง, 3 = เขียนโค้ด, 4 = โค้ดหน้าเว็บที่สวยและครบ
// gen:* = ต้องมีโมเดลสร้างภาพ/วิดีโอ/เสียงโดยเฉพาะ (ยังไม่มีในโปรแกรม)
const CREATE_CATS = [
  { id: 'write', icon: '📝', items: [
    { id: 'summary', icon: '🧾', need: 1, out: 'A concise summary with headings and bullet points.' },
    { id: 'email', icon: '✉️', need: 1, out: 'A ready-to-send message/email with a subject line, polite tone, and clear request.' },
    { id: 'report', icon: '📄', need: 2, out: 'A well-structured document in Markdown: title, sections with headings, tables where useful, and a short conclusion.' },
  ] },
  { id: 'present', icon: '🎞️', items: [
    { id: 'slides', icon: '🖥️', need: 4, out: 'A slide deck as ONE self-contained HTML file in a single ```html code block: 16:9 slides, arrow-key/click navigation, inline CSS/JS only, no external libraries or CDNs, Thai-friendly system fonts.' },
    { id: 'infographic', icon: '📌', need: 4, out: 'A one-page infographic as ONE self-contained HTML file in a single ```html code block: icons via inline SVG, inline CSS only, no external libraries.' },
  ] },
  { id: 'data', icon: '📊', items: [
    { id: 'table', icon: '🗂️', need: 2, out: 'A comparison table in Markdown, followed by the same data as CSV in a ```csv code block.' },
    { id: 'chart', icon: '📈', need: 4, out: 'A chart as ONE self-contained HTML file in a single ```html code block, drawn with inline SVG (no chart libraries, no CDNs), with title, axis labels and legend.' },
  ] },
  { id: 'code', icon: '💻', items: [
    { id: 'webpage', icon: '🌐', need: 4, out: 'A website page as ONE self-contained HTML file in a single ```html code block: inline CSS/JS, responsive, modern clean design, no external libraries or CDNs.' },
    { id: 'arduino', icon: '🔌', need: 3, out: 'Complete Arduino/ESP32 code in a ```cpp code block with pin definitions at the top, comments, and a short wiring list and required libraries.' },
    { id: 'python', icon: '🐍', need: 3, out: 'A complete runnable Python script in a ```python code block, with comments and how to run it.' },
  ] },
  { id: 'visual', icon: '🎨', items: [
    { id: 'svg', icon: '✏️', need: 4, out: 'A vector illustration as a single ```svg code block (valid standalone SVG with viewBox, no external references).' },
    { id: 'diagram', icon: '🧭', need: 4, out: 'A diagram (flowchart/architecture/wiring) as a single ```svg code block: clear boxes, arrows, readable labels, valid standalone SVG with viewBox.' },
    { id: 'image', icon: '🖼️', need: 'gen:image' },
    { id: 'video', icon: '🎬', need: 'gen:video' },
    { id: 'music', icon: '🎵', need: 'gen:music' },
  ] },
  { id: 'big', icon: '🚀', items: [
    { id: 'task', icon: '✨', need: 0, action: 'assistant' },
  ] },
];

// ประเมินระดับของโมเดลที่เลือกอยู่ในช่องแชท
function modelLevel(value) {
  const [conn, ...rest] = String(value || '').split(':');
  const id = rest.join(':').toLowerCase();
  if (conn !== 'ollama') return { level: 4, small: false };
  const b = parseFloat((id.match(/(\d+(?:\.\d+)?)b\b/) || [])[1] || '0');
  const coder = /coder|code/.test(id);
  let level = b >= 14 ? 4 : b >= 7 ? 3 : b >= 2.5 ? 2 : 1;
  if (coder && b >= 1.5) level = Math.max(level, 3);
  return { level, small: true, b };
}

function canCreate(item, value = S.model) {
  if (item.need === 0) return { ok: true };
  if (String(item.need).startsWith('gen:')) return { ok: false, why: t('cr.noGen') };
  const m = modelLevel(value);
  return m.level >= item.need ? { ok: true } : { ok: false, why: t('cr.tooSmall') };
}

function createMenuHtml() {
  const all = CREATE_CATS.flatMap(c => c.items);
  const okN = all.filter(i => canCreate(i).ok).length;
  return `<div class="cr-head">${t('cr.title')} <span class="muted small-text">${t('cr.model', { model: esc(labelOfModel(S.model)), n: okN, total: all.length })}</span></div>
    ${CREATE_CATS.map(c => `<div class="cr-cat"><div class="cr-cat-t">${c.icon} ${t('cr.cat.' + c.id)}</div><div class="cr-items">${c.items.map(i => {
      const r = canCreate(i);
      return `<button class="cr-item ${r.ok ? '' : 'off'}" data-cr="${i.id}" ${r.ok ? '' : 'aria-disabled="true"'} title="${esc(r.ok ? t('cr.hint.' + i.id) : r.why)}">
        <span class="cr-ic">${i.icon}</span><span><b>${t('cr.it.' + i.id)}</b><small>${esc(r.ok ? t('cr.hint.' + i.id) : r.why)}</small></span></button>`;
    }).join('')}</div></div>`).join('')}`;
}

function toggleCreateMenu(force) {
  let menu = $('#createMenu');
  const open = force ?? !menu;
  if (!open) { menu?.remove(); return; }
  if (!menu) {
    menu = document.createElement('div');
    menu.id = 'createMenu';
    menu.className = 'cr-menu';
    $('.composer-box').appendChild(menu);
  }
  menu.innerHTML = createMenuHtml();
  menu.onclick = e => {
    const b = e.target.closest('[data-cr]');
    if (!b) return;
    const item = CREATE_CATS.flatMap(c => c.items).find(i => i.id === b.dataset.cr);
    const r = canCreate(item);
    if (!r.ok) { toast(r.why, true); return; }
    toggleCreateMenu(false);
    if (item.action === 'assistant') return sendToAssistant();
    CREATE.sel = item;
    renderCreateChip();
    $('#input').focus();
  };
}

function renderCreateChip() {
  let chip = $('#createChip');
  if (!CREATE.sel) { chip?.remove(); $('#input').placeholder = t('inputPh'); return; }
  if (!chip) {
    chip = document.createElement('div');
    chip.id = 'createChip';
    chip.className = 'cr-chip';
    $('.composer-box').insertBefore(chip, $('#input'));
  }
  const r = canCreate(CREATE.sel);
  chip.classList.toggle('bad', !r.ok);
  chip.innerHTML = `${CREATE.sel.icon} ${t('cr.it.' + CREATE.sel.id)}${r.ok ? '' : ` — <small>${esc(r.why)}</small>`} <button class="cr-x" title="${esc(t('cr.cancel'))}">✕</button>`;
  chip.querySelector('.cr-x').onclick = () => { CREATE.sel = null; renderCreateChip(); };
  $('#input').placeholder = t('cr.ph.' + CREATE.sel.id);
}

// ก่อนส่ง: เติมคำสั่งรูปแบบผลลัพธ์ของสิ่งที่เลือกสร้าง (ผู้ใช้เห็นข้อความเต็มในแชท ไม่มีคำสั่งซ่อน)
function applyCreate(e) {
  if (!CREATE.sel || S.busy) return;
  const input = $('#input');
  const text = input.value.trim();
  const r = canCreate(CREATE.sel);
  if (!r.ok) { e.preventDefault(); e.stopImmediatePropagation(); toast(r.why, true); return; }
  if (!text) { e.preventDefault(); e.stopImmediatePropagation(); toast(t('cr.needText'), true); input.focus(); return; }
  input.value = `${CREATE.sel.icon} ${t('cr.it.' + CREATE.sel.id)}: ${text}\n\n(${t('cr.format')}: ${CREATE.sel.out})`;
  CREATE.sel = null;
  renderCreateChip();
}

function sendToAssistant() {
  const text = $('#input').value.trim();
  showView('assistant');
  renderAssistant();
  setTimeout(() => {
    const g = $('#goalInput');
    if (g) { g.value = text; g.focus(); }
    if (text) $('#input').value = '';
    toast(t('cr.toAssistant'));
  }, 50);
}

// ---------- ปุ่มพรีวิวบนกล่องโค้ด HTML / SVG ----------
function previewable(c) {
  if (!c) return null;
  const lang = String(c.lang || '').toLowerCase();
  const code = String(c.code || '').trim();
  if (lang === 'svg' || (lang === 'xml' && /^<svg[\s>]/i.test(code)) || /^<svg[\s>]/i.test(code)) return 'svg';
  if (lang === 'html' || /^<!doctype html|^<html[\s>]/i.test(code)) return 'html';
  return null;
}

function addPreviewButtons(root = document) {
  root.querySelectorAll?.('.codeblock .bar [data-copy]').forEach(b => {
    const bar = b.parentElement;
    if (bar.querySelector('[data-pv]')) return;
    const kind = previewable(S.codes.get(+b.dataset.copy));
    if (!kind) return;
    const pv = document.createElement('button');
    pv.dataset.pv = b.dataset.copy;
    pv.textContent = t('cr.preview');
    bar.insertBefore(pv, b);
  });
}

function openCodePreview(id) {
  const c = S.codes.get(+id);
  const kind = previewable(c);
  if (!kind) return;
  const doc = kind === 'svg'
    ? `<!doctype html><meta charset="utf-8"><body style="margin:0;display:grid;place-items:center;min-height:100vh;background:#fff">${c.code}</body>`
    : c.code;
  const wrap = document.createElement('div');
  wrap.className = 'cr-pv';
  wrap.innerHTML = `<div class="cr-pv-box"><div class="cr-pv-bar"><b>${esc(c.fname || t('cr.preview'))}</b><span class="spacer"></span>
      <button data-a="dl">${t("download")}</button><button data-a="close">✕</button></div>
    <iframe sandbox="allow-scripts" referrerpolicy="no-referrer"></iframe></div>`;
  wrap.querySelector('iframe').srcdoc = doc;
  const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = e => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  wrap.onclick = e => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (e.target === wrap || a === 'close') return close();
    if (a === 'dl') {
      const url = URL.createObjectURL(new Blob([kind === 'svg' ? c.code : doc], { type: kind === 'svg' ? 'image/svg+xml' : 'text/html;charset=utf-8' }));
      const l = document.createElement('a');
      l.href = url; l.download = c.fname || (kind === 'svg' ? 'velo-image.svg' : 'velo-page.html'); l.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    }
  };
  document.body.appendChild(wrap);
}

// ---------- ผูกกับช่องแชท ----------
(function initCreate() {
  const row = $('.composer-row');
  if (!row) return;
  const btn = document.createElement('button');
  btn.id = 'createBtn';
  btn.type = 'button';
  btn.className = 'ghost cr-btn';
  btn.textContent = t('cr.btn');
  btn.title = t('cr.title');
  row.insertBefore(btn, $('#modelSelect'));
  btn.onclick = e => { e.stopPropagation(); toggleCreateMenu(); };
  document.addEventListener('click', e => { if (!e.target.closest('#createMenu, #createBtn')) toggleCreateMenu(false); });
  // ดักก่อนตัวส่งเดิม (capture) เพื่อเติมคำสั่งรูปแบบผลลัพธ์
  $('#sendBtn').addEventListener('click', applyCreate, true);
  $('#input').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) applyCreate(e); }, true);
  // เปลี่ยนโมเดล → อัปเดตเมนู/ป้ายว่ายังสร้างได้ไหม
  $('#modelSelect').addEventListener('change', () => { renderCreateChip(); if ($('#createMenu')) toggleCreateMenu(true); });
  // ปุ่มพรีวิว: ใส่ให้กล่องโค้ดที่มีอยู่และที่เพิ่มเข้ามาใหม่
  const box = $('#messages');
  new MutationObserver(() => addPreviewButtons(box)).observe(box, { childList: true, subtree: true });
  box.addEventListener('click', e => { const p = e.target.closest('[data-pv]'); if (p) openCodePreview(p.dataset.pv); });
  addPreviewButtons(box);
})();
