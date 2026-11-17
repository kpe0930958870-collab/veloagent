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
    { id: 'simpleimg', icon: '🖼️', need: 4, out: 'A SIMPLE flat-style illustration as a single ```svg code block: at most about 15 shapes, solid flat colors only (no gradients, filters, shadows or patterns), clean thick outlines, one centered subject, NO background rectangle (transparent background), viewBox="0 0 512 512", no text unless asked, no external references. Reply with one short sentence and the code block only.' },
    { id: 'bgremove', icon: '✂️', need: 0, action: 'bgtool' },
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
    if (item.action === 'bgtool') return pickImageForEditor();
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
    if (kind !== 'svg') return;
    // SVG: แสดงเป็นภาพทันที + พับโค้ดไว้ (แสดงผ่าน <img> จึงไม่มีสคริปต์ทำงาน)
    const block = bar.closest('.codeblock');
    const code = S.codes.get(+b.dataset.copy).code;
    if (!/<\/svg>\s*$/i.test(code.trim())) return; // ยังพิมพ์ไม่จบ (กำลังสตรีม)
    const show = document.createElement('div');
    show.className = 'svg-show';
    show.innerHTML = `<img alt="" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(code)}">`;
    block.insertBefore(show, block.querySelector('pre'));
    block.classList.add('code-folded');
    const edit = document.createElement('button');
    edit.dataset.edit = b.dataset.copy;
    edit.textContent = t('cr.editImg');
    bar.insertBefore(edit, pv);
    const tog = document.createElement('button');
    tog.dataset.fold = '1';
    tog.textContent = t('cr.showCode');
    bar.insertBefore(tog, b);
  });
}

// ---------- ตัวแก้ภาพ: ลบพื้นหลัง (ทำในเครื่องทั้งหมด ไม่ส่งภาพออกไปไหน) ----------
function pickImageForEditor() {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = 'image/*,.svg';
  inp.onchange = () => {
    const f = inp.files?.[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => openImageEditor(r.result, f.name.replace(/\.\w+$/, ''));
    r.readAsDataURL(f);
  };
  inp.click();
}

// ลบพื้นหลังแบบ "เติมสีจากขอบภาพ": หาสีพื้นหลังจากขอบ แล้วลามเข้าไปเฉพาะพิกเซลที่สีใกล้เคียง (เหมาะกับภาพพื้นเรียบ/ภาพกราฟิก)
function removeBackground(img, tol) {
  const { width: w, height: h, data: d } = img;
  const at = (x, y) => (y * w + x) * 4;
  // สีพื้นหลัง = สีที่พบบ่อยที่สุดตามขอบภาพ (ปัดเป็นกลุ่มสี)
  const counts = new Map();
  const edge = [];
  for (let x = 0; x < w; x++) edge.push([x, 0], [x, h - 1]);
  for (let y = 1; y < h - 1; y++) edge.push([0, y], [w - 1, y]);
  let clear = 0;
  for (const [x, y] of edge) {
    const i = at(x, y);
    if (d[i + 3] < 16) { clear++; continue; }
    const k = (d[i] >> 4) + ',' + (d[i + 1] >> 4) + ',' + (d[i + 2] >> 4);
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  if (clear > edge.length * 0.6) return { done: 0, already: true };
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  if (!top) return { done: 0 };
  // ค่าเฉลี่ยสีจริงของกลุ่มที่พบบ่อยสุด
  let r = 0, g = 0, b = 0, n = 0;
  for (const [x, y] of edge) {
    const i = at(x, y);
    if (d[i + 3] >= 16 && (d[i] >> 4) + ',' + (d[i + 1] >> 4) + ',' + (d[i + 2] >> 4) === top[0]) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
  }
  r /= n; g /= n; b /= n;
  const dist = i => Math.sqrt((d[i] - r) ** 2 + (d[i + 1] - g) ** 2 + (d[i + 2] - b) ** 2);
  const lim = tol * 4.4; // 0–100 → ระยะสี 0–440
  const seen = new Uint8Array(w * h);
  const stack = [];
  for (const [x, y] of edge) { const p = y * w + x; if (d[p * 4 + 3] < 16 || dist(p * 4) <= lim) { stack.push(p); seen[p] = 1; } }
  let done = 0;
  while (stack.length) {
    const p = stack.pop();
    const i = p * 4;
    const dd = dist(i);
    // ขอบนุ่ม: ใกล้เกณฑ์ให้โปร่งแสงบางส่วน ลดขอบหยัก
    d[i + 3] = dd > lim * 0.7 ? Math.min(d[i + 3], Math.round(255 * (dd - lim * 0.7) / (lim * 0.3))) : 0;
    done++;
    const x = p % w, y = (p / w) | 0;
    for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) {
      if (q < 0 || seen[q]) continue;
      seen[q] = 1;
      if (d[q * 4 + 3] < 16 || dist(q * 4) <= lim) stack.push(q);
    }
  }
  return { done };
}

// SVG ที่ตั้ง width="100%" ไม่มีขนาดพิกเซลจริง → อ่านขนาดจาก viewBox แล้วกำหนดเป็นตัวเลข
function svgSized(src) {
  const m = /^data:image\/svg\+xml[^,]*,(.*)$/s.exec(src);
  if (!m) return src;
  let code = decodeURIComponent(m[1]);
  const vb = /viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(code);
  const w = vb ? +vb[1] : 512, h = vb ? +vb[2] : 512;
  code = code.replace(/<svg\b([^>]*)>/i, (all, attrs) => `<svg${attrs.replace(/\s(width|height)\s*=\s*["'][^"']*["']/gi, '')} width="${w}" height="${h}">`);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(code)}`;
}

function openImageEditor(src, name = 'velo-image') {
  src = svgSized(src);
  const wrap = document.createElement('div');
  wrap.className = 'cr-pv';
  wrap.innerHTML = `<div class="cr-pv-box img-ed"><div class="cr-pv-bar"><b>${t('cr.editTitle')}</b><span class="spacer"></span><button data-a="close">✕</button></div>
    <div class="ie-body"><div class="ie-stage"><canvas></canvas></div>
      <div class="ie-side">
        <button class="primary" data-a="bg">${t('cr.bgRemove')}</button>
        <label class="small-text">${t('cr.bgTol')} <b class="ie-tolv">30</b><input type="range" min="2" max="80" value="30" class="ie-tol"></label>
        <button data-a="undo">${t('cr.undo')}</button>
        <div class="ie-view"><span class="small-text muted">${t('cr.viewBg')}</span>
          <button data-bgv="check" class="small-btn">▦</button><button data-bgv="#ffffff" class="small-btn">⬜</button><button data-bgv="#111111" class="small-btn">⬛</button></div>
        <button data-a="png">${t('cr.dlPng')}</button>
        <small class="muted">${t('cr.bgNote')}</small>
      </div></div></div>`;
  const cv = wrap.querySelector('canvas');
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  const hist = [];
  const img = new Image();
  img.onload = () => {
    // SVG ไม่มีขนาดพิกเซลจริง → วาดที่ 1024px; ภาพทั่วไปจำกัดด้านยาวสุด 2048px
    const isSvg = /^data:image\/svg/.test(src);
    const base = Math.max(img.naturalWidth || 512, img.naturalHeight || 512);
    const scale = isSvg ? 1024 / base : Math.min(1, 2048 / base);
    cv.width = Math.round((img.naturalWidth || 512) * scale);
    cv.height = Math.round((img.naturalHeight || 512) * scale);
    ctx.drawImage(img, 0, 0, cv.width, cv.height);
  };
  img.onerror = () => toast(t('cr.imgFail'), true);
  img.src = src;
  const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = e => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  const tol = wrap.querySelector('.ie-tol');
  tol.oninput = () => { wrap.querySelector('.ie-tolv').textContent = tol.value; };
  wrap.onclick = e => {
    const v = e.target.closest('[data-bgv]')?.dataset.bgv;
    if (v) { wrap.querySelector('.ie-stage').style.background = v === 'check' ? '' : v; return; }
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (e.target === wrap || a === 'close') return close();
    if (a === 'bg') {
      const data = ctx.getImageData(0, 0, cv.width, cv.height);
      hist.push(ctx.getImageData(0, 0, cv.width, cv.height));
      if (hist.length > 10) hist.shift();
      const r = removeBackground(data, +tol.value);
      if (r.already) { hist.pop(); return toast(t('cr.bgAlready')); }
      if (!r.done) { hist.pop(); return toast(t('cr.bgNone'), true); }
      ctx.putImageData(data, 0, 0);
      toast(t('cr.bgDone'));
    }
    if (a === 'undo') { const h = hist.pop(); if (h) ctx.putImageData(h, 0, 0); }
    if (a === 'png') {
      cv.toBlob(b => {
        const url = URL.createObjectURL(b);
        const l = document.createElement('a');
        l.href = url; l.download = `${name}.png`; l.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
      }, 'image/png');
    }
  };
  document.body.appendChild(wrap);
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
  box.addEventListener('click', e => {
    const p = e.target.closest('[data-pv]');
    if (p) return openCodePreview(p.dataset.pv);
    const ed = e.target.closest('[data-edit]');
    if (ed) {
      const code = S.codes.get(+ed.dataset.edit)?.code || '';
      return openImageEditor(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(code)}`);
    }
    const f = e.target.closest('[data-fold]');
    if (f) {
      const blk = f.closest('.codeblock');
      blk.classList.toggle('code-folded');
      f.textContent = t(blk.classList.contains('code-folded') ? 'cr.showCode' : 'cr.hideCode');
      return;
    }
    // คลิกภาพ SVG ในแชท → เปิดตัวแก้ภาพ
    const im = e.target.closest('.svg-show img');
    if (im) openImageEditor(im.src);
  });
  addPreviewButtons(box);
})();
