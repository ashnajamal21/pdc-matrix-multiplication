// Headless-Chrome check of the live /demo page over the DevTools protocol:
// switches variants, scrubs through phases, presses Play and Run (real runs at
// N=256), collects JS errors and screenshots #stage-panel per scenario.
// Needs the demo server running and Windows Node >= 22 (built-in WebSocket).
// Usage (from Windows): node scripts/check_demo_headless.js <outdir>
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const OUT = process.argv[2];
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9333;
fs.mkdirSync(OUT, { recursive: true });
const profile = path.join(OUT, 'profile');

const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--window-size=1400,2600', '--no-first-run', '--no-default-browser-check', 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  let target;
  for (let i = 0; i < 50; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      target = list.find((t) => t.type === 'page');
      if (target) break;
    } catch (e) { /* not up yet */ }
    await sleep(200);
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0;
  const pending = new Map();
  const errors = [];
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') errors.push('console.error: ' + msg.params.args.map((a) => a.value || a.description).join(' '));
    if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') errors.push('log: ' + msg.params.entry.text + ' ' + (msg.params.entry.url || ''));
  });
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const evalJs = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.result.exceptionDetails) throw new Error('eval: ' + (r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text));
    return r.result.result.value;
  };
  async function shot(name) {
    const rect = await evalJs(`(() => { const r = document.getElementById('stage-panel').getBoundingClientRect(); return { x: r.x + scrollX, y: r.y + scrollY, w: r.width, h: r.height }; })()`);
    const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: rect.x, y: rect.y, width: rect.w, height: rect.h, scale: 1 } });
    fs.writeFileSync(path.join(OUT, name + '.png'), Buffer.from(r.result.data, 'base64'));
  }

  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');
  await send('Page.navigate', { url: 'http://localhost:5000/demo' });
  await sleep(2500);

  const report = [];
  const state = () => evalJs(`(() => ({
    count: document.querySelector('.omp-count')?.textContent,
    phase: document.querySelector('.omp-phase')?.textContent,
    lanes: [...document.querySelectorAll('.omp-lane')].map(l => l.querySelector('.omp-chip').textContent.trim() + ': ' + l.querySelector('.omp-status').textContent),
    ranks: document.querySelectorAll('.xp-rank').length,
    segs: [...document.querySelectorAll('.xp-seg')].map(s => s.dataset.k + ' flex=' + s.style.flex + (s.classList.contains('cur') ? ' (cur)' : '')),
    timing: document.querySelector('.xp-timing')?.textContent || null,
    playing: document.getElementById('animation-stage').classList.contains('playing'),
  }))()`);
  const setVariant = (v) => evalJs(`document.querySelector('.tab[data-variant="${v}"]').click()`);
  const setField = (fid, val) => evalJs(`(() => { const el = document.getElementById('${fid}'); el.value = '${val}'; el.dispatchEvent(new Event('change')); })()`);
  const scrubTo = (frac) => evalJs(`(() => { const s = document.querySelector('.omp-scrub'); s.value = Math.round(${frac} * Number(s.max)); s.dispatchEvent(new Event('input')); })()`);
  const scrubToStep = (n) => evalJs(`(() => { const s = document.querySelector('.omp-scrub'); s.value = ${n}; s.dispatchEvent(new Event('input')); })()`);
  const click = (sel) => evalJs(`document.querySelector('${sel}').click()`);

  async function scenario(name, fn) {
    const before = errors.length;
    try { await fn(); } catch (e) { errors.push(`${name}: ${e.message}`); }
    const st = await state();
    report.push({ name, ...st, newErrors: errors.slice(before) });
  }

  // Sequential
  await scenario('seq-initial', async () => { await setVariant('sequential'); await sleep(200); await shot('seq-0-initial'); });
  await scenario('seq-mid', async () => { await scrubTo(0.4); await shot('seq-1-mid'); });
  await scenario('seq-play', async () => { await click('.omp-play'); await sleep(1500); });
  await scenario('seq-end', async () => { await click('.omp-play'); await scrubTo(1); await shot('seq-2-end'); });

  // OpenMP (regression)
  await scenario('omp-initial', async () => { await setVariant('openmp'); await sleep(200); await shot('omp-0-initial'); });
  await scenario('omp-mid', async () => { await scrubTo(0.5); await shot('omp-1-mid'); });
  await scenario('omp-focus', async () => { await click('.omp-lane[data-w="2"]'); await shot('omp-2-focus'); await click('.omp-lane[data-w="2"]'); });
  await scenario('omp-play', async () => { await scrubTo(0); await click('.omp-play'); await sleep(1500); });
  await click('.omp-play');

  // MPI P=4
  await scenario('mpi-initial', async () => { await setVariant('mpi'); await setField('field-processes', '4'); await sleep(200); await shot('mpi-0-scatter-start'); });
  await scenario('mpi-scatter-r2', async () => { await scrubToStep(2); await shot('mpi-1-scatter-r2'); });
  await scenario('mpi-bcast', async () => { await scrubToStep(4); await shot('mpi-2-bcast'); });
  await scenario('mpi-compute', async () => { await scrubTo(0.5); await shot('mpi-3-compute'); });
  await scenario('mpi-gather', async () => { const max = await evalJs(`Number(document.querySelector('.omp-scrub').max)`); await scrubToStep(max - 2); await shot('mpi-4-gather'); });
  await scenario('mpi-end', async () => { await scrubTo(1); await shot('mpi-5-end'); });
  await scenario('mpi-focus-rank', async () => { await scrubTo(0.5); await click('.xp-rank-head[data-rank="1"]'); await shot('mpi-6-focus-rank1'); await click('.xp-rank-head[data-rank="1"]'); });
  await scenario('mpi-play', async () => { await scrubTo(0); await click('.omp-play'); await sleep(2000); });
  await click('.omp-play');
  await scenario('mpi-P8', async () => { await setField('field-processes', '8'); await scrubTo(0.5); await shot('mpi-7-P8-compute'); });

  // Hybrid
  await scenario('hyb-2x4-compute', async () => { await setVariant('hybrid'); await setField('field-combo', '2,4'); await scrubTo(0.5); await shot('hyb-0-2x4-compute'); });
  await scenario('hyb-2x4-focus-thread', async () => { await click('.omp-lane[data-w="5"]'); await shot('hyb-1-focus-R1T1'); await click('.omp-lane[data-w="5"]'); });
  await scenario('hyb-2x2-bcast', async () => { await setField('field-combo', '2,2'); await scrubToStep(2); await shot('hyb-2-2x2-bcast'); });
  await scenario('hyb-1x1', async () => { await setField('field-combo', '1,1'); await scrubTo(0.5); });
  await scenario('hyb-bs-listener', async () => { await setField('field-combo', '2,2'); await setField('field-block_size', '128'); });

  // Real run: MPI N=256 P=4, check phases resize to measured split
  await scenario('mpi-run', async () => {
    await setVariant('mpi'); await setField('field-N', '256'); await setField('field-processes', '4');
    await click('#run-btn');
    await sleep(300);
    const playingDuring = await evalJs(`document.getElementById('animation-stage').classList.contains('playing')`);
    for (let i = 0; i < 40; i++) { await sleep(250); if (await evalJs(`!document.getElementById('run-btn').disabled`)) break; }
    report.push({ name: 'mpi-run: playing while binary ran', value: playingDuring });
    await sleep(700);
    await shot('mpi-8-after-run');
  });
  await scenario('omp-run', async () => {
    await setVariant('openmp'); await setField('field-N', '256');
    await click('#run-btn');
    await sleep(300);
    report.push({ name: 'omp-run: playing while binary ran', value: await evalJs(`document.getElementById('animation-stage').classList.contains('playing')`) });
    for (let i = 0; i < 40; i++) { await sleep(250); if (await evalJs(`!document.getElementById('run-btn').disabled`)) break; }
  });

  await scenario('hybrid-run', async () => {
    await setVariant('hybrid'); await setField('field-N', '256'); await setField('field-combo', '2,2'); await setField('field-block_size', '32');
    await click('#run-btn');
    await sleep(300);
    report.push({ name: 'hybrid-run: playing while binary ran', value: await evalJs(`document.getElementById('animation-stage').classList.contains('playing')`) });
    for (let i = 0; i < 40; i++) { await sleep(250); if (await evalJs(`!document.getElementById('run-btn').disabled`)) break; }
    await sleep(500);
    report.push({ name: 'hybrid-run: timing label', value: await evalJs(`document.querySelector('.xp-timing').textContent`) });
  });

  // Kernel parity: the algo/block_size fields reach MPI and hybrid, and the
  // speedup only uses a sequential baseline with the same kernel.
  const runAndWait = async () => {
    await click('#run-btn');
    for (let i = 0; i < 60; i++) { await sleep(250); if (await evalJs(`!document.getElementById('run-btn').disabled`)) break; }
    await sleep(300);
    return evalJs(`({ raw: document.querySelector('#result-body pre')?.textContent || '', caption: document.querySelector('.dev-caption')?.textContent || '', figure: document.querySelector('.dev-figure')?.dataset.final || '' })`);
  };
  await scenario('kernel-parity', async () => {
    await setField('field-N', '256'); await setField('field-algo', 'blocked'); await setField('field-block_size', '32');
    await setVariant('sequential'); const seq = await runAndWait();
    await setVariant('mpi'); await setField('field-processes', '4'); const mpiB = await runAndWait();
    await scrubTo(0.5); await shot('mpi-9-blocked-compute');
    await setField('field-algo', 'naive');
    await setVariant('hybrid'); await setField('field-combo', '2,2'); const hybN = await runAndWait();
    await setVariant('mpi'); const mpiN = await runAndWait();
    report.push({ name: 'parity: seq blocked stdout', value: seq.raw.trim() });
    report.push({ name: 'parity: mpi blocked stdout has algo=blocked', value: /algo=blocked block_size=32/.test(mpiB.raw), caption: mpiB.caption, figure: mpiB.figure });
    report.push({ name: 'parity: hybrid naive stdout has algo=naive', value: /algo=naive/.test(hybN.raw), caption: hybN.caption, figure: hybN.figure });
    report.push({ name: 'parity: mpi naive (no naive baseline yet)', value: /algo=naive/.test(mpiN.raw), caption: mpiN.caption, figure: mpiN.figure });
    report.push({ name: 'parity: block_size disabled when naive', value: await evalJs(`document.getElementById('field-block_size').disabled`) });
    await setField('field-algo', 'blocked');
  });

  await scenario('phone-width', async () => {
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 2400, deviceScaleFactor: 1, mobile: true });
    await sleep(300);
    await setVariant('mpi'); await setField('field-N', '512'); await setField('field-processes', '4'); await scrubTo(0.5);
    await shot('phone-mpi');
    report.push({ name: 'phone: page wider than viewport?', value: await evalJs(`document.documentElement.scrollWidth > innerWidth ? document.documentElement.scrollWidth : false`) });
    await setVariant('hybrid'); await setField('field-combo', '2,4'); await scrubTo(0.5);
    await shot('phone-hybrid');
  });

  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify({ errors, report }, null, 1));
  console.log(JSON.stringify({ errors, report }, null, 1));
  ws.close();
}

main().catch((e) => { console.error('DRIVER FAIL', e); }).finally(() => { chrome.kill(); setTimeout(() => process.exit(0), 300); });
