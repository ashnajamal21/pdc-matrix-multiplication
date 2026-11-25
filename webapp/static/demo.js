// Frontend for the PDC Flask demo. Every "Run" below sends a real POST to
// one of the four existing endpoints (/api/sequential, /api/openmp,
// /api/mpi, /api/hybrid) and renders the real response. The animation is a
// visual model of each variant's execution strategy, intentionally
// decoupled from real timing (binaries print no mid-run progress), and
// freezes/reveals the real numbers the moment the fetch resolves.

const VARIANT_COLOR = {
  sequential: '#2a78d6',
  openmp: '#eda100',
  mpi: '#1baf7a',
  hybrid: '#008300',
};
const API_PATH = {
  sequential: '/api/sequential',
  openmp: '/api/openmp',
  mpi: '/api/mpi',
  hybrid: '/api/hybrid',
};
const CELLS_PER_LANE = 16;
const MAX_CHART_RUNS = 40;

let currentVariant = 'sequential';
let phaseTimer = null;
const history = [];

function labelFor(variant) {
  return { sequential: 'Sequential', openmp: 'OpenMP', mpi: 'MPI', hybrid: 'Hybrid' }[variant] || variant;
}

function escapeHtml(s) {
  const div = document.createElement('div');
  div.textContent = s;
  return div.innerHTML;
}

function fmt(v) {
  return (v === null || v === undefined) ? '—' : v.toFixed(4);
}

function updateFieldVisibility() {
  document.querySelectorAll('.variant-only').forEach((row) => {
    const list = row.dataset.for.split(' ');
    row.style.display = list.includes(currentVariant) ? '' : 'none';
  });
}

function makeLane(label) {
  const lane = document.createElement('div');
  lane.className = 'lane';
  lane.innerHTML = `<div class="lane-label">${escapeHtml(label)}</div><div class="cells"></div>`;
  const cells = lane.querySelector('.cells');
  for (let i = 0; i < CELLS_PER_LANE; i++) {
    const cell = document.createElement('div');
    cell.className = 'cell';
    cells.appendChild(cell);
  }
  const scanner = document.createElement('div');
  scanner.className = 'scanner';
  cells.appendChild(scanner);
  return lane;
}

function stopPhaseCycle() {
  if (phaseTimer) {
    clearTimeout(phaseTimer);
    phaseTimer = null;
  }
}

function startPhaseCycle(stage) {
  const phases = [['phase-scatter', 450], ['phase-compute', 1800], ['phase-gather', 450]];
  let idx = 0;
  const tick = () => {
    stage.classList.remove('phase-scatter', 'phase-compute', 'phase-gather');
    stage.classList.add(phases[idx][0]);
    phaseTimer = setTimeout(() => {
      idx = (idx + 1) % phases.length;
      tick();
    }, phases[idx][1]);
  };
  tick();
}

function buildAnimation(variant) {
  stopPhaseCycle();
  const stage = document.getElementById('animation-stage');
  stage.innerHTML = '';
  stage.className = 'stage';
  stage.style.setProperty('--variant-color', VARIANT_COLOR[variant]);

  if (variant === 'sequential') {
    stage.classList.add('always-compute');
    const row = document.createElement('div');
    row.className = 'rank-row';
    const box = document.createElement('div');
    box.className = 'rank-box';
    box.innerHTML = '<div class="rank-label">Single worker, whole matrix</div>';
    box.appendChild(makeLane(''));
    row.appendChild(box);
    stage.appendChild(row);
    return;
  }

  if (variant === 'openmp') {
    stage.classList.add('always-compute');
    const threads = parseInt(document.getElementById('field-threads').value, 10) || 1;
    const row = document.createElement('div');
    row.className = 'rank-row';
    for (let i = 0; i < threads; i++) {
      const box = document.createElement('div');
      box.className = 'rank-box';
      box.innerHTML = `<div class="rank-label">Thread ${i} (shared memory)</div>`;
      box.appendChild(makeLane(''));
      row.appendChild(box);
    }
    stage.appendChild(row);
    return;
  }

  // mpi or hybrid: root -> scatter -> per-rank compute -> gather -> root
  let processes;
  let threadsPerRank;
  if (variant === 'mpi') {
    processes = parseInt(document.getElementById('field-processes').value, 10) || 1;
    threadsPerRank = 1;
  } else {
    const [p, t] = document.getElementById('field-combo').value.split(',').map(Number);
    processes = p;
    threadsPerRank = t;
  }

  const rootRow = document.createElement('div');
  rootRow.className = 'root-row';
  rootRow.innerHTML = '<div class="root-box">Root &mdash; Scatterv / Bcast / Gatherv</div>';
  stage.appendChild(rootRow);

  const arrowRow = document.createElement('div');
  arrowRow.className = 'arrow-row';
  for (let i = 0; i < processes; i++) {
    const arrow = document.createElement('span');
    arrow.className = 'arrow';
    arrow.textContent = '▶';
    arrowRow.appendChild(arrow);
  }
  stage.appendChild(arrowRow);

  const rankRow = document.createElement('div');
  rankRow.className = 'rank-row';
  for (let i = 0; i < processes; i++) {
    const box = document.createElement('div');
    box.className = 'rank-box';
    box.innerHTML = `<div class="rank-label">Rank ${i}</div>`;
    for (let j = 0; j < threadsPerRank; j++) {
      box.appendChild(makeLane(threadsPerRank > 1 ? `T${j}` : ''));
    }
    rankRow.appendChild(box);
  }
  stage.appendChild(rankRow);

  startPhaseCycle(stage);
}

function collectParams(variant) {
  const N = parseInt(document.getElementById('field-N').value, 10);
  const seedRaw = document.getElementById('field-seed').value;
  const seed = seedRaw === '' ? 42 : parseInt(seedRaw, 10);
  if (!Number.isInteger(N) || N < 1 || N > 20000) {
    return { error: 'N must be an integer between 1 and 20000.' };
  }

  if (variant === 'sequential' || variant === 'openmp') {
    const algo = document.getElementById('field-algo').value;
    const block_size = parseInt(document.getElementById('field-block_size').value, 10);
    const body = { N, seed, algo };
    let summary = `N=${N} algo=${algo}`;
    if (algo === 'blocked') {
      body.block_size = block_size;
      summary += ` BS=${block_size}`;
    }
    if (variant === 'openmp') {
      const threads = parseInt(document.getElementById('field-threads').value, 10);
      body.threads = threads;
      summary = `N=${N} T=${threads} algo=${algo}` + (algo === 'blocked' ? ` BS=${block_size}` : '');
    }
    return { body, summary };
  }

  if (variant === 'mpi') {
    const processes = parseInt(document.getElementById('field-processes').value, 10);
    return { body: { N, seed, processes }, summary: `N=${N} P=${processes}` };
  }

  // hybrid
  const [p, t] = document.getElementById('field-combo').value.split(',').map(Number);
  const block_size = parseInt(document.getElementById('field-block_size_hybrid').value, 10);
  return {
    body: { N, seed, processes: p, threads: t, block_size },
    summary: `N=${N} P=${p} T=${t} BS=${block_size}`,
  };
}

function showResult(variant, summary, data, httpStatus) {
  const panel = document.getElementById('result-panel');
  const body = document.getElementById('result-body');
  panel.hidden = false;
  panel.classList.remove('ok', 'error');
  panel.classList.add(data.status === 'ok' ? 'ok' : 'error');
  panel.style.setProperty('--variant-color', VARIANT_COLOR[variant]);

  let stats = '<div class="result-grid">';
  stats += `<div class="result-stat"><span class="label">time_total (s)</span><span class="value">${fmt(data.time_total)}</span></div>`;
  if ('time_compute' in data) {
    stats += `<div class="result-stat"><span class="label">time_compute (s)</span><span class="value">${fmt(data.time_compute)}</span></div>`;
    stats += `<div class="result-stat"><span class="label">time_comm (s)</span><span class="value">${fmt(data.time_comm)}</span></div>`;
  }
  stats += '</div>';

  const errorHtml = data.status !== 'ok'
    ? `<div class="result-error">${escapeHtml(data.error || 'unknown error')}</div>`
    : '';

  const rawText = (data.raw_stdout || '') + (data.raw_stderr ? `\n--- stderr ---\n${data.raw_stderr}` : '');

  body.innerHTML = `
    <p class="hint">${escapeHtml(summary)} &middot; HTTP ${httpStatus}</p>
    ${stats}
    ${errorHtml}
    <details class="raw">
      <summary>raw stdout / stderr</summary>
      <pre>${escapeHtml(rawText)}</pre>
    </details>
  `;
}

function recordHistory(variant, summary, data) {
  history.push({
    n: history.length + 1,
    ts: new Date().toLocaleTimeString(),
    variant,
    summary,
    time_total: data.time_total,
    status: data.status,
  });
  renderHistory();
}

function renderHistory() {
  const tbody = document.querySelector('#history-table tbody');
  tbody.innerHTML = history.slice().reverse().map((row) => `
    <tr class="${row.status !== 'ok' ? 'status-error' : ''}">
      <td>${row.n}</td>
      <td>${row.ts}</td>
      <td>${labelFor(row.variant)}</td>
      <td>${escapeHtml(row.summary)}</td>
      <td>${fmt(row.time_total)}</td>
      <td>${row.status}</td>
    </tr>
  `).join('');
}

function renderLegend() {
  const legend = document.getElementById('legend');
  legend.innerHTML = Object.entries(VARIANT_COLOR).map(([variant, color]) => (
    `<span><i style="background:${color}"></i>${labelFor(variant)}</span>`
  )).join('');
}

function drawChart() {
  const canvas = document.getElementById('chart');
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  renderLegend();

  const runs = history
    .filter((r) => r.status === 'ok' && typeof r.time_total === 'number')
    .slice(-MAX_CHART_RUNS);

  if (runs.length === 0) {
    ctx.fillStyle = 'rgba(154,161,178,0.8)';
    ctx.font = '13px sans-serif';
    ctx.fillText('Run a variant to see the comparison chart.', 16, h / 2);
    return;
  }

  const padding = { left: 48, right: 16, top: 16, bottom: 28 };
  const plotW = w - padding.left - padding.right;
  const plotH = h - padding.top - padding.bottom;
  const maxVal = Math.max(...runs.map((r) => r.time_total)) * 1.1 || 1;

  ctx.strokeStyle = 'rgba(154,161,178,0.4)';
  ctx.beginPath();
  ctx.moveTo(padding.left, padding.top);
  ctx.lineTo(padding.left, h - padding.bottom);
  ctx.lineTo(w - padding.right, h - padding.bottom);
  ctx.stroke();

  ctx.fillStyle = 'rgba(154,161,178,0.9)';
  ctx.font = '11px sans-serif';
  for (let i = 0; i <= 4; i++) {
    const v = (maxVal / 4) * i;
    const y = h - padding.bottom - (plotH * i) / 4;
    ctx.fillText(v.toFixed(2), 4, y + 3);
    ctx.strokeStyle = 'rgba(154,161,178,0.12)';
    ctx.beginPath();
    ctx.moveTo(padding.left, y);
    ctx.lineTo(w - padding.right, y);
    ctx.stroke();
  }

  const barGap = 6;
  const barW = Math.max(6, Math.min(36, plotW / runs.length - barGap));
  runs.forEach((r, i) => {
    const x = padding.left + i * (barW + barGap) + barGap / 2;
    const barH = (r.time_total / maxVal) * plotH;
    const y = h - padding.bottom - barH;
    ctx.fillStyle = VARIANT_COLOR[r.variant];
    ctx.fillRect(x, y, barW, barH);
  });
}

function setupTabs() {
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      currentVariant = btn.dataset.variant;
      updateFieldVisibility();
      document.getElementById('animation-title').textContent = `Execution model — ${labelFor(currentVariant)}`;
      document.getElementById('result-panel').hidden = true;
      buildAnimation(currentVariant);
    });
  });
}

function setupLivePreviewFields() {
  ['field-threads', 'field-processes', 'field-combo'].forEach((id) => {
    document.getElementById(id).addEventListener('change', () => buildAnimation(currentVariant));
  });
  document.getElementById('field-algo').addEventListener('change', (e) => {
    document.getElementById('field-block_size').disabled = e.target.value !== 'blocked';
  });
}

function setupForm() {
  const form = document.getElementById('run-form');
  const statusMsg = document.getElementById('status-msg');
  const runBtn = document.getElementById('run-btn');

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const variant = currentVariant;
    const { body, summary, error } = collectParams(variant);
    if (error) {
      statusMsg.textContent = error;
      statusMsg.classList.add('error');
      return;
    }

    statusMsg.classList.remove('error');
    statusMsg.textContent = 'Running…';
    runBtn.disabled = true;
    document.getElementById('result-panel').hidden = true;
    buildAnimation(variant);

    try {
      const resp = await fetch(API_PATH[variant], {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await resp.json();
      showResult(variant, summary, data, resp.status);
      recordHistory(variant, summary, data);
      drawChart();
    } catch (err) {
      statusMsg.textContent = `Network error: ${err.message}`;
      statusMsg.classList.add('error');
    } finally {
      stopPhaseCycle();
      runBtn.disabled = false;
      statusMsg.textContent = '';
    }
  });
}

document.addEventListener('DOMContentLoaded', () => {
  updateFieldVisibility();
  buildAnimation(currentVariant);
  drawChart();
  setupTabs();
  setupLivePreviewFields();
  setupForm();
});
