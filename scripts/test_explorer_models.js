// Checks webapp/static/explorer_models.js against the C sources, without a
// browser. The C row-split formulas are re-transcribed here independently
// (not imported from the model) so the test compares two implementations.
// Run: node scripts/test_explorer_models.js   (exit code 0 = all pass)
'use strict';
const path = require('path');
const M = require(path.join(__dirname, '..', 'webapp', 'static', 'explorer_models.js'));

let pass = 0;
let fail = 0;
function check(name, cond, info) {
  if (cond) pass++;
  else { fail++; console.log(`FAIL ${name}${info ? ' :: ' + info : ''}`); }
}

// mpi_only.c / hybrid.c compute_row_distribution(), transcribed literally.
function cRowDistribution(N, size) {
  const counts = [];
  const displs = [];
  const base = Math.floor(N / size);
  const rem = N % size;
  let offsetRows = 0;
  for (let r = 0; r < size; r++) {
    const rows = base + (r < rem ? 1 : 0);
    counts[r] = rows * N;
    displs[r] = offsetRows * N;
    offsetRows += rows;
  }
  return { counts, displs };
}

// hybrid.c:240-243, transcribed literally (rows relative to the rank's A_local).
function cThreadSlice(myRows, nthreads, tid) {
  const base = Math.floor(myRows / nthreads);
  const rem = myRows % nthreads;
  const threadRows = base + (tid < rem ? 1 : 0);
  const threadStart = tid * base + (tid < rem ? tid : rem);
  return { threadStart, threadRows };
}

// The demo only offers the canonical values, but uneven N and worker counts
// are included so the remainder branch of every split is actually exercised
// (all canonical N divide evenly by 1, 2, 4 and 8).
const NS = [256, 257, 512, 1000, 1001, 1024, 2048, 4096];
const BSS = [16, 32, 64, 128];
const PS = [1, 2, 3, 4, 5, 6, 7, 8];
const HYBRID = [[1, 1], [2, 1], [2, 2], [2, 4], [3, 2], [2, 3], [3, 1], [1, 3]];

function structural(m, label) {
  const G = m.G;
  // phases in order, none empty, offsets contiguous
  const want = m.ranks.length ? ['scatter', 'bcast', 'compute', 'gather'] : ['compute'];
  check(`${label} phase order`, JSON.stringify(m.phases.map((p) => p.key)) === JSON.stringify(want));
  let off = 0;
  let t = 0;
  m.phases.forEach((p) => {
    check(`${label} ${p.key} has steps`, p.steps > 0, `steps=${p.steps}`);
    check(`${label} ${p.key} offset`, p.offset === off);
    check(`${label} ${p.key} seconds>0`, p.seconds > 0);
    check(`${label} ${p.key} start`, Math.abs(p.start - t) < 1e-9);
    off += p.steps;
    t += p.seconds;
  });
  check(`${label} total`, m.total === off);

  // grid rows and real rows each covered exactly once, in contiguous worker order
  let gr = 0;
  let rr = 0;
  m.workers.forEach((w) => {
    check(`${label} ${w.label} grid band contiguous`, w.band.start === gr, `${w.band.start} vs ${gr}`);
    check(`${label} ${w.label} real band contiguous`, w.real.start === rr, `${w.real.start} vs ${rr}`);
    gr += w.band.len;
    rr += w.real.len;
  });
  check(`${label} grid rows covered`, gr === G);
  check(`${label} real rows covered`, rr === m.N);

  // colours: one distinct stock per worker, and only --t0..--t7 exist in style.css
  const hues = m.workers.map((w) => w.hue);
  check(`${label} hues distinct`, new Set(hues).size === hues.length);
  check(`${label} hues within --t0..--t7`, hues.every((h) => h >= 0 && h <= 7));

  // running every step adds exactly G (all of k) into every cell of C, once
  const acc = new Array(G * G).fill(0);
  m.workers.forEach((w) => w.steps.forEach((st) => {
    check(`${label} ${w.label} step inside own rows`, st.r0 >= w.band.start && st.r1 <= w.band.start + w.band.len);
    for (let r = st.r0; r < st.r1; r++) for (let c = st.c0; c < st.c1; c++) acc[r * G + c] += st.k1 - st.k0;
  }));
  check(`${label} C fully computed`, acc.every((v) => v === G), `min=${Math.min(...acc)} max=${Math.max(...acc)}`);
  check(`${label} computeLen`, m.computeLen === Math.max(...m.workers.map((w) => w.steps.length)));
}

// --- sequential and OpenMP ---
NS.forEach((N) => {
  ['naive', 'blocked'].forEach((algo) => {
    BSS.forEach((bs) => {
      const seq = M.build('sequential', { N, algo, blockSize: bs });
      structural(seq, `seq N=${N} ${algo} BS=${bs}`);
      const omp1 = M.build('openmp', { N, threads: 1, algo, blockSize: bs });
      check(`seq total == openmp T=1 total (N=${N} ${algo} BS=${bs})`, seq.total === omp1.total, `${seq.total} vs ${omp1.total}`);
      PS.forEach((T) => {
        const m = M.build('openmp', { N, threads: T, algo, blockSize: bs });
        structural(m, `omp N=${N} T=${T} ${algo} BS=${bs}`);
        // libgomp schedule(static) with no chunk: same base/rem split as the C code
        const { counts, displs } = cRowDistribution(N, T);
        m.workers.forEach((w, t) => {
          check(`omp N=${N} T=${T} T${t} rows`, w.real.len * N === counts[t] && w.real.start * N === displs[t]);
        });
      });
    });
  });
});

// --- MPI (both kernels, as mpi_only.c now accepts algo/block_size) ---
NS.forEach((N) => {
  PS.forEach((P) => {
   ['naive', 'blocked'].forEach((algo) => {
    const m = M.build('mpi', { N, processes: P, algo, blockSize: 32 });
    const label = `mpi N=${N} P=${P} ${algo}`;
    structural(m, label);
    check(`${label} kernel follows algo`, m.algo === algo && (algo === 'blocked' ? m.tile > 0 : m.tile === 0));
    check(`${label} one worker per rank`, m.workers.length === P && m.ranks.every((r) => r.workers.length === 1));
    const { counts, displs } = cRowDistribution(N, P);
    m.ranks.forEach((rk, r) => {
      check(`${label} rank ${r} counts`, rk.counts === counts[r], `${rk.counts} vs ${counts[r]}`);
      check(`${label} rank ${r} displs`, rk.displs === displs[r], `${rk.displs} vs ${displs[r]}`);
    });
    const sc = m.phases.find((p) => p.key === 'scatter');
    const ga = m.phases.find((p) => p.key === 'gather');
    check(`${label} one scatter/gather step per rank`, sc.steps === P && ga.steps === P);
   });
  });
});

// --- hybrid ---
NS.forEach((N) => {
  BSS.forEach((bs) => {
    HYBRID.forEach(([P, T]) => {
     ['naive', 'blocked'].forEach((algo) => {
      const m = M.build('hybrid', { N, processes: P, threads: T, algo, blockSize: bs });
      const label = `hybrid N=${N} P=${P} T=${T} BS=${bs} ${algo}`;
      structural(m, label);
      check(`${label} kernel follows algo`, m.algo === algo && (algo === 'blocked' ? m.tile > 0 : m.tile === 0));
      check(`${label} worker count`, m.workers.length === P * T);
      const { counts, displs } = cRowDistribution(N, P);
      m.ranks.forEach((rk, r) => {
        check(`${label} rank ${r} counts`, rk.counts === counts[r]);
        check(`${label} rank ${r} displs`, rk.displs === displs[r]);
        const myRows = counts[r] / N;
        rk.workers.forEach((id, tid) => {
          const w = m.workers[id];
          const s = cThreadSlice(myRows, T, tid);
          check(`${label} R${r} T${tid} slice`, w.real.start - rk.real.start === s.threadStart && w.real.len === s.threadRows,
            `model ${w.real.start - rk.real.start}+${w.real.len} vs C ${s.threadStart}+${s.threadRows}`);
          check(`${label} R${r} T${tid} grid band inside rank`, w.band.start >= rk.band.start && w.band.start + w.band.len <= rk.band.start + rk.band.len);
        });
      });
     });
    });
  });
});

// --- defaults: with no algo, each binary's own default kernel ---
check('default: mpi_only is naive', M.build('mpi', { N: 512, processes: 2 }).algo === 'naive');
check('default: hybrid is blocked', M.build('hybrid', { N: 512, processes: 2, threads: 2, blockSize: 32 }).algo === 'blocked');
// same kernel => same compute work: seq, openmp T=1, mpi P=1, hybrid 1x1 all match
['naive', 'blocked'].forEach((algo) => {
  const cfg = { N: 1024, algo, blockSize: 64 };
  const len = (v, extra) => M.build(v, Object.assign({}, cfg, extra)).computeLen;
  const seq = len('sequential', {});
  check(`same kernel, one worker, same work (${algo})`,
    seq === len('openmp', { threads: 1 }) && seq === len('mpi', { processes: 1 }) && seq === len('hybrid', { processes: 1, threads: 1 }),
    `${seq} ${len('openmp', { threads: 1 })} ${len('mpi', { processes: 1 })} ${len('hybrid', { processes: 1, threads: 1 })}`);
});

// --- timing ---
{
  const m = M.build('mpi', { N: 1024, processes: 4 });
  check('timing: unmeasured is a model', m.measured === null);
  M.setTiming(m, { time_comm: 1, time_compute: 3 });
  const comm = m.phases.filter((p) => p.key !== 'compute').reduce((a, p) => a + p.seconds, 0);
  const comp = m.phases.find((p) => p.key === 'compute').seconds;
  check('timing: measured comm share 25%', Math.abs(comm / (comm + comp) - 0.25) < 0.01, `${comm / (comm + comp)}`);
  const bc = m.phases.find((p) => p.key === 'bcast').seconds;
  const sc = m.phases.find((p) => p.key === 'scatter').seconds;
  check('timing: Bcast gets most comm time (moves P-1 full copies)', bc > sc);
  M.setTiming(m, null);
  check('timing: reset to model', m.measured === null);
  const p1 = M.build('hybrid', { N: 512, processes: 1, threads: 1, blockSize: 32 });
  M.setTiming(p1, { time_comm: 0.0001, time_compute: 1 });
  check('timing: P=1 phases stay visible', p1.phases.every((p) => p.seconds >= 0.6));
  const omp = M.build('openmp', { N: 512, threads: 4, algo: 'blocked', blockSize: 32 });
  M.setTiming(omp, { time_comm: 1, time_compute: 1 });
  check('timing: single-phase variants ignore comm', omp.phases[0].seconds === M.BASE_SECONDS);
}

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
