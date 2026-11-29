// Frontend for the PDC Flask demo. Every "Run" sends a real POST to one of
// the four existing endpoints (/api/sequential, /api/openmp, /api/mpi,
// /api/hybrid) and renders the real response. The animations are a labelled
// model of each variant's execution strategy, decoupled from real timing
// (the binaries print no mid-run progress). All four variants use the
// interactive explorer: explorer_models.js (pure data, checked in Node by
// scripts/test_explorer_models.js) drawn by explorer.js.

// Chart series are pale emulsion weights told apart by marker and label, never by hue
// (hue belongs to threads in the explorer).
const VARIANT_COLOR = {
  sequential: '#a6abb0',
  openmp: '#c8b089',
  mpi: '#6e8798',
  hybrid: '#d8d2c4',
};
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
  hybrid: ['Ranks that run threads.', 'MPI processes split the rows; inside each process, OpenMP threads split those rows again.'],
};
const MAX_CHART_RUNS = 40;
const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let currentVariant = 'sequential';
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

// The explorer's configuration, read from the same form fields the Run uses.
// Every variant runs the same two kernels, chosen by the same algo/block_size fields.
function explorerConfig(variant) {
  const N = parseInt($('field-N').value, 10);
  const kernel = { algo: $('field-algo').value, blockSize: parseInt($('field-block_size').value, 10) };
  if (variant === 'sequential' || variant === 'openmp') {
    return { N, threads: variant === 'openmp' ? (parseInt($('field-threads').value, 10) || 1) : 1, ...kernel };
  }
  if (variant === 'mpi') {
    return { N, processes: parseInt($('field-processes').value, 10) || 1, ...kernel };
  }
  const [p, t] = $('field-combo').value.split(',').map(Number);
  return { N, processes: p, threads: t, ...kernel };
}

// Short label for a kernel choice; speedups only compare runs with equal labels.
function kernelLabel(algo, blockSize) {
  return algo === 'blocked' ? `blocked BS=${blockSize}` : 'naive';
}

function buildAnimation(variant) {
  const stage = $('animation-stage');
  stage.className = 'stage';
  window.Explorer.mount(stage, window.ExplorerModels.build(variant, explorerConfig(variant)));
}

function collectParams(variant) {
  const N = parseInt($('field-N').value, 10);
  const seedRaw = $('field-seed').value;
  const seed = seedRaw === '' ? 42 : parseInt(seedRaw, 10);
  if (!Number.isInteger(N) || N < 1 || N > 20000) {
    return { error: 'N must be an integer between 1 and 20000.' };
  }

  // Same kernel fields for every variant, so any two runs can use the same loop.
  const algo = $('field-algo').value;
  const block_size = parseInt($('field-block_size').value, 10);
  const body = { N, seed, algo };
  if (algo === 'blocked') body.block_size = block_size;
  const kernel = kernelLabel(algo, block_size);
  const k = `algo=${algo}` + (algo === 'blocked' ? ` BS=${block_size}` : '');

  if (variant === 'sequential') {
    return { body, summary: `N=${N} ${k}`, N, workers: 1, kernel };
  }
  if (variant === 'openmp') {
    const threads = parseInt($('field-threads').value, 10);
    body.threads = threads;
    return { body, summary: `N=${N} T=${threads} ${k}`, N, workers: threads, kernel };
  }
  if (variant === 'mpi') {
    const processes = parseInt($('field-processes').value, 10);
    body.processes = processes;
    return { body, summary: `N=${N} P=${processes} ${k}`, N, workers: processes, kernel };
  }
  const [p, t] = $('field-combo').value.split(',').map(Number);
  body.processes = p;
  body.threads = t;
  return { body, summary: `N=${N} P=${p} T=${t} ${k}`, N, workers: p * t, kernel };
}

// Latest successful sequential run at the same N with the same kernel: the
// baseline for speedup. A different kernel would fold the loop's own speed
// into the "parallel" speedup, so it never counts as a baseline.
function baselineFor(N, kernel) {
  for (let i = history.length - 1; i >= 0; i--) {
    const r = history[i];
    if (r.variant === 'sequential' && r.status === 'ok' && r.N === N && r.kernel === kernel
        && typeof r.time_total === 'number') return r;
  }
  return null;
}

function speedupFor(row) {
  if (row.variant === 'sequential' || row.status !== 'ok' || !(row.time_total > 0)) return null;
  const base = baselineFor(row.N, row.kernel);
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

function showResult(variant, summary, data, httpStatus, N, kernel) {
  const panel = $('result-panel');
  const body = $('result-body');
  panel.hidden = false;
  panel.classList.remove('ok', 'error', 'developing');
  panel.classList.add(data.status === 'ok' ? 'ok' : 'error');

  const ok = data.status === 'ok';
  const x = speedupFor({ variant, status: data.status, time_total: data.time_total, N, kernel });
  const base = baselineFor(N, kernel);

  // The speedup is the takeaway, so it leads; the measured seconds are one quiet row.
  let figure = '';
  let caption = '';
  const measured = [];
  if (ok && x !== null) {
    figure = `\u00d7${x.toFixed(2)}`;
    caption = `speedup vs sequential ${kernel} at N=${N} (${fmt(base.time_total)} s), same kernel, a single run each`;
    measured.push(['time_total', data.time_total]);
  } else if (ok) {
    figure = fmt(data.time_total);
    caption = variant === 'sequential'
      ? `time_total, seconds. This is now the baseline for ${kernel} runs at this N.`
      : `time_total, seconds. Run Sequential at N=${N} with ${kernel} to see the speedup.`;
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

function recordHistory(variant, summary, data, N, workers, kernel) {
  history.push({
    kernel,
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
  $('legend').innerHTML = Object.entries(VARIANT_COLOR).map(([variant, color]) => (
    `<span><i class="m-${VARIANT_MARKER[variant]}" style="--c:${color}"></i>${labelFor(variant)}</span>`
  )).join('');
}

// Speedup series at the N and kernel of the latest run, against the latest
// sequential run with that same N and kernel.
function speedupSeries() {
  const ok = history.filter((r) => r.status === 'ok' && typeof r.time_total === 'number');
  if (!ok.length) return null;
  const { N, kernel } = ok[ok.length - 1];
  const base = baselineFor(N, kernel);
  const series = {};
  if (base) {
    ok.filter((r) => r.N === N && r.kernel === kernel && r.time_total > 0).forEach((r) => {
      (series[r.variant] = series[r.variant] || {})[r.workers] = base.time_total / r.time_total;
    });
    series.sequential = { 1: 1 };
  }
  return { N, kernel, base, series, last: ok[ok.length - 1] };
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
  const dpr = window.devicePixelRatio || 1;
  const cssW = canvas.clientWidth || 760;
  const data = speedupSeries();
  const hasData = data && data.base;
  const cssH = hasData ? Math.round(Math.min(340, cssW * 0.34)) : 88;
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const w = cssW;
  const h = cssH;
  ctx.clearRect(0, 0, w, h);
  renderLegend();

  ctx.font = '12px "Chivo Mono", monospace';
  if (!hasData) {
    ctx.fillStyle = '#8d9296';
    ctx.textAlign = 'left';
    const msg = !data
      ? 'Run Sequential, then a parallel variant at the same N, to plot speedup against workers.'
      : `Run Sequential at N=${data.N} with ${data.kernel} to plot speedup against it.`;
    ctx.fillText(msg, 16, h / 2 + 4);
    return;
  }

  const pad = { left: 52, right: 96, top: 30, bottom: 34 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;
  const xs = [1, 2, 4, 8];
  const px = (wk) => pad.left + (Math.log2(wk) / 3) * plotW;
  const all = Object.values(data.series).flatMap((o) => Object.values(o));
  const ymax = Math.max(2, Math.ceil(Math.max(...all) * 1.15));
  const py = (v) => pad.top + plotH - (v / ymax) * plotH;

  ctx.fillStyle = '#8d9296';
  ctx.textAlign = 'left';
  ctx.fillText(`Speedup vs workers at N=${data.N}, ${data.kernel} (\u00d7 sequential ${data.kernel}, ${data.base.time_total.toFixed(4)} s)`, pad.left, 14);

  ctx.textAlign = 'right';
  for (let v = 0; v <= ymax; v += ymax > 8 ? 2 : 1) {
    ctx.strokeStyle = v === 0 ? '#444a50' : '#23272b';
    ctx.beginPath(); ctx.moveTo(pad.left, py(v)); ctx.lineTo(w - pad.right, py(v)); ctx.stroke();
    ctx.fillStyle = '#8d9296';
    ctx.fillText(`\u00d7${v}`, pad.left - 8, py(v) + 4);
  }
  ctx.textAlign = 'center';
  xs.forEach((wk) => {
    ctx.strokeStyle = '#23272b';
    ctx.beginPath(); ctx.moveTo(px(wk), pad.top); ctx.lineTo(px(wk), pad.top + plotH); ctx.stroke();
    ctx.fillStyle = '#8d9296';
    ctx.fillText(String(wk), px(wk), h - 16);
  });
  ctx.fillText('workers (threads, processes, or P\u00d7T)', pad.left + plotW / 2, h - 2);

  // ideal linear speedup
  ctx.setLineDash([4, 4]);
  ctx.strokeStyle = '#5d6266';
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
  ctx.fillStyle = '#5d6266';
  ctx.fillText('ideal', w - pad.right + 10, py(Math.min(8, ymax)) + 4);

  Object.entries(data.series).forEach(([variant, pts]) => {
    const keys = Object.keys(pts).map(Number).sort((a, b) => a - b);
    ctx.strokeStyle = VARIANT_COLOR[variant];
    ctx.fillStyle = VARIANT_COLOR[variant];
    ctx.lineWidth = 1.75;
    ctx.beginPath();
    const dx = DODGE[variant]; // nudge series sideways so equal speedups stay distinguishable
    keys.forEach((wk, i) => { const X = px(wk) + dx; const Y = py(pts[wk]); if (i === 0) ctx.moveTo(X, Y); else ctx.lineTo(X, Y); });
    ctx.stroke();
    keys.forEach((wk) => drawMarker(ctx, VARIANT_MARKER[variant], px(wk) + dx, py(pts[wk]), 4.5));
    const lastK = keys[keys.length - 1];
    ctx.textAlign = 'left';
    ctx.fillStyle = VARIANT_COLOR[variant];
    ctx.fillText(labelFor(variant), px(lastK) + dx + (variant === 'hybrid' ? 14 : 10), py(pts[lastK]) + (variant === 'mpi' ? 16 : 4));
  });
  ctx.lineWidth = 1;

  // the run you just made is live: ring it in leak orange
  const l = data.last;
  const live = data.series[l.variant] && data.series[l.variant][l.workers];
  if (l.N === data.N && l.kernel === data.kernel && live !== undefined) {
    ctx.strokeStyle = '#ff8a33';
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
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.variant === variant));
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
  // Every field the explorer reads rebuilds it, for every variant.
  ['field-N', 'field-algo', 'field-block_size', 'field-threads', 'field-processes', 'field-combo'].forEach((id) => {
    $(id).addEventListener('change', () => { updateEdgeRail(); buildAnimation(currentVariant); });
  });
  $('field-algo').addEventListener('change', (e) => {
    $('field-block_size').disabled = e.target.value !== 'blocked';
  });
}

// Projector lamp: panels with .lit glow where the pointer is.
function setupLamp() {
  document.addEventListener('pointermove', (e) => {
    const el = e.target.closest && e.target.closest('.lit');
    if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${e.clientX - r.left}px`);
    el.style.setProperty('--my', `${e.clientY - r.top}px`);
  }, { passive: true });
  document.addEventListener('pointerout', (e) => {
    const el = e.target.closest && e.target.closest('.lit');
    if (el && !el.contains(e.relatedTarget)) {
      el.style.removeProperty('--mx');
      el.style.removeProperty('--my');
    }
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
    const { body, summary, N, workers, kernel, error } = collectParams(variant);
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
    stage.classList.add('is-running');
    // the model plays while the real binary runs; remember which configuration it shows
    const runKey = window.Explorer.currentKey();
    window.Explorer.playFromStart();

    try {
      const resp = await fetch(API_PATH[variant], {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await resp.json();
      recordHistory(variant, summary, data, N, workers, kernel);
      showResult(variant, summary, data, resp.status, N, kernel);
      drawChart();
      // MPI and hybrid report time_comm / time_compute: resize the explorer's
      // phases to the measured split (ignored if the form changed meanwhile).
      if (data.status === 'ok' && typeof data.time_compute === 'number' && typeof data.time_comm === 'number') {
        window.Explorer.applyMeasured(runKey, { time_compute: data.time_compute, time_comm: data.time_comm });
      }
    } catch (err) {
      statusMsg.textContent = `Network error: ${err.message}`;
      statusMsg.classList.add('error');
      runLabel.textContent = 'Run';
      runBtn.disabled = false;
      stage.classList.remove('is-running');
      return;
    }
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
  setupForm();
  const fromHash = location.hash.slice(1);
  setVariant(COPY[fromHash] ? fromHash : currentVariant); // #openmp etc. opens that reel
  drawChart();
  window.addEventListener('resize', drawChart);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(drawChart);
});
