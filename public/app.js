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
};

// ---------------- i18n ----------------
function t(key, vars = {}) {
  let s = (I18N[S.lang] || I18N.th)[key] ?? I18N.th[key] ?? key;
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
const chatTitle = title => (!title || title === 'แชทใหม่' || title === 'New chat' ? t('newChatTitle') : title);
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
      .replace(/\$\$([\s\S]+?)\$\$/g, (m, tex) => { const p = put(tex, true); return p ? `\n${p}\n` : m; })
      .replace(/\\\[([\s\S]+?)\\\]/g, (m, tex) => { const p = put(tex, true); return p ? `\n${p}\n` : m; })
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
      html += `<div class="codeblock"><div class="bar"><span>${esc(fname || lang || 'code')}</span><button data-copy="${id}">${t('copy')}</button><button data-save="${id}">💾 Artifact</button></div><pre><code>${esc(code.join('\n'))}</code></pre></div>`;
      continue;
    }
    if (!l.trim()) { flush(); i++; continue; }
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
function renderStorageInfo() {
  const s = S.st.storage;
  $('#storageInfo').innerHTML = s.kind === 'drive'
    ? `${t('storage.drive')}${s.pendingWrites ? ' · ' + t('storage.pending', { n: s.pendingWrites }) : ''}${s.lastError ? ` · <span class="bad">${t('storage.fail')}</span>` : ''}`
    : `${t('storage.local')}${s.lastError ? ` · <span class="bad">${esc(s.lastError)}</span>` : ''}`;
}
function renderSidebar() {
  const box = $('#projectList');
  box.innerHTML = '';
  for (const p of S.st.projects) {
    const chats = S.st.chats.filter(c => c.projectId === p.id);
    const open = S.expanded.has(p.id);
    const el = document.createElement('div');
    el.className = 'project' + (p.id === S.project ? ' active' : '');
    el.innerHTML = `<div class="project-name" title="${esc(t('renameHint'))}">${open ? '▾' : '▸'} 📁 ${esc(projName(p.id))}<span class="count">${chats.length}</span></div>`;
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
}

// ---------------- chat ----------------
async function openChat(id) {
  S.chat = await api(`/api/chats/${id}`);
  S.project = S.chat.projectId;
  S.expanded.add(S.project);
  showView('chat');
  renderChat();
  renderSidebar();
}
async function newChat() {
  const c = await api('/api/chats', { method: 'POST', body: { projectId: S.project } });
  S.chat = c;
  S.expanded.add(c.projectId);
  await loadState();
  showView('chat');
  renderChat();
  $('#input').focus();
}
function whoHtml(label, modelId) {
  return `<span class="dot"></span><b>${esc(label || 'AI')}</b>${modelId ? `<code class="mid" title="model id">${esc(modelId)}</code>` : ''}`;
}
function msgEl(m) {
  const el = document.createElement('div');
  el.className = `msg ${m.role} c-${m.conn || ''}`;
  if (m.role === 'user') {
    el.innerHTML = `<div class="who">${t('you')} · ${fmtTime(m.ts)}</div><div class="bubble">${esc(m.text)}</div>`;
  } else {
    const u = m.usage || {};
    el.innerHTML = `<div class="who">${whoHtml(m.label, m.modelId || m.model)}</div><div class="bubble">${md(m.text)}</div>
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
    box.innerHTML = `<div class="welcome"><img src="/icon.png" alt=""><h1>VeloAgent</h1>
      <div class="muted">${t('welcome.sub')}</div>
      <div class="tips"><div>${t('welcome.t1')}</div><div>${t('welcome.t2')}</div><div>${t('welcome.t3')}</div><div>${t('welcome.t4')}</div></div></div>`;
    updateHint();
    return;
  }
  for (const m of S.chat.messages) {
    if (m.role === 'assistant') {
      if (m.failoverFrom) box.appendChild(dividerEl(t('failoverDiv', { from: labelOfModel(m.failoverFrom), to: m.label }), true));
      const txt = modeText(m.ctx?.mode, m.label, m.ctx?.tokens);
      if (txt) box.appendChild(dividerEl(txt));
    }
    box.appendChild(msgEl(m));
  }
  box.scrollTop = box.scrollHeight;
  updateHint();
}

async function send() {
  const input = $('#input');
  const text = input.value.trim();
  if (!text || S.busy) return;
  if (!S.chat) await newChat();
  const chatId = S.chat.id;
  S.busy = true;
  setBusy(true);
  input.value = '';
  autoGrow();

  const box = $('#messages');
  if (!S.chat.messages.length) box.innerHTML = '';
  S.chat.messages.push({ role: 'user', text, ts: Date.now() });
  box.appendChild(msgEl({ role: 'user', text, ts: Date.now() }));
  let live = null, liveText = '', raf = 0;
  const startLive = (label, conn, modelId) => {
    live = document.createElement('div');
    live.className = `msg assistant c-${conn}`;
    live.innerHTML = `<div class="who">${whoHtml(label, modelId)}</div><div class="bubble cursor"></div>`;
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
      body: JSON.stringify({ text, model: S.model }),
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

// ---------------- code block actions ----------------
$('#messages').addEventListener('click', async e => {
  const copy = e.target.closest('[data-copy]');
  const save = e.target.closest('[data-save]');
  if (copy) {
    await navigator.clipboard.writeText(S.codes.get(+copy.dataset.copy)?.code || '');
    toast(t('copied'));
  } else if (save) {
    const c = S.codes.get(+save.dataset.save);
    if (!c) return;
    const title = await ask(t('art.namePrompt'), c.fname || `${chatTitle(S.chat?.title)}.${c.lang || 'txt'}`);
    if (!title) return;
    await api('/api/artifacts', { method: 'POST', body: { projectId: S.chat?.projectId || S.project, chatId: S.chat?.id, title, lang: c.lang, content: c.code } });
    save.textContent = t('art.savedBtn');
    toast(t('art.saved', { name: title }));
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
        <span class="pill ${m.status}">${m.status === 'pending' ? t('mem.pending') : t('mem.active')}</span><span class="pill">${t('type.' + m.type)}</span><span class="pill">${m.scope === 'global' ? t('mem.allProjects') : '📁 ' + esc(projName(m.projectId))}</span>
        <div>${esc(m.text)}</div>
        <div class="tags">${t('mem.keywords')}: ${esc((m.keywords || []).join(', ') || '—')} · ${t('mem.used', { n: m.uses || 0 })}</div>
      </div>
      <div class="acts">
        ${m.status === 'pending' ? `<button data-a="approve" class="primary">${t('mem.approve')}</button>` : ''}
        <button data-a="edit" title="${esc(t('mem.edit'))}">✎</button>
        <button data-a="scope" title="${esc(t('mem.toggleScope'))}">⇄</button>
        <button data-a="del" class="ghost danger" title="${esc(t('delete'))}">🗑</button>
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
  $('#stAgy').innerHTML = c.agy ? `<span class="ok">${t('found')}</span> <small class="muted">${esc(c.agy)} · ${t('agyCost')}</small>` : `<span class="bad">${t('notFound.agy')}</span>`;
  $('#geminiKey').value = '';
  $('#geminiKey').placeholder = c.geminiKey ? t('keySaved', { k: c.geminiKey }) : 'AIza…';
  $('#delGeminiKey').classList.toggle('hidden', !c.geminiKey);
  $('#failover').checked = S.st.settings.failover;
  $('#cooldown').value = S.st.settings.cooldownMinutes;
  const st = S.st.storage;
  $('#stStorage').innerHTML = st.kind === 'drive'
    ? `<b>${t('storage.drive')}</b><span class="ok">${t('storage.driveOk')}</span>`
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
}
for (const b of document.querySelectorAll('.nav')) b.onclick = () => showView(b.dataset.view);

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
setInterval(() => { if (!S.busy) loadState().catch(() => {}); }, 60_000);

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
}).catch(e => toast(t('serverDown') + e.message, true));

// ---------- ส่งออกความจำให้ Claude Code / Antigravity ----------
$('#memExportBtn').onclick = async () => {
  const r = await api('/api/memory/export', { method: 'POST' });
  toast(r.count ? t('mem.exported', { n: r.count, apps: r.targets.map(x => x.app).join(', ') }) : t('mem.exportNone'));
};
$('#memExportAuto').onchange = e => api('/api/settings', { method: 'POST', body: { memoryExport: e.target.checked } }).then(loadState);
