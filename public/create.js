// VeloAgent — เมนู "✨ สร้าง" ในช่องแชท: 3 โหมด (โค้ด / เอกสาร / รูปภาพ) ระบบอ่าน prompt เองว่าต้องการผลลัพธ์แบบไหน
// และบอกขีดจำกัดของโมเดลที่เลือก (ทำได้ดี / ทำได้แบบจำกัด / ทำไม่ได้)
// + ปุ่ม "👁 พรีวิว" บนกล่องโค้ด HTML/SVG ในแชท (เปิดในกรอบแยกที่รันสคริปต์ได้แต่แตะข้อมูลโปรแกรมไม่ได้)
// ไฟล์นี้แยกจาก app.js โดยตั้งใจ: ผูกกับปุ่ม/ช่องพิมพ์เดิมจากภายนอก ไม่แก้โค้ดส่งข้อความเดิม
const CREATE = { mode: null };

// ---------- 3 โหมดหลัก: ผู้ใช้เลือกแค่โหมด ระบบอ่าน prompt เองว่าต้องการผลลัพธ์แบบไหน ----------
// แต่ละโหมดมี "ชนิดย่อย" ที่ตรวจจากคำใน prompt (ตัวแรกที่ตรง) + ตัวสุดท้ายเป็นค่าเริ่มต้น
// out = รูปแบบผลลัพธ์เต็ม, outLite = รูปแบบที่ลดลงเมื่อโมเดลทำได้แบบจำกัด
const NO_IP = 'If the request names a copyrighted or trademarked character, brand mascot or logo, do NOT reproduce it — draw an original character/design that fits the general idea instead, and say so in one short sentence.';
const CREATE_MODES = [
  { id: 'code', icon: '💻', subs: [
    { id: 'web', re: /เว็บ|หน้าเว็บ|เว็บไซต์|landing|website|web ?page|html|css|หน้า ?ui|แดชบอร์ด|dashboard|เกม|game/i,
      out: 'ONE self-contained HTML file in a single ```html code block: inline CSS/JS, responsive, modern clean design, no external libraries or CDNs.',
      outLite: 'ONE short self-contained HTML file in a single ```html code block with simple inline CSS, no external libraries.' },
    { id: 'arduino', re: /arduino|esp32|esp8266|เซนเซอร์|sensor|dht|gpio|ไมโครคอนโทรล|บอร์ด|firmware|เฟิร์มแวร์|\.ino/i,
      out: 'Complete Arduino/ESP32 code in a ```cpp code block: pin definitions at the top, comments, then a short wiring list and the required libraries.',
      outLite: 'Short, simple Arduino/ESP32 code in a ```cpp code block with pin definitions and comments.' },
    { id: 'python', re: /python|ไพทอน|\.py\b|pandas|สคริปต์/i,
      out: 'A complete runnable Python script in a ```python code block, with comments and how to run it.',
      outLite: 'A short runnable Python script in a ```python code block with comments.' },
    { id: 'general', re: /./,
      out: 'Complete working code in fenced code blocks with the correct language tag, a one-line explanation per file, and how to run it.',
      outLite: 'Short working code in a fenced code block with the correct language tag and comments.' },
  ] },
  { id: 'doc', icon: '📄', subs: [
    { id: 'slides', re: /สไลด์|นำเสนอ|พรีเซนต์|presentation|slides?|deck/i,
      out: 'A slide deck as ONE self-contained HTML file in a single ```html code block: 16:9 slides, arrow-key/click navigation, inline CSS/JS only, no external libraries, Thai-friendly system fonts.',
      outLite: 'A slide outline in Markdown: one "## Slide N: title" heading per slide with 3–5 bullets each.' },
    { id: 'chart', re: /กราฟ|แผนภูมิ|chart|graph|plot/i,
      out: 'A chart as ONE self-contained HTML file in a single ```html code block drawn with inline SVG (no chart libraries), with title, axis labels and legend.',
      outLite: 'The data as a Markdown table plus a short description of the trend (no chart code).' },
    { id: 'table', re: /ตาราง|เปรียบเทียบ|compare|comparison|table|csv|excel/i,
      out: 'A comparison table in Markdown, followed by the same data as CSV in a ```csv code block.',
      outLite: 'A simple Markdown table.' },
    { id: 'email', re: /อีเมล|email|e-mail|จดหมาย|ข้อความถึง|ขออนุญาต|letter/i,
      out: 'A ready-to-send email/letter with a subject line, polite tone and a clear request.',
      outLite: 'A short, polite email with a subject line.' },
    { id: 'summary', re: /สรุป|ย่อ|summar|tl;?dr/i,
      out: 'A concise summary with headings and bullet points.',
      outLite: 'A short bullet-point summary.' },
    { id: 'report', re: /./,
      out: 'A well-structured document in Markdown: title, sections with headings, tables where useful, and a short conclusion.',
      outLite: 'A short document in Markdown with a title, a few headings and bullet points.' },
  ] },
  { id: 'image', icon: '🖼️', subs: [
    { id: 'diagram', re: /ผัง|แผนภาพ|ไดอะแกรม|diagram|flow ?chart|วงจร|การต่อสาย|wiring|สถาปัตยกรรม|architecture/i,
      out: 'A clear diagram as a single ```svg code block: boxes, arrows and readable labels, valid standalone SVG with viewBox.',
      outLite: 'A very simple diagram as a single ```svg code block: a few labelled boxes and arrows, valid standalone SVG with viewBox.' },
    { id: 'icon', re: /ไอคอน|icon|โลโก้|logo|สติกเกอร์|sticker/i,
      out: 'A clean flat icon as a single ```svg code block: few shapes, solid colors, no background rectangle (transparent), viewBox="0 0 512 512", no external references. ' + NO_IP,
      outLite: 'A very simple flat icon (under 8 basic shapes) as a single ```svg code block, transparent background, viewBox="0 0 512 512". ' + NO_IP },
    { id: 'picture', re: /./,
      out: 'An illustration as a single ```svg code block: flat style with moderate detail (about 15–40 shapes), solid colors, one clear subject, NO background rectangle (transparent background), viewBox="0 0 512 512", no text unless asked, no external references. Reply with one short sentence and the code block only. ' + NO_IP,
      outLite: 'A SIMPLE flat illustration as a single ```svg code block: at most about 12 basic shapes, solid colors, no gradients/shadows, no background rectangle, viewBox="0 0 512 512". Reply with one short sentence and the code block only. ' + NO_IP },
  ] },
];

// ไอคอนเส้นแบบทันสมัย (วาดเอง ไม่ใช้ไลบรารี) — ใช้ currentColor บนพื้นไล่สีของแต่ละโหมด
const MD_SVG = {
  code: '<path d="M8.5 7 4 12l4.5 5"/><path d="M15.5 7 20 12l-4.5 5"/><path d="m13.5 4.5-3 15"/>',
  doc: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9 13h6"/><path d="M9 17h4"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="9.5" r="1.8"/><path d="m21 15.5-4.8-4.8L6 20"/>',
  assistant: '<path d="M12 3.5 13.7 9l5.3 1.7-5.3 1.8L12 18l-1.7-5.5L5 10.7 10.3 9z"/><path d="M19 3v3"/><path d="M17.5 4.5h3"/><path d="M5.5 17v3"/><path d="M4 18.5h3"/>',
  bg: '<circle cx="6" cy="6.5" r="2.5"/><circle cx="6" cy="17.5" r="2.5"/><path d="M8.2 7.8 20 18"/><path d="M8.2 16.2 20 6"/>',
};
const mdIcon = (id, size = 20) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${MD_SVG[id]}</svg>`;

// ระดับของโมเดลที่เลือก: 1 = เล็กมาก, 2 = เล็ก, 3 = กลาง/สายโค้ด, 4 = โมเดลคลาวด์ (Claude / Gemini / Antigravity)
function modelLevel(value) {
  const [conn, ...rest] = String(value || '').split(':');
  const id = rest.join(':').toLowerCase();
  if (conn !== 'ollama') return { level: 4, local: false };
  const b = parseFloat((id.match(/(\d+(?:\.\d+)?)b\b/) || [])[1] || '0');
  const coder = /coder|code/.test(id);
  let level = b >= 14 ? 4 : b >= 7 ? 3 : b >= 2.5 ? 2 : 1;
  if (coder && b >= 1.5) level = Math.max(level, 3);
  return { level, local: true, b, coder };
}

// ความเหมาะของโมเดลกับโหมด: ok = ทำได้ดี / lite = ทำได้แบบจำกัด (มีคำเตือน + ลดรูปแบบผลลัพธ์) / no = ทำไม่ได้
function modeFit(modeId, value = S.model) {
  const m = modelLevel(value);
  const L = m.level;
  if (modeId === 'code') return L >= 4 ? { fit: 'ok' } : L >= 2 || m.coder ? { fit: 'lite', why: t('md.lim.code' + (L >= 3 ? '3' : '2')) } : { fit: 'no', why: t('md.no.code') };
  if (modeId === 'doc') return L >= 4 ? { fit: 'ok' } : { fit: 'lite', why: t('md.lim.doc' + (L >= 2 ? '2' : '1')) };
  if (modeId === 'image') return L >= 4 ? { fit: 'ok', note: t('md.note.image') } : L >= 3 ? { fit: 'lite', why: t('md.lim.image') } : { fit: 'no', why: t('md.no.image') };
  return { fit: 'ok' };
}

function detectSub(modeId, text) {
  const mode = CREATE_MODES.find(m => m.id === modeId);
  return mode.subs.find(s => s.re.test(text)) || mode.subs.at(-1);
}

// ---------- เมนูแบบพับ (คล้าย Gemini) ----------
function createMenuHtml() {
  const models = [...$('#modelSelect').options].map(o => `<option value="${esc(o.value)}" ${o.value === S.model ? 'selected' : ''}>${esc(o.textContent)}</option>`).join('');
  const row = (m) => {
    const f = modeFit(m.id);
    const badge = f.fit === 'ok' ? `<span class="md-badge ok">${t('md.fit.ok')}</span>` : f.fit === 'lite' ? `<span class="md-badge lite">${t('md.fit.lite')}</span>` : `<span class="md-badge no">${t('md.fit.no')}</span>`;
    return `<button class="md-row ${f.fit}" data-mode="${m.id}" ${f.fit === 'no' ? 'aria-disabled="true"' : ''}>
      <span class="md-ic md-ic-${m.id}">${mdIcon(m.id)}</span>
      <span class="md-txt"><b>${t('md.' + m.id)}</b><small>${t('md.desc.' + m.id)}</small>
        ${f.why ? `<small class="md-warn">⚠ ${esc(f.why)}</small>` : f.note ? `<small class="muted">ℹ ${esc(f.note)}</small>` : ''}</span>${badge}</button>`;
  };
  return `<div class="md-model"><span class="small-text muted">${t('md.step1')}</span><select id="mdModel">${models}</select></div>
    <div class="small-text muted md-step2">${t('md.step2')}</div>
    ${CREATE_MODES.map(row).join('')}
    <div class="md-sep"></div>
    <button class="md-row tool" data-tool="assistant"><span class="md-ic md-ic-tool">${mdIcon('assistant')}</span><span class="md-txt"><b>${t('md.tool.assistant')}</b><small>${t('md.tool.assistantDesc')}</small></span></button>
    <button class="md-row tool" data-tool="bg"><span class="md-ic md-ic-tool">${mdIcon('bg')}</span><span class="md-txt"><b>${t('md.tool.bg')}</b><small>${t('md.tool.bgDesc')}</small></span></button>`;
}

function toggleCreateMenu(force) {
  let menu = $('#createMenu');
  const open = force ?? !menu;
  if (!open) { menu?.remove(); return; }
  if (!menu) {
    menu = document.createElement('div');
    menu.id = 'createMenu';
    menu.className = 'cr-menu md-menu';
    $('.composer-box').appendChild(menu);
  }
  menu.innerHTML = createMenuHtml();
  // ขั้นที่ 1: เลือกโมเดลในเมนูนี้ได้เลย (ซิงก์กับช่องเลือกโมเดลหลัก)
  menu.querySelector('#mdModel').onchange = e => {
    const sel = $('#modelSelect');
    sel.value = e.target.value;
    sel.dispatchEvent(new Event('change'));
  };
  menu.onclick = e => {
    const tool = e.target.closest('[data-tool]')?.dataset.tool;
    if (tool) { toggleCreateMenu(false); return tool === 'bg' ? pickImageForEditor() : sendToAssistant(); }
    const b = e.target.closest('[data-mode]');
    if (!b) return;
    const f = modeFit(b.dataset.mode);
    if (f.fit === 'no') { toast(f.why, true); return; }
    CREATE.mode = b.dataset.mode;
    toggleCreateMenu(false);
    renderCreateChip();
    $('#input').focus();
  };
}

// ป้ายโหมดเหนือช่องพิมพ์: บอกโหมด + สิ่งที่ตรวจพบจาก prompt + คำเตือนขีดจำกัดของโมเดล
function renderCreateChip() {
  let chip = $('#createChip');
  if (!CREATE.mode) { chip?.remove(); $('#input').placeholder = t('inputPh'); return; }
  if (!chip) {
    chip = document.createElement('div');
    chip.id = 'createChip';
    chip.className = 'cr-chip-wrap';
    $('.composer-box').insertBefore(chip, $('#input'));
  }
  const mode = CREATE_MODES.find(m => m.id === CREATE.mode);
  const f = modeFit(CREATE.mode);
  const text = $('#input').value.trim();
  const sub = text ? detectSub(CREATE.mode, text) : null;
  chip.innerHTML = `<span class="cr-chip ${f.fit === 'no' ? 'bad' : f.fit === 'lite' ? 'lite' : ''}"><span class="chip-ic md-ic-${mode.id}">${mdIcon(mode.id, 13)}</span>${t('md.' + mode.id)}
      ${sub ? `<span class="cr-sub">→ ${t('md.sub.' + sub.id)}</span>` : ''}
      <button class="cr-x" title="${esc(t('cr.cancel'))}">✕</button></span>
    ${f.why ? `<span class="cr-warn">⚠ ${esc(f.why)}</span>` : ''}`;
  chip.querySelector('.cr-x').onclick = () => { CREATE.mode = null; renderCreateChip(); };
  $('#input').placeholder = t('md.ph.' + mode.id);
}

// ก่อนส่ง: เติมรูปแบบผลลัพธ์ตามสิ่งที่ตรวจพบจาก prompt (ผู้ใช้เห็นข้อความเต็มในแชท ไม่มีคำสั่งซ่อน)
function applyCreate(e) {
  if (!CREATE.mode || S.busy) return;
  const input = $('#input');
  const text = input.value.trim();
  const f = modeFit(CREATE.mode);
  const stop = msg => { e.preventDefault(); e.stopImmediatePropagation(); toast(msg, true); };
  if (f.fit === 'no') return stop(f.why);
  if (!text) { input.focus(); return stop(t('cr.needText')); }
  const sub = detectSub(CREATE.mode, text);
  const mode = CREATE_MODES.find(m => m.id === CREATE.mode);
  input.value = `${mode.icon} ${t('md.' + mode.id)} · ${t('md.sub.' + sub.id)}: ${text}\n\n(${t('cr.format')}: ${f.fit === 'lite' ? sub.outLite : sub.out})`;
  CREATE.mode = null;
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
        ${S.st?.storage?.kind === 'drive' ? `<button class="primary" data-a="drive">${t('cr.toDrive')}</button>` : ''}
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
    if (a === 'drive') {
      // เก็บภาพ PNG (พื้นโปร่งใส) ลง Drive โฟลเดอร์ ชิ้นงาน/รูปภาพ — ไม่ลงเครื่อง
      cv.toBlob(async blob => {
        const buf = new Uint8Array(await blob.arrayBuffer());
        let bin = '';
        for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
        const r = await api('/api/works', { method: 'POST', body: { name: `${name}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.png`, dataBase64: btoa(bin) } }).catch(e => ({ ok: false, error: e.message }));
        if (r.ok) toast(t('cr.savedDrive', { cat: r.cat === 'image' ? t('g.cat.image') : r.cat }));
        else toast(t('cr.saveDriveFail') + (r.error ? ` (${r.error})` : ''), true);
      }, 'image/png');
    }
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
  // พิมพ์ prompt → อัปเดตป้ายว่าตรวจพบว่าต้องการอะไร
  $("#input").addEventListener("input", () => { if (CREATE.mode) renderCreateChip(); });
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
