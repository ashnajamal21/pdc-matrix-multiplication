// Interactive, slowed-down model of how workers split A x B = C, drawn on 8x8
// matrices of real digits generated from the form's seed. Rows are assigned
// by an owner map (model row -> worker id) built with the exact split of the C
// code: OpenMP threads, MPI ranks, or Hybrid ranks then threads (splitRanks).
// It is a model, not a measurement: the real binary runs via the Run button.
(function () {
  'use strict';

  const M = 8;                // model matrices are M x M (8 divides by 1, 2, 4, 8)
  const STEP_SECONDS = 0.45;  // one cell-step at 1x: fixed, so fewer steps per worker visibly finish sooner
  const TILE = 2;             // blocked kernel: one model tile = TILE x TILE model cells
  const MAC_SECONDS = 1.2;    // one multiply-add of chapter ② at 1x: slow enough to read the numbers
  const SPEEDS = [0.25, 0.5, 1, 2];
  const CHAPTERS = ['① Split', '② Multiply one cell', '③ All at once', '④ Join'];
  let speed = 1;
  let raf = 0;
  let mounted = null;         // stage of the live mount, so its click handler can be dropped

  const svg = (body, fill) =>
    `<svg viewBox="0 0 24 24" width="18" height="18" fill="${fill ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  const ICON = {
    restart: svg('<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>'),
    back: svg('<polygon points="19 20 9 12 19 4 19 20"/><line x1="5" y1="19" x2="5" y2="5"/>'),
    forward: svg('<polygon points="5 4 15 12 5 20 5 4"/><line x1="19" y1="5" x2="19" y2="19"/>'),
    play: svg('<polygon points="6 4 20 12 6 20 6 4"/>', true),
    pause: svg('<rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/>', true),
  };

  // Every user-facing string of the explorer, per variant. c = { N, W, L, P, T, labels, algo, bs };
  // code() also gets the worker w, its real rows lo..hi and its rank's first real row rlo.
  // join(c, r) / joinLane(c, rank, r) word chapter ④ at its step r (MPI/Hybrid: ranks 0..r gathered).
  const NAIVE = (i, rows, a, cc) => `for (i = ${i}; i < ${rows}; i++)\n  for (k = 0; k < N; k++)\n    for (j = 0; j < N; j++)\n      ${cc}[i][j] += ${a}[i][k] * B[k][j];`;
  const n = (k, word) => `${k} ${word}${k === 1 ? '' : 's'}`;
  // What one ③ step is, per kernel; who = 'the thread' / 'every thread' / 'every rank'.
  const work = (c) => (c.algo === 'blocked' ? 'processes one tile of its own rows' : 'computes one of its own cells');
  const stepDef = (c, who) => (c.algo === 'blocked'
    ? `One step = ${who} processes one (ii, kk, jj) tile in the loop order of <code>multiply_blocked</code> (ii &rarr; kk &rarr; jj); tile = ${TILE}&times;${TILE} model cells for block_size ${c.bs}. A tile adds only its ${TILE} k terms, so a cell of C shows a partial sum (grey) until all ${M / TILE} kk tiles have added to it.${c.W === M ? ` With one model row per worker the tiles are clipped to 1&times;${TILE} (i_max in the C code), so ${c.L} steps here is a model artefact, not a slowdown.` : ''} `
    : `One step = ${who} computes one cell of C (one dot product). `);
  const gathered = (c, r) => `MPI_Gatherv copies each rank's rows of C into the root's C, shown one rank per step: ${r === 0 ? 'rank 0 copies its own rows' : `rank ${r}'s rows arrive`}` +
    (r === c.P - 1 ? ' — C is complete on rank 0.' : ` (${r + 1} of ${c.P}).`);
  const VARIANT_COPY = {
    sequential: {
      lanes: 'Thread',
      caps: ['read &mdash; every row', 'read &mdash; all of it', 'written &mdash; every cell'],
      split: (c) => `① Split: nothing to split — one thread (${c.labels[0]}) owns all ${M} rows; there is no team and no fork.`,
      compute: (c) => (c.algo === 'blocked'
        ? `③ One tile per step: the single thread walks the tiles in ii → kk → jj order; each tile adds ${TILE} k terms into a block of C.`
        : '③ One cell per step: the single thread works through C row by row, one dot product at a time.'),
      join: () => `④ Done: the one thread has computed all ${M * M} cells of C — there is nothing to join.`,
      joinLane: () => 'done',
      wait: 'done',
      overview: (c) => `One thread computes all ${M * M} cells of C, row by row; each cell is one dot product of a row of A with a column of B. Nothing is split, so the ${M * M} cells take <b>${c.L}</b> steps. <b>Click the thread or a row</b> to follow it; hover a cell of C to see which row of A and column of B it needs.`,
      reads: 'It reads all of A and all of B and writes every cell of C.',
      code: (c) => (c.algo === 'naive'
        ? `multiply_naive(A, B, C, ${c.N});\n${NAIVE(0, 'N', 'A', 'C')}`
        : `multiply_blocked(A, B, C, ${c.N}, ${c.N}, ${c.bs});   // all rows\n  // tiles: ii -> kk -> jj`),
      foot: (c) => `A slowed-down model of <code>sequential.c</code>. ${stepDef(c, 'the thread')}`,
    },
    openmp: {
      lanes: 'Threads',
      caps: ['read &mdash; own rows only', 'read &mdash; shared by all', 'written &mdash; own rows only'],
      split: (c) => (c.W === 1
        ? `① Split: with one thread there is no team to fork — ${c.labels[0]} owns all ${M} rows.`
        : `① Split: the master thread forks a team of ${c.W} threads; each one owns ${M / c.W} of the ${M} rows of A and C.`),
      compute: (c) => `③ All at once (ideal model): every thread ${work(c)} per step, all at the same time.`,
      join: (c) => (c.W === 1
        ? '④ Join: one thread, so the implicit barrier at the end of the parallel region has nobody to wait for — C is complete.'
        : `④ Join: each thread stops at the implicit barrier at the end of the parallel region until all ${c.W} have arrived. The ${M} rows split evenly here, so every thread had the same ${c.L} steps and none waits; the team joins and C is complete.`),
      joinLane: () => 'at barrier · joined',
      wait: 'done · waiting at barrier',
      overview: (c) => `The team splits the ${M} rows of C into <b>${c.W}</b> contiguous band${c.W > 1 ? 's' : ''}. Each thread multiplies its own rows of A by all of B &mdash; no two threads ever touch the same cell of C, so no locks are needed. With ${c.W} thread${c.W > 1 ? 's' : ''} the ${M * M} cells take <b>${c.L}</b> steps. <b>Click a thread or a row</b> to follow it; hover a cell of C to see which row of A and column of B it needs.`,
      reads: 'It reads only its own rows of A plus all of B (shared, never written) and writes only its own rows of C.',
      code: (c, w, lo, hi) => (c.algo === 'naive'
        ? `#pragma omp parallel for schedule(static)\nfor (i = ${lo}; i < ${hi + 1}; i++)       // ${c.labels[w]}'s rows\n  for (k = 0; k < ${c.N}; k++)\n    for (j = 0; j < ${c.N}; j++)\n      C[i][j] += A[i][k] * B[k][j];`
        : `#pragma omp parallel\nmy_rows = ${lo}..${hi}                // ${c.labels[w]}'s slice\nmultiply_blocked(A+${lo}, B, C+${lo}, ${hi - lo + 1}, ${c.N}, ${c.bs});\n  // tiles: ii -> kk -> jj`),
      foot: (c) => `A slowed-down model of the row split in <code>openmp_only.c</code>. ${stepDef(c, 'every thread')}All threads at the same time: the ideal case, not a timing. `,
    },
    mpi: {
      lanes: 'Ranks',
      caps: ['on the root &mdash; scattered by rows', 'on the root &mdash; broadcast whole', 'on the root &mdash; gathered at the end'],
      split: (c) => `① Split: ${c.P === 1 ? 'one process, so no other rank to share memory with' : `${c.P} separate processes that share no memory`}. MPI_Scatterv sends each rank its own ${n(M / c.P, 'row')} of A; MPI_Bcast copies all of B to every rank.`,
      compute: (c) => `③ All at once (ideal model): every rank ${work(c)} per step, in its own memory (the boxes above). The root's C (main strip) stays empty until the gather.`,
      join: (c, r) => `④ Join: ${gathered(c, r)}`,
      joinLane: (c, rank, r) => (rank <= r ? 'gathered on the root' : 'waiting in MPI_Gatherv'),
      wait: 'done · waiting in MPI_Gatherv',
      overview: (c) => `MPI starts <b>${c.P}</b> process${c.P > 1 ? 'es' : ''}, each with its own memory: each rank holds only its own rows of A, its own copy of B and its own rows of C (the boxes above). No two ranks write the same cell; the only data that moves is the scatter, the broadcast and the gather. With ${c.P} rank${c.P > 1 ? 's' : ''} the ${M * M} cells take <b>${c.L}</b> steps. <b>Click a rank or a row</b> to follow it; hover a cell of C to see which row of A and column of B it needs.`,
      reads: 'It reads only the rows of A it received plus its own copy of B, and writes only its own rows of C (C_local); MPI_Gatherv copies them to the root.',
      code: (c, w, lo, hi) => `MPI_Scatterv(A, counts, displs, ..., A_local, ...);  // rows ${lo}..${hi}\nMPI_Bcast(B, N*N, ...);                 // full copy of B\n${c.algo === 'naive' ? NAIVE(0, `${hi - lo + 1}`, 'A_local', 'C_local') : `multiply_blocked(A_local, B, C_local, ${hi - lo + 1}, ${c.N}, ${c.bs});\n  // tiles: ii -> kk -> jj`}\nMPI_Gatherv(C_local, ..., C, counts, displs, ...);`,
      foot: (c) => `A slowed-down model of the row split in <code>mpi_only.c</code>.${stepDef(c, 'every rank')}All ranks at the same time: the ideal case, not a timing; the real scatter, broadcast and gather also take time. `,
    },
    hybrid: {
      lanes: 'Ranks × threads',
      caps: ['on the root &mdash; scattered by rows', 'on the root &mdash; broadcast whole', 'on the root &mdash; gathered at the end'],
      split: (c) => `① Split: MPI_Scatterv hands ${n(c.P, 'rank')} ${M / c.P} rows of A each, MPI_Bcast copies B to every rank, and inside each rank ${c.T === 1 ? 'one OpenMP thread takes all' : `${c.T} OpenMP threads share out`} those rows.`,
      compute: (c) => `③ All at once (ideal model): every thread of every rank ${work(c)} per step, in its rank's own memory (the boxes above). The root's C (main strip) stays empty until the gather.`,
      join: (c, r) => `④ Join: each rank's threads have met at the barrier that ends the parallel region; then ${gathered(c, r)}`,
      joinLane: (c, rank, r) => (rank <= r ? 'gathered on the root' : 'waiting in MPI_Gatherv'),
      wait: 'done · waiting at barrier',
      overview: (c) => `Rows split twice, as in <code>hybrid.c</code>: first across <b>${c.P}</b> rank${c.P > 1 ? 's' : ''} with separate memory (the boxes above), then across <b>${c.T}</b> thread${c.T > 1 ? 's' : ''} inside each rank, which share that rank's memory. ${n(c.W, 'worker')}, so the ${M * M} cells take <b>${c.L}</b> steps. <b>Click a worker or a row</b> to follow it; hover a cell of C to see which row of A and column of B it needs.`,
      reads: 'Its rank received these rows of A and its own copy of B; the threads of one rank share that memory, and each writes only its own rows of C_local.',
      code: (c, w, lo, hi, rlo) => `MPI_Scatterv(A, ..., A_local, ...);   // rank's rows\nMPI_Bcast(B, N*N, ...);\n${c.algo === 'naive' ? `#pragma omp parallel for schedule(static)   // ${c.labels[w]}: local rows ${lo - rlo}..${hi - rlo}\n${NAIVE(lo - rlo, hi - rlo + 1, 'A_local', 'C_local')}` : `#pragma omp parallel                  // ${c.labels[w]}: local rows ${lo - rlo}..${hi - rlo}\nmultiply_blocked(A_local+${lo - rlo}, B, C_local+${lo - rlo}, ${hi - lo + 1}, ${c.N}, ${c.bs});`}\nMPI_Gatherv(C_local, ..., C, counts, displs, ...);`,
      foot: (c) => `A slowed-down model of the rank-then-thread split in <code>hybrid.c</code>. ${stepDef(c, 'every thread')}All threads at the same time: the ideal case, not a timing. `,
    },
  };

  // Same formula as openmp_only.c / mpi_only.c: base = rows/parts, first rows%parts
  // parts get one extra row. Returns the owner map: owners[row] = worker id.
  function splitRows(parts, rows = M) {
    const base = Math.floor(rows / parts);
    const rem = rows % parts;
    const owners = [];
    for (let t = 0; t < parts; t++) {
      for (let i = 0; i < base + (t < rem ? 1 : 0); i++) owners.push(t);
    }
    return owners;
  }

  // hybrid.c: rows split across P ranks, then each rank's rows across its T threads.
  // Worker id = rank * T + thread. P = 1 is the OpenMP split, T = 1 the MPI split.
  function splitRanks(P, T, rows = M) {
    const owners = [];
    const perRank = splitRows(P, rows);
    for (let r = 0; r < P; r++) {
      splitRows(T, perRank.filter((x) => x === r).length).forEach((t) => owners.push(r * T + t));
    }
    return owners;
  }

  // The real row range of every worker, straight from the C code: compute_row_distribution
  // over N for the ranks, then the per-thread split of my_rows inside each rank.
  function cRanges(N, P, T) {
    const out = [];
    let off = 0;
    for (let r = 0; r < P; r++) {
      const myRows = Math.floor(N / P) + (r < N % P ? 1 : 0);
      const base = Math.floor(myRows / T);
      const rem = myRows % T;
      for (let t = 0; t < T; t++) {
        const lo = off + t * base + Math.min(t, rem);
        out.push({ lo, hi: lo + base + (t < rem ? 1 : 0) - 1 });
      }
      off += myRows;
    }
    return out;
  }

  // Real rows a worker covers, scaled up from its model rows (one model row = N/8 real rows).
  function realRowsOf(owners, W, N) {
    return Array.from({ length: W }, (_, w) => ({
      lo: Math.floor((owners.indexOf(w) * N) / M),
      hi: Math.floor(((owners.lastIndexOf(w) + 1) * N) / M) - 1,
    }));
  }

  const sameRanges = (a, b) => a.length === b.length && a.every((r, w) => r.lo === b[w].lo && r.hi === b[w].hi);

  // Once at load: for every allowed N and worker setup, the model's owner map scales up to
  // exactly the C code's real row split (OpenMP T, MPI P, Hybrid P x T).
  [256, 512, 1024, 2048, 4096].forEach((N) => {
    const setups = [[1, 1], [1, 2], [1, 4], [1, 8], [2, 1], [4, 1], [8, 1], [2, 2], [2, 4]];
    setups.forEach(([P, T]) => console.assert(sameRanges(realRowsOf(splitRanks(P, T), P * T, N), cRanges(N, P, T)),
      `matrix explorer: model split != C split for N=${N} P=${P} T=${T}`));
  });

  // Small seeded PRNG so the same seed always draws the same digits.
  function mulberry32(a) {
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Self-check, once per mount: the values the model shows equal A·B computed
  // independently in the C code's i-k-j loop order, every row has one owner,
  // and the real row ranges derived from the owner map match the C split of N.
  // shownAt(s) is what chapter ③ draws after s steps: every (i, j, k) term is added exactly once,
  // sums only grow (digits are >= 0), and after the last step every cell is final and equals A·B.
  function selfCheck(A, B, C, owners, W, realRows, N, P, L, shownAt) {
    const ref = new Array(M * M).fill(0);
    for (let i = 0; i < M; i++) {
      for (let k = 0; k < M; k++) {
        for (let j = 0; j < M; j++) ref[i * M + j] += A[i * M + k] * B[k * M + j];
      }
    }
    console.assert(ref.every((v, x) => v === C[x]), 'matrix explorer: shown C != A·B');
    console.assert(owners.length === M && owners.every((w) => w >= 0 && w < W), 'matrix explorer: bad owner map');
    console.assert(sameRanges(realRows, cRanges(N, P, W / P)),
      'matrix explorer: model rows do not map onto the real row split');
    let prev = shownAt(0);
    for (let s = 1; s <= L; s++) {
      const cur = shownAt(s);
      console.assert(cur.val.every((v, x) => v >= prev.val[x] && cur.kDone[x] >= prev.kDone[x]),
        `matrix explorer: partial sums shrink at step ${s}`);
      prev = cur;
    }
    console.assert(prev.kDone.every((d) => d === M) && prev.val.every((v, x) => v === C[x]),
      'matrix explorer: C after all steps != A·B');
  }

  // A worker's work units in the C code's order, over its model rows lo..hi. Naive: one cell (a whole
  // dot product, k = 0..M-1) per unit, row by row. Blocked: one (ii, kk, jj) tile of multiply_blocked,
  // ii -> kk -> jj, tiles counted from the worker's own first row (it gets A_rows + offset), clipped
  // at its last row like i_max.
  function unitsOf(lo, hi, blocked) {
    const out = [];
    if (!blocked) {
      for (let i = lo; i <= hi; i++) for (let j = 0; j < M; j++) out.push({ i0: i, i1: i, j0: j, j1: j, k0: 0, k1: M - 1 });
      return out;
    }
    for (let ii = lo; ii <= hi; ii += TILE) {
      for (let kk = 0; kk < M; kk += TILE) {
        for (let jj = 0; jj < M; jj += TILE) {
          out.push({ i0: ii, i1: Math.min(ii + TILE - 1, hi), k0: kk, k1: kk + TILE - 1, j0: jj, j1: jj + TILE - 1 });
        }
      }
    }
    return out;
  }

  function unmount() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    if (mounted) mounted.onclick = mounted.onkeydown = mounted.onkeyup = null;
    mounted = null;
  }

  // Chapter ② copy (kept apart from the phase/detail copy, which is worded per variant).
  // p: { i, j, who, k, a, b, sum, total } — k = pair being multiplied now, -1 = not started, M = all done.
  function cellText(p) {
    const cell = `C[${p.i}][${p.j}]`;
    if (p.k < 0) return { phase: '', hint: `Step forward to multiply the pairs one at a time.` };
    if (p.k >= M) return { phase: '', hint: `② showed one cell; ③ computes every cell this way, all owners at once.` };
    const last = p.k === M - 1;
    return {
      phase: `② Multiply one cell: ${p.who} computes ${cell}, one multiply-add per step. ` +
        `k = ${p.k}: ${p.a} × ${p.b} = ${p.a * p.b}, running sum ${p.sum}` +
        (last ? ` — ${cell} = ${p.total}, the value ${p.who} writes in ③.` : '.'),
      hint: last ? `All ${M} products added: ${cell} is done.` : `Pair ${p.k + 1} of ${M}.`,
    };
  }

  // cfg: { variant, N, seed, algo, blockSize, ranks (MPI processes, 1 without MPI),
  //        owners: [row -> worker id] (length 8), labels: [worker label] }; worker = rank * T + thread.
  function mount(stage, cfg) {
    unmount();
    mounted = stage;
    const { N, algo, owners, labels } = cfg;
    const W = labels.length;
    const V = VARIANT_COPY[cfg.variant] || VARIANT_COPY.openmp;
    const P = cfg.ranks || 1;
    const distributed = cfg.variant === 'mpi' || cfg.variant === 'hybrid';

    const rand = mulberry32(Number.isInteger(cfg.seed) ? cfg.seed : 42);
    const A = Array.from({ length: M * M }, () => Math.floor(rand() * 10));
    const B = Array.from({ length: M * M }, () => Math.floor(rand() * 10));
    const C = Array.from({ length: M * M }, (_, x) => {
      const i = Math.floor(x / M);
      const j = x % M;
      let sum = 0;
      for (let k = 0; k < M; k++) sum += A[i * M + k] * B[k * M + j];
      return sum;
    });

    // Each worker's work units (cells, or tiles for the blocked kernel): one unit per ③ step.
    const blocked = algo === 'blocked';
    const modelRows = labels.map((_, w) => ({ lo: owners.indexOf(w), hi: owners.lastIndexOf(w) }));
    const units = modelRows.map((r) => unitsOf(r.lo, r.hi, blocked));
    const L = Math.max(...units.map((u) => u.length));
    // C as ③ shows it after s steps: val = sum of the k terms added so far, kDone = how many of them.
    const shownAt = (s) => {
      const val = new Array(M * M).fill(0);
      const kDone = new Uint8Array(M * M);
      units.forEach((list) => list.slice(0, s).forEach((u) => {
        for (let i = u.i0; i <= u.i1; i++) {
          for (let j = u.j0; j <= u.j1; j++) {
            for (let k = u.k0; k <= u.k1; k++) val[i * M + j] += A[i * M + k] * B[k * M + j];
            kDone[i * M + j] += u.k1 - u.k0 + 1;
          }
        }
      }));
      return { val, kDone };
    };
    const realRows = realRowsOf(owners, W, N);
    selfCheck(A, B, C, owners, W, realRows, N, P, L, shownAt);
    const ctx = { N, W, L, P, T: W / P, labels, algo, bs: cfg.blockSize };
    const rankOf = (w) => Math.floor(w / ctx.T);

    // Running sums of one cell's dot product: sums[k] = Σ A[i][0..k]·B[0..k][j]. The math strip
    // renders from this, so the check below covers what the viewer reads.
    const sumsFor = (i, j) => {
      let acc = 0;
      return Array.from({ length: M }, (_, k) => (acc += A[i * M + k] * B[k * M + j]));
    };
    console.assert(C.every((v, x) => sumsFor(Math.floor(x / M), x % M)[M - 1] === v),
      'matrix explorer: chapter ② running sum != C');

    // The timeline is a list of chapters; global step g walks through them in order.
    // ② local = pair k being multiplied; ③ local = unit-steps done - 1;
    // ④ local = MPI/Hybrid: last rank gathered so far (one rank per step), else the single join step.
    const segments = [
      { ch: 1, steps: 1, sec: STEP_SECONDS },
      { ch: 2, steps: M, sec: MAC_SECONDS },
      { ch: 3, steps: L, sec: STEP_SECONDS },
      { ch: 4, steps: distributed ? P : 1, sec: STEP_SECONDS },
    ];
    const chStart = segments.map((seg, x) => segments.slice(0, x).reduce((n, p) => n + p.steps, 0));
    const TOTAL = segments.reduce((n, seg) => n + seg.steps, 0) - 1;
    const locate = (step) => {
      for (const seg of segments) {
        if (step < seg.steps) return { ch: seg.ch, local: step, sec: seg.sec };
        step -= seg.steps;
      }
      return null; // unreachable: step <= TOTAL
    };
    const CH2 = 1;        // global step of the first ② sub-step

    let g = 0;            // global timeline step, 0..TOTAL
    let s = 0;            // ③ unit-steps done by every worker (0 in ①②, L in ④), derived from g
    let pos = 0;          // fractional playback position
    let playing = false;
    let last = 0;
    let focus = null;     // worker id or null
    let cellPick = { i: modelRows[W > 1 ? 1 : 0].lo, j: 0 }; // the cell chapter ② multiplies

    // Owner tags span each contiguous run of rows in the first grid column.
    const tags = () => {
      let out = '';
      for (let r = 0; r < M;) {
        let e = r;
        while (e < M && owners[e] === owners[r]) e++;
        out += `<span class="omp-tag" style="--tc:var(--t${owners[r]});grid-row:${r + 1} / ${e + 1}">${labels[owners[r]]}</span>`;
        r = e;
      }
      return out;
    };
    const cellsHtml = (m) => Array.from({ length: M * M }, (_, x) => {
      const r = Math.floor(x / M);
      const tc = m === 'b' ? '' : `;--tc:var(--t${owners[r]})`;
      const v = m === 'a' ? A[x] : m === 'b' ? B[x] : '';
      // C cells are one roving tab stop: arrows move, Enter picks the cell for chapter ②
      const pickable = m === 'c' ? ` role="button" tabindex="-1" aria-label="C[${r}][${x % M}]"` : '';
      // explicit placement, so the tile frames below can overlap the cells
      const at = `grid-area:${r + 1} / ${(x % M) + 2}`;
      return `<span class="omp-cell" data-r="${r}" data-c="${x % M}" style="${at}${tc}"${pickable}>${v}</span>`;
    }).join('') + tilesHtml(m);
    // Blocked kernel: outline every tile the workers' units cover (A: i×k, B: k×j, C: i×j).
    function tilesHtml(m) {
      if (!blocked) return '';
      const seen = new Set();
      units.flat().forEach((u) => {
        const [r0, r1, c0, c1] = m === 'a' ? [u.i0, u.i1, u.k0, u.k1] : m === 'b' ? [u.k0, u.k1, u.j0, u.j1] : [u.i0, u.i1, u.j0, u.j1];
        seen.add(`${r0 + 1} / ${c0 + 2} / ${r1 + 2} / ${c1 + 3}`);
      });
      return [...seen].map((a) => `<span class="omp-tile" style="grid-area:${a}" aria-hidden="true"></span>`).join('');
    }

    // MPI / Hybrid: one box per rank with only what that rank holds (its rows of A and C, a copy of B).
    const rankCells = (r, m) => owners.map((w, i) => (Math.floor(w / ctx.T) !== r ? '' : Array.from({ length: M }, (_, j) =>
      `<span class="omp-cell" data-r="${i}" data-c="${j}" style="--tc:var(--t${w})">${m === 'a' ? A[i * M + j] : ''}</span>`).join(''))).join('');
    const ranksHtml = !distributed ? '' : `<div class="omp-ranks" style="--cols:${Math.min(P, 2)}">${Array.from({ length: P }, (_, r) => `
        <section class="omp-rank" data-rank="${r}" aria-label="Rank ${r} memory"${ctx.T === 1 ? ` style="--tc:var(--t${r})"` : ''}>
          <p class="omp-rank-head"><b>R${r}</b><span>own memory &middot; rows ${realRows[r * ctx.T].lo}–${realRows[r * ctx.T + ctx.T - 1].hi}</span><span class="omp-rank-b">copy of B</span></p>
          <div class="omp-rank-mats">${['a', 'c'].map((m) => `
            <div class="omp-rank-grid" data-rm="${m}"><span class="omp-tag" style="grid-row:1 / span ${M / P}">${m.toUpperCase()}</span>${rankCells(r, m)}</div>`).join('')}
          </div>
        </section>`).join('')}</div>`;

    stage.className = 'stage omp';
    stage.innerHTML = `
      <p class="omp-model">Model: 8&times;8 sample numbers. The real run multiplies ${N}&times;${N} random doubles. One model row = ${N / M} real rows.</p>
      <nav class="omp-chapters" aria-label="Chapters">${CHAPTERS
        .map((name, x) => `<button type="button" data-ch="${x}">${name}</button>`).join('')}</nav>
      ${ranksHtml}
      <div class="omp-mats">
        <figure class="omp-mat">
          <figcaption><b>A</b> <span>${V.caps[0]}</span></figcaption>
          <div class="omp-grid" data-m="a">${tags()}${cellsHtml('a')}</div>
        </figure>
        <span class="omp-op" aria-hidden="true">&times;</span>
        <figure class="omp-mat">
          <figcaption><b>B</b> <span>${V.caps[1]}</span></figcaption>
          <div class="omp-grid" data-m="b"><span class="omp-tag" style="grid-row:1 / ${M + 1}"></span>${cellsHtml('b')}</div>
        </figure>
        <span class="omp-op" aria-hidden="true">=</span>
        <figure class="omp-mat">
          <figcaption><b>C</b> <span>${V.caps[2]}</span></figcaption>
          <div class="omp-grid" data-m="c">${tags()}${cellsHtml('c')}</div>
        </figure>
      </div>
      <section class="omp-math" aria-label="Multiply one cell"></section>
      <div class="omp-transport">
        <button type="button" class="omp-btn" data-act="restart" aria-label="Restart">${ICON.restart}</button>
        <button type="button" class="omp-btn" data-act="back" aria-label="Step back">${ICON.back}</button>
        <button type="button" class="omp-btn omp-play" data-act="play" aria-label="Play"></button>
        <button type="button" class="omp-btn" data-act="forward" aria-label="Step forward">${ICON.forward}</button>
        <input type="range" class="omp-scrub" min="0" max="${TOTAL}" value="0" step="1" aria-label="Timeline step">
        <span class="omp-count"></span>
        <div class="omp-speed" role="group" aria-label="Playback speed">${SPEEDS
          .map((v) => `<button type="button" data-speed="${v}" aria-pressed="${v === speed}">${v}&times;</button>`)
          .join('')}</div>
      </div>
      <div class="omp-lanes" role="group" aria-label="${V.lanes} — click one to follow it"></div>
      <p class="omp-phase" role="status"></p>
      <div class="omp-detail"></div>
      <p class="omp-foot">${V.foot(ctx)}The real binary finishes in milliseconds &mdash; press <b>Run</b> to execute it for real.</p>`;

    const $ = (sel) => stage.querySelector(sel);
    const grid = (m) => [...stage.querySelectorAll(`.omp-grid[data-m="${m}"] .omp-cell`)];
    const el = { a: grid('a'), b: grid('b'), c: grid('c') };
    const rankEl = [...stage.querySelectorAll('.omp-rank-grid .omp-cell')];
    const rankBoxes = [...stage.querySelectorAll('.omp-rank')];

    const lanesEl = $('.omp-lanes');
    lanesEl.innerHTML = labels.map((lab, t) => `
      <button type="button" class="omp-lane" data-t="${t}" aria-pressed="false" style="--tc:var(--t${t})">
        <span class="omp-chip"><i></i>${lab}</span>
        <span class="omp-rows">rows ${realRows[t].lo}–${realRows[t].hi}</span>
        <span class="omp-track"><i></i></span>
        <span class="omp-status"></span>
      </button>`).join('');
    const lanes = [...lanesEl.children];

    const phaseEl = $('.omp-phase');
    const mathEl = $('.omp-math');
    const detailEl = $('.omp-detail');
    const countEl = $('.omp-count');
    const scrub = $('.omp-scrub');
    const playBtn = $('.omp-play');

    // The unit worker t processes at the current step, or null (split, or it already finished).
    const hotOf = (t) => (s >= 1 && s <= units[t].length ? units[t][s - 1] : null);
    const span = (a, b) => (a === b ? `${a}` : `${a}–${b}`);

    function render() {
      const { ch, local } = locate(g);
      s = ch === 3 ? local + 1 : ch === 4 ? L : 0;
      const sent = ch === 4 ? (distributed ? local : P - 1) : -1; // ④: ranks 0..sent are gathered on the root
      // role=status speaks on step and pause only, not on every step while playing
      phaseEl.setAttribute('aria-live', playing ? 'off' : 'polite');
      const kNow = ch === 2 ? local : -1;   // ②: row i of A and column j of B are read, pair k is live
      const pi = cellPick.i * M + cellPick.j;
      const sums = sumsFor(cellPick.i, cellPick.j);
      const shown = shownAt(s);

      // ③: what every (followed) worker touches this step: its C cells, the A and B entries they read.
      const hotC = new Uint8Array(M * M);
      const readA = new Uint8Array(M * M);
      const readB = new Uint8Array(M * M);
      for (let t = 0; t < W; t++) {
        const h = ch === 3 ? hotOf(t) : null;
        if (!h || (focus !== null && focus !== t)) continue;
        for (let i = h.i0; i <= h.i1; i++) {
          for (let j = h.j0; j <= h.j1; j++) hotC[i * M + j] = 1;
          for (let k = h.k0; k <= h.k1; k++) readA[i * M + k] = 1;
        }
        for (let k = h.k0; k <= h.k1; k++) for (let j = h.j0; j <= h.j1; j++) readB[k * M + j] = 1;
      }

      stage.querySelectorAll('.omp-chapters [data-ch]').forEach((b) => {
        if (Number(b.dataset.ch) === ch - 1) b.setAttribute('aria-current', 'step');
        else b.removeAttribute('aria-current');
      });

      for (let x = 0; x < M * M; x++) {
        const r = Math.floor(x / M);
        const c = x % M;
        const dim = ch !== 2 && focus !== null && owners[r] !== focus; // ② is about one cell, never dimmed
        const here = ch === 2 && x === pi;
        el.a[x].classList.toggle('read', ch === 2 ? r === cellPick.i : !!readA[x]);
        el.a[x].classList.toggle('k-now', ch === 2 && r === cellPick.i && c === kNow);
        el.a[x].classList.toggle('dim', dim);
        el.b[x].classList.toggle('read', ch === 2 ? c === cellPick.j : !!readB[x]);
        el.b[x].classList.toggle('k-now', ch === 2 && c === cellPick.j && r === kNow);
        // MPI/Hybrid: the root's C holds nothing until MPI_Gatherv in ④; ③ happens in the rank boxes.
        const rank = rankOf(owners[r]);
        const got = distributed ? rank <= sent : shown.kDone[x] > 0;
        const final = distributed ? got : shown.kDone[x] === M;
        const cc = el.c[x];
        const sumHere = here && !distributed; // MPI/Hybrid: ②'s running sum lives in the rank box
        cc.classList.toggle('filled', final || (sumHere && kNow === M - 1));
        cc.classList.toggle('partial', got && !final && !here);
        cc.classList.toggle('hot-c', (!distributed && !!hotC[x]) || here);
        cc.classList.toggle('arrive', distributed && ch === 4 && rank === sent);
        cc.classList.toggle('dim', dim);
        cc.textContent = sumHere ? sums[kNow] : !got ? '' : distributed ? C[x] : shown.val[x];
      }

      lanes.forEach((ln, t) => {
        const len = units[t].length;
        const done = s >= len;
        ln.style.setProperty('--w', (Math.min(s, len) / len).toFixed(3));
        ln.setAttribute('aria-pressed', String(focus === t));
        ln.classList.toggle('dim', focus !== null && focus !== t);
        ln.classList.toggle('done', done);
        const h = hotOf(t);
        ln.querySelector('.omp-status').textContent = ch === 4
          ? V.joinLane(ctx, rankOf(t), sent)
          : s === 0
            ? `${n(len, blocked ? 'tile' : 'cell')} to compute`
            : s >= L
              ? 'done'
              : done && !h
                ? V.wait
                : blocked
                  ? `tile ${s}/${len} · k ${span(h.k0, h.k1)}`
                  : `cell ${s}/${len} · C[${h.i0}][${h.j0}]`;
      });

      renderRanks(shown, hotC, readA, ch === 4 ? sent : -1, ch === 2 ? { x: pi, sum: sums[kNow], done: kNow === M - 1 } : null);
      phaseEl.textContent = ch === 4 ? V.join(ctx, sent) : s === 0 ? V.split(ctx) : V.compute(ctx);

      countEl.innerHTML = `<b>${g}</b> / ${TOTAL} steps`;
      scrub.value = g;
      scrub.setAttribute('aria-valuetext', `Step ${g} of ${TOTAL}, ${CHAPTERS[ch - 1]}`);
      stage.classList.toggle('playing', playing);
      playBtn.innerHTML = playing ? ICON.pause : ICON.play;
      playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play');

      // Chapter ②: its own phase line (overrides the one above) and the math strip.
      const kShown = ch === 1 ? -1 : ch === 2 ? kNow : M;
      const owner = owners[cellPick.i];
      const ct = cellText({ ...cellPick, who: labels[owner], k: kShown, a: A[cellPick.i * M + kNow], b: B[kNow * M + cellPick.j], sum: sums[kNow], total: C[pi] });
      if (ch === 2) phaseEl.textContent = ct.phase;
      renderMath(kShown, sums, owner, ct.hint);
      renderDetail();
    }

    // Chapter ② math strip, real text: row i of A over column j of B aligned by k, the products
    // and the running sum up to pair k (-1 = none yet, M = all done, nothing live).
    function renderMath(k, sums, owner, hint) {
      const { i, j } = cellPick;
      const cols = (fn) => Array.from({ length: M }, (_, n) => fn(n)).join('');
      const cls = (n) => (n === k ? ' class="now"' : n > k ? ' class="wait"' : '');
      const terms = Array.from({ length: Math.min(k + 1, M) }, (_, n) => `${A[i * M + n]}&middot;${B[n * M + j]}`);
      const expr = k < 0 ? '= &hellip;' : `= ${terms.join(' + ')}${k >= M - 1 ? ` = <b>${C[i * M + j]}</b>` : ' + &hellip;'}`;
      mathEl.style.setProperty('--tc', `var(--t${owner})`);
      mathEl.innerHTML = `
        <p class="omp-math-head"><span class="omp-chip"><i></i>${labels[owner]}</span>
          <span class="omp-math-f"><b>C[${i}][${j}]</b> = &Sigma;<sub>k</sub> A[${i}][k] &middot; B[k][${j}]</span>
          <span class="omp-math-hint">${hint}</span></p>
        <div class="omp-math-scroll"><table>
          <thead><tr><th scope="col">k</th>${cols((n) => `<th scope="col">${n}</th>`)}</tr></thead>
          <tbody>
            <tr class="pair a"><th scope="row">A[${i}][k]</th>${cols((n) => `<td${cls(n)}>${A[i * M + n]}</td>`)}</tr>
            <tr class="pair"><th scope="row">B[k][${j}]</th>${cols((n) => `<td${cls(n)}>${B[n * M + j]}</td>`)}</tr>
            <tr><th scope="row">product</th>${cols((n) => `<td${cls(n)}>${n <= k ? A[i * M + n] * B[n * M + j] : ''}</td>`)}</tr>
            <tr class="sum"><th scope="row">running sum</th>${cols((n) => `<td${cls(n)}>${n <= k ? sums[n] : ''}</td>`)}</tr>
          </tbody></table></div>
        <p class="omp-math-expr"><b>C[${i}][${j}]</b> ${expr}</p>`;
    }

    function renderDetail() {
      if (focus === null) {
        detailEl.innerHTML = `<p>${V.overview(ctx)}</p>`;
        return;
      }
      const t = focus;
      const len = units[t].length;
      const { lo, hi } = realRows[t];
      const mr = modelRows[t];
      const code = V.code(ctx, t, lo, hi, realRows[t - (t % ctx.T)].lo);
      const { ch, local } = locate(g);
      const h = ch === 3 ? hotOf(t) : null;
      let now;
      if (ch === 4) now = `${labels[t]}: ${V.joinLane(ctx, rankOf(t), distributed ? local : P - 1)}.`;
      else if (s === 0) now = `It has ${n(len, blocked ? 'tile' : 'cell')} of C to compute, one per step.`;
      else if (h && blocked) {
        const [I, J, K] = [span(h.i0, h.i1), span(h.j0, h.j1), span(h.k0, h.k1)];
        now = `Tile ${s} of ${len} (ii ${h.i0}, kk ${h.k0}, jj ${h.j0}): <span class="omp-formula">C[${I}][${J}] += A[${I}][${K}]&middot;B[${K}][${J}]</span> &mdash; ${h.k1 === M - 1 ? 'the last k tile, so these cells are now final.' : `a partial sum; k ${h.k1 + 1}–${M - 1} are still to come.`}`;
      } else if (h) now = `Step ${s}: <span class="omp-formula">C[${h.i0}][${h.j0}] = &Sigma;<sub>k</sub> A[${h.i0}][k]&middot;B[k][${h.j0}] = <b>${C[h.i0 * M + h.j0]}</b></span> (row ${h.i0} of A against column ${h.j0} of B).`;
      else now = `${labels[t]}: ${s >= L ? 'done' : V.wait}.`;
      const rowsTxt = mr.lo === mr.hi ? `row ${mr.lo}` : `rows ${mr.lo}–${mr.hi}`;
      detailEl.innerHTML = `<p><b style="color:var(--t${t})">${labels[t]}</b> owns model ${rowsTxt} = real rows <b>${lo}–${hi}</b> of C (${hi - lo + 1} of ${N}). ${now}</p><pre>${code}</pre><p>${V.reads}</p>`;
    }

    // Rank boxes (MPI / Hybrid): ③ happens here, in each rank's own C_local; in ④ the box whose
    // rows MPI_Gatherv is copying to the root now is marked. two = ②'s cell { x, sum, done } or null.
    function renderRanks(shown, hotC, readA, sent, two) {
      rankBoxes.forEach((box) => box.classList.toggle('sending', Number(box.dataset.rank) === sent));
      rankEl.forEach((cell) => {
        const r = Number(cell.dataset.r);
        const x = r * M + Number(cell.dataset.c);
        cell.classList.toggle('dim', focus !== null && owners[r] !== focus);
        if (cell.parentNode.dataset.rm !== 'c') { cell.classList.toggle('read', !!readA[x]); return; }
        const d = shown.kDone[x];
        const here = two && two.x === x;
        cell.classList.toggle('filled', d === M || (here && two.done));
        cell.classList.toggle('partial', d > 0 && d < M);
        cell.classList.toggle('hot-c', !!hotC[x] || !!here);
        cell.textContent = here ? two.sum : d ? shown.val[x] : '';
      });
    }

    function setStep(v) {
      g = Math.max(0, Math.min(TOTAL, v));
      pos = g;
      render();
    }

    function pause() {
      const was = playing;
      playing = false;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      render();
      // The text is usually unchanged from the last played step; re-set it a tick later so the
      // status region announces where playback stopped (a following setStep refills it first).
      if (was) {
        const txt = phaseEl.textContent;
        phaseEl.textContent = '';
        setTimeout(() => { if (!playing && !phaseEl.textContent) phaseEl.textContent = txt; }, 60);
      }
    }

    function frame(ts) {
      if (!playing) return;
      pos = Math.min(TOTAL, pos + ((ts - last) / 1000) * (speed / locate(g).sec));
      last = ts;
      const next = Math.floor(pos);
      if (next !== g) { g = next; render(); }
      if (pos >= TOTAL) pause();
      else raf = requestAnimationFrame(frame);
    }

    function play() {
      if (g >= TOTAL) setStep(0);
      playing = true;
      last = performance.now();
      raf = requestAnimationFrame(frame);
      render();
    }

    // onclick (not addEventListener): the stage element outlives each mount.
    stage.onclick = (e) => {
      const chap = e.target.closest('[data-ch]');
      if (chap) { pause(); setStep(chStart[Number(chap.dataset.ch)]); return; }
      const act = e.target.closest('[data-act]');
      if (act) {
        const a = act.dataset.act;
        if (a === 'play') { if (playing) pause(); else play(); }
        else { pause(); setStep(a === 'restart' ? 0 : g + (a === 'forward' ? 1 : -1)); }
        return;
      }
      const cCell = e.target.closest('.omp-grid[data-m="c"] .omp-cell');
      if (cCell) { pickCell(cCell); return; }
      const sp = e.target.closest('[data-speed]');
      if (sp) {
        speed = Number(sp.dataset.speed);
        stage.querySelectorAll('[data-speed]').forEach((b) => b.setAttribute('aria-pressed', String(b === sp)));
        return;
      }
      const lane = e.target.closest('.omp-lane');
      const cell = e.target.closest('.omp-grid[data-m="a"] .omp-cell');
      const pick = lane ? Number(lane.dataset.t) : cell ? owners[Number(cell.dataset.r)] : null;
      if (pick !== null) {
        focus = focus === pick ? null : pick;
        render();
      }
    };

    // Roving tab stop on C: only one cell is in the tab order at a time.
    let roving = el.c[cellPick.i * M + cellPick.j];
    roving.tabIndex = 0;
    const rove = (cell) => { roving.tabIndex = -1; roving = cell; cell.tabIndex = 0; };

    // Pick a cell of C: jump to the start of chapter ② for it.
    function pickCell(cell) {
      cellPick = { i: Number(cell.dataset.r), j: Number(cell.dataset.c) };
      rove(cell);
      pause();
      setStep(CH2);
    }

    // onkeydown/onkeyup (not addEventListener), like onclick: the stage outlives each mount.
    stage.onkeydown = (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const cCell = e.target.closest('.omp-grid[data-m="c"] .omp-cell');
      if (cCell) {
        // Space on the already-picked cell (focus stays there after a click) plays instead of re-picking
        const picked = Number(cCell.dataset.r) === cellPick.i && Number(cCell.dataset.c) === cellPick.j;
        if (e.key === 'Enter' || (e.key === ' ' && !picked)) { e.preventDefault(); pickCell(cCell); return; }
        const r = Number(cCell.dataset.r);
        const c = Number(cCell.dataset.c);
        const to = { ArrowLeft: [r, c - 1], ArrowRight: [r, c + 1], ArrowUp: [r - 1, c], ArrowDown: [r + 1, c] }[e.key];
        if (to) {
          e.preventDefault();
          if (to.every((v) => v >= 0 && v < M)) { rove(el.c[to[0] * M + to[1]]); roving.focus(); }
          return;
        }
      }
      if (e.key === 'Escape') { e.preventDefault(); playBtn.focus(); return; }
      if (e.key === ' ') {
        if (e.target === playBtn) return; // its own click already toggles
        e.preventDefault();
        if (playing) pause(); else play();
      } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && e.target !== scrub) { // the range steps itself
        e.preventDefault();
        pause();
        setStep(g + (e.key === 'ArrowRight' ? 1 : -1));
      }
    };
    // Space activates a focused button on keyup; stop that so Space only plays/pauses.
    stage.onkeyup = (e) => { if (e.key === ' ' && e.target !== playBtn && e.target.closest('button')) e.preventDefault(); };

    scrub.addEventListener('input', () => setStep(Number(scrub.value)));

    // Hover a cell of C: light up the row of A and the column of B it needs.
    let probed = [];
    const clearProbe = () => { probed.forEach((p) => p.classList.remove('probe')); probed = []; };
    const gridC = $('.omp-grid[data-m="c"]');
    gridC.addEventListener('mouseover', (e) => {
      const cell = e.target.closest('.omp-cell');
      if (!cell) return;
      clearProbe();
      const r = Number(cell.dataset.r);
      const c = Number(cell.dataset.c);
      for (let k = 0; k < M; k++) probed.push(el.a[r * M + k], el.b[k * M + c]);
      probed.push(cell);
      probed.forEach((p) => p.classList.add('probe'));
    });
    gridC.addEventListener('mouseleave', clearProbe);

    render();
  }

  window.MatrixExplorer = { mount, unmount, splitRows, splitRanks };
})();
