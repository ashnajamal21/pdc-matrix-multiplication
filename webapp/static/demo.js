// Frontend for the PDC Flask demo. Every "Run" sends a real POST to one of
// the four existing endpoints (/api/sequential, /api/openmp, /api/mpi,
// /api/hybrid) and renders the real response. The animations are a labelled
// model of each variant's execution strategy, decoupled from real timing
// (the binaries print no mid-run progress). OpenMP uses the interactive
// explorer in matrix_explorer.js; the others use the simple lane model below.

// Chart series are pale emulsion weights told apart by marker and label, never by hue
// (hue belongs to threads in the explorer). Values live as tokens in style.css :root.
const VARIANT_TOKEN = {
  sequential: '--seq',
  openmp: '--openmp',
  mpi: '--mpi',
  hybrid: '--hybrid',
};
let chartPalette = null; // canvas can't read var(), so the tokens are resolved once on first draw
function chartColors() {
  if (!chartPalette) {
    const css = getComputedStyle(document.documentElement);
    const tok = (name) => css.getPropertyValue(name).trim();
    chartPalette = { text: tok('--muted'), axis: tok('--line-hi'), grid: tok('--grid'), ideal: tok('--faint'), live: tok('--leak') };
    Object.entries(VARIANT_TOKEN).forEach(([variant, name]) => { chartPalette[variant] = tok(name); });
  }
  return chartPalette;
}
const DODGE = { sequential: 0, openmp: -6, mpi: 0, hybrid: 6 };
const VARIANT_MARKER = { sequential: 'circle', openmp: 'square', mpi: 'triangle', hybrid: 'diamond' };
const API_PATH = {
  sequential: '/api/sequential',
  openmp: '/api/openmp',
  mpi: '/api/mpi',
  hybrid: '/api/hybrid',
};
const COPY = {
  sequential: ['One worker. Every row.', 'The baseline: a single thread multiplies the whole matrix, row after row.'],
  openmp: ['Many hands, one memory.', 'Threads split the rows of C between them and share A and B in memory.'],
  mpi: ['Many programs, passing rows.', 'Separate processes: the root scatters rows, every rank computes, the root gathers the result.'],
  hybrid: ['Ranks that run threads.', 'MPI processes split the rows; inside each process, OpenMP threads run the blocked kernel.'],
};
const CELLS_PER_LANE = 16;
const MAX_CHART_RUNS = 40;
const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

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

const $ = (id) => document.getElementById(id);

function updateFieldVisibility() {
  document.querySelectorAll('.variant-only').forEach((el) => {
    el.hidden = !el.dataset.for.split(' ').includes(currentVariant);
  });
}

// Edge code down the sprocket margin: the live run state.
function updateEdgeRail() {
  const N = $('field-N').value;
  let detail = '';
  if (currentVariant === 'openmp') detail = ` T=${$('field-threads').value}`;
  if (currentVariant === 'mpi') detail = ` P=${$('field-processes').value}`;
  if (currentVariant === 'hybrid') detail = ` P,T=${$('field-combo').value}`;
  $('edge-rail').textContent = `PDC · ${currentVariant} · N=${N}${detail} · 16MM`;
}

function ompConfig() {
  const threads = parseInt($('field-threads').value, 10) || 1;
  const seed = parseInt($('field-seed').value, 10); // NaN for '' or '-': the explorer then uses 42, like collectParams
  return {
    N: parseInt($('field-N').value, 10),
    seed,
    algo: $('field-algo').value,
    blockSize: parseInt($('field-block_size').value, 10),
    owners: window.MatrixExplorer.splitRows(threads),
    labels: Array.from({ length: threads }, (_, t) => `T${t}`),
  };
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
  window.MatrixExplorer.unmount();
  const stage = $('animation-stage');
  stage.innerHTML = '';
  stage.className = 'stage';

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
    window.MatrixExplorer.mount(stage, ompConfig());
    return;
  }

  // mpi or hybrid: root -> scatter -> per-rank compute -> gather -> root
  let processes;
  let threadsPerRank;
  if (variant === 'mpi') {
    processes = parseInt($('field-processes').value, 10) || 1;
    threadsPerRank = 1;
  } else {
    const [p, t] = $('field-combo').value.split(',').map(Number);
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
    arrow.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v14"/><path d="m6 12 6 6 6-6"/></svg>';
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
  const N = parseInt($('field-N').value, 10);
  const seedRaw = $('field-seed').value;
  const seed = seedRaw === '' ? 42 : parseInt(seedRaw, 10);
  if (!Number.isInteger(N) || N < 1 || N > 20000) {
    return { error: 'N must be an integer between 1 and 20000.' };
  }

  if (variant === 'sequential' || variant === 'openmp') {
    const algo = $('field-algo').value;
    const block_size = parseInt($('field-block_size').value, 10);
    const body = { N, seed, algo };
    let summary = `N=${N} algo=${algo}`;
    if (algo === 'blocked') {
      body.block_size = block_size;
      summary += ` BS=${block_size}`;
    }
    if (variant === 'openmp') {
      const threads = parseInt($('field-threads').value, 10);
      body.threads = threads;
      summary = `N=${N} T=${threads} algo=${algo}` + (algo === 'blocked' ? ` BS=${block_size}` : '');
      return { body, summary, N, workers: threads };
    }
    return { body, summary, N, workers: 1 };
  }

  if (variant === 'mpi') {
    const processes = parseInt($('field-processes').value, 10);
    return { body: { N, seed, processes }, summary: `N=${N} P=${processes}`, N, workers: processes };
  }

  const [p, t] = $('field-combo').value.split(',').map(Number);
  const block_size = parseInt($('field-block_size_hybrid').value, 10);
  return {
    body: { N, seed, processes: p, threads: t, block_size },
    summary: `N=${N} P=${p} T=${t} BS=${block_size}`,
    N,
    workers: p * t,
  };
}

// Latest successful sequential run at the same N: the baseline for speedup.
function baselineFor(N) {
  for (let i = history.length - 1; i >= 0; i--) {
    const r = history[i];
    if (r.variant === 'sequential' && r.status === 'ok' && r.N === N && typeof r.time_total === 'number') return r;
  }
  return null;
}

function speedupFor(row) {
  if (row.variant === 'sequential' || row.status !== 'ok' || !(row.time_total > 0)) return null;
  const base = baselineFor(row.N);
  return base ? base.time_total / row.time_total : null;
}

// Digits resolve out of grain, left to right; the final text is what the binary printed.
function develop(el, finalText) {
  if (REDUCED_MOTION) { el.textContent = finalText; return; }
  const start = performance.now();
  const total = 750;
  const step = (now) => {
    const t = Math.min(1, (now - start) / total);
    const revealed = Math.floor(t * finalText.length);
    let out = '';
    for (let i = 0; i < finalText.length; i++) {
      const ch = finalText[i];
      out += (i < revealed || !/\d/.test(ch)) ? ch : String(Math.floor(Math.random() * 10));
    }
    el.textContent = out;
    if (t < 1) requestAnimationFrame(step);
    else el.textContent = finalText;
  };
  requestAnimationFrame(step);
}

function showResult(variant, summary, data, httpStatus, N) {
  const panel = $('result-panel');
  const body = $('result-body');
  panel.hidden = false;
  panel.classList.remove('ok', 'error', 'developing');
  panel.classList.add(data.status === 'ok' ? 'ok' : 'error');

  const ok = data.status === 'ok';
  const x = speedupFor({ variant, status: data.status, time_total: data.time_total, N });
  const base = baselineFor(N);

  // The speedup is the takeaway, so it leads; the measured seconds are one quiet row.
  let figure = '';
  let caption = '';
  const measured = [];
  if (ok && x !== null) {
    figure = `\u00d7${x.toFixed(2)}`;
    caption = `speedup vs sequential at N=${N} (${fmt(base.time_total)} s), a single run each`;
    measured.push(['time_total', data.time_total]);
  } else if (ok) {
    figure = fmt(data.time_total);
    caption = variant === 'sequential'
      ? 'time_total, seconds. This is now the baseline for speedup at this N.'
      : `time_total, seconds. Run Sequential at N=${N} to see the speedup.`;
  }
  if ('time_compute' in data) {
    measured.push(['time_compute', data.time_compute], ['time_comm', data.time_comm]);
  }
  const measuredHtml = measured.length
    ? `<p class="dev-measured">${measured.map(([k, v]) => `${k} <b>${fmt(v)}</b> s`).join(' &middot; ')}</p>`
    : '';

  const errorHtml = !ok ? `<div class="result-error">${escapeHtml(data.error || 'unknown error')}</div>` : '';
  const rawText = (data.raw_stdout || '') + (data.raw_stderr ? `\n--- stderr ---\n${data.raw_stderr}` : '');

  body.innerHTML = `
    <div class="dev-head">
      <span class="dev-state">${ok ? 'Developed' : 'Fogged'}</span>
      <span class="hint">${escapeHtml(labelFor(variant))} &middot; ${escapeHtml(summary)} &middot; HTTP ${httpStatus}</span>
    </div>
    ${ok ? `<div class="dev-main"><div class="dev-figure" data-final="${figure}">${figure}</div><p class="dev-caption">${escapeHtml(caption)}</p></div>` : ''}
    ${measuredHtml}
    ${errorHtml}
    <details class="raw">
      <summary>raw stdout / stderr</summary>
      <pre>${escapeHtml(rawText)}</pre>
    </details>`;

  if (ok) {
    // live while the digits resolve out of grain, then the leak goes dark again
    panel.classList.add('developing');
    setTimeout(() => panel.classList.remove('developing'), REDUCED_MOTION ? 0 : 1600);
    const fig = body.querySelector('.dev-figure');
    develop(fig, fig.dataset.final);
  }
}

function recordHistory(variant, summary, data, N, workers) {
  history.push({
    n: history.length + 1,
    ts: new Date().toLocaleTimeString(),
    variant,
    summary,
    N,
    workers,
    time_total: data.time_total,
    status: data.status,
  });
  renderHistory();
}

function renderHistory() {
  const tbody = document.querySelector('#history-table tbody');
  if (!history.length) {
    const cols = document.querySelectorAll('#history-table thead th').length;
    tbody.innerHTML = `<tr class="log-empty"><td colspan="${cols}"><span>No runs yet. Press Run to execute the real binary.</span></td></tr>`;
    return;
  }
  tbody.innerHTML = history.slice().reverse().map((row) => {
    const x = speedupFor(row);
    return `
    <tr class="${row.status !== 'ok' ? 'status-error' : ''}">
      <td>${row.n}</td>
      <td>${row.ts}</td>
      <td>${labelFor(row.variant)}</td>
      <td>${escapeHtml(row.summary)}</td>
      <td>${fmt(row.time_total)}</td>
      <td class="speed">${x === null ? '—' : '×' + x.toFixed(2)}</td>
      <td>${row.status}</td>
    </tr>`;
  }).join('');
}

function renderLegend() {
  $('legend').innerHTML = Object.entries(VARIANT_TOKEN).map(([variant, token]) => (
    `<span><i class="m-${VARIANT_MARKER[variant]}" style="--c:var(${token})"></i>${labelFor(variant)}</span>`
  )).join('');
}

// Speedup series at the N of the latest run, against the latest sequential run at that N.
function speedupSeries() {
  const ok = history.filter((r) => r.status === 'ok' && typeof r.time_total === 'number');
  if (!ok.length) return null;
  const N = ok[ok.length - 1].N;
  const base = baselineFor(N);
  const series = {};
  if (base) {
    ok.filter((r) => r.N === N && r.time_total > 0).forEach((r) => {
      (series[r.variant] = series[r.variant] || {})[r.workers] = base.time_total / r.time_total;
    });
    series.sequential = { 1: 1 };
  }
  return { N, base, series, last: ok[ok.length - 1] };
}

function drawMarker(ctx, shape, x, y, r) {
  ctx.beginPath();
  if (shape === 'circle') ctx.arc(x, y, r, 0, Math.PI * 2);
  else if (shape === 'square') ctx.rect(x - r, y - r, 2 * r, 2 * r);
  else if (shape === 'triangle') { ctx.moveTo(x, y - r - 1); ctx.lineTo(x + r + 1, y + r); ctx.lineTo(x - r - 1, y + r); ctx.closePath(); }
  else { ctx.moveTo(x, y - r - 1); ctx.lineTo(x + r + 1, y); ctx.lineTo(x, y + r + 1); ctx.lineTo(x - r - 1, y); ctx.closePath(); }
  ctx.fill();
}

function drawChart() {
  const canvas = $('chart');
  const empty = $('chart-empty');
  const data = speedupSeries();
  const hasData = data && data.base;
  renderLegend();
  // Empty state is HTML text so it wraps on phones and reaches screen readers.
  canvas.hidden = !hasData;
  empty.hidden = !!hasData;
  if (!hasData) {
    empty.textContent = !data
      ? 'Run Sequential, then a parallel variant at the same N, to plot speedup against workers.'
      : `Run Sequential at N=${data.N} to plot speedup against it.`;
    return;
  }
  canvas.setAttribute('aria-label', `Speedup against number of workers at N=${data.N}, relative to sequential. Exact values are in the run log table.`);

  const dpr = window.devicePixelRatio || 1;
  const cssW = canvas.clientWidth || 760;
  const cssH = Math.round(Math.min(340, cssW * 0.34));
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const w = cssW;
  const h = cssH;
  ctx.clearRect(0, 0, w, h);
  ctx.font = '12px "Chivo Mono", monospace';
  const col = chartColors();

  const pad = { left: 52, right: 96, top: 30, bottom: 34 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;
  const xs = [1, 2, 4, 8];
  const px = (wk) => pad.left + (Math.log2(wk) / 3) * plotW;
  const all = Object.values(data.series).flatMap((o) => Object.values(o));
  const ymax = Math.max(2, Math.ceil(Math.max(...all) * 1.15));
  const py = (v) => pad.top + plotH - (v / ymax) * plotH;

  ctx.fillStyle = col.text;
  ctx.textAlign = 'left';
  ctx.fillText(`Speedup vs workers at N=${data.N} (\u00d7 sequential, ${data.base.time_total.toFixed(4)} s)`, pad.left, 14);

  ctx.textAlign = 'right';
  for (let v = 0; v <= ymax; v += ymax > 8 ? 2 : 1) {
    ctx.strokeStyle = v === 0 ? col.axis : col.grid;
    ctx.beginPath(); ctx.moveTo(pad.left, py(v)); ctx.lineTo(w - pad.right, py(v)); ctx.stroke();
    ctx.fillStyle = col.text;
    ctx.fillText(`\u00d7${v}`, pad.left - 8, py(v) + 4);
  }
  ctx.textAlign = 'center';
  xs.forEach((wk) => {
    ctx.strokeStyle = col.grid;
    ctx.beginPath(); ctx.moveTo(px(wk), pad.top); ctx.lineTo(px(wk), pad.top + plotH); ctx.stroke();
    ctx.fillStyle = col.text;
    ctx.fillText(String(wk), px(wk), h - 16);
  });
  ctx.fillText('workers (threads, processes, or P\u00d7T)', pad.left + plotW / 2, h - 2);

  // ideal linear speedup
  ctx.setLineDash([4, 4]);
  ctx.strokeStyle = col.ideal;
  ctx.beginPath();
  let started = false;
  for (let i = 0; i <= 60; i++) {
    const wk = Math.pow(8, i / 60);
    if (wk > ymax) break;
    if (!started) { ctx.moveTo(px(wk), py(wk)); started = true; } else ctx.lineTo(px(wk), py(wk));
  }
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.textAlign = 'left';
  ctx.fillStyle = col.ideal;
  ctx.fillText('ideal', w - pad.right + 10, py(Math.min(8, ymax)) + 4);

  Object.entries(data.series).forEach(([variant, pts]) => {
    const keys = Object.keys(pts).map(Number).sort((a, b) => a - b);
    ctx.strokeStyle = col[variant];
    ctx.fillStyle = col[variant];
    ctx.lineWidth = 1.75;
    ctx.beginPath();
    const dx = DODGE[variant]; // nudge series sideways so equal speedups stay distinguishable
    keys.forEach((wk, i) => { const X = px(wk) + dx; const Y = py(pts[wk]); if (i === 0) ctx.moveTo(X, Y); else ctx.lineTo(X, Y); });
    ctx.stroke();
    keys.forEach((wk) => drawMarker(ctx, VARIANT_MARKER[variant], px(wk) + dx, py(pts[wk]), 4.5));
    const lastK = keys[keys.length - 1];
    ctx.textAlign = 'left';
    ctx.fillStyle = col[variant];
    ctx.fillText(labelFor(variant), px(lastK) + dx + (variant === 'hybrid' ? 14 : 10), py(pts[lastK]) + (variant === 'mpi' ? 16 : 4));
  });
  ctx.lineWidth = 1;

  // the run you just made is live: ring it in leak orange
  const l = data.last;
  const live = data.series[l.variant] && data.series[l.variant][l.workers];
  if (l.N === data.N && live !== undefined) {
    ctx.strokeStyle = col.live;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(px(l.workers) + DODGE[l.variant], py(live), 9, 0, Math.PI * 2); ctx.stroke();
    ctx.lineWidth = 1;
  }
  ctx.textAlign = 'left';
}

function updateDiffer() {
  document.querySelectorAll('#differ-strip [data-variant]').forEach((f) => {
    f.classList.toggle('is-current', f.dataset.variant === currentVariant);
  });
}

function setVariant(variant) {
  currentVariant = variant;
  document.body.dataset.variant = variant;
  document.querySelectorAll('.tab').forEach((b) => {
    const on = b.dataset.variant === variant;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  });
  $('headline').textContent = COPY[variant][0];
  $('headline-sub').textContent = COPY[variant][1];
  $('animation-title').textContent = `Execution model — ${labelFor(variant)}`;
  $('result-panel').hidden = true;
  updateFieldVisibility();
  updateEdgeRail();
  updateDiffer();
  buildAnimation(variant);
}

function setupTabs() {
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => setVariant(btn.dataset.variant));
  });
}

function setupLivePreviewFields() {
  ['field-threads', 'field-processes', 'field-combo'].forEach((id) => {
    $(id).addEventListener('change', () => { updateEdgeRail(); buildAnimation(currentVariant); });
  });
  ['field-N', 'field-seed', 'field-algo', 'field-block_size'].forEach((id) => {
    $(id).addEventListener('change', () => {
      updateEdgeRail();
      if (currentVariant === 'openmp') buildAnimation('openmp');
    });
  });
  $('field-algo').addEventListener('change', (e) => {
    $('field-block_size').disabled = e.target.value !== 'blocked';
  });
}

// Projector lamp: panels with .lit glow where the pointer is. The panel rect is cached
// (dropped on scroll, resize or a new panel) and the paint runs at most once per frame.
function setupLamp() {
  let lit = null;
  let rect = null;
  let x = 0;
  let y = 0;
  let queued = false;
  const paint = () => {
    queued = false;
    if (!lit) return; // the pointer left before this frame ran
    rect = rect || lit.getBoundingClientRect();
    lit.style.setProperty('--mx', `${x - rect.left}px`);
    lit.style.setProperty('--my', `${y - rect.top}px`);
  };
  document.addEventListener('pointermove', (e) => {
    const el = e.target.closest && e.target.closest('.lit');
    if (el !== lit) { lit = el; rect = null; }
    if (!lit) return;
    x = e.clientX;
    y = e.clientY;
    if (!queued) { queued = true; requestAnimationFrame(paint); }
  }, { passive: true });
  const dropRect = () => { rect = null; };
  window.addEventListener('scroll', dropRect, { passive: true, capture: true });
  window.addEventListener('resize', dropRect);
  document.addEventListener('pointerout', (e) => {
    const el = e.target.closest && e.target.closest('.lit');
    if (el && !el.contains(e.relatedTarget)) {
      el.style.removeProperty('--mx');
      el.style.removeProperty('--my');
      if (el === lit) { lit = null; rect = null; }
    }
  });
}

// Wide tables on phones: fade the right edge while more columns hide past it.
function setupScrollHints() {
  document.querySelectorAll('.table-wrap, .differ .strip').forEach((box) => {
    const update = () => box.classList.toggle('scroll-more', box.scrollLeft + box.clientWidth < box.scrollWidth - 1);
    box.addEventListener('scroll', update, { passive: true });
    const watch = new ResizeObserver(update); // also catches rows added to the run log
    watch.observe(box);
    box.querySelectorAll('table').forEach((t) => watch.observe(t));
  });
}

function setupForm() {
  const form = $('run-form');
  const statusMsg = $('status-msg');
  const runBtn = $('run-btn');
  const runLabel = runBtn.querySelector('span');
  const stage = $('animation-stage');

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const variant = currentVariant;
    const { body, summary, N, workers, error } = collectParams(variant);
    if (error) {
      statusMsg.textContent = error;
      statusMsg.classList.add('error');
      return;
    }

    statusMsg.classList.remove('error');
    statusMsg.textContent = 'Running the real binary…';
    runLabel.textContent = 'Running';
    runBtn.disabled = true;
    $('result-panel').hidden = true;
    if (variant !== 'openmp') buildAnimation(variant); // the OpenMP explorer keeps its own state
    stage.classList.add('is-running'); // after the rebuild, which resets the class list

    try {
      const resp = await fetch(API_PATH[variant], {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await resp.json();
      recordHistory(variant, summary, data, N, workers);
      showResult(variant, summary, data, resp.status, N);
      drawChart();
    } catch (err) {
      statusMsg.textContent = `Network error: ${err.message}`;
      statusMsg.classList.add('error');
      runLabel.textContent = 'Run';
      runBtn.disabled = false;
      stage.classList.remove('is-running');
      stopPhaseCycle();
      return;
    }
    stopPhaseCycle();
    stage.classList.remove('is-running');
    runLabel.textContent = 'Run';
    runBtn.disabled = false;
    statusMsg.textContent = '';
  });
}

document.addEventListener('DOMContentLoaded', () => {
  setupTabs();
  setupLivePreviewFields();
  setupLamp();
  renderHistory(); // shows the empty-log row
  setupScrollHints();
  setupForm();
  const fromHash = location.hash.slice(1);
  setVariant(COPY[fromHash] ? fromHash : currentVariant); // #openmp etc. opens that reel
  drawChart();
  window.addEventListener('resize', drawChart);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(drawChart);
});
