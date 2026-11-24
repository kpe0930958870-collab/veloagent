// VeloAgent — ช่องแอป (เว็บ / Terminal) ในหน้าต่างเดียว
// โหมด "สไลด์" (ค่าเริ่มต้น): ช่องหลักใหญ่ 1 ช่อง + แถบภาพย่อด้านล่างแบบเลือกหน้าสไลด์ใน Canva — กดภาพย่อเพื่อสลับ
// โหมด "ตาราง": เห็นทุกช่องพร้อมกัน กด "ขยาย" ช่องไหน ช่องนั้นกว้าง ~70%
// หน้าผู้ช่วยอัจฉริยะแสดงเฉพาะช่องของงานที่เลือก / หน้าพื้นที่ทำงานแสดงทุกช่อง
const WS = { panes: [], active: {}, expanded: {}, seq: 0, host: null, mode: localStorage.getItem('velo.wsMode') || 'slides' };
const HAS_VELO = Boolean(window.velo);
const STRIP_H = 124;

const ICON = {
  claude: '/icons/claude.png',
  gemini: '/icons/gemini.png',
  aistudio: '/icons/aistudio.png',
  antigravity: '/icons/antigravity.png',
  terminal: '/icons/terminal.png',
};

function presets() {
  return {
    aistudio: { type: 'web', title: 'AI Studio', url: 'https://aistudio.google.com/', iconSrc: ICON.aistudio },
    powershell: { type: 'term', title: 'Terminal', file: 'powershell.exe', args: ['-NoLogo'], iconSrc: ICON.terminal },
  };
}

function iconFor(spec) {
  if (spec.iconSrc) return spec.iconSrc;
  if (spec.app && ICON[spec.app]) return ICON[spec.app];
  const u = spec.url || '';
  if (/claude\.ai/.test(u) || /claude/i.test(spec.title || '')) return ICON.claude;
  if (/aistudio/.test(u)) return ICON.aistudio;
  if (/gemini/.test(u) || /gemini/i.test(spec.title || '')) return ICON.gemini;
  if (/agy|antigravity/i.test(`${spec.file || ''} ${spec.title || ''}`)) return ICON.antigravity;
  if (spec.type === 'term') return ICON.terminal;
  return '';
}
const iconImg = (src, cls = 'ic') => (src ? `<img class="${cls}" src="${esc(src)}" alt="">` : `<span class="${cls}">◻</span>`);

const scopeKey = () => (S.view === 'assistant' ? `task:${AS.task?.id || '-'}` : 'all');

function wsSave() {
  try {
    localStorage.setItem('velo.ws', JSON.stringify(WS.panes.filter(p => p.type === 'web' || p.type === 'dock').map(p => ({ type: p.type, app: p.app, folder: p.folder, path: p.path, name: p.name, title: p.title, url: p.url, iconSrc: p.iconSrc, taskId: p.taskId, role: p.role }))));
  } catch { /* ignore */ }
}

function wsFind(taskId, role) {
  return WS.panes.find(p => p.taskId === taskId && p.role === role);
}

async function wsAdd(spec, { activate = true, restoring = false } = {}) {
  if (!HAS_VELO) { toast(t('ws.needApp'), true); return null; }
  const id = `p${++WS.seq}`;
  const pane = { id, ...spec, iconSrc: iconFor(spec) };
  WS.panes.push(pane);
  buildPaneEl(pane);
  if (activate) {
    WS.active[pane.taskId ? `task:${pane.taskId}` : 'all'] = id;
    WS.active[scopeKey()] = id;
  }
  if (pane.type === 'web') {
    await velo.web.open(id, pane.url);
  } else if (pane.type === 'dock') {
    pane.body.innerHTML = `<div class="dock-wait">${iconImg(pane.iconSrc, 'ic-l')}<div>${esc(t('ws.dockOpening'))}</div></div>`;
    wsSave();
    wsLayout();
    const r = await velo.dock.open(id, { app: pane.app, folder: pane.folder, kickoff: pane.kickoff, path: pane.path, name: pane.name });
    if (!r.ok) {
      pane.body.innerHTML = `<div class="dock-wait">${iconImg(pane.iconSrc, 'ic-l')}<div class="bad">${esc(t('ws.dockFail'))}</div><small class="muted">${esc(r.error || '')}</small></div>`;
      if (!restoring) toast(t('ws.dockFail'), true);
      return pane;
    }
    pane.docked = true;
    pane.justOpened = Date.now();
    if (r.title) pane.el.querySelector('.tt').textContent = r.title.slice(0, 60);
  } else {
    pane.xterm = new Terminal({ fontFamily: 'JetBrains Mono, Cascadia Mono, Consolas, monospace', fontSize: 13, cursorBlink: true, cursorStyle: 'block', theme: { background: '#080B12', foreground: '#E2E8F0', cursor: '#60A5FA', cursorAccent: '#080B12', selectionBackground: '#3B82F655', black: '#111827', red: '#d9634e', green: '#9cc070', yellow: '#e0b54a', blue: '#7f9fd4', magenta: '#a593c6', cyan: '#8fb0cc', white: '#CBD5E1', brightBlack: '#64748B', brightRed: '#ee7a64', brightGreen: '#b3d488', brightYellow: '#f0c860', brightBlue: '#99b6e4', brightMagenta: '#bba9da', brightCyan: '#a9c6de', brightWhite: '#F8FAFC' }, scrollback: 5000 });
    pane.fit = new FitAddon.FitAddon();
    pane.xterm.loadAddon(pane.fit);
    pane.xterm.open(pane.body);
    pane.xterm.onData(d => velo.term.write(id, d));
    // จัดช่องให้เสร็จและวัดขนาดจริงก่อน แล้วค่อยเริ่มโปรแกรม — โปรแกรมเต็มจอ (เช่น agy) จะได้วาดหน้าจอถูกขนาดตั้งแต่แรก
    wsLayout();
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    try { pane.fit.fit(); } catch { /* not visible */ }
    pane.xterm.onResize(({ cols, rows }) => { clearTimeout(pane.rz); pane.rz = setTimeout(() => velo.term.resize(id, cols, rows), 60); });
    await velo.term.open(id, { file: pane.file, args: pane.args, cwd: pane.cwd, cols: pane.xterm.cols || 100, rows: pane.xterm.rows || 30 });
    setTimeout(() => { try { pane.fit.fit(); velo.term.resize(id, pane.xterm.cols, pane.xterm.rows); } catch { /* ignore */ } pane.xterm.focus(); }, 400);
    pane.body.addEventListener('mousedown', () => setTimeout(() => pane.xterm.focus(), 0));
    if (/agy/i.test(pane.file || '')) toast(t('ws.agyHint'));
  }
  wsSave();
  wsLayout();
  return pane;
}

function buildPaneEl(pane) {
  const el = document.createElement('div');
  el.className = `pane pane-${pane.type}`;
  el.innerHTML = `<div class="pane-head">
      <span class="pane-title">${iconImg(pane.iconSrc)} <span class="tt">${esc(pane.title)}</span></span>
      ${pane.ide ? `<button data-a="ide" title="${esc(t('ws.openIde'))}">${iconImg(ICON.antigravity, 'ic-s')} IDE</button>` : ''}
      <button data-a="expand" class="exp"></button>
      ${pane.type === 'dock' ? `<span class="zoom"><button data-a="dzout" title="${esc(t('ws.zoomOut'))}">−</button><button data-a="dzreset" class="zpct" title="${esc(t('ws.zoomReset'))}">Aa</button><button data-a="dzin" title="${esc(t('ws.zoomIn'))}">+</button></span>` : ''}
      ${pane.type === 'web' ? `<span class="zoom"><button data-a="zout" title="${esc(t('ws.zoomOut'))}">−</button><button data-a="zauto" class="zpct" title="${esc(t('ws.zoomAuto'))}">100%</button><button data-a="zin" title="${esc(t('ws.zoomIn'))}">+</button></span>
      <button data-a="back" title="${esc(t('ws.back'))}">←</button><button data-a="reload" title="${esc(t('ws.reload'))}">⟳</button>` : ''}
      <button data-a="close" title="${esc(t('ws.close'))}">✕</button>
    </div><div class="pane-body"></div>`;
  pane.el = el;
  pane.body = el.querySelector('.pane-body');
  const head = el.querySelector('.pane-head');
  head.onclick = e => {
    const a = e.target.closest('button')?.dataset.a;
    if (a === 'expand') wsToggleExpand(pane.id);
    if (a === 'grid') wsSetMode(WS.mode === 'slides' ? 'grid' : 'slides');
    if (a === 'close') wsClose(pane.id);
    if (a === 'reload') velo.web.nav(pane.id, 'reload');
    if (a === 'back') velo.web.nav(pane.id, 'back');
    if (a === 'zin') velo.web.zoom(pane.id, 'in');
    if (a === 'dzin') velo.dock.zoom(pane.id, 'in');
    if (a === 'dzout') velo.dock.zoom(pane.id, 'out');
    if (a === 'dzreset') velo.dock.zoom(pane.id, 'reset');
    if (a === 'zout') velo.web.zoom(pane.id, 'out');
    if (a === 'zauto') velo.web.zoom(pane.id, 'auto').then(() => wsLayout());
    if (a === 'ide') velo.app.openIde(pane.cwd || '').then(ok => toast(ok ? t('ws.ideOpened') : t('ws.noIde'), !ok));
  };
  head.ondblclick = e => { if (!e.target.closest('button') && WS.mode === 'grid') wsToggleExpand(pane.id); };
  $('#wsGrid').appendChild(el);
}

function wsToggleExpand(id) {
  const k = scopeKey();
  WS.expanded[k] = WS.expanded[k] === id ? null : id;
  wsLayout();
}

async function wsActivate(id) {
  const k = scopeKey();
  const cur = WS.panes.find(p => p.id === WS.active[k]);
  if (cur?.type === 'web' || cur?.docked) await snapThumb(cur); // เก็บภาพย่อของช่องเดิมก่อนสลับ
  WS.active[k] = id;
  wsLayout();
  const p = WS.panes.find(x => x.id === id);
  if (p?.xterm) setTimeout(() => p.xterm.focus(), 50); // พิมพ์ใน Terminal ได้ทันที
}

function wsSetMode(mode) {
  WS.mode = mode;
  try { localStorage.setItem('velo.wsMode', mode); } catch { /* ignore */ }
  wsLayout();
}

async function wsClose(id) {
  const i = WS.panes.findIndex(p => p.id === id);
  if (i < 0) return;
  const p = WS.panes[i];
  if (p.type === 'web') await velo.web.close(id);
  else if (p.type === 'dock') await velo.dock.close(id);
  else { await velo.term.kill(id); p.xterm?.dispose(); }
  p.el.remove();
  WS.panes.splice(i, 1);
  for (const m of [WS.expanded, WS.active]) for (const k of Object.keys(m)) if (m[k] === id) m[k] = null;
  wsSave();
  wsLayout();
}

async function snapThumb(p) {
  const img = await (p.type === 'dock' ? velo.dock.capture(p.id) : velo.web.capture(p.id)).catch(() => null);
  if (img) p.thumb = img;
}

function termThumb(p) {
  try {
    const b = p.xterm.buffer.active;
    const lines = [];
    for (let i = Math.max(0, b.length - 9); i < b.length; i++) lines.push(b.getLine(i)?.translateToString(true) || '');
    return lines.join('\n').trimEnd();
  } catch { return ''; }
}

// โหมดตาราง: ตารางเท่าๆ กัน / ขยายช่องไหน ช่องนั้นกว้าง ~70%
function gridRects(n, W, H, expandedIdx) {
  const g = 6;
  const rects = [];
  if (n === 0) return rects;
  if (expandedIdx >= 0 && n > 1) {
    const bw = Math.round(W * 0.7);
    const others = n - 1;
    const rh = (H - g * (others - 1)) / others;
    let k = 0;
    for (let i = 0; i < n; i++) {
      if (i === expandedIdx) { rects.push({ x: 0, y: 0, w: bw, h: H }); continue; }
      rects.push({ x: bw + g, y: k * (rh + g), w: W - bw - g, h: rh });
      k++;
    }
    return rects;
  }
  const cols = n === 1 ? 1 : n <= 4 ? 2 : 3;
  const rows = Math.ceil(n / cols);
  const rh = (H - g * (rows - 1)) / rows;
  for (let i = 0; i < n; i++) {
    const r = Math.floor(i / cols);
    const inRow = r === rows - 1 ? n - r * cols : cols;
    const c = i - r * cols;
    const cw = (W - g * (inRow - 1)) / inRow;
    rects.push({ x: c * (cw + g), y: r * (rh + g), w: cw, h: rh });
  }
  return rects;
}

// ย้ายกริด + แถบภาพย่อ ไปอยู่ในหน้าที่กำลังเปิด
function wsMount() {
  const host = S.view === 'assistant' ? $('#asPaneHost') : S.view === 'workspace' ? $('#wsPaneHost') : null;
  if (host && WS.host !== host) {
    host.appendChild($('#wsGrid'));
    host.appendChild($('#wsStrip'));
    host.appendChild($('#wsEmpty'));
    WS.host = host;
  }
  return host;
}

function renderStrip(shown, activeId) {
  const strip = $('#wsStrip');
  const show = WS.mode === 'slides' && shown.length > 0;
  strip.classList.toggle('hidden', !show);
  if (!show) return;
  strip.innerHTML = shown.map((p, i) => {
    const inner = p.type !== 'term'
      ? (p.thumb ? `<img class="thumb-img" src="${p.thumb}" alt="">` : `<div class="thumb-ph">${iconImg(p.iconSrc, 'ic-l')}</div>`)
      : (termThumb(p) ? `<pre class="thumb-term">${esc(termThumb(p))}</pre>` : `<div class="thumb-ph">${iconImg(p.iconSrc, 'ic-l')}</div>`);
    return `<div class="thumb ${p.id === activeId ? 'active' : ''}" data-id="${p.id}" title="${esc(p.title)}">
      <div class="thumb-view">${inner}<span class="thumb-no">${i + 1}</span></div>
      <div class="thumb-cap">${iconImg(p.iconSrc, 'ic-s')} <span>${esc(p.el.querySelector('.tt').textContent)}</span>
        <button class="thumb-x" data-x="${p.id}" title="${esc(t('ws.close'))}">✕</button></div>
    </div>`;
  }).join('');
}

function wsLayout() {
  if (!HAS_VELO) return;
  const host = wsMount();
  const active = Boolean(host) && !document.body.classList.contains('modal-open');
  const k = scopeKey();
  const shown = !active ? [] : S.view === 'assistant' ? WS.panes.filter(p => AS.task && p.taskId === AS.task.id) : WS.panes;
  const emptyBox = $('#wsEmpty');
  emptyBox.classList.toggle('hidden', !active || shown.length > 0);
  emptyBox.querySelector('.empty').innerHTML = S.view === 'assistant' ? t(AS.task ? 'ws.emptyTask' : 'ws.emptyNoTask') : t('ws.empty');

  const slides = WS.mode === 'slides';
  if (!shown.some(p => p.id === WS.active[k])) WS.active[k] = shown[0]?.id || null;
  if (WS.expanded[k] && !shown.some(p => p.id === WS.expanded[k])) WS.expanded[k] = null;
  renderStrip(shown, WS.active[k]);
  const grid = $('#wsGrid');
  grid.style.bottom = slides && shown.length > 0 ? `${STRIP_H + 6}px` : '6px';
  const gr = grid.getBoundingClientRect();
  const exIdx = shown.findIndex(p => p.id === WS.expanded[k]);
  const rects = slides ? null : gridRects(shown.length, gr.width, gr.height, exIdx);

  const webRects = [];
  for (const p of WS.panes) {
    const i = shown.indexOf(p);
    const visible = i >= 0 && (!slides || p.id === WS.active[k]);
    if (!visible) {
      p.el.style.display = 'none';
      if (p.type === 'web' || p.docked) webRects.push({ id: p.id, visible: false, x: 0, y: 0, w: 0, h: 0 });
      continue;
    }
    const r = slides ? { x: 0, y: 0, w: gr.width, h: gr.height } : rects[i];
    p.el.style.display = '';
    Object.assign(p.el.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' });
    const isEx = !slides && p.id === WS.expanded[k];
    p.el.classList.toggle('expanded', isEx || slides);
    const exp = p.el.querySelector('.exp');
    exp.textContent = slides ? `▦ ${t('ws.gridMode')}` : isEx ? t('ws.shrinkBtn') : t('ws.expandBtn');
    exp.dataset.a = slides ? 'grid' : 'expand';
    exp.title = slides ? t('ws.gridHint') : t('ws.expand');
    if (p.type === 'web' || p.docked) {
      const b = p.body.getBoundingClientRect();
      webRects.push({ id: p.id, x: b.left, y: b.top, w: b.width, h: b.height, visible: true });
    } else if (p.fit) {
      requestAnimationFrame(() => { try { p.fit.fit(); } catch { /* ignore */ } });
    }
  }
  // โหมดตาราง: มีปุ่มกลับไปโหมดสไลด์ที่แถบเครื่องมือ
  for (const b of document.querySelectorAll('[data-add="slides"]')) b.classList.toggle('on', !slides);
  velo.web.layout(webRects);
}

// เปิด (หรือใช้ช่องเดิมของงานนี้) แล้ววางข้อความ/กดส่งให้ — เรียกจากโหมดผู้ช่วยอัจฉริยะ
async function wsLaunchSpec(spec, { autoSend = true } = {}) {

  let pane = spec.taskId && spec.role ? wsFind(spec.taskId, spec.role) : null;
  // ช่อง Terminal ที่โปรแกรมปิดไปแล้ว → ปิดช่องเก่าแล้วเปิดใหม่ (ไม่งั้นกด "เปิดใหม่" จะไม่เกิดอะไร)
  if (pane?.exited) { await wsClose(pane.id); pane = null; }
  if (!pane) pane = await wsAdd(spec);
  if (!pane) return null;
  WS.active[`task:${spec.taskId || '-'}`] = pane.id;
  wsLayout();
  if (spec.type === 'dock' && spec.paste && pane.docked) {
    // แอปที่เพิ่งเปิดต้องรอโหลดก่อน
    const wait = Math.max(0, 4000 - (Date.now() - (pane.justOpened || 0)));
    if (wait) await new Promise(r => setTimeout(r, wait));
    const r = await velo.dock.paste(pane.id, spec.paste, autoSend);
    toast(r.ok ? t(autoSend ? 'ws.sent' : 'ws.pastedIn') : t('ws.injectFail'), !r.ok);
    pane.injected = r.ok;
  } else if (spec.type === 'web' && spec.paste) {
    const before = await velo.web.readResponse(pane.id);
    pane.baseline = before?.count || 0;
    const r = await velo.web.inject(pane.id, spec.paste, autoSend);
    toast(r.ok ? t(autoSend ? 'ws.sent' : 'ws.pastedIn') : t('ws.injectFail'), !r.ok);
    if (!r.ok) await navigator.clipboard.writeText(spec.paste);
    pane.injected = r.ok;
  }
  return pane;
}

function wsInit() {
  if (!HAS_VELO) {
    $('#wsToolbar').classList.add('hidden');
    $('#wsEmpty .empty').textContent = t('ws.needApp');
    return;
  }
  document.body.classList.add('in-app');
  velo.term.onData((id, d) => WS.panes.find(p => p.id === id)?.xterm?.write(d));
  velo.term.onExit((id, code) => {
    const p = WS.panes.find(x => x.id === id);
    if (!p) return;
    p.exited = true;
    p.xterm?.write(`\r\n\x1b[90m[${t('ws.exited')} ${code}]\x1b[0m\r\n`);
  });
  velo.web.onTitle((id, title) => {
    const p = WS.panes.find(x => x.id === id);
    if (!p || !title) return;
    p.el.querySelector('.tt').textContent = title.slice(0, 60);
    const c = document.querySelector(`.thumb[data-id="${id}"] .thumb-cap span`);
    if (c) c.textContent = title.slice(0, 60);
  });
  velo.web.onUrl((id, url) => {
    const p = WS.panes.find(x => x.id === id);
    if (p) { p.url = url; wsSave(); }
  });
  velo.dock.onGone(id => {
    const p = WS.panes.find(x => x.id === id);
    if (!p) return;
    p.el.remove();
    WS.panes.splice(WS.panes.indexOf(p), 1);
    wsSave();
    wsLayout();
  });
  velo.web.onZoom((id, pct, auto) => {
    const b = WS.panes.find(x => x.id === id)?.el.querySelector('.zpct');
    if (b) { b.textContent = `${pct}%`; b.classList.toggle('manual', !auto); }
  });
  velo.web.onFavicon((id, u) => {
    const p = WS.panes.find(x => x.id === id);
    if (p && !p.iconSrc) { p.iconSrc = u; const im = p.el.querySelector('.pane-title .ic'); if (im) im.outerHTML = iconImg(u); }
  });

  // คลิกในแถบภาพย่อ: เลือกช่อง / ปิดช่อง
  $('#wsStrip').addEventListener('click', e => {
    const x = e.target.closest('[data-x]')?.dataset.x;
    if (x) { e.stopPropagation(); wsClose(x); return; }
    const id = e.target.closest('.thumb')?.dataset.id;
    if (id) wsActivate(id);
  });

  // ปุ่มเพิ่มช่อง — ในหน้าผู้ช่วย ช่องจะผูกกับงานที่เลือก
  document.addEventListener('click', async e => {
    const k = e.target.closest('[data-add]')?.dataset.add;
    if (!k) return;
    if (k === 'slides') { wsSetMode(WS.mode === 'slides' ? 'grid' : 'slides'); return; }
    const taskId = S.view === 'assistant' ? AS.task?.id : undefined;
    if (S.view === 'assistant' && !taskId) return toast(t('ws.pickTask'), true);
    if (k === 'url') {
      const u = await ask(t('ws.urlPrompt'), 'https://');
      if (u && /^https?:\/\//.test(u)) wsAdd({ type: 'web', title: u.replace(/^https?:\/\//, '').split('/')[0], url: u, taskId });
      return;
    }
    const spec = { ...presets()[k], taskId };
    if (spec.type === 'term' && taskId && AS.task?.workspace) spec.cwd = AS.task.workspace;
    if (spec.app === 'antigravity' && taskId && AS.task?.workspace) spec.folder = AS.task.workspace;
    wsAdd(spec);
  });

  // ภาพย่อของช่องที่กำลังแสดง อัปเดตทุก 5 วินาที
  setInterval(async () => {
    if (WS.mode !== 'slides' || document.body.classList.contains('modal-open')) return;
    const p = WS.panes.find(x => x.id === WS.active[scopeKey()]);
    if (!p) return;
    if (p.type === 'web' || p.docked) {
      await snapThumb(p);
      const view = document.querySelector(`.thumb[data-id="${p.id}"] .thumb-view`);
      if (view && p.thumb) {
        const img = view.querySelector('img.thumb-img');
        if (img) img.src = p.thumb;
        else view.querySelector('.thumb-ph')?.replaceWith(Object.assign(document.createElement('img'), { className: 'thumb-img', src: p.thumb }));
      }
    }
    for (const q of WS.panes) {
      if (q.type !== 'term') continue;
      const pre = document.querySelector(`.thumb[data-id="${q.id}"] .thumb-term`);
      if (pre) pre.textContent = termThumb(q);
    }
  }, 5000);

  $('#panelToggle').onclick = () => { document.body.classList.toggle('panel-collapsed'); requestAnimationFrame(wsLayout); };
  new ResizeObserver(() => wsLayout()).observe($('#asPaneHost'));
  new ResizeObserver(() => wsLayout()).observe($('#wsPaneHost'));
  window.addEventListener('resize', wsLayout);
  // (4) แอปที่ซ่อนอยู่ถูกเปิดจากทางอื่น → สลับไปที่ช่องของแอปนั้น
  velo.dock.onSurface(async id => {
    const p = WS.panes.find(x => x.id === id);
    if (!p) return;
    if (p.taskId && S.st?.tasks?.some(x => x.id === p.taskId)) {
      if (AS.task?.id !== p.taskId) await openTask(p.taskId);
      showView('assistant');
    } else showView('workspace');
    WS.active[scopeKey()] = id;
    wsLayout();
  });

  // (8) กล่องยืนยัน (confirm) ต้องไม่ไปอยู่หลังหน้าต่างแอป → ซ่อนแอปชั่วคราวระหว่างถาม
  const nativeConfirm = window.confirm.bind(window);
  window.confirm = msg => {
    document.body.classList.add('modal-open');
    wsLayout();
    try { return nativeConfirm(msg); } finally { document.body.classList.remove('modal-open'); wsLayout(); }
  };
}

// กู้ช่องที่เปิดค้างไว้ครั้งก่อน — เรียกหลังโหลดข้อมูลงานแล้ว
async function wsRestore() {
  if (!HAS_VELO || WS.restored) return;
  WS.restored = true;
  await velo.reset(); // ล้างช่อง/หน้าต่างที่ค้างในโปรแกรมหลัก (เช่น หลังกด Ctrl+R)
  let saved = [];
  try { saved = JSON.parse(localStorage.getItem('velo.ws') || '[]'); } catch { /* ignore */ }
  const tasks = new Set((S.st?.tasks || []).map(x => x.id));
  for (const s of saved) {
    if ((s.type || 'web') === 'web' && /claude\.ai|gemini\.google\.com/.test(s.url || '')) continue; // ช่องเว็บแบบเก่า
    if (s.taskId && !tasks.has(s.taskId)) continue; // งานถูกลบไปแล้ว
    await wsAdd({ type: 'web', ...s }, { activate: false, restoring: true }); // ทีละช่อง
  }
  wsSave();
}

wsInit();
