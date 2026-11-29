// Pure data models of each variant's execution strategy: who owns which rows,
// which phases run in what order, and the per-worker compute steps. No DOM
// here, so the same file is checked in Node against the C sources
// (scripts/test_explorer_models.js) and drawn in the browser by explorer.js.
// Every row split uses the same formula as the C code:
//   compute_row_distribution() in mpi_only.c / hybrid.c   (ranks)
//   hybrid.c:240-243                                      (threads inside a rank)
//   libgomp schedule(static) in openmp_only.c             (threads)
// i.e. base = n / parts, and the first n % parts workers get one extra row.
(function (root) {
  'use strict';

  const G = 16;               // the grids are a G x G picture of the N x N matrices
  const BASE_SECONDS = 24;    // a whole run lasts this long at 1x
  const MIN_PHASE_SECONDS = 0.6;

  function split(total, parts, offset) {
    const base = Math.floor(total / parts);
    const rem = total % parts;
    const out = [];
    for (let p = 0; p < parts; p++) {
      out.push({ start: (offset || 0) + p * base + Math.min(p, rem), len: base + (p < rem ? 1 : 0) });
    }
    return out;
  }

  // One step = one unit of work drawn on the grid. naive: one (row, k) pair,
  // loop order i-k-j. blocked: one (ii, kk, jj) tile, loop order ii-kk-jj,
  // tiles counted from the first row of the worker's own slice, exactly as
  // multiply_blocked() tiles from row 0 of the A_rows pointer it is given.
  function buildSteps(algo, tile, band) {
    const out = [];
    const end = band.start + band.len;
    if (algo === 'naive') {
      for (let i = band.start; i < end; i++) {
        for (let k = 0; k < G; k++) out.push({ r0: i, r1: i + 1, k0: k, k1: k + 1, c0: 0, c1: G });
      }
    } else {
      for (let ii = band.start; ii < end; ii += tile) {
        for (let kk = 0; kk < G; kk += tile) {
          for (let jj = 0; jj < G; jj += tile) {
            out.push({
              r0: ii, r1: Math.min(ii + tile, end),
              k0: kk, k1: Math.min(kk + tile, G),
              c0: jj, c1: Math.min(jj + tile, G),
            });
          }
        }
      }
    }
    return out;
  }

  // block_size expressed in grid cells (a cell is N/G real rows).
  function gridTile(N, blockSize) {
    return Math.max(2, Math.min(8, Math.round((blockSize * G) / N)));
  }

  function phase(key, label, steps) {
    return { key, label, steps, seconds: 0, offset: 0, start: 0 };
  }

  function finish(m) {
    m.computeLen = Math.max(...m.workers.map((w) => w.steps.length));
    m.phases.forEach((p) => { if (p.key === 'compute') p.steps = m.computeLen; });
    let off = 0;
    m.phases.forEach((p) => { p.offset = off; off += p.steps; });
    m.total = off;
    m.ownerOfRow = [];
    m.workers.forEach((w) => { for (let r = w.band.start; r < w.band.start + w.band.len; r++) m.ownerOfRow[r] = w.id; });
    m.rankOfRow = [];
    m.ranks.forEach((rk) => { for (let r = rk.band.start; r < rk.band.start + rk.band.len; r++) m.rankOfRow[r] = rk.id; });
    setTiming(m, null);
    return m;
  }

  function base(variant, cfg, extra) {
    return Object.assign({
      variant,
      key: JSON.stringify([variant, cfg]),
      G,
      N: cfg.N,
      algo: cfg.algo,
      blockSize: cfg.blockSize,
      tile: cfg.algo === 'blocked' ? gridTile(cfg.N, cfg.blockSize) : 0,
      workers: [],
      ranks: [],
      phases: [],
      measured: null,
    }, extra);
  }

  function sequential(cfg) {
    const m = base('sequential', cfg, { threads: 1, processes: 1 });
    const band = { start: 0, len: G };
    m.workers.push({
      id: 0, label: 'T0', tag: 'T0', hue: 0, rank: null, tid: 0,
      band, real: { start: 0, len: cfg.N }, steps: buildSteps(cfg.algo, m.tile, band),
    });
    m.phases.push(phase('compute', 'Compute', 0));
    return finish(m);
  }

  function openmp(cfg) {
    const T = cfg.threads;
    const m = base('openmp', cfg, { threads: T, processes: 1 });
    const bands = split(G, T);
    const real = split(cfg.N, T);
    bands.forEach((band, t) => m.workers.push({
      id: t, label: `T${t}`, tag: `T${t}`, hue: t, rank: null, tid: t,
      band, real: real[t], steps: buildSteps(cfg.algo, m.tile, band),
    }));
    m.phases.push(phase('compute', 'Compute', 0));
    return finish(m);
  }

  // Shared by MPI (T = 1) and hybrid (T threads); either kernel.
  function distributed(variant, cfg, P, T, algo) {
    const m = base(variant, Object.assign({}, cfg, { algo }), { threads: T, processes: P });
    m.algo = algo;
    m.tile = algo === 'blocked' ? gridTile(cfg.N, cfg.blockSize) : 0;
    const rankBands = split(G, P);
    const rankReal = split(cfg.N, P);
    rankBands.forEach((rb, r) => {
      const rr = rankReal[r];
      const rank = {
        id: r, band: rb, real: rr,
        counts: rr.len * cfg.N, displs: rr.start * cfg.N,   // in doubles, as in the C code
        workers: [],
      };
      const tb = split(rb.len, T, rb.start);
      const tr = split(rr.len, T, rr.start);
      for (let t = 0; t < T; t++) {
        const id = m.workers.length;
        m.workers.push({
          id,
          label: T > 1 ? `R${r} T${t}` : `R${r}`,
          tag: T > 1 ? `${r}.${t}` : `R${r}`,
          hue: id,                 // global index: R0 T0 and R1 T0 never share a colour
          rank: r, tid: t,
          band: tb[t], real: tr[t],
          steps: buildSteps(algo, m.tile, tb[t]),
        });
        rank.workers.push(id);
      }
      m.ranks.push(rank);
    });
    m.phases.push(
      phase('scatter', 'Scatterv', P),
      phase('bcast', 'Bcast', 1),
      phase('compute', 'Compute', 0),
      phase('gather', 'Gatherv', P),
    );
    return finish(m);
  }

  // Both take the same naive|blocked choice as sequential/openmp. The defaults
  // are each binary's own default when algo is not passed on its command line.
  function mpi(cfg) {
    return distributed('mpi', cfg, cfg.processes, 1, cfg.algo || 'naive');
  }

  function hybrid(cfg) {
    return distributed('hybrid', cfg, cfg.processes, cfg.threads, cfg.algo || 'blocked');
  }

  // Bytes each communication phase moves between processes. Root's own band
  // in Scatterv/Gatherv is a local copy, so it is not counted.
  function commBytes(m) {
    if (!m.ranks.length) return null;
    const N = m.N;
    const P = m.ranks.length;
    const offRoot = (N - m.ranks[0].real.len) * N * 8;
    return { scatter: offRoot, bcast: (P - 1) * N * N * 8, gather: offRoot };
  }

  // Phase lengths. Without a measurement they are fixed model proportions.
  // With a measured run (MPI / hybrid only), comm vs compute follows the real
  // time_comm / time_compute ratio, and comm is split across Scatterv, Bcast
  // and Gatherv by bytes moved, since the binary reports only their sum.
  function setTiming(m, measured) {
    const P = m.phases;
    const byKey = Object.fromEntries(P.map((p) => [p.key, p]));
    m.measured = null;
    if (P.length === 1) {
      P[0].seconds = BASE_SECONDS;
    } else {
      const ok = measured && measured.time_compute > 0 && measured.time_comm >= 0;
      if (!ok) {
        byKey.scatter.seconds = 3;
        byKey.bcast.seconds = 2;
        byKey.compute.seconds = 16;
        byKey.gather.seconds = 3;
      } else {
        const tc = measured.time_compute;
        const tm = measured.time_comm;
        const commShare = tm / (tc + tm);
        const comm = BASE_SECONDS * commShare;
        const bytes = commBytes(m);
        const sum = bytes.scatter + bytes.bcast + bytes.gather;
        const w = sum > 0
          ? { scatter: bytes.scatter / sum, bcast: bytes.bcast / sum, gather: bytes.gather / sum }
          : { scatter: 1 / 3, bcast: 1 / 3, gather: 1 / 3 };
        byKey.compute.seconds = Math.max(MIN_PHASE_SECONDS, BASE_SECONDS - comm);
        ['scatter', 'bcast', 'gather'].forEach((k) => {
          byKey[k].seconds = Math.max(MIN_PHASE_SECONDS, comm * w[k]);
        });
        m.measured = { time_comm: tm, time_compute: tc, commShare };
      }
    }
    let t = 0;
    P.forEach((p) => { p.start = t; t += p.seconds; });
    m.seconds = t;
    return m;
  }

  const BUILDERS = { sequential, openmp, mpi, hybrid };
  function build(variant, cfg) {
    const b = BUILDERS[variant];
    if (!b) throw new Error(`unknown variant ${variant}`);
    return b(cfg);
  }

  const api = { G, BASE_SECONDS, split, buildSteps, gridTile, build, setTiming, commBytes };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ExplorerModels = api;
})(typeof window !== 'undefined' ? window : globalThis);
