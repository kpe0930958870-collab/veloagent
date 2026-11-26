// VeloAgent — หน้าจอ (Vanilla JS)
const $ = s => document.querySelector(s);
const S = {
  st: null,                 // state จากเซิร์ฟเวอร์
  project: 'general',
  chat: null,
  view: 'chat',
  busy: false,
  model: localStorage.getItem('velo.model') || '',
  expanded: new Set(JSON.parse(localStorage.getItem('velo.expanded') || '["general"]')),
  codes: new Map(),
  codeSeq: 0,
  artifact: null,
  lang: 'th',
  attachments: [],
};

// ---------------- i18n ----------------
// ข้อความหน้าจอไม่มีอีโมจิ (ตาม design system): อีโมจิสถานะ → เครื่องหมายตัวอักษร, อีโมจิประดับ → ลบทิ้ง (ทั้งต้น กลาง ท้ายข้อความ)
// ใช้กับข้อความ UI (t) และชื่อแชทเก่า — ไม่ใช้กับเนื้อหาที่ผู้ใช้/AI พิมพ์ในแชท
const EMOJI_MARK = [[/✅|✔️?|☑️?/gu, '✓'], [/❌|✖️?/gu, '✗'], [/⏳|⌛/gu, '…'], [/🔄|🔁/gu, '↻'], [/⬇️?/gu, '↓'], [/↩️?/gu, '←'], [/▶️?/gu, '›'], [/⚠️?/gu, '!'], [/🟠|🔵|🔷|🟢|🔴/gu, '•']];
const EMOJI_ANY = /\p{Extended_Pictographic}[️‍⃣]*\s?/gu;
function deEmoji(s) {
  if (typeof s !== 'string' || !/\p{Extended_Pictographic}/u.test(s)) return s;
  let out = s.replace(/^(?:\p{Extended_Pictographic}[️‍⃣]*\s*)+/u, ''); // อีโมจินำหน้าป้าย = ประดับ → ลบ
  for (const [re, to] of EMOJI_MARK) out = out.replace(re, to);                     // กลางประโยค = สถานะ → เครื่องหมาย
  out = out.replace(EMOJI_ANY, '').replace(/ {2,}/g, ' ').replace(/^\s+/, '');
  return out.trim() ? out : s; // ข้อความที่มีแต่อีโมจิ (ปุ่มไอคอนเดี่ยว) คงไว้
}
function t(key, vars = {}) {
  let s = (I18N[S.lang] || I18N.th)[key] ?? I18N.th[key] ?? key;
  s = deEmoji(s);
  for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}
function applyI18n() {
  document.documentElement.lang = S.lang;
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of document.querySelectorAll('[data-i18n-html]')) el.innerHTML = t(el.dataset.i18nHtml);
  for (const el of document.querySelectorAll('[data-i18n-title]')) el.title = t(el.dataset.i18nTitle);
  for (const el of document.querySelectorAll('[data-i18n-ph]')) el.placeholder = t(el.dataset.i18nPh);
}

// ---------------- utils ----------------
async function api(path, opts = {}) {
  const r = await fetch(path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    body: opts.body && typeof opts.body !== 'string' ? JSON.stringify(opts.body) : opts.body,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
}
// กล่องถามข้อความของโปรแกรมเอง (Electron ไม่รองรับ window.prompt) — ระหว่างเปิด ช่องเว็บจะถูกซ่อนชั่วคราว
function ask(message, value = '') {
  return new Promise(resolve => {
    const wrap = document.createElement('div');
    wrap.className = 'modal-wrap';
    wrap.innerHTML = `<div class="modal"><div class="modal-msg"></div><input class="modal-input"><div class="modal-acts"><button class="ghost m-cancel"></button><button class="primary m-ok">OK</button></div></div>`;
    wrap.querySelector('.modal-msg').textContent = message;
    wrap.querySelector('.m-cancel').textContent = S.lang === 'en' ? 'Cancel' : 'ยกเลิก';
    const input = wrap.querySelector('.modal-input');
    input.value = value ?? '';
    document.body.appendChild(wrap);
    document.body.classList.add('modal-open');
    if (typeof wsLayout === 'function') wsLayout();
    const done = v => {
      wrap.remove();
      document.body.classList.remove('modal-open');
      if (typeof wsLayout === 'function') wsLayout();
      resolve(v);
    };
    wrap.querySelector('.m-ok').onclick = () => done(input.value);
    wrap.querySelector('.m-cancel').onclick = () => done(null);
    input.onkeydown = e => { if (e.key === 'Enter') done(input.value); if (e.key === 'Escape') done(null); };
    setTimeout(() => { input.focus(); input.select(); }, 0);
  });
}

// กล่องสั่งงาน/สั่งแก้งานแบบพิมพ์ยาว + แนบไฟล์ (รูปภาพ, PDF, Word, Excel, โค้ด) + ถ่ายภาพหน้าจอ
function askWithFiles(message, value = '') {
  return new Promise(resolve => {
    const atts = [];
    const wrap = document.createElement('div');
    wrap.className = 'modal-wrap';
    wrap.innerHTML = `<div class="modal modal-wide">
      <div class="modal-msg"></div>
      <div class="composer-box ask-box">
        <div class="attach-list hidden"></div>
        <textarea class="ask-textarea" rows="6"></textarea>
        <div class="composer-row ask-tools">
          <button type="button" class="icon-btn attach-btn m-attach" title="${esc(t('attachHint'))}">${svgIcon('paperclip')}</button>
          <button type="button" class="icon-btn attach-btn m-cap" title="${esc(t('capHint'))}">${svgIcon('capture')}</button>
          <input type="file" multiple class="hidden m-file" accept="image/*,.txt,.md,.json,.csv,.js,.py,.cpp,.h,.c,.ino,.html,.css,.ts,.tsx,.jsx,.sql,.log,.ini,.toml,.xml,.yaml,.yml,.pdf,.docx,.doc,.xlsx,.xls,.xlsm,.ods">
          <span class="hint">Ctrl+Enter ส่ง · Shift+Enter ขึ้นบรรทัดใหม่ · ลากวางหรือ Ctrl+V แนบไฟล์ได้</span>
        </div>
      </div>
      <div class="modal-acts"><button class="ghost m-cancel"></button><button class="primary m-ok"></button></div>
    </div>`;
    wrap.querySelector('.modal-msg').textContent = message;
    wrap.querySelector('.m-cancel').textContent = S.lang === 'en' ? 'Cancel' : 'ยกเลิก';
    wrap.querySelector('.m-ok').textContent = S.lang === 'en' ? 'Send' : 'ส่งคำสั่ง';

    const box = wrap.querySelector('.ask-box');
    const listEl = wrap.querySelector('.attach-list');
    const ta = wrap.querySelector('.ask-textarea');
    const fileIn = wrap.querySelector('.m-file');
    ta.value = value ?? '';
    ta.placeholder = S.lang === 'en' ? 'Describe changes in detail...' : 'พิมพ์รายละเอียดที่ต้องการให้แก้ไขหรือทำต่อ (พิมพ์ยาวๆ ได้เลย)...';

    const renderList = () => {
      if (!atts.length) { listEl.innerHTML = ''; listEl.classList.add('hidden'); return; }
      listEl.classList.remove('hidden');
      listEl.innerHTML = renderAttachItems(atts);
    };
    const addFiles = async files => {
      for (const f of files) {
        const item = await parseFileAttachment(f);
        if (item) atts.push(item);
      }
      renderList();
    };

    document.body.appendChild(wrap);
    document.body.classList.add('modal-open');
    if (typeof wsLayout === 'function') wsLayout();

    const done = res => {
      wrap.remove();
      document.body.classList.remove('modal-open');
      if (typeof wsLayout === 'function') wsLayout();
      resolve(res);
    };
    const submit = () => {
      const text = ta.value.trim();
      if (!text && !atts.length) { ta.focus(); return; }
      done({ text, attachments: [...atts] });
    };

    wrap.querySelector('.m-attach').onclick = () => fileIn.click();
    wrap.querySelector('.m-cap').onclick = () => captureScreenTo(atts, renderList);
    fileIn.onchange = e => { if (e.target.files?.length) addFiles(e.target.files); e.target.value = ''; };
    listEl.onclick = e => {
      const btn = e.target.closest('[data-att-del]');
      if (btn) { atts.splice(+btn.dataset.attDel, 1); renderList(); }
    };
    box.addEventListener('dragover', e => { e.preventDefault(); box.classList.add('drag-over'); });
    box.addEventListener('dragleave', e => { e.preventDefault(); box.classList.remove('drag-over'); });
    box.addEventListener('drop', e => {
      e.preventDefault(); box.classList.remove('drag-over');
      if (e.dataTransfer.files?.length) addFiles(e.dataTransfer.files);
    });
    ta.addEventListener('paste', e => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const files = [];
      for (const it of items) { if (it.kind === 'file') { const f = it.getAsFile(); if (f) files.push(f); } }
      if (files.length) { e.preventDefault(); addFiles(files); }
    });
    ta.addEventListener('keydown', e => {
      if (e.key === 'Enter' && e.ctrlKey && !e.isComposing) { e.preventDefault(); submit(); }
      if (e.key === 'Escape') done(null);
    });
    wrap.querySelector('.m-ok').onclick = submit;
    wrap.querySelector('.m-cancel').onclick = () => done(null);
    setTimeout(() => ta.focus(), 0);
  });
}

function toast(msg, err = false) {
  const el = $('#toast');
  el.textContent = msg;
  el.className = 'toast' + (err ? ' err' : '');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.add('hidden'), err ? 6000 : 2800);
}
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtN = n => (n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + 'k' : String(n || 0));
const locale = () => (S.lang === 'en' ? 'en-GB' : 'th-TH');
const fmtTime = ts => new Date(ts).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' });
const connOf = v => String(v || '').split(':')[0];
const projName = id => (id === 'general' ? t('general') : S.st?.projects.find(p => p.id === id)?.name || t('general'));
const chatTitle = title => (!title || title === 'แชทใหม่' || title === 'New chat' ? t('newChatTitle') : deEmoji(title));
function modelInfo(value) {
  for (const g of S.st?.catalog || []) for (const m of g.models) if (m.value === value) return m;
  return null;
}
const labelOfModel = value => modelInfo(value)?.label || value;
const versionOf = m => m.resolved || (/^(sonnet|opus|haiku)$/.test(m.id) ? t('latest') : m.id);

// ---------------- markdown (ขนาดเล็ก ปลอดภัย: escape ก่อนเสมอ) ----------------
function inline(s) {
  return s.split(/(`[^`\n]+`)/g).map(part => {
    if (/^`[^`]+`$/.test(part)) return `<code>${esc(part.slice(1, -1))}</code>`;
    return esc(part)
      .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
      .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<i>$2</i>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  }).join('');
}
function registerCode(code, lang, fname) {
  const id = ++S.codeSeq;
  S.codes.set(id, { code, lang, fname });
  return id;
}
// ---------------- สูตรคณิตศาสตร์ (KaTeX แบบออฟไลน์) ----------------
// ดึงสูตรออกก่อน (ยกเว้นในกล่องโค้ด) แทนด้วยตัวยึดตำแหน่ง แล้วค่อยใส่สูตรที่แสดงผลแล้วกลับเข้าไปหลังแปลง markdown
function extractMath(src) {
  const maths = [];
  if (typeof katex === 'undefined') return { text: src, maths };
  const put = (tex, display) => {
    let out;
    try { out = katex.renderToString(tex.trim(), { displayMode: display, throwOnError: false, strict: 'ignore' }); } catch { return null; }
    maths.push(display ? `<div class="math-block">${out}</div>` : out);
    return `@@MATH${maths.length - 1}@@`;
  };
  const parts = src.split(/(```[\s\S]*?(?:```|$))/); // ส่วนคี่ = กล่องโค้ด (ไม่แตะ)
  for (let i = 0; i < parts.length; i += 2) {
    parts[i] = parts[i]
      .replace(/\$\$([\s\S]+?)\$\$/g, (m, tex) => { const p = put(tex, true); return p ? `\n\n${p}\n\n` : m; })
      .replace(/\\\[([\s\S]+?)\\\]/g, (m, tex) => { const p = put(tex, true); return p ? `\n\n${p}\n\n` : m; })
      .replace(/\\\((.+?)\\\)/g, (m, tex) => put(tex, false) || m)
      .replace(/(^|[^\\$\w])\$(?!\s)([^$\n]+?)(?<!\s)\$(?![\d$])/g, (m, pre, tex) => { const p = put(tex, false); return p ? pre + p : m; });
  }
  return { text: parts.join(''), maths };
}

function md(src) {
  const { text: mathText, maths } = extractMath(String(src || ''));
  const out = mdCore(mathText);
  return maths.length ? out.replace(/@@MATH(\d+)@@/g, (m, n) => maths[+n] ?? m) : out;
}

function mdCore(src) {
  const lines = String(src || '').replace(/\r/g, '').split('\n');
  let html = '', para = [], i = 0, lastText = '';
  const flush = () => { if (para.length) { html += `<p>${para.map(inline).join('<br>')}</p>`; para = []; } };
  while (i < lines.length) {
    const l = lines[i];
    const fence = l.match(/^\s*```\s*([\w+#.-]*)\s*$/);
    if (fence) {
      flush();
      const lang = fence[1];
      const code = [];
      i++;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) code.push(lines[i++]);
      i++;
      const fname = (lastText.match(/([\w-]+(?:\/[\w-]+)*\.[a-z0-9]{1,6})\b/i) || [])[1] || '';
      const id = registerCode(code.join('\n'), lang, fname);
      html += `<div class="codeblock"><div class="bar"><span>${esc(fname || lang || 'code')}</span><button data-copy="${id}">${t('copy')}</button><button data-dl-code="${id}">ดาวน์โหลด</button><button data-save="${id}">Artifact</button></div><pre><code>${esc(code.join('\n'))}</code></pre></div>`;
      continue;
    }
    if (!l.trim()) { flush(); i++; continue; }
    if (/^\s*@@MATH\d+@@\s*$/.test(l)) {
      flush();
      html += l.trim();
      i++;
      continue;
    }
    lastText = l;
    let m;
    if ((m = l.match(/^(#{1,4})\s+(.*)$/))) { flush(); html += `<h${m[1].length + 1}>${inline(m[2])}</h${m[1].length + 1}>`; i++; continue; }
    if (/^\s*(---|\*\*\*)\s*$/.test(l)) { flush(); html += '<hr>'; i++; continue; }
    if (/^\s*\|.*\|\s*$/.test(l) && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1] || '')) {
      flush();
      const row = r => r.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
      html += '<table><tr>' + row(l).map(c => `<th>${inline(c)}</th>`).join('') + '</tr>';
      i += 2;
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) { html += '<tr>' + row(lines[i]).map(c => `<td>${inline(c)}</td>`).join('') + '</tr>'; i++; }
      html += '</table>';
      continue;
    }
    if (/^\s*([-*•]|\d+[.)])\s+/.test(l)) {
      flush();
      const ordered = /^\s*\d/.test(l);
      html += ordered ? '<ol>' : '<ul>';
      while (i < lines.length && /^\s*([-*•]|\d+[.)])\s+/.test(lines[i])) {
        html += `<li>${inline(lines[i].replace(/^\s*([-*•]|\d+[.)])\s+/, ''))}</li>`;
        i++;
      }
      html += ordered ? '</ol>' : '</ul>';
      continue;
    }
    para.push(l);
    i++;
  }
  flush();
  return html;
}

// ---------------- state & sidebar ----------------
async function loadState() {
  S.st = await api('/api/state');
  const lang = S.st.settings.uiLang || 'th';
  if (lang !== S.lang) { S.lang = lang; applyI18n(); }
  if (!S.model || !modelInfo(S.model)) S.model = S.st.settings.defaultModel;
  renderSidebar();
  renderModelSelect();
  renderStorageInfo();
  const pending = (await api('/api/memory')).filter(m => m.status === 'pending').length;
  $('#pendingBadge').textContent = pending;
  $('#pendingBadge').classList.toggle('hidden', !pending);
}
const HEALTH_BAD = new Set(['offline', 'auth', 'full', 'busy', 'error', 'critical']);
const gb = n => (n / 1024 ** 3).toFixed(1);
function healthLine(h) {
  if (!h) return '';
  const q = h.quota && h.quota.limit ? ` · ${gb(h.quota.usage)}/${gb(h.quota.limit)} GB (${h.quota.pct}%)` : '';
  const out = h.outbox ? ` · รอส่งขึ้น Drive ${h.outbox} ไฟล์` : '';
  return `${q}${out}`;
}
function renderStorageInfo() {
  const s = S.st.storage;
  const h = s.health || {};
  const bad = HEALTH_BAD.has(h.state);
  $('#storageInfo').innerHTML = s.kind === 'drive'
    ? `${t('storage.drive')}${s.pendingWrites ? ' · ' + t('storage.pending', { n: s.pendingWrites }) : ''}${esc(healthLine(h))}${bad ? ` · <span class="bad">${esc(h.notice || h.message || t('storage.fail'))}</span>` : ''}`
    : `${t('storage.local')}${s.lastError ? ` · <span class="bad">${esc(s.lastError)}</span>` : ''}`;
  renderDriveBanner(h, s.kind);
}
// แถบเตือนบนหน้าจอ + แจ้งเตือนของ Windows (ครั้งเดียวต่อการเปลี่ยนสถานะ)
function renderDriveBanner(h, kind) {
  let el = document.getElementById('driveBanner');
  if (!el) {
    el = document.createElement('div');
    el.id = 'driveBanner';
    el.className = 'drive-banner hidden';
    document.body.prepend(el);
  }
  const show = kind === 'drive' && (HEALTH_BAD.has(h.state) || h.state === 'warn');
  el.classList.toggle('hidden', !show);
  el.classList.toggle('warn', h.state === 'warn' || h.state === 'critical');
  if (show) {
    el.innerHTML = `<span>${esc(h.notice || h.message || '')}${esc(healthLine(h))}</span><button type="button" id="driveCheckNow">ตรวจตอนนี้</button>`;
    el.querySelector('#driveCheckNow').onclick = () => checkDriveNow();
  }
  if (h.noticeId && h.notice && h.noticeId !== S.driveNoticeId) {
    const first = S.driveNoticeId === undefined && h.state === 'ok';
    S.driveNoticeId = h.noticeId;
    if (!first) {
      toast(h.notice, HEALTH_BAD.has(h.state));
      if (window.velo?.app?.attention) velo.app.attention('VeloAgent — Google Drive', h.notice);
    }
  }
}
async function checkDriveNow() {
  try {
    const h = await api('/api/drive/check', { method: 'POST' });
    S.st.storage.health = h;
    renderStorageInfo();
    if (!HEALTH_BAD.has(h.state)) toast(h.state === 'warn' ? h.message : 'Google Drive ใช้งานได้ปกติ');
  } catch (e) { toast(e.message, true); }
}
// ตรวจสถานะจากเซิร์ฟเวอร์ทุก 60 วิ (เซิร์ฟเวอร์เป็นคนตรวจ Drive จริง)
setInterval(async () => {
  if (!S.st || S.st.storage?.kind !== 'drive') return;
  try { S.st.storage.health = await api('/api/drive/health'); renderStorageInfo(); } catch { /* ignore */ }
}, 60_000);
function renderSidebar() {
  const box = $('#projectList');
  box.innerHTML = '';
  for (const p of S.st.projects) {
    const chats = S.st.chats.filter(c => c.projectId === p.id);
    const open = S.expanded.has(p.id);
    const el = document.createElement('div');
    el.className = 'project' + (p.id === S.project ? ' active' : '');
    el.innerHTML = `<div class="project-name" title="${esc(t('renameHint'))}">${svgIcon(open ? 'chevronDown' : 'chevronRight', 'icon chev')}${svgIcon('folder')}<span class="pname">${esc(projName(p.id))}</span><span class="count">${chats.length}</span></div>`;
    el.firstChild.onclick = () => {
      S.project = p.id;
      if (open) S.expanded.delete(p.id); else S.expanded.add(p.id);
      localStorage.setItem('velo.expanded', JSON.stringify([...S.expanded]));
      renderSidebar();
      if (S.view === 'artifacts') renderArtifacts();
      if (S.view === 'assistant') { AS.task = null; renderAssistant(); }
    };
    el.firstChild.ondblclick = async () => {
      const name = await ask(t('projectNamePrompt'), projName(p.id));
      if (name?.trim()) { await api(`/api/projects/${p.id}`, { method: 'PATCH', body: { name } }); await loadState(); }
    };
    if (open) {
      for (const c of chats) {
        const it = document.createElement('div');
        it.className = 'chat-item' + (S.chat?.id === c.id ? ' active' : '');
        it.title = `${chatTitle(c.title)}${c.lastModel ? ' · ' + c.lastModel : ''}`;
        it.innerHTML = `${esc(chatTitle(c.title))}<span class="when">${new Date(c.updated).toLocaleDateString(locale(), { day: 'numeric', month: 'short' })}</span>`;
        it.onclick = () => openChat(c.id);
        el.appendChild(it);
      }
    }
    box.appendChild(el);
  }
}
function renderModelSelect() {
  for (const sel of [$('#modelSelect'), $('#defaultModel')]) {
    const cur = sel.id === 'modelSelect' ? S.model : S.st.settings.defaultModel;
    sel.innerHTML = '';
    for (const g of S.st.catalog) {
      const og = document.createElement('optgroup');
      og.label = g.label + (g.available ? (g.cooldownUntil ? ` — ${t('group.cooldown')}` : '') : ` — ${t('group.unavailable')}`);
      for (const m of g.models) {
        const o = document.createElement('option');
        o.value = m.value;
        o.textContent = `${m.label}  ·  ${versionOf(m)}`;
        o.disabled = !g.available;
        og.appendChild(o);
      }
      if (!g.models.length) {
        const o = document.createElement('option');
        o.disabled = true;
        o.textContent = g.conn === 'gemini-api' ? t('opt.needKey') : g.conn === 'agy' && g.available ? t('opt.loading') : t('opt.notFound');
        og.appendChild(o);
      }
      sel.appendChild(og);
    }
    sel.value = cur;
  }
  updateHint();
}
function updateHint() {
  const h = $('#composerHint');
  const last = S.chat?.messages.filter(m => m.role === 'assistant').at(-1);
  const g = S.st.catalog.find(x => x.conn === connOf(S.model));
  if (g?.cooldownUntil) h.textContent = t('hint.cooldown', { label: g.label });
  else if (last && last.conn !== connOf(S.model)) h.textContent = t('hint.switch', { label: labelOfModel(S.model) });
  else if (last && last.model !== S.model.split(':').slice(1).join(':')) h.textContent = t('hint.model');
  else h.textContent = '';
  updateTokenMeter();
}

// ---------------- แถบแสดงเปอร์เซ็นต์โทเคน (Token Context Meter) ----------------
function updateTokenMeter() {
  const meter = $('#tokenMeter');
  if (!meter) return;

  const msgs = S.chat?.messages || [];
  if (!msgs.length) {
    meter.classList.add('hidden');
    return;
  }
  meter.classList.remove('hidden');

  const conn = connOf(S.model);
  let limit = 200_000;
  if (conn === 'gemini-api') limit = 1_000_000;
  else if (conn === 'claude-cli') limit = 200_000;
  else if (conn === 'ollama') limit = 8_192;
  else if (conn === 'agy') limit = 200_000;
  else if (conn === 'chatgpt') limit = 200_000;

  const lastAss = msgs.filter(m => m.role === 'assistant').at(-1);
  let used = 0;
  if (lastAss?.usage?.in) {
    used = lastAss.usage.in + (lastAss.usage.out || 0);
  } else {
    const totalChars = msgs.reduce((n, m) => n + (m.text || '').length, 0);
    used = Math.round(totalChars / 3.2);
  }

  const pct = Math.min(100, Math.max(0, Math.round((used / limit) * 100)));
  const remainingPct = 100 - pct;
  const remainingTokens = Math.max(0, limit - used);

  const ringPath = $('#tokenRingPath');
  if (ringPath) {
    ringPath.setAttribute('stroke-dasharray', `${pct}, 100`);
  }

  meter.classList.remove('level-med', 'level-high');
  if (pct >= 80) meter.classList.add('level-high');
  else if (pct >= 50) meter.classList.add('level-med');

  $('#tokenPctText').textContent = `${pct}%`;
  $('#tokenDetailText').textContent = `เหลือ ${remainingPct}%`;

  const usedFmt = fmtN(used);
  const limitFmt = fmtN(limit);
  const remainFmt = fmtN(remainingTokens);
  const modelName = labelOfModel(S.model);
  meter.title = `โทเคนบริบท (${modelName}):\n- ใช้ไปแล้ว: ${usedFmt} / ${limitFmt} tokens (${pct}%)\n- เหลืออีก: ${remainFmt} tokens (${remainingPct}%)`;
}

// ---------------- chat ----------------
async function openChat(id) {
  S.chat = await api(`/api/chats/${id}`);
  S.project = S.chat.projectId;
  S.expanded.add(S.project);
  S.attachments = [];
  renderAttachList();
  showView('chat');
  renderChat();
  renderSidebar();
}
async function newChat() {
  const c = await api('/api/chats', { method: 'POST', body: { projectId: S.project } });
  S.chat = c;
  S.expanded.add(c.projectId);
  S.attachments = [];
  renderAttachList();
  await loadState();
  showView('chat');
  renderChat();
  $('#input').focus();
}
// ---------------- attachments (ภาพ / ไฟล์) ----------------
function processImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = e => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 1600;
        let w = img.width, h = img.height;
        if (w > maxDim || h > maxDim) {
          if (w > h) { h = Math.round(h * (maxDim / w)); w = maxDim; }
          else { w = Math.round(w * (maxDim / h)); h = maxDim; }
        }
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL(file.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.85);
        resolve({ data: dataUrl.split(',')[1], preview: dataUrl });
      };
      img.onerror = () => {
        const dataUrl = e.target.result;
        resolve({ data: dataUrl.split(',')[1], preview: dataUrl });
      };
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// ---------------- ตัวช่วยแตกไฟล์ ZIP (ใช้ร่วมกันทั้ง Word .docx และ Excel .xlsx/.ods) ----------------
async function unzipEntries(buf) {
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  const dec = new TextDecoder('utf-8');
  const entries = new Map();

  // ค้นหา End of Central Directory (0x06054b50) จากท้ายไฟล์
  let eocdPos = -1;
  const minPos = Math.max(0, buf.byteLength - 65557);
  for (let i = buf.byteLength - 22; i >= minPos; i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocdPos = i; break; }
  }

  const decompress = async (compData, compMethod) => {
    if (compMethod === 0) return compData;
    if (compMethod === 8) {
      const ds = new DecompressionStream('deflate-raw');
      const writer = ds.writable.getWriter();
      writer.write(compData);
      writer.close();
      return new Uint8Array(await new Response(ds.readable).arrayBuffer());
    }
    throw new Error(`ไม่รองรับวิธีบีบอัด ZIP (${compMethod})`);
  };

  if (eocdPos >= 0) {
    const total = view.getUint16(eocdPos + 10, true);
    let cdPos = view.getUint32(eocdPos + 16, true);
    for (let i = 0; i < total && cdPos + 46 <= buf.byteLength; i++) {
      if (view.getUint32(cdPos, true) !== 0x02014b50) break;
      const compMethod = view.getUint16(cdPos + 10, true);
      const compSize = view.getUint32(cdPos + 20, true);
      const fnLen = view.getUint16(cdPos + 28, true);
      const extraLen = view.getUint16(cdPos + 30, true);
      const commentLen = view.getUint16(cdPos + 32, true);
      const localOffset = view.getUint32(cdPos + 42, true);
      const name = dec.decode(bytes.subarray(cdPos + 46, cdPos + 46 + fnLen)).replace(/\\/g, '/');
      cdPos += 46 + fnLen + extraLen + commentLen;

      if (localOffset + 30 <= buf.byteLength && view.getUint32(localOffset, true) === 0x04034b50) {
        const lFnLen = view.getUint16(localOffset + 26, true);
        const lExtraLen = view.getUint16(localOffset + 28, true);
        const dataOffset = localOffset + 30 + lFnLen + lExtraLen;
        if (dataOffset + compSize <= buf.byteLength && !name.endsWith('/')) {
          entries.set(name, { compMethod, data: bytes.subarray(dataOffset, dataOffset + compSize), decompress });
        }
      }
    }
  } else {
    // Fallback: อ่าน Local File Headers ตามลำดับ
    let pos = 0;
    while (pos + 30 <= buf.byteLength && view.getUint32(pos, true) === 0x04034b50) {
      const compMethod = view.getUint16(pos + 8, true);
      const compSize = view.getUint32(pos + 18, true);
      const fnLen = view.getUint16(pos + 26, true);
      const extraLen = view.getUint16(pos + 28, true);
      const name = dec.decode(bytes.subarray(pos + 30, pos + 30 + fnLen)).replace(/\\/g, '/');
      const dataOffset = pos + 30 + fnLen + extraLen;
      if (dataOffset + compSize <= buf.byteLength && !name.endsWith('/')) {
        entries.set(name, { compMethod, data: bytes.subarray(dataOffset, dataOffset + compSize), decompress });
      }
      pos = dataOffset + compSize;
    }
  }

  return {
    has: name => entries.has(name),
    async text(name) {
      const e = entries.get(name);
      if (!e) return null;
      return dec.decode(await e.decompress(e.data, e.compMethod));
    },
    keys: () => Array.from(entries.keys()),
  };
}

// ---------------- อ่านเนื้อหาและตารางจากไฟล์ Word (.docx) ----------------
async function readDocxText(file) {
  const zip = await unzipEntries(await file.arrayBuffer());
  const xmlStr = await zip.text('word/document.xml');
  if (!xmlStr) throw new Error('ไม่พบเนื้อหาในไฟล์ docx');

  const parser = new DOMParser();
  const xml = parser.parseFromString(xmlStr, 'application/xml');
  const body = xml.querySelector('body') || xml.documentElement;
  const lines = [];

  for (const child of body.childNodes) {
    if (child.nodeName === 'w:p') {
      const pStyle = child.querySelector('pStyle')?.getAttribute('w:val') || '';
      let prefix = '';
      if (/heading\s*1/i.test(pStyle) || pStyle === '1') prefix = '# ';
      else if (/heading\s*2/i.test(pStyle) || pStyle === '2') prefix = '## ';
      else if (/heading\s*3/i.test(pStyle) || pStyle === '3') prefix = '### ';

      let pText = '';
      for (const t of child.querySelectorAll('t')) {
        pText += t.textContent;
      }
      if (pText.trim()) lines.push(prefix + pText.trim());
    } else if (child.nodeName === 'w:tbl') {
      const rows = child.querySelectorAll('tr');
      let isFirst = true;
      for (const tr of rows) {
        const cells = tr.querySelectorAll('tc');
        const rowText = Array.from(cells).map(tc => {
          return Array.from(tc.querySelectorAll('t')).map(t => t.textContent).join(' ').trim();
        });
        if (rowText.length) {
          lines.push('| ' + rowText.join(' | ') + ' |');
          if (isFirst) {
            lines.push('| ' + rowText.map(() => '---').join(' | ') + ' |');
            isFirst = false;
          }
        }
      }
      lines.push('');
    }
  }

  return lines.join('\n\n');
}

// ---------------- อ่านเนื้อหาและตารางจากไฟล์ Excel (.xlsx / .xlsm / .ods) ----------------
function excelColToIndex(ref) {
  const m = String(ref || '').match(/^([A-Z]+)/i);
  if (!m) return -1;
  let idx = 0;
  const col = m[1].toUpperCase();
  for (let i = 0; i < col.length; i++) idx = idx * 26 + (col.charCodeAt(i) - 64);
  return idx - 1;
}

function formatExcelDate(serial) {
  if (!Number.isFinite(serial) || serial < 1 || serial > 2958465) return String(serial);
  // Excel epoch: 1899-12-30 (ชดเชย leap year bug ปี 1900 ของ Excel)
  const ms = Math.round((serial - 25569) * 86400 * 1000);
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return String(serial);
  const iso = d.toISOString();
  return serial % 1 === 0 ? iso.slice(0, 10) : iso.slice(0, 16).replace('T', ' ');
}

function cleanExcelCell(val) {
  return String(val ?? '').replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim();
}

function sheetRowsToMarkdown(rows, maxRows = 2000) {
  if (!rows.length) return '_(ชีตว่าง ไม่มีข้อมูล)_';
  const maxCols = Math.min(50, Math.max(1, ...rows.map(r => r.length)));
  const clipped = rows.slice(0, maxRows);
  const lines = [];
  clipped.forEach((r, idx) => {
    const padded = Array.from({ length: maxCols }, (_, c) => cleanExcelCell(r[c] ?? ''));
    lines.push('| ' + padded.join(' | ') + ' |');
    if (idx === 0) lines.push('| ' + padded.map(() => '---').join(' | ') + ' |');
  });
  if (rows.length > maxRows) lines.push(`\n_(ตัดแสดง ${maxRows} แถวแรก จากทั้งหมด ${rows.length} แถว — ไฟล์ต้นฉบับถูกแนบไว้ในระบบแล้ว)_`);
  return lines.join('\n');
}

async function readXlsxText(file) {
  const zip = await unzipEntries(await file.arrayBuffer());
  const parser = new DOMParser();

  // 1) อ่าน sharedStrings (ถ้ามี)
  const shared = [];
  const ssXml = await zip.text('xl/sharedStrings.xml');
  if (ssXml) {
    const doc = parser.parseFromString(ssXml, 'application/xml');
    for (const si of doc.getElementsByTagName('si')) {
      const ts = si.getElementsByTagName('t');
      let txt = '';
      for (const t of ts) txt += t.textContent || '';
      shared.push(txt);
    }
  }

  // 2) อ่าน styles.xml เพื่อดูว่า style index ไหนเป็นวันที่
  const dateStyleIdx = new Set();
  const stXml = await zip.text('xl/styles.xml');
  if (stXml) {
    const doc = parser.parseFromString(stXml, 'application/xml');
    const customDateIds = new Set();
    for (const nf of doc.getElementsByTagName('numFmt')) {
      const id = Number(nf.getAttribute('numFmtId'));
      const code = (nf.getAttribute('formatCode') || '').toLowerCase();
      if (/[ymd]/.test(code.replace(/\[[^\]]*\]/g, '')) && !/^[#0.,]+$/.test(code)) customDateIds.add(id);
    }
    const cellXfs = doc.getElementsByTagName('cellXfs')[0];
    if (cellXfs) {
      const xfs = cellXfs.getElementsByTagName('xf');
      for (let i = 0; i < xfs.length; i++) {
        const nid = Number(xfs[i].getAttribute('numFmtId') || 0);
        if ((nid >= 14 && nid <= 22) || (nid >= 45 && nid <= 47) || customDateIds.has(nid)) {
          dateStyleIdx.add(i);
        }
      }
    }
  }

  // 3) จับคู่ชื่อชีต -> path ของไฟล์ worksheet
  const sheets = [];
  const wbXml = await zip.text('xl/workbook.xml');
  const relsXml = await zip.text('xl/_rels/workbook.xml.rels');
  if (wbXml) {
    const relMap = new Map();
    if (relsXml) {
      const rDoc = parser.parseFromString(relsXml, 'application/xml');
      for (const rel of rDoc.getElementsByTagName('Relationship')) {
        const id = rel.getAttribute('Id');
        let target = rel.getAttribute('Target') || '';
        target = target.replace(/^\/+/, '');
        if (!target.startsWith('xl/')) target = 'xl/' + target;
        relMap.set(id, target);
      }
    }
    const wbDoc = parser.parseFromString(wbXml, 'application/xml');
    const sheetEls = wbDoc.getElementsByTagName('sheet');
    for (let i = 0; i < sheetEls.length; i++) {
      const el = sheetEls[i];
      const name = el.getAttribute('name') || `Sheet${i + 1}`;
      const rId = el.getAttribute('r:id') || el.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
      const target = (rId && relMap.get(rId)) || `xl/worksheets/sheet${i + 1}.xml`;
      sheets.push({ name, path: target });
    }
  } else {
    for (const k of zip.keys().filter(k => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k)).sort()) {
      sheets.push({ name: k.split('/').pop().replace(/\.xml$/i, ''), path: k });
    }
  }

  if (!sheets.length) throw new Error('ไม่พบชีตข้อมูลในไฟล์ Excel');

  const out = [];
  let totalChars = 0;
  for (const sh of sheets) {
    const shXml = await zip.text(sh.path);
    if (!shXml) continue;
    const doc = parser.parseFromString(shXml, 'application/xml');
    const rowEls = doc.getElementsByTagName('row');
    const rows = [];
    for (const rowEl of rowEls) {
      const rowArr = [];
      const cells = rowEl.getElementsByTagName('c');
      let fallbackCol = 0;
      for (const c of cells) {
        const ref = c.getAttribute('r');
        const colIdx = ref ? excelColToIndex(ref) : fallbackCol;
        fallbackCol = Math.max(fallbackCol, colIdx) + 1;
        if (colIdx < 0 || colIdx > 100) continue;

        const t = c.getAttribute('t') || '';
        const sIdx = Number(c.getAttribute('s') || -1);
        let val = '';
        if (t === 's') {
          const vEl = c.getElementsByTagName('v')[0];
          const idx = vEl ? Number(vEl.textContent) : -1;
          val = shared[idx] ?? '';
        } else if (t === 'inlineStr') {
          const ts = c.getElementsByTagName('t');
          for (const tn of ts) val += tn.textContent || '';
        } else if (t === 'b') {
          const vEl = c.getElementsByTagName('v')[0];
          val = vEl?.textContent === '1' ? 'TRUE' : 'FALSE';
        } else {
          const vEl = c.getElementsByTagName('v')[0];
          const raw = vEl?.textContent ?? '';
          if (t === '' && raw !== '' && dateStyleIdx.has(sIdx)) {
            val = formatExcelDate(Number(raw));
          } else {
            val = raw;
          }
        }
        rowArr[colIdx] = val;
      }
      if (rowArr.some(v => v !== undefined && String(v).trim() !== '')) rows.push(rowArr);
    }
    const section = `## Sheet: ${sh.name}\n${sheetRowsToMarkdown(rows)}`;
    out.push(section);
    totalChars += section.length;
    if (totalChars > 80000) {
      out.push('_(ข้อมูลมีขนาดใหญ่มาก — ตัดแสดงบางส่วน โปรดอ่านจากไฟล์ต้นฉบับใน Workspace เพิ่มเติม)_');
      break;
    }
  }
  if (!out.length) throw new Error('ไม่พบข้อมูลในชีตของไฟล์ Excel');
  return out.join('\n\n');
}

async function readOdsText(file) {
  const zip = await unzipEntries(await file.arrayBuffer());
  const xmlStr = await zip.text('content.xml');
  if (!xmlStr) throw new Error('ไม่พบเนื้อหาในไฟล์ ODS');
  const doc = new DOMParser().parseFromString(xmlStr, 'application/xml');
  const tables = doc.getElementsByTagNameNS('*', 'table');
  const out = [];
  for (let i = 0; i < tables.length; i++) {
    const tbl = tables[i];
    const name = tbl.getAttribute('table:name') || `Sheet${i + 1}`;
    const rows = [];
    for (const tr of tbl.getElementsByTagNameNS('*', 'table-row')) {
      const rowArr = [];
      for (const tc of tr.getElementsByTagNameNS('*', 'table-cell')) {
        const rep = Math.min(20, Number(tc.getAttribute('table:number-columns-repeated') || 1));
        const ps = tc.getElementsByTagNameNS('*', 'p');
        const txt = Array.from(ps).map(p => p.textContent || '').join(' ').trim();
        for (let r = 0; r < rep; r++) rowArr.push(txt);
      }
      while (rowArr.length && !rowArr[rowArr.length - 1]) rowArr.pop();
      if (rowArr.length) rows.push(rowArr);
    }
    if (rows.length) out.push(`## Sheet: ${name}\n${sheetRowsToMarkdown(rows)}`);
  }
  if (!out.length) throw new Error('ไม่พบข้อมูลในไฟล์ ODS');
  return out.join('\n\n').slice(0, 80000);
}

// ---------------- เครื่องมือสร้างไฟล์ Word (.docx) ที่นำไปแก้ไขได้ ----------------
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function buildSimpleZip(files) {
  const localHeaders = [];
  const cdHeaders = [];
  let offset = 0;

  for (const f of files) {
    const fnBytes = new TextEncoder().encode(f.name);
    const crc = crc32(f.data);
    const size = f.data.length;

    const lh = new Uint8Array(30 + fnBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 10, true);
    lv.setUint16(6, 0, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, fnBytes.length, true);
    lv.setUint16(28, 0, true);
    lh.set(fnBytes, 30);
    localHeaders.push(lh, f.data);

    const cd = new Uint8Array(46 + fnBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 10, true);
    cv.setUint16(8, 0, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, fnBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    cd.set(fnBytes, 46);
    cdHeaders.push(cd);

    offset += lh.length + size;
  }

  const cdOffset = offset;
  let cdSize = 0;
  for (const c of cdHeaders) cdSize += c.length;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, cdOffset, true);
  ev.setUint16(20, 0, true);

  const totalLength = cdOffset + cdSize + 22;
  const out = new Uint8Array(totalLength);
  let cur = 0;
  for (const part of [...localHeaders, ...cdHeaders, eocd]) {
    out.set(part, cur);
    cur += part.length;
  }
  return out;
}

function escXml(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function markdownToDocxXml(src) {
  const lines = String(src || '').replace(/\r/g, '').split('\n');
  let body = '';
  let inTable = false;
  let tableRows = [];

  const flushTable = () => {
    if (!tableRows.length) return;
    let tbl = '<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>' +
      '<w:top w:val="single" w:sz="6" w:space="0" w:color="CBD5E1"/>' +
      '<w:left w:val="none"/><w:bottom w:val="single" w:sz="6" w:space="0" w:color="CBD5E1"/>' +
      '<w:right w:val="none"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="E2E8F0"/>' +
      '<w:insideV w:val="none"/></w:tblBorders></w:tblPr>';
    for (let r = 0; r < tableRows.length; r++) {
      const isHeader = r === 0;
      tbl += '<w:tr>';
      for (const cell of tableRows[r]) {
        tbl += `<w:tc><w:tcPr><w:tcMar><w:top w:w="120" w:type="dxa"/><w:bottom w:w="120" w:type="dxa"/><w:left w:w="160" w:type="dxa"/><w:right w:w="160" w:type="dxa"/></w:tcMar>${isHeader ? '<w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/>' : ''}</w:tcPr><w:p><w:pPr><w:spacing w:after="0" w:line="280" w:lineRule="auto"/></w:pPr><w:r><w:rPr>${isHeader ? '<w:b/><w:bCs/>' : ''}<w:rFonts w:ascii="TH Sarabun New" w:hAnsi="TH Sarabun New" w:cs="TH Sarabun New"/><w:sz w:val="30"/><w:szCs w:val="30"/></w:rPr><w:t xml:space="preserve">${escXml(cell)}</w:t></w:r></w:p></w:tc>`;
      }
      tbl += '</w:tr>';
    }
    tbl += '</w:tbl>';
    body += tbl;
    tableRows = [];
    inTable = false;
  };

  const renderInlineToRuns = (text) => {
    const tokens = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g);
    let runs = '';
    for (const tok of tokens) {
      if (!tok) continue;
      if (tok.startsWith('**') && tok.endsWith('**')) {
        runs += `<w:r><w:rPr><w:b/><w:bCs/><w:rFonts w:ascii="TH Sarabun New" w:hAnsi="TH Sarabun New" w:cs="TH Sarabun New"/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr><w:t xml:space="preserve">${escXml(tok.slice(2, -2))}</w:t></w:r>`;
      } else if (tok.startsWith('*') && tok.endsWith('*')) {
        runs += `<w:r><w:rPr><w:i/><w:iCs/><w:rFonts w:ascii="TH Sarabun New" w:hAnsi="TH Sarabun New" w:cs="TH Sarabun New"/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr><w:t xml:space="preserve">${escXml(tok.slice(1, -1))}</w:t></w:r>`;
      } else {
        runs += `<w:r><w:rPr><w:rFonts w:ascii="TH Sarabun New" w:hAnsi="TH Sarabun New" w:cs="TH Sarabun New"/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr><w:t xml:space="preserve">${escXml(tok)}</w:t></w:r>`;
      }
    }
    return runs;
  };

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    if (!l) {
      if (inTable) flushTable();
      continue;
    }

    if (l.startsWith('|') && l.endsWith('|')) {
      inTable = true;
      if (/^\|[\s:|-]+\|$/.test(l)) continue;
      const cols = l.slice(1, -1).split('|').map(c => c.trim());
      tableRows.push(cols);
      continue;
    } else if (inTable) {
      flushTable();
    }

    const h1 = l.match(/^#\s+(.+)$/);
    const h2 = l.match(/^##\s+(.+)$/);
    const h3 = l.match(/^###\s+(.+)$/);

    if (h1) {
      body += `<w:p><w:pPr><w:pStyle w:val="Heading1"/><w:spacing w:before="360" w:after="160"/></w:pPr><w:r><w:rPr><w:b/><w:bCs/><w:color w:val="1E3A8A"/><w:sz w:val="40"/><w:szCs w:val="40"/></w:rPr><w:t>${escXml(h1[1])}</w:t></w:r></w:p>`;
    } else if (h2) {
      body += `<w:p><w:pPr><w:pStyle w:val="Heading2"/><w:spacing w:before="260" w:after="120"/></w:pPr><w:r><w:rPr><w:b/><w:bCs/><w:color w:val="1E40AF"/><w:sz w:val="36"/><w:szCs w:val="36"/></w:rPr><w:t>${escXml(h2[1])}</w:t></w:r></w:p>`;
    } else if (h3) {
      body += `<w:p><w:pPr><w:pStyle w:val="Heading3"/><w:spacing w:before="180" w:after="80"/></w:pPr><w:r><w:rPr><w:b/><w:bCs/><w:color w:val="374151"/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr><w:t>${escXml(h3[1])}</w:t></w:r></w:p>`;
    } else if (l.match(/^[-*•]\s+(.+)$/)) {
      const item = l.replace(/^[-*•]\s+/, '');
      body += `<w:p><w:pPr><w:ind w:left="480"/><w:spacing w:after="100" w:line="320" w:lineRule="auto"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr><w:t xml:space="preserve">• </w:t></w:r>${renderInlineToRuns(item)}</w:p>`;
    } else if (l.match(/^\d+[.)]\s+(.+)$/)) {
      const numMatch = l.match(/^(\d+[.)])\s+(.+)$/);
      body += `<w:p><w:pPr><w:ind w:left="480"/><w:spacing w:after="100" w:line="320" w:lineRule="auto"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr><w:t xml:space="preserve">${escXml(numMatch[1])} </w:t></w:r>${renderInlineToRuns(numMatch[2])}</w:p>`;
    } else {
      body += `<w:p><w:pPr><w:spacing w:after="160" w:line="360" w:lineRule="auto"/></w:pPr>${renderInlineToRuns(l)}</w:p>`;
    }
  }

  if (inTable) flushTable();
  return body;
}

function generateDocxBuffer(src, title = 'เอกสาร') {
  const enc = new TextEncoder();
  const bodyXml = markdownToDocxXml(src);

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;

  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="TH Sarabun New" w:hAnsi="TH Sarabun New" w:eastAsia="TH Sarabun New" w:cs="TH Sarabun New"/>
        <w:sz w:val="32"/>
        <w:szCs w:val="32"/>
        <w:lang w:val="th-TH"/>
      </w:rPr>
    </w:rPrDefault>
    <w:pPrDefault>
      <w:pPr><w:spacing w:line="360" w:lineRule="auto" w:after="160"/></w:pPr>
    </w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:styleId="Normal" w:default="1"><w:name w:val="Normal"/></w:style>
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="360" w:after="160"/></w:pPr><w:rPr><w:b/><w:bCs/><w:color w:val="1E3A8A"/><w:sz w:val="40"/><w:szCs w:val="40"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="240" w:after="120"/></w:pPr><w:rPr><w:b/><w:bCs/><w:color w:val="1E40AF"/><w:sz w:val="36"/><w:szCs w:val="36"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="180" w:after="80"/></w:pPr><w:rPr><w:b/><w:bCs/><w:color w:val="374151"/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr></w:style>
</w:styles>`;

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
    ${bodyXml}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  const files = [
    { name: '[Content_Types].xml', data: enc.encode(contentTypesXml) },
    { name: '_rels/.rels', data: enc.encode(relsXml) },
    { name: 'word/_rels/document.xml.rels', data: enc.encode(docRelsXml) },
    { name: 'word/styles.xml', data: enc.encode(stylesXml) },
    { name: 'word/document.xml', data: enc.encode(documentXml) },
  ];

  return buildSimpleZip(files);
}

async function exportDocx(text, title) {
  try {
    const safeTitle = (title || 'velo-document').replace(/[^\w\s\u0E00-\u0E7F.-]/g, '_').trim();
    const docxBuf = generateDocxBuffer(text, safeTitle);

    if (window.velo?.docx?.save) {
      const res = await window.velo.docx.save({ buffer: docxBuf, title: safeTitle });
      if (res?.ok) {
        toast(`บันทึกไฟล์ Word (.docx) เรียบร้อยแล้ว`);
      } else if (!res?.canceled && res?.error) {
        toast(res.error, true);
      }
      return;
    }

    const blob = new Blob([docxBuf], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeTitle}.docx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast('ดาวน์โหลดไฟล์ Word (.docx) เรียบร้อย');
  } catch (err) {
    toast('ไม่สามารถสร้างไฟล์ Word ได้: ' + err.message, true);
  }
}

async function parseFileAttachment(file) {
  const lower = file.name.toLowerCase();
  const isDocx = lower.endsWith('.docx') || file.type.includes('wordprocessingml');
  const isXlsx = lower.endsWith('.xlsx') || lower.endsWith('.xlsm') || file.type.includes('spreadsheetml');
  const isOds = lower.endsWith('.ods') || file.type.includes('opendocument.spreadsheet');
  const isLegacyXls = lower.endsWith('.xls') || file.type === 'application/vnd.ms-excel';
  const isExcel = isXlsx || isOds || isLegacyXls;
  const isPdf = file.type === 'application/pdf' || lower.endsWith('.pdf');
  if (file.type && file.type.startsWith('image/')) {
    try {
      const { data, preview } = await processImage(file);
      return {
        name: file.name,
        type: file.type || 'image/jpeg',
        size: file.size,
        data,
        preview,
        isImage: true,
      };
    } catch {
      toast(t('attachUnreadable', { name: file.name }), true);
      return null;
    }
  } else if (isDocx) {
    try {
      const docxText = await readDocxText(file);
      const data = await readFileAsBase64(file);
      return {
        name: file.name,
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        size: file.size,
        text: docxText,
        data,
        isWord: true,
      };
    } catch (e) {
      toast('ไม่สามารถอ่านไฟล์ Word ได้: ' + (e.message || ''), true);
      return null;
    }
  } else if (isExcel) {
    try {
      if (file.size > 25 * 1024 * 1024) {
        toast('ไฟล์ Excel มีขนาดเกิน 25MB', true);
        return null;
      }
      const data = await readFileAsBase64(file);
      let excelText = '';
      if (isXlsx) excelText = await readXlsxText(file);
      else if (isOds) excelText = await readOdsText(file);
      else {
        const res = await api('/api/parse-excel', { method: 'POST', body: { name: file.name, data } });
        if (!res.ok || !res.text) throw new Error(res.error || 'ไม่สามารถแปลงไฟล์ .xls ได้ (ลองบันทึกเป็น .xlsx)');
        excelText = res.text;
      }
      return {
        name: file.name,
        type: file.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        size: file.size,
        text: excelText,
        data,
        isExcel: true,
      };
    } catch (e) {
      toast('ไม่สามารถอ่านไฟล์ Excel ได้: ' + (e.message || ''), true);
      return null;
    }
  } else if (isPdf) {
    try {
      if (file.size > 25 * 1024 * 1024) {
        toast(t('attachTooLarge') || 'ไฟล์ PDF มีขนาดเกิน 25MB', true);
        return null;
      }
      const data = await readFileAsBase64(file);
      return {
        name: file.name,
        type: 'application/pdf',
        size: file.size,
        data,
        isPdf: true,
      };
    } catch {
      toast(t('attachUnreadable', { name: file.name }), true);
      return null;
    }
  } else {
    try {
      const text = await file.text();
      const ext = file.name.split('.').pop().toLowerCase();
      return {
        name: file.name,
        type: file.type || 'text/plain',
        size: file.size,
        text: text.slice(0, 60000),
        ext,
        isText: true,
      };
    } catch {
      toast(t('attachUnreadable', { name: file.name }), true);
      return null;
    }
  }
}

async function handleFiles(fileList) {
  for (const file of fileList) {
    const item = await parseFileAttachment(file);
    if (item) S.attachments.push(item);
  }
  renderAttachList();
}

function renderAttachItems(attachments) {
  if (!attachments || !attachments.length) return '';
  return attachments.map((a, i) => {
    if (a.isImage) {
      return `<div class="att-item" title="${esc(a.name)}">
        <img class="att-thumb" src="${a.preview}">
        <span class="att-name">${esc(a.name)}</span>
        <button class="att-del" data-att-del="${i}" title="${t('delete')}">✕</button>
      </div>`;
    }
    if (a.isWord) {
      return `<div class="att-item" title="${esc(a.name)}">
        <span class="att-icon att-kind">DOCX</span>
        <span class="att-name">${esc(a.name)}</span>
        <span class="att-size">${fmtN(a.size)}B</span>
        <button class="att-del" data-att-del="${i}" title="${t('delete')}">✕</button>
      </div>`;
    }
    if (a.isExcel) {
      const badge = /\.xls$/i.test(a.name || '') ? 'XLS' : 'XLSX';
      return `<div class="att-item" title="${esc(a.name)}">
        <span class="att-icon att-kind">${badge}</span>
        <span class="att-name">${esc(a.name)}</span>
        <span class="att-size">${fmtN(a.size)}B</span>
        <button class="att-del" data-att-del="${i}" title="${t('delete')}">✕</button>
      </div>`;
    }
    if (a.isPdf) {
      return `<div class="att-item" title="${esc(a.name)}">
        <span class="att-icon att-kind">PDF</span>
        <span class="att-name">${esc(a.name)}</span>
        <span class="att-size">${fmtN(a.size)}B</span>
        <button class="att-del" data-att-del="${i}" title="${t('delete')}">✕</button>
      </div>`;
    }
    return `<div class="att-item" title="${esc(a.name)}">
      <span class="att-icon att-kind">FILE</span>
      <span class="att-name">${esc(a.name)}</span>
      <span class="att-size">${fmtN(a.size)}B</span>
      <button class="att-del" data-att-del="${i}" title="${t('delete')}">✕</button>
    </div>`;
  }).join('');
}

function renderAttachList() {
  const box = $('#attachList');
  if (!box) return;
  if (!S.attachments || !S.attachments.length) {
    box.innerHTML = '';
    box.classList.add('hidden');
    return;
  }
  box.classList.remove('hidden');
  box.innerHTML = renderAttachItems(S.attachments);
}

function showImageModal(src, title) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-wrap img-modal';
  wrap.innerHTML = `<div class="img-modal-box"><img src="${src}" alt="${esc(title)}"><button class="img-modal-close">✕</button></div>`;
  wrap.onclick = () => wrap.remove();
  document.body.appendChild(wrap);
}

function whoHtml(label, modelId) {
  return `<span class="dot"></span><b>${esc(label || 'AI')}</b>${modelId ? `<code class="mid" title="model id">${esc(modelId)}</code>` : ''}`;
}
function msgEl(m, idx) {
  const el = document.createElement('div');
  el.className = `msg ${m.role} c-${m.conn || ''}`;
  el.dataset.msgIdx = idx != null ? String(idx) : '';
  const isUser = m.role === 'user';
  let attHtml = '';
  if (m.attachments?.length) {
    attHtml = `<div class="msg-attachments">` + m.attachments.map(a => {
      if (a.isImage || a.type?.startsWith('image/')) {
        const src = a.preview || (a.data ? `data:${a.type || 'image/jpeg'};base64,${a.data}` : '');
        return `<img class="msg-att-img" src="${src}" alt="${esc(a.name)}" title="${esc(a.name)}">`;
      }
      if (a.isWord || a.type?.includes('word')) {
        return `<div class="msg-att-file"><span class="att-icon att-kind">DOCX</span><span class="att-name">${esc(a.name)}</span><span class="att-size">${fmtN(a.size)}B</span></div>`;
      }
      if (a.isExcel || /\.(xlsx?|xlsm|ods)$/i.test(a.name || '')) {
        const badge = /\.xls$/i.test(a.name || '') ? 'XLS' : 'XLSX';
        return `<div class="msg-att-file"><span class="att-icon att-kind">${badge}</span><span class="att-name">${esc(a.name)}</span><span class="att-size">${fmtN(a.size)}B</span></div>`;
      }
      if (a.isPdf || a.type === 'application/pdf') {
        return `<div class="msg-att-file"><span class="att-icon att-kind">PDF</span><span class="att-name">${esc(a.name)}</span><span class="att-size">${fmtN(a.size)}B</span></div>`;
      }
      return `<div class="msg-att-file"><span class="att-icon att-kind">FILE</span><span class="att-name">${esc(a.name)}</span><span class="att-size">${fmtN(a.size)}B</span></div>`;
    }).join('') + `</div>`;
  }
  const contentHtml = m.text ? md(m.text) : '';
  const toolsHtml = m.text ? `
    <div class="msg-tools">
      <button class="msg-tool-btn" data-export-pdf="${idx != null ? idx : ''}">บันทึกเป็น PDF</button>
      <button class="msg-tool-btn" data-export-docx="${idx != null ? idx : ''}">ดาวน์โหลด Word (.docx)</button>
      <button class="msg-tool-btn" data-export-md="${idx != null ? idx : ''}">ดาวน์โหลด .md</button>
      <button class="msg-tool-btn" data-copy-msg="${idx != null ? idx : ''}">${t('copy')}</button>
    </div>` : '';

  if (isUser) {
    el.innerHTML = `<div class="who">${t('you')} · ${fmtTime(m.ts)}</div>
      <div class="bubble">${attHtml}${contentHtml}</div>
      ${toolsHtml}`;
  } else {
    const u = m.usage || {};
    el.innerHTML = `<div class="who">${whoHtml(m.label, m.modelId || m.model)}</div>
      <div class="bubble">${contentHtml}</div>
      ${toolsHtml}
      <div class="meta">${m.usage ? `${t('meta.in')} ${fmtN(u.in)}${u.cached ? ` (${t('meta.cached')} ${fmtN(u.cached)})` : ''} · ${t('meta.out')} ${fmtN(u.out)} tokens · ` : ''}${fmtTime(m.ts)}</div>`;
  }
  return el;
}
function dividerEl(text, warn = false) {
  const d = document.createElement('div');
  d.className = 'divider' + (warn ? ' warn' : '');
  d.textContent = text;
  return d;
}
const modeText = (mode, label, n) => (['handoff', 'resume+delta', 'compact'].includes(mode) ? t(`mode.${mode}`, { label, n: fmtN(n) }) : '');
function renderChat() {
  const box = $('#messages');
  box.innerHTML = '';
  S.codes.clear();
  $('#crumbProject').textContent = projName(S.chat ? S.chat.projectId : S.project);
  $('#chatTitle').textContent = S.chat ? chatTitle(S.chat.title) : '';
  $('#learnBtn').disabled = !S.chat || S.chat.messages.length < 2;
  $('#deleteChatBtn').classList.toggle('hidden', !S.chat);
  if (!S.chat || !S.chat.messages.length) {
    const tip = (ic, key) => `<div class="tip">${svgIcon(ic)}<span>${t(key)}</span></div>`;
    box.innerHTML = `<div class="welcome"><div class="welcome-head"><img src="/icon.png" alt=""><h1>VeloAgent</h1></div>
      <div class="muted">${t('welcome.sub')}</div>
      <div class="tips">${tip('models', 'welcome.t1')}${tip('shield', 'welcome.t2')}${tip('artifacts', 'welcome.t3')}${tip('learn', 'welcome.t4')}</div></div>`;
    updateHint();
    return;
  }
  for (let i = 0; i < S.chat.messages.length; i++) {
    const m = S.chat.messages[i];
    if (m.role === 'assistant') {
      if (m.failoverFrom) box.appendChild(dividerEl(t('failoverDiv', { from: labelOfModel(m.failoverFrom), to: m.label }), true));
      const txt = modeText(m.ctx?.mode, m.label, m.ctx?.tokens);
      if (txt) box.appendChild(dividerEl(txt));
    }
    box.appendChild(msgEl(m, i));
  }
  box.scrollTop = box.scrollHeight;
  updateHint();
}

async function send() {
  const input = $('#input');
  const text = input.value.trim();
  const atts = [...S.attachments];
  if ((!text && !atts.length) || S.busy) return;
  if (!S.chat) await newChat();
  const chatId = S.chat.id;
  S.busy = true;
  setBusy(true);
  input.value = '';
  S.attachments = [];
  renderAttachList();
  autoGrow();

  const userMsg = { role: 'user', text, attachments: atts, ts: Date.now() };
  const box = $('#messages');
  if (!S.chat.messages.length) box.innerHTML = '';
  const userIdx = S.chat.messages.length;
  S.chat.messages.push(userMsg);
  box.appendChild(msgEl(userMsg, userIdx));
  let live = null, liveText = '', raf = 0;
  const startLive = (label, conn, modelId) => {
    live = document.createElement('div');
    live.className = `msg assistant c-${conn}`;
    live.innerHTML = `<div class="who">${whoHtml(label, modelId)}</div><div class="bubble cursor"></div>
      <div class="msg-tools">
        <button class="msg-tool-btn" data-export-live="pdf">บันทึกเป็น PDF</button>
        <button class="msg-tool-btn" data-export-live="docx">ดาวน์โหลด Word (.docx)</button>
        <button class="msg-tool-btn" data-export-live="md">ดาวน์โหลด .md</button>
        <button class="msg-tool-btn" data-export-live="copy">${t('copy')}</button>
      </div>`;
    box.appendChild(live);
    liveText = '';
  };
  const paint = () => {
    raf = 0;
    if (!live) return;
    live.querySelector('.bubble').innerHTML = md(liveText);
    box.scrollTop = box.scrollHeight;
  };

  let failed = null;
  try {
    const r = await fetch(`/api/chats/${chatId}/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, model: S.model, attachments: atts }),
    });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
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
        if (ev.type === 'context') {
          if (live) live.remove();
          const txt = modeText(ev.mode, ev.label, ev.tokens);
          if (txt) box.appendChild(dividerEl(txt));
          startLive(ev.label, ev.conn, ev.modelId);
        } else if (ev.type === 'notice') {
          box.appendChild(dividerEl(ev.text, true));
        } else if (ev.type === 'delta') {
          liveText += ev.text;
          if (!raf) raf = requestAnimationFrame(paint);
        } else if (ev.type === 'error') {
          failed = ev.text;
        }
      }
    }
  } catch (e) {
    failed = e.message;
  }
  S.busy = false;
  setBusy(false);
  if (failed) {
    toast(failed, true);
    if (!input.value) input.value = text;
    if (atts.length) { S.attachments = atts; renderAttachList(); }
    autoGrow();
  }
  if (S.chat?.id === chatId) {
    S.chat = await api(`/api/chats/${chatId}`).catch(() => S.chat);
    renderChat();
  }
  await loadState();
}
function setBusy(b) {
  $('#sendBtn').disabled = b;
  $('#stopBtn').classList.toggle('hidden', !b);
}
function autoGrow() {
  const el = $('#input');
  el.style.height = 'auto';
  el.style.height = Math.min(el.scrollHeight, 240) + 'px';
}

function downloadFile(content, filename, mimeType = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

async function exportPdfFromHtml(html, title) {
  if (window.velo?.pdf?.save) {
    try {
      const res = await window.velo.pdf.save({ html, title });
      if (res?.ok) {
        toast(`บันทึกไฟล์ PDF เรียบร้อยแล้ว`);
      } else if (!res?.canceled && res?.error) {
        toast(res.error, true);
      }
      return;
    } catch (e) {
      console.error('pdf save error', e);
    }
  }

  let iframe = document.getElementById('printFrame');
  if (!iframe) {
    iframe = document.createElement('iframe');
    iframe.id = 'printFrame';
    iframe.style.position = 'fixed';
    iframe.style.top = '-9999px';
    iframe.style.left = '-9999px';
    iframe.style.width = '1000px';
    iframe.style.height = '1000px';
    document.body.appendChild(iframe);
  }
  const doc = iframe.contentWindow.document;
  doc.open();
  doc.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>${esc(title)}</title>
  <link rel="stylesheet" href="/vendor/katex.min.css">
  <style>
    @page { size: A4; margin: 18mm 15mm; }
    body { font-family: 'Sarabun', 'Segoe UI', system-ui, -apple-system, sans-serif; font-size: 13.5pt; line-height: 1.7; color: #111; background: #fff; margin: 0; padding: 20px; }
    h1, h2, h3, h4 { color: #0f172a; margin-top: 1.1em; margin-bottom: 0.4em; }
    h1 { font-size: 19pt; border-bottom: 2px solid #3b82f6; padding-bottom: 6px; }
    h2 { font-size: 15pt; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; }
    p { margin: 0.8em 0; }
    .math-block { margin: 1em 0; text-align: center; overflow: visible; }
    .katex-display { margin: 0.8em 0 !important; }
    .katex { font-size: 1.18em !important; color: #000; }
    table { width: 100%; border-collapse: collapse; margin: 1.2em 0; }
    th, td { border: 1px solid #cbd5e1; padding: 7px 11px; text-align: left; }
    th { background: #f8fafc; font-weight: 600; }
    pre { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 10px 12px; font-size: 11pt; overflow-x: auto; }
    code { font-family: 'Consolas', 'Courier New', monospace; background: #f1f5f9; padding: 2px 5px; border-radius: 4px; font-size: 11pt; }
    ol, ul { padding-left: 24px; margin: 0.8em 0; }
    li { margin-bottom: 0.35em; }
    .doc-head { border-bottom: 1px solid #cbd5e1; padding-bottom: 8px; margin-bottom: 18px; display: flex; justify-content: space-between; align-items: baseline; }
    .doc-title { font-size: 17pt; font-weight: bold; color: #1e293b; }
    .doc-date { font-size: 10pt; color: #64748b; }
    .codeblock { margin: 12px 0; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden; }
    .codeblock .bar { background: #f1f5f9; padding: 4px 10px; font-size: 10pt; color: #64748b; border-bottom: 1px solid #e2e8f0; }
    .codeblock .bar button { display: none; }
  </style>
</head>
<body>
  <div class="doc-head">
    <div class="doc-title">${esc(title)}</div>
    <div class="doc-date">${new Date().toLocaleString('th-TH')} · VeloAgent</div>
  </div>
  <div class="doc-body">${html}</div>
</body>
</html>`);
  doc.close();

  setTimeout(() => {
    iframe.contentWindow.focus();
    iframe.contentWindow.print();
  }, 400);
}

// ---------------- code block & message actions ----------------
$('#messages').addEventListener('click', async e => {
  const copy = e.target.closest('[data-copy]');
  const save = e.target.closest('[data-save]');
  const dlCode = e.target.closest('[data-dl-code]');
  const expPdf = e.target.closest('[data-export-pdf]');
  const expDocx = e.target.closest('[data-export-docx]');
  const expMd = e.target.closest('[data-export-md]');
  const copyMsg = e.target.closest('[data-copy-msg]');
  const expLive = e.target.closest('[data-export-live]');

  if (copy) {
    await navigator.clipboard.writeText(S.codes.get(+copy.dataset.copy)?.code || '');
    toast(t('copied'));
  } else if (dlCode) {
    const c = S.codes.get(+dlCode.dataset.dlCode);
    if (!c) return;
    const ext = c.lang === 'markdown' ? 'md' : (c.lang || 'txt');
    const name = c.fname || `${chatTitle(S.chat?.title) || 'velo-code'}.${ext}`;
    downloadFile(c.code, name, 'text/plain;charset=utf-8');
    toast('ดาวน์โหลดไฟล์ ' + name + ' แล้ว');
  } else if (save) {
    const c = S.codes.get(+save.dataset.save);
    if (!c) return;
    const title = await ask(t('art.namePrompt'), c.fname || `${chatTitle(S.chat?.title)}.${c.lang || 'txt'}`);
    if (!title) return;
    await api('/api/artifacts', { method: 'POST', body: { projectId: S.chat?.projectId || S.project, chatId: S.chat?.id, title, lang: c.lang, content: c.code } });
    save.textContent = t('art.savedBtn');
    toast(t('art.saved', { name: title }));
  } else if (expPdf) {
    const idx = expPdf.dataset.exportPdf !== '' ? +expPdf.dataset.exportPdf : -1;
    const msg = idx >= 0 ? S.chat?.messages?.[idx] : null;
    const text = msg?.text || expPdf.closest('.msg')?.querySelector('.bubble')?.innerText || '';
    if (!text) return;
    const title = chatTitle(S.chat?.title) || 'คำตอบจาก VeloAgent';
    exportPdfFromHtml(md(text), title);
  } else if (expDocx) {
    const idx = expDocx.dataset.exportDocx !== '' ? +expDocx.dataset.exportDocx : -1;
    const msg = idx >= 0 ? S.chat?.messages?.[idx] : null;
    const text = msg?.text || expDocx.closest('.msg')?.querySelector('.bubble')?.innerText || '';
    if (!text) return;
    const title = chatTitle(S.chat?.title) || 'เอกสารจาก VeloAgent';
    exportDocx(text, title);
  } else if (expMd) {
    const idx = expMd.dataset.exportMd !== '' ? +expMd.dataset.exportMd : -1;
    const msg = idx >= 0 ? S.chat?.messages?.[idx] : null;
    const text = msg?.text || expMd.closest('.msg')?.querySelector('.bubble')?.innerText || '';
    if (!text) return;
    const safeTitle = (chatTitle(S.chat?.title) || 'velo-answer').replace(/[^\w\s\u0E00-\u0E7F.-]/g, '_');
    downloadFile(text, `${safeTitle}.md`, 'text/markdown;charset=utf-8');
    toast('ดาวน์โหลดไฟล์ .md เรียบร้อย');
  } else if (copyMsg) {
    const idx = copyMsg.dataset.copyMsg !== '' ? +copyMsg.dataset.copyMsg : -1;
    const msg = idx >= 0 ? S.chat?.messages?.[idx] : null;
    const text = msg?.text || copyMsg.closest('.msg')?.querySelector('.bubble')?.innerText || '';
    if (!text) return;
    await navigator.clipboard.writeText(text);
    toast(t('copied'));
  } else if (expLive) {
    const act = expLive.dataset.exportLive;
    const text = expLive.closest('.msg')?.querySelector('.bubble')?.innerText || '';
    if (!text) return;
    const title = chatTitle(S.chat?.title) || 'คำตอบจาก VeloAgent';
    if (act === 'pdf') exportPdfFromHtml(md(text), title);
    else if (act === 'docx') exportDocx(text, title);
    else if (act === 'md') downloadFile(text, `${title}.md`, 'text/markdown;charset=utf-8');
    else if (act === 'copy') { await navigator.clipboard.writeText(text); toast(t('copied')); }
  }
});

// ---------------- artifacts ----------------
async function renderArtifacts() {
  $('#artProject').textContent = projName(S.project);
  if (!S.artifact) $('#artifactView').innerHTML = `<div class="empty">${t('art.empty')}<br><small>${t('art.emptyHint')}</small></div>`;
  const list = await api(`/api/artifacts?projectId=${encodeURIComponent(S.project)}`);
  const box = $('#artifactList');
  box.innerHTML = list.length ? '' : `<div class="muted" style="padding:8px">${t('art.none')}</div>`;
  for (const a of list) {
    const it = document.createElement('div');
    it.className = 'list-item' + (S.artifact?.id === a.id ? ' active' : '');
    it.innerHTML = `${esc(a.title)}<small>${esc(a.lang || 'text')} · ${fmtN(a.size)} ${t('art.chars')} · ${fmtTime(a.created)}</small>`;
    it.onclick = () => showArtifact(a.id);
    box.appendChild(it);
  }
}
async function showArtifact(id) {
  const a = await api(`/api/artifacts/${id}`);
  S.artifact = a;
  const v = $('#artifactView');
  v.innerHTML = `<div class="artifact-head"><b>${esc(a.title)}</b>
    <button id="aCopy">${t('copy')}</button><button id="aDl">${t('download')}</button>
    ${a.chatId ? `<button id="aChat">${t('gotoChat')}</button>` : ''}<button id="aDel" class="ghost danger">${t('delete')}</button></div>
    <pre><code>${esc(a.content)}</code></pre>`;
  $('#aCopy').onclick = async () => { await navigator.clipboard.writeText(a.content); toast(t('copied')); };
  $('#aDl').onclick = () => {
    const url = URL.createObjectURL(new Blob([a.content], { type: 'text/plain;charset=utf-8' }));
    const l = document.createElement('a');
    l.href = url; l.download = a.title; l.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };
  if (a.chatId) $('#aChat').onclick = () => openChat(a.chatId).catch(() => toast(t('art.chatGone'), true));
  $('#aDel').onclick = async () => {
    if (!confirm(t('art.confirmDel', { name: a.title }))) return;
    await api(`/api/artifacts/${a.id}`, { method: 'DELETE' });
    S.artifact = null;
    v.innerHTML = `<div class="empty">${t('art.deleted')}</div>`;
    renderArtifacts();
  };
  renderArtifacts();
}

// ---------------- memory ----------------
async function renderMemory() {
  $('#memExportAuto').checked = S.st?.settings?.memoryExport !== false;
  const items = await api('/api/memory');
  items.sort((a, b) => (a.status === 'pending' ? -1 : 0) - (b.status === 'pending' ? -1 : 0) || b.created - a.created);
  const box = $('#memoryList');
  box.innerHTML = items.length ? '' : `<div class="muted">${t('mem.empty')}</div>`;
  for (const m of items) {
    const el = document.createElement('div');
    el.className = `mem ${m.status}`;
    el.innerHTML = `<div class="body">
        <span class="pill ${m.status}">${m.status === 'pending' ? t('mem.pending') : t('mem.active')}</span><span class="pill">${t('type.' + m.type)}</span><span class="pill">${m.scope === 'global' ? t('mem.allProjects') : esc(projName(m.projectId))}</span>
        <div>${esc(m.text)}</div>
        <div class="tags">${t('mem.keywords')}: ${esc((m.keywords || []).join(', ') || '—')} · ${t('mem.used', { n: m.uses || 0 })}</div>
      </div>
      <div class="acts">
        ${m.status === 'pending' ? `<button data-a="approve" class="primary">${t('mem.approve')}</button>` : ''}
        <button data-a="edit" class="icon-btn" title="${esc(t('mem.edit'))}">${svgIcon('pencil')}</button>
        <button data-a="scope" class="icon-btn" title="${esc(t('mem.toggleScope'))}">${svgIcon('swap')}</button>
        <button data-a="del" class="ghost danger" title="${esc(t('delete'))}">${t('delete')}</button>
      </div>`;
    el.querySelector('.acts').onclick = async e => {
      const a = e.target.closest('button')?.dataset.a;
      if (!a) return;
      if (a === 'approve') await api(`/api/memory/${m.id}`, { method: 'PATCH', body: { status: 'approved' } });
      if (a === 'del') await api(`/api/memory/${m.id}`, { method: 'DELETE' });
      if (a === 'scope') await api(`/api/memory/${m.id}`, { method: 'PATCH', body: { scope: m.scope === 'global' ? 'project' : 'global' } });
      if (a === 'edit') {
        const text = await ask(t('mem.editPrompt'), m.text);
        if (text == null) return;
        const kw = await ask(t('mem.kwPrompt'), (m.keywords || []).join(', '));
        await api(`/api/memory/${m.id}`, { method: 'PATCH', body: { text, keywords: (kw || '').split(',').map(s => s.trim()).filter(Boolean) } });
      }
      renderMemory();
      loadState();
    };
    box.appendChild(el);
  }
}

// ---------------- settings ----------------
function renderSettings() {
  const c = S.st.connections;
  $('#uiLang').value = S.st.settings.uiLang || 'th';
  $('#replyLang').value = S.st.settings.replyLang || 'auto';
  $('#researchVia').value = S.st.settings.researchVia || 'gemini-app';
  $('#stClaude').innerHTML = c.claudeCli ? `<span class="ok">${t('found')}</span> <small class="muted">${esc(c.claudeCli)}</small>` : `<span class="bad">${t('notFound.claude')}</span>`;
  $('#stChatgpt').innerHTML = c.chatgpt ? `<span class="ok">${t('found')}</span> <small class="muted">${esc(c.chatgpt)} · ${t('chatgptNote')}</small>` : `<span class="bad">${t('notFound.chatgpt')}</span>`;
  $('#stAgy').innerHTML = c.agy ? `<span class="ok">${t('found')}</span> <small class="muted">${esc(c.agy)} · ${t('agyCost')}</small>` : `<span class="bad">${t('notFound.agy')}</span>`;
  $('#geminiKey').value = '';
  $('#geminiKey').placeholder = c.geminiKey ? t('keySaved', { k: c.geminiKey }) : 'AIza…';
  $('#delGeminiKey').classList.toggle('hidden', !c.geminiKey);
  $('#failover').checked = S.st.settings.failover;
  $('#cooldown').value = S.st.settings.cooldownMinutes;
  if ($('#computerControl')) $('#computerControl').checked = Boolean(S.st.settings.computerControl);
  if ($('#computerPlugins')) $('#computerPlugins').checked = S.st.settings.computerPlugins !== false;
  if ($('#computerStatus')) {
    api('/api/computer/status').then(cs => {
      const parts = [
        `${t('set.computerApps')}: ${cs.appCount}`,
        cs.spss ? 'SPSS ✓' : 'SPSS —',
        `${t('set.computerWin')}: ${cs.windows}`,
        `${t('set.computerMcp')}: ${cs.plugins.length ? cs.plugins.join(', ') : '—'}`,
      ];
      $('#computerStatus').textContent = parts.join(' · ');
    }).catch(() => {});
  }
  const st = S.st.storage;
  $('#stStorage').innerHTML = st.kind === 'drive'
    ? `<b>${t('storage.drive')}</b>${HEALTH_BAD.has(st.health?.state) ? `<span class="bad">${esc(st.health.notice || st.health.message)}</span>` : `<span class="ok">${t('storage.driveOk')}</span>`}<small class="muted">${esc(healthLine(st.health))}${st.health?.outbox ? ` · คิว: ${esc(st.health.outboxDir)}` : ''}</small>`
    : `<b>${t('storage.local')}</b><small class="muted">${esc(st.localDir)}</small>`;
  $('#driveConnectBox').classList.toggle('hidden', st.kind === 'drive');
  $('#driveDisconnect').classList.toggle('hidden', st.kind !== 'drive');
  $('#driveClientId').value = S.st.settings.driveClientId || '';
  if (window.velo && typeof renderLocalSettings === 'function') renderLocalSettings();
}
$('#uiLang').onchange = async e => {
  await api('/api/settings', { method: 'POST', body: { uiLang: e.target.value } });
  S.lang = e.target.value;
  applyI18n();
  await loadState();
  renderChat();
  renderSettings();
};
$('#replyLang').onchange = e => saveSetting({ replyLang: e.target.value });
$('#researchVia').onchange = e => saveSetting({ researchVia: e.target.value });
$('#saveGeminiKey').onclick = async () => {
  const key = $('#geminiKey').value.trim();
  if (!key) return toast(t('keyNeed'), true);
  $('#saveGeminiKey').disabled = true;
  try {
    const r = await api('/api/settings/gemini-key', { method: 'POST', body: { key } });
    toast(t('keyOk', { n: r.models }));
    await loadState();
    renderSettings();
  } catch (e) { toast(e.message, true); }
  $('#saveGeminiKey').disabled = false;
};
$('#delGeminiKey').onclick = async () => {
  if (!confirm(t('keyDelConfirm'))) return;
  await api('/api/settings/gemini-key', { method: 'POST', body: { key: '' } });
  await loadState(); renderSettings();
};
$('#refreshConn').onclick = async () => {
  const b = $('#refreshConn');
  b.disabled = true;
  toast(t('checking'));
  try {
    await api('/api/settings/refresh', { method: 'POST' });
    await loadState(); renderSettings();
    toast(t('updated'));
  } catch (e) { toast(e.message, true); }
  b.disabled = false;
};
const saveSetting = body => api('/api/settings', { method: 'POST', body }).then(loadState).catch(e => toast(e.message, true));
$('#defaultModel').onchange = e => saveSetting({ defaultModel: e.target.value });
$('#failover').onchange = e => saveSetting({ failover: e.target.checked });
$('#cooldown').onchange = e => saveSetting({ cooldownMinutes: Math.max(1, +e.target.value || 15) });
$('#computerControl') && ($('#computerControl').onchange = e => saveSetting({ computerControl: e.target.checked }));
$('#computerPlugins') && ($('#computerPlugins').onchange = e => saveSetting({ computerPlugins: e.target.checked }));
$('#testComputerBtn') && ($('#testComputerBtn').onclick = async () => {
  const b = $('#testComputerBtn');
  b.disabled = true;
  try {
    const r = await api('/api/computer/test', { method: 'POST', body: {} });
    toast(`พร้อมใช้งาน: พบแอป ${r.appCount} ตัว · หน้าต่าง ${r.windows} · จอ ${r.screen.width}x${r.screen.height}`);
    renderSettings();
  } catch (e) { toast(e.message, true); }
  b.disabled = false;
});
$('#driveConnect').onclick = async () => {
  try {
    const r = await api('/api/drive/connect', { method: 'POST', body: { clientId: $('#driveClientId').value, clientSecret: $('#driveClientSecret').value } });
    $('#driveLink').innerHTML = `${t('drive.opened', { url: esc(r.url) })} <button id="driveCheck" class="small">${t('drive.check')}</button>`;
    $('#driveCheck').onclick = async () => {
      await loadState(); renderSettings();
      const ok = S.st.storage.kind === 'drive';
      toast(ok ? t('drive.done') : t('drive.notyet'), !ok);
    };
  } catch (e) { toast(e.message, true); }
};
$('#driveDisconnect').onclick = async () => {
  if (!confirm(t('drive.confirmDisc'))) return;
  await api('/api/drive/disconnect', { method: 'POST' });
  await loadState(); renderSettings();
};

// ---------------- views & events ----------------
function showView(v) {
  S.view = v;
  for (const s of document.querySelectorAll('.view')) s.classList.toggle('hidden', s.id !== `view-${v}`);
  for (const b of document.querySelectorAll('.nav')) b.classList.toggle('active', b.dataset.view === v);
  if (v === 'artifacts') renderArtifacts();
  if (v === 'assistant') renderAssistant();
  if (typeof wsLayout === 'function') requestAnimationFrame(wsLayout); // ซ่อน/แสดงช่องเว็บตามหน้าที่เปิด
  if (v === 'memory') renderMemory();
  if (v === 'settings') renderSettings();
  if (v === 'conductor' && typeof renderConductor === 'function') renderConductor();
}
for (const b of document.querySelectorAll('.nav')) b.onclick = () => showView(b.dataset.view);

// แถบข้างพับได้ (จำค่าไว้ในเครื่อง) — ปุ่มในแถบข้าง / ปุ่มมุมซ้ายบนตอนพับ / Ctrl+\
function setSidebar(collapsed) {
  document.body.classList.toggle('sb-collapsed', collapsed);
  try { localStorage.setItem('velo.sbCollapsed', collapsed ? '1' : '0'); } catch { /* ignore */ }
  if (typeof wsLayout === 'function') requestAnimationFrame(wsLayout); // ช่องแอปที่ Dock ต้องขยับตามพื้นที่ใหม่
}
try { if (localStorage.getItem('velo.sbCollapsed') === '1') document.body.classList.add('sb-collapsed'); } catch { /* ignore */ }
$('#sbToggle').onclick = () => setSidebar(true);
$('#sbOpen').onclick = () => setSidebar(false);
document.addEventListener('keydown', e => {
  if (e.ctrlKey && !e.shiftKey && !e.altKey && (e.code === 'Backslash' || e.key === '\\')) { e.preventDefault(); /* ใช้ตำแหน่งปุ่ม — แป้นภาษาไทยปุ่มนี้คือ ฃ */ setSidebar(!document.body.classList.contains('sb-collapsed')); }
});

$('#newChatBtn').onclick = () => newChat().catch(e => toast(e.message, true));
$('#newProjectBtn').onclick = async () => {
  const name = await ask(t('newProjectPrompt'));
  if (!name?.trim()) return;
  const p = await api('/api/projects', { method: 'POST', body: { name } });
  S.project = p.id;
  S.expanded.add(p.id);
  await loadState();
};
$('#sendBtn').onclick = send;
$('#stopBtn').onclick = () => S.chat && api(`/api/chats/${S.chat.id}/stop`, { method: 'POST' });
$('#input').addEventListener('input', autoGrow);
$('#input').addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
});
$('#modelSelect').onchange = e => {
  S.model = e.target.value;
  localStorage.setItem('velo.model', S.model);
  updateHint();
};

// แนบไฟล์ / ภาพ (ปุ่มคลิก, ลากวาง, Ctrl+V, แคปจอ)
$('#attachBtn') && ($('#attachBtn').onclick = () => $('#fileAttachInput').click());
$('#screenCapBtn') && ($('#screenCapBtn').onclick = captureScreen);
$('#fileAttachInput') && ($('#fileAttachInput').onchange = e => {
  if (e.target.files?.length) handleFiles(e.target.files);
  e.target.value = '';
});

async function captureScreenTo(targetArray = S.attachments, onUpdate = renderAttachList) {
  if (navigator.clipboard?.read) {
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imgType = item.types.find(t => t.startsWith('image/'));
        if (imgType) {
          const blob = await item.getType(imgType);
          const att = await parseFileAttachment(new File([blob], `screenshot-${Date.now()}.png`, { type: imgType }));
          if (att) {
            targetArray.push(att);
            onUpdate?.();
            toast(t('capSuccess'));
            return;
          }
        }
      }
    } catch { /* ignored */ }
  }
  if (navigator.mediaDevices?.getDisplayMedia) {
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: { cursor: 'always' }, audio: false });
      const track = stream.getVideoTracks()[0];
      const video = document.createElement('video');
      video.srcObject = stream;
      await video.play();
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(video, 0, 0);
      track.stop();
      const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
      const base64 = dataUrl.split(',')[1];
      targetArray.push({
        name: `screen-${new Date().toTimeString().slice(0, 8).replace(/:/g, '')}.jpg`,
        type: 'image/jpeg',
        size: Math.round(base64.length * 0.75),
        data: base64,
        preview: dataUrl,
        isImage: true,
      });
      onUpdate?.();
      toast(t('capSuccess'));
      return;
    } catch (err) {
      if (err.name === 'NotAllowedError') return;
    }
  }
  toast('กดปุ่ม Win + Shift + S เพื่อแคปจอ แล้วกด Ctrl+V เพื่อวางภาพ');
}

async function captureScreen() {
  return captureScreenTo(S.attachments, renderAttachList);
}
$('#attachList') && ($('#attachList').onclick = e => {
  const btn = e.target.closest('[data-att-del]');
  if (btn) {
    const idx = +btn.dataset.attDel;
    S.attachments.splice(idx, 1);
    renderAttachList();
  }
});
$('#messages').addEventListener('click', e => {
  const img = e.target.closest('.msg-att-img');
  if (img) showImageModal(img.src, img.alt || img.title || 'Image');
});
const dropZone = $('.composer-box');
if (dropZone) {
  dropZone.addEventListener('dragover', e => { e.preventDefault(); dropZone.classList.add('drag-over'); });
  dropZone.addEventListener('dragleave', e => { e.preventDefault(); dropZone.classList.remove('drag-over'); });
  dropZone.addEventListener('drop', e => {
    e.preventDefault();
    dropZone.classList.remove('drag-over');
    if (e.dataTransfer.files?.length) handleFiles(e.dataTransfer.files);
  });
}
window.addEventListener('paste', e => {
  const items = e.clipboardData?.items;
  if (!items) return;
  const files = [];
  for (const item of items) {
    if (item.kind === 'file') {
      const f = item.getAsFile();
      if (f) files.push(f);
    }
  }
  if (!files.length) return;
  if (S.view === 'chat') {
    handleFiles(files);
  } else if (S.view === 'assistant' && !AS.task && typeof handleAsFiles === 'function') {
    handleAsFiles(files);
  }
});
$('#chatTitle').ondblclick = async () => {
  if (!S.chat) return;
  const title = await ask(t('chatNamePrompt'), chatTitle(S.chat.title));
  if (!title?.trim()) return;
  await api(`/api/chats/${S.chat.id}`, { method: 'PATCH', body: { title } });
  S.chat.title = title;
  renderChat();
  loadState();
};
$('#deleteChatBtn').onclick = async () => {
  if (!S.chat || !confirm(t('confirmDelChat', { name: chatTitle(S.chat.title) }))) return;
  await api(`/api/chats/${S.chat.id}`, { method: 'DELETE' });
  S.chat = null;
  renderChat();
  loadState();
};
$('#learnBtn').onclick = async () => {
  if (!S.chat) return;
  const b = $('#learnBtn');
  b.disabled = true;
  b.textContent = t('learning');
  try {
    const r = await api(`/api/chats/${S.chat.id}/learn`, { method: 'POST' });
    toast(r.added ? t('learnResult', { n: r.added }) : t('learnNone'));
    loadState();
  } catch (e) { toast(e.message, true); }
  b.disabled = false;
  b.textContent = t('learn');
};
$('#addMemoryBtn').onclick = async () => {
  const text = await ask(t('mem.addPrompt'));
  if (!text?.trim()) return;
  const kw = await ask(t('mem.addKwPrompt'), '');
  const keywords = (kw || '').split(',').map(s => s.trim()).filter(Boolean);
  await api('/api/memory', { method: 'POST', body: { text, keywords, type: keywords.length ? 'fact' : 'preference', scope: 'global' } });
  renderMemory();
};

// heartbeat: บอกเซิร์ฟเวอร์ว่าหน้าต่างยังเปิดอยู่ (ปิดหน้าต่าง ~3 นาที → เซิร์ฟเวอร์ปิดตัวเอง)
const ping = () => fetch('/api/ping', { method: 'POST' }).catch(() => {});
ping();
setInterval(ping, 20_000);
setInterval(() => { if (!S.busy) loadState().then(ensureTools).catch(() => {}); }, 60_000);
// แถบเครื่องมือว่าง (โหลดสถานะครั้งแรกไม่สำเร็จ / วาดไม่ทัน) → วาดใหม่
function ensureTools() { if (window.velo && typeof renderTools === 'function' && !$('#toolsGrid')?.children.length) renderTools(); }

applyI18n();
loadState().then(() => {
  applyI18n();
  if (window.velo && typeof renderTools === 'function') { renderTools(); seedTools(); }
  if (window.velo && typeof wsRestore === 'function') wsRestore();
  // เปิดโปรแกรม = เริ่มที่หน้าแชทใหม่เสมอ (แชทเก่ายังอยู่ในแถบด้านซ้าย กดเปิดได้)
  S.chat = null;
  S.project = 'general';
  showView('chat');
  renderChat();
  $('#input').focus();
}).catch(e => {
  toast(t('serverDown') + e.message, true);
  // เซิร์ฟเวอร์ยังไม่พร้อมตอนเปิดหน้าต่าง → ลองโหลดใหม่ แล้ววาดแถบเครื่องมือ/กู้ช่องให้
  setTimeout(() => loadState().then(() => { ensureTools(); if (window.velo && typeof wsRestore === 'function') wsRestore(); }).catch(() => {}), 3000);
});

// ---------- ส่งออกความจำให้ Claude Code / Antigravity ----------
$('#memExportBtn').onclick = async () => {
  const r = await api('/api/memory/export', { method: 'POST' });
  toast(r.count ? t('mem.exported', { n: r.count, apps: r.targets.map(x => x.app).join(', ') }) : t('mem.exportNone'));
};
$('#memExportAuto').onchange = e => api('/api/settings', { method: 'POST', body: { memoryExport: e.target.checked } }).then(loadState);
