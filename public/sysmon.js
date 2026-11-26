// VeloAgent — แถบแสดงสถานะฮาร์ดแวร์ (GPU / CPU / RAM) บริเวณขอบบนหน้าจอ + การ์ดดูแบบเต็ม
const SYSMON = { data: null, timer: null, modal: null };

function sysTempColor(temp) {
  if (temp == null) return 'var(--muted)';
  if (temp >= 85) return '#EF4444';
  if (temp >= 72) return '#EAB308';
  return '#22C55E';
}

function sysPctColor(pct) {
  if (pct >= 90) return '#EC4899';
  if (pct >= 70) return '#A855F7';
  return '#3B82F6';
}

function sysMiniRing(pct, color) {
  const p = Math.max(0, Math.min(100, Number(pct) || 0));
  return `<svg class="sys-mini-ring" viewBox="0 0 36 36" aria-hidden="true">
    <path class="sys-ring-bg" d="M18 3 a 15 15 0 0 1 0 30 a 15 15 0 0 1 0 -30"/>
    <path class="sys-ring-fill" style="stroke:${color}" stroke-dasharray="${p}, 100" d="M18 3 a 15 15 0 0 1 0 30 a 15 15 0 0 1 0 -30"/>
  </svg>`;
}

function sysBigRing(pct, label, color) {
  const p = Math.max(0, Math.min(100, Number(pct) || 0));
  return `<div class="sys-big-ring">
    <svg viewBox="0 0 120 120" aria-hidden="true">
      <defs>
        <linearGradient id="sysGrad_${label}" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#8B5CF6"/>
          <stop offset="100%" stop-color="#EC4899"/>
        </linearGradient>
      </defs>
      <circle class="sys-big-bg" cx="60" cy="60" r="52"/>
      <circle class="sys-big-fill" cx="60" cy="60" r="52" style="stroke:${p > 0 ? `url(#sysGrad_${label})` : color};stroke-dasharray:${(p * 3.267).toFixed(1)} 326.7"/>
    </svg>
    <div class="sys-big-center">
      <div class="sys-big-pct">${p}%</div>
      <div class="sys-big-sub">${label} Utilization</div>
    </div>
  </div>`;
}

function renderSysBar() {
  const bar = document.getElementById('sysMonitorBar');
  if (!bar) return;
  const d = SYSMON.data;
  if (!d) {
    bar.innerHTML = `<div class="sys-bar-left"><span class="sys-dot"></span><span class="sys-brand">SYSTEM</span></div><div class="sys-chips"><span class="muted">กำลังอ่านค่าฮาร์ดแวร์…</span></div>`;
    return;
  }

  const gpu = d.gpu;
  const cpu = d.cpu || { pct: 0 };
  const ram = d.ram || { pct: 0, usedGb: 0, totalGb: 0 };

  const gpuChip = gpu
    ? `<div class="sys-chip">
        ${sysMiniRing(gpu.pct, sysPctColor(gpu.pct))}
        <span class="sys-k">GPU</span>
        <span class="sys-v">${gpu.pct}%</span>
        ${gpu.temp != null ? `<span class="sys-t" style="color:${sysTempColor(gpu.temp)}">${gpu.temp}°C</span>` : ''}
      </div>`
    : `<div class="sys-chip"><span class="sys-k">GPU</span><span class="sys-sub">—</span></div>`;

  const cpuChip = `<div class="sys-chip">
    ${sysMiniRing(cpu.pct, sysPctColor(cpu.pct))}
    <span class="sys-k">CPU</span>
    <span class="sys-v">${cpu.pct}%</span>
    ${cpu.temp != null ? `<span class="sys-t" style="color:${sysTempColor(cpu.temp)}">${cpu.temp}°C</span>` : `<span class="sys-sub">${cpu.cores || ''}C</span>`}
  </div>`;

  const ramChip = `<div class="sys-chip">
    ${sysMiniRing(ram.pct, sysPctColor(ram.pct))}
    <span class="sys-k">RAM</span>
    <span class="sys-v">${ram.pct}%</span>
    <span class="sys-sub">${ram.usedGb} / ${ram.totalGb} GB</span>
  </div>`;

  const gpuName = gpu?.name ? esc(gpu.name.replace(/^NVIDIA\s+GeForce\s+/i, '')) : '';
  bar.innerHTML = `<div class="sys-bar-left">
      <span class="sys-dot"></span>
      <span class="sys-brand">SYSTEM</span>
      ${gpuName ? `<span class="sys-gpu-name">${gpuName}</span>` : ''}
    </div>
    <div class="sys-chips">${gpuChip}${cpuChip}${ramChip}</div>`;

  if (SYSMON.modal) renderSysModalBody();
}

function renderSysModalBody() {
  if (!SYSMON.modal || !SYSMON.data) return;
  const d = SYSMON.data;
  const gpu = d.gpu;
  const cpu = d.cpu || { pct: 0 };
  const ram = d.ram || { pct: 0, usedGb: 0, totalGb: 0 };

  const gpuCard = `<div class="sys-card">
    <div class="sys-card-head"><b>GPU</b>${gpu?.name ? `<span>${esc(gpu.name)}</span>` : ''}</div>
    ${sysBigRing(gpu ? gpu.pct : 0, 'GPU', '#3B82F6')}
    <div class="sys-card-foot">
      ${gpu?.temp != null ? `<div class="sys-foot-val" style="color:${sysTempColor(gpu.temp)}">${gpu.temp}°C</div><div class="sys-foot-lbl">GPU Temperature</div>` : `<div class="sys-foot-lbl">${gpu ? 'ไม่พบเซ็นเซอร์อุณหภูมิ' : 'ไม่พบ GPU ที่รองรับ'}</div>`}
      ${gpu?.vramTotalMb ? `<div class="sys-foot-extra">VRAM ${gpu.vramUsedMb} / ${gpu.vramTotalMb} MB</div>` : ''}
    </div>
  </div>`;

  const cpuCard = `<div class="sys-card">
    <div class="sys-card-head"><b>CPU</b>${cpu.cores ? `<span>${cpu.cores} Threads</span>` : ''}</div>
    ${sysBigRing(cpu.pct, 'CPU', '#8B5CF6')}
    <div class="sys-card-foot">
      ${cpu.temp != null ? `<div class="sys-foot-val" style="color:${sysTempColor(cpu.temp)}">${cpu.temp}°C</div><div class="sys-foot-lbl">CPU Temperature</div>` : `<div class="sys-foot-val" style="color:var(--text2)">${cpu.cores || '—'} Cores</div><div class="sys-foot-lbl">${esc((cpu.model || 'CPU').slice(0, 36))}</div>`}
    </div>
  </div>`;

  const ramCard = `<div class="sys-card">
    <div class="sys-card-head"><b>RAM</b><span>System Memory</span></div>
    ${sysBigRing(ram.pct, 'RAM', '#EC4899')}
    <div class="sys-card-foot">
      <div class="sys-foot-val" style="color:var(--text)">${ram.usedGb}GB / ${ram.totalGb}GB</div>
      <div class="sys-foot-lbl">Memory Usage</div>
    </div>
  </div>`;

  const body = SYSMON.modal.querySelector('.sys-modal-grid');
  if (body) body.innerHTML = gpuCard + cpuCard + ramCard;
}

function openSysModal() {
  if (SYSMON.modal) return;
  const wrap = document.createElement('div');
  wrap.className = 'modal-wrap sys-modal-wrap';
  wrap.innerHTML = `<div class="modal sys-modal">
    <div class="sys-modal-top"><b>สถานะฮาร์ดแวร์แบบเรียลไทม์</b><button class="ghost small" id="sysModalClose">✕</button></div>
    <div class="sys-modal-grid"></div>
  </div>`;
  document.body.appendChild(wrap);
  document.body.classList.add('modal-open');
  if (typeof wsLayout === 'function') wsLayout();
  SYSMON.modal = wrap;
  renderSysModalBody();

  const close = () => {
    wrap.remove();
    SYSMON.modal = null;
    document.body.classList.remove('modal-open');
    if (typeof wsLayout === 'function') wsLayout();
  };
  wrap.querySelector('#sysModalClose').onclick = close;
  wrap.onclick = e => { if (e.target === wrap) close(); };
}

async function pollSysStats() {
  clearTimeout(SYSMON.timer);
  if (!document.hidden) {
    try {
      SYSMON.data = await api('/api/system/stats');
      renderSysBar();
    } catch { /* ignore */ }
  }
  SYSMON.timer = setTimeout(pollSysStats, 2500);
}

(() => {
  const bar = document.getElementById('sysMonitorBar');
  if (!bar) return;
  bar.onclick = openSysModal;
  renderSysBar();
  pollSysStats();
  if (typeof wsLayout === 'function') setTimeout(wsLayout, 100);
})();
