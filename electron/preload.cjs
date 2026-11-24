// VeloAgent — สะพานระหว่างหน้าจอกับโปรแกรมหลัก (เปิดให้เฉพาะหน้า VeloAgent)
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('velo', {
  reset: () => ipcRenderer.invoke('app:reset'),
  web: {
    open: (id, url) => ipcRenderer.invoke('web:open', id, url),
    close: id => ipcRenderer.invoke('web:close', id),
    nav: (id, action) => ipcRenderer.invoke('web:nav', id, action),
    layout: rects => ipcRenderer.send('web:layout', rects),
    inject: (id, text, autoSend) => ipcRenderer.invoke('web:inject', id, text, autoSend),
    readText: id => ipcRenderer.invoke('web:readText', id),
    readResponse: id => ipcRenderer.invoke('web:readResponse', id),
    capture: id => ipcRenderer.invoke('web:capture', id),
    zoom: (id, action) => ipcRenderer.invoke('web:zoom', id, action),
    onZoom: cb => ipcRenderer.on('web:zoom', (_e, id, pct, auto) => cb(id, pct, auto)),
    onFavicon: cb => ipcRenderer.on('web:favicon', (_e, id, u) => cb(id, u)),
    onTitle: cb => ipcRenderer.on('web:title', (_e, id, t) => cb(id, t)),
    onUrl: cb => ipcRenderer.on('web:url', (_e, id, u) => cb(id, u)),
  },
  app: {
    openIde: dir => ipcRenderer.invoke('app:openIde', dir),
    attention: (title, body) => ipcRenderer.invoke('app:attention', title, body),
  },
  dock: {
    open: (id, opts) => ipcRenderer.invoke('dock:open', id, opts),
    close: id => ipcRenderer.invoke('dock:close', id),
    paste: (id, text, autoSend) => ipcRenderer.invoke('dock:paste', id, text, autoSend),
    capture: id => ipcRenderer.invoke('dock:capture', id),
    zoom: (id, action) => ipcRenderer.invoke('dock:zoom', id, action),
    combo: (id, name) => ipcRenderer.invoke('dock:combo', id, name),
    onGone: cb => ipcRenderer.on('dock:gone', (_e, id) => cb(id)),
    onSurface: cb => ipcRenderer.on('dock:surface', (_e, id) => cb(id)),
  },
  clip: { read: () => ipcRenderer.invoke('clip:read') },
  pdf: { save: opts => ipcRenderer.invoke('pdf:save', opts) },
  docx: { save: opts => ipcRenderer.invoke('docx:save', opts) },
  apps: {
    startMenu: () => ipcRenderer.invoke('apps:startMenu'),
    icon: p => ipcRenderer.invoke('apps:icon', p),
    pickExe: () => ipcRenderer.invoke('apps:pickExe'),
    launch: spec => ipcRenderer.invoke('apps:launch', spec),
    paste: (key, text, autoSend) => ipcRenderer.invoke('apps:paste', key, text, autoSend),
  },
  term: {
    open: (id, opts) => ipcRenderer.invoke('term:open', id, opts),
    write: (id, data) => ipcRenderer.send('term:write', id, data),
    resize: (id, cols, rows) => ipcRenderer.send('term:resize', id, cols, rows),
    kill: id => ipcRenderer.invoke('term:kill', id),
    onData: cb => ipcRenderer.on('term:data', (_e, id, d) => cb(id, d)),
    onExit: cb => ipcRenderer.on('term:exit', (_e, id, code) => cb(id, code)),
  },
});
