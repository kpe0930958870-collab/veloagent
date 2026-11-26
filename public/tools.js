// VeloAgent — แถบเครื่องมือ: กดแล้วเปิดแอปตัวจริงในเครื่องแบบเต็มจอ + เพิ่มโปรแกรมเองได้ (เช่น Arduino IDE)
const BUILTIN_TOOLS = [
  { key: 'claude', name: 'Claude', icon: '/icons/claude.png' },
  { key: 'gemini', name: 'Gemini', icon: '/icons/gemini.png' },
  { key: 'antigravity', name: 'Antigravity IDE', icon: '/icons/antigravity.png' },
];
const TOOL_ICONS = {}; // path -> dataURL (ดึงไอคอนจริงของโปรแกรม)

function userTools() { return Array.isArray(S.st?.settings?.tools) ? S.st.settings.tools : []; }
async function saveTools(tools) { await api('/api/settings', { method: 'POST', body: { tools } }); await loadState(); renderTools(); }

async function toolIcon(p) {
  if (!TOOL_ICONS[p]) TOOL_ICONS[p] = (await velo.apps.icon(p)) || '';
  return TOOL_ICONS[p];
}

async function renderTools() {
  if (!window.velo) return;
  const grid = $('#toolsGrid');
  const items = [
    ...BUILTIN_TOOLS.map(b => ({ ...b, builtin: true })),
    ...userTools().map(u => ({ ...u, icon: TOOL_ICONS[u.path] || '' })),
  ];
  grid.innerHTML = items.map((it, i) => `<button class="tool" data-i="${i}" title="${esc(t('tools.open', { name: it.name }))}">
      ${it.icon ? `<img src="${esc(it.icon)}" alt="">` : '<span class="tool-ph">⬚</span>'}<span class="tool-name">${esc(it.name)}</span>
      ${it.builtin ? '' : `<span class="tool-x" data-rm="${esc(it.path)}" title="${esc(t('tools.remove'))}">✕</span>`}
    </button>`).join('') + `<button class="tool add" id="toolAdd" title="${esc(t('tools.add'))}"><span class="tool-ph">＋</span><span class="tool-name">${t('tools.addShort')}</span></button>`;
  grid.querySelectorAll('.tool[data-i]').forEach(b => {
    b.onclick = async e => {
      const rm = e.target.closest('[data-rm]')?.dataset.rm;
      const it = items[+b.dataset.i];
      if (rm) {
        e.stopPropagation();
        if (confirm(t('tools.confirmRemove', { name: it.name }))) saveTools(userTools().filter(u => u.path !== rm));
        return;
      }
      launchTool(it);
    };
  });
  $('#toolAdd').onclick = openToolPicker;
  // โหลดไอคอนจริงของโปรแกรมที่ผู้ใช้เพิ่ม
  for (const u of userTools()) {
    if (TOOL_ICONS[u.path]) continue;
    toolIcon(u.path).then(src => { if (src) renderTools(); });
  }
}

// กดเครื่องมือ = ดึงแอปตัวจริงเข้ามาเป็นช่อง (Dock) ในหน้าที่เปิดอยู่ — ถ้ามีช่องของแอปนี้อยู่แล้วจะสลับไปที่ช่องนั้น
async function launchTool(it) {
  if (!['assistant', 'workspace'].includes(S.view)) showView('workspace');
  const inTask = S.view === 'assistant';
  if (inTask && !AS.task) return toast(t('ws.pickTask'), true);
  const taskId = inTask ? AS.task.id : undefined;
  const app = it.builtin ? it.key : 'custom';
  const existing = WS.panes.find(p => p.type === 'dock' && (it.builtin ? p.app === app : p.path === it.path) && (!inTask || p.taskId === taskId));
  if (existing) { wsActivate(existing.id); return; }
  const spec = { type: 'dock', app, title: it.name, name: it.name, iconSrc: it.icon || undefined, taskId };
  if (!it.builtin) spec.path = it.path;
  if (it.key === 'antigravity' && inTask && AS.task.workspace) spec.folder = AS.task.workspace;
  await wsAdd(spec);
}

// กล่องเลือกโปรแกรม: รายการจากเมนู Start + ค้นหา + เลือกไฟล์ .exe เอง
async function openToolPicker() {
  const wrap = document.createElement('div');
  wrap.className = 'modal-wrap';
  wrap.innerHTML = `<div class="modal picker">
      <div class="modal-msg"><b>${t('tools.pickTitle')}</b></div>
      <input class="modal-input" id="pkSearch" placeholder="${esc(t('tools.search'))}">
      <div class="pk-list" id="pkList"><div class="muted">…</div></div>
      <div class="modal-acts"><button id="pkBrowse">${t('tools.browse')}</button><span style="flex:1"></span><button class="ghost" id="pkClose">${t('tools.close')}</button></div>
    </div>`;
  document.body.appendChild(wrap);
  document.body.classList.add('modal-open');
  if (typeof wsLayout === 'function') wsLayout();
  const close = () => { wrap.remove(); document.body.classList.remove('modal-open'); if (typeof wsLayout === 'function') wsLayout(); };
  const add = async tool => {
    if (userTools().some(u => u.path === tool.path)) { close(); return; }
    close();
    await saveTools([...userTools(), { name: tool.name, path: tool.path }]);
    toast(t('tools.added', { name: tool.name }));
  };
  $('#pkClose').onclick = close;
  wrap.onclick = e => { if (e.target === wrap) close(); };
  $('#pkBrowse').onclick = async () => { const r = await velo.apps.pickExe(); if (r) add(r); };
  const all = await velo.apps.startMenu();
  const draw = () => {
    const q = $('#pkSearch').value.trim().toLowerCase();
    const list = all.filter(a => !q || a.name.toLowerCase().includes(q)).slice(0, 80);
    $('#pkList').innerHTML = list.length
      ? list.map((a, i) => `<div class="pk-item" data-i="${i}"><img data-p="${esc(a.path)}" alt=""><span>${esc(a.name)}</span></div>`).join('')
      : `<div class="muted">${t('tools.none')}</div>`;
    $('#pkList').querySelectorAll('.pk-item').forEach(el => { el.onclick = () => add(list[+el.dataset.i]); });
    $('#pkList').querySelectorAll('img[data-p]').forEach(async img => {
      const src = await toolIcon(img.dataset.p);
      if (src) img.src = src;
      else img.style.visibility = 'hidden';
    });
  };
  $('#pkSearch').oninput = draw;
  $('#pkSearch').focus();
  draw();
}

// ครั้งแรก: ถ้าเครื่องมี Arduino IDE ใส่ไว้ในแถบให้เลย
async function seedTools() {
  if (!window.velo || S.st?.settings?.toolsSeeded) return;
  const all = await velo.apps.startMenu();
  const ard = all.find(a => /^arduino ide$/i.test(a.name)) || all.find(a => /arduino/i.test(a.name));
  const tools = userTools();
  if (ard && !tools.some(u => u.path === ard.path)) tools.push({ name: ard.name, path: ard.path });
  await api('/api/settings', { method: 'POST', body: { tools, toolsSeeded: true } });
  await loadState();
  renderTools();
}
