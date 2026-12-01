// Interactive, slowed-down model of how workers split A x B = C, drawn on 8x8
// matrices of real digits generated from the form's seed. Rows are assigned
// by an owner map (model row -> worker id) built with the exact split of the C
// code: OpenMP threads, MPI ranks, or Hybrid ranks then threads (splitRanks).
// It is a model, not a measurement: the real binary runs via the Run button.
(function () {
  'use strict';

  const M = 8;                // model matrices are M x M (8 divides by 1, 2, 4, 8)
  const STEP_SECONDS = 0.45;  // one cell-step at 1x: fixed, so fewer steps per worker visibly finish sooner
  const SPEEDS = [0.25, 0.5, 1, 2];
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
  const NAIVE = (i, rows, a, cc) => `for (i = ${i}; i < ${rows}; i++)\n  for (k = 0; k < N; k++)\n    for (j = 0; j < N; j++)\n      ${cc}[i][j] += ${a}[i][k] * B[k][j];`;
  const n = (k, word) => `${k} ${word}${k === 1 ? '' : 's'}`;
  const VARIANT_COPY = {
    sequential: {
      lanes: 'Thread',
      caps: ['read &mdash; every row', 'read &mdash; all of it', 'written &mdash; every cell'],
      split: (c) => `① Split: nothing to split — one thread (${c.labels[0]}) owns all ${M} rows; there is no team and no fork.`,
      compute: () => '③ One cell per step: the single thread works through C row by row, one dot product at a time.',
      join: () => `Done: the one thread has computed all ${M * M} cells of C — there is nothing to join.`,
      wait: 'done',
      joined: 'is done: C is complete.',
      overview: (c) => `One thread computes all ${M * M} cells of C, row by row; each cell is one dot product of a row of A with a column of B. Nothing is split, so the ${M * M} cells take <b>${c.L}</b> steps. <b>Click the thread or a row</b> to follow it; hover a cell of C to see which row of A and column of B it needs.`,
      reads: 'It reads all of A and all of B and writes every cell of C.',
      code: (c) => (c.algo === 'naive'
        ? `multiply_naive(A, B, C, ${c.N});\n${NAIVE(0, 'N', 'A', 'C')}`
        : `multiply_blocked(A, B, C, ${c.N}, ${c.N}, ${c.bs});   // all rows\n  // tiles: ii -> kk -> jj`),
      foot: (c) => `A slowed-down model of <code>sequential.c</code>. One step = the thread computes one cell of C (one dot product). ${c.algo === 'blocked' ? `The blocked kernel visits the same cells tile by tile (block_size ${c.bs}); here they fill one by one. ` : ''}`,
    },
    openmp: {
      lanes: 'Threads',
      caps: ['read &mdash; own rows only', 'read &mdash; shared by all', 'written &mdash; own rows only'],
      split: (c) => (c.W === 1
        ? `① Split: with one thread there is no team to fork — ${c.labels[0]} owns all ${M} rows.`
        : `① Split: the master thread forks a team of ${c.W} threads; each one owns ${M / c.W} of the ${M} rows of A and C.`),
      compute: () => '③ All at once (ideal model): every thread computes one of its own cells per step, all at the same time.',
      join: () => 'Join: every thread reached the implicit barrier at the end of the parallel region — C is complete.',
      wait: 'done · waiting at barrier',
      joined: 'is done and the team has joined.',
      overview: (c) => `The team splits the ${M} rows of C into <b>${c.W}</b> contiguous band${c.W > 1 ? 's' : ''}. Each thread multiplies its own rows of A by all of B &mdash; no two threads ever touch the same cell of C, so no locks are needed. With ${c.W} thread${c.W > 1 ? 's' : ''} the ${M * M} cells take <b>${c.L}</b> steps. <b>Click a thread or a row</b> to follow it; hover a cell of C to see which row of A and column of B it needs.`,
      reads: 'It reads only its own rows of A plus all of B (shared, never written) and writes only its own rows of C.',
      code: (c, w, lo, hi) => (c.algo === 'naive'
        ? `#pragma omp parallel for schedule(static)\nfor (i = ${lo}; i < ${hi + 1}; i++)       // ${c.labels[w]}'s rows\n  for (k = 0; k < ${c.N}; k++)\n    for (j = 0; j < ${c.N}; j++)\n      C[i][j] += A[i][k] * B[k][j];`
        : `#pragma omp parallel\nmy_rows = ${lo}..${hi}                // ${c.labels[w]}'s slice\nmultiply_blocked(A+${lo}, B, C+${lo}, ${hi - lo + 1}, ${c.N}, ${c.bs});\n  // tiles: ii -> kk -> jj`),
      foot: (c) => `A slowed-down model of the row split in <code>openmp_only.c</code>. One step = every thread computes one of its own cells of C (one dot product) at the same time: the ideal case, not a timing. ${c.algo === 'blocked' ? `The blocked kernel visits the same cells tile by tile (block_size ${c.bs}); here they fill one by one. ` : ''}`,
    },
    mpi: {
      lanes: 'Ranks',
      caps: ['on the root &mdash; scattered by rows', 'on the root &mdash; broadcast whole', 'on the root &mdash; gathered at the end'],
      split: (c) => `① Split: ${c.P === 1 ? 'one process, so no other rank to share memory with' : `${c.P} separate processes that share no memory`}. MPI_Scatterv sends each rank its own ${n(M / c.P, 'row')} of A; MPI_Bcast copies all of B to every rank.`,
      compute: () => '③ All at once (ideal model): every rank computes one cell of its own C rows per step, in its own memory. The root\'s C (main strip) only receives these rows at the gather.',
      join: () => 'Join: MPI_Gatherv copies every rank\'s rows of C back to the root — C is complete on rank 0.',
      wait: 'done · waiting in MPI_Gatherv',
      joined: 'is done: its rows of C are gathered on the root.',
      overview: (c) => `MPI starts <b>${c.P}</b> process${c.P > 1 ? 'es' : ''}, each with its own memory: each rank holds only its own rows of A, its own copy of B and its own rows of C (the boxes above). No two ranks write the same cell; the only data that moves is the scatter, the broadcast and the gather. With ${c.P} rank${c.P > 1 ? 's' : ''} the ${M * M} cells take <b>${c.L}</b> steps. <b>Click a rank or a row</b> to follow it; hover a cell of C to see which row of A and column of B it needs.`,
      reads: 'It reads only the rows of A it received plus its own copy of B, and writes only its own rows of C (C_local); MPI_Gatherv copies them to the root.',
      code: (c, w, lo, hi) => `MPI_Scatterv(A, counts, displs, ..., A_local, ...);  // rows ${lo}..${hi}\nMPI_Bcast(B, N*N, ...);                 // full copy of B\n${NAIVE(0, `${hi - lo + 1}`, 'A_local', 'C_local')}\nMPI_Gatherv(C_local, ..., C, counts, displs, ...);`,
      foot: () => 'A slowed-down model of the row split in <code>mpi_only.c</code>, which runs the naive kernel only. One step = every rank computes one of its own cells of C at the same time: the ideal case, not a timing; the real scatter, broadcast and gather also take time. ',
    },
    hybrid: {
      lanes: 'Ranks × threads',
      caps: ['on the root &mdash; scattered by rows', 'on the root &mdash; broadcast whole', 'on the root &mdash; gathered at the end'],
      split: (c) => `① Split: MPI_Scatterv hands ${n(c.P, 'rank')} ${M / c.P} rows of A each, MPI_Bcast copies B to every rank, and inside each rank ${c.T === 1 ? 'one OpenMP thread takes all' : `${c.T} OpenMP threads share out`} those rows.`,
      compute: () => '③ All at once (ideal model): every thread of every rank computes one of its own cells per step. The root\'s C (main strip) only receives these rows at the gather.',
      join: () => 'Join: each rank\'s threads meet at the barrier, then MPI_Gatherv copies every rank\'s rows of C back to the root — C is complete on rank 0.',
      wait: 'done · waiting at barrier',
      joined: 'is done: its rank\'s rows of C are gathered on the root.',
      overview: (c) => `Rows split twice, as in <code>hybrid.c</code>: first across <b>${c.P}</b> rank${c.P > 1 ? 's' : ''} with separate memory (the boxes above), then across <b>${c.T}</b> thread${c.T > 1 ? 's' : ''} inside each rank, which share that rank's memory. ${n(c.W, 'worker')}, so the ${M * M} cells take <b>${c.L}</b> steps. <b>Click a worker or a row</b> to follow it; hover a cell of C to see which row of A and column of B it needs.`,
      reads: 'Its rank received these rows of A and its own copy of B; the threads of one rank share that memory, and each writes only its own rows of C_local.',
      code: (c, w, lo, hi, rlo) => `MPI_Scatterv(A, ..., A_local, ...);   // rank's rows\nMPI_Bcast(B, N*N, ...);\n#pragma omp parallel                  // ${c.labels[w]}: local rows ${lo - rlo}..${hi - rlo}\nmultiply_blocked(A_local+${lo - rlo}, B, C_local+${lo - rlo}, ${hi - lo + 1}, ${c.N}, ${c.bs});\nMPI_Gatherv(C_local, ..., C, counts, displs, ...);`,
      foot: (c) => `A slowed-down model of the rank-then-thread split in <code>hybrid.c</code>. One step = every thread computes one of its own cells of C at the same time: the ideal case, not a timing. The blocked kernel visits the same cells tile by tile (block_size ${c.bs}); here they fill one by one. `,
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
  function selfCheck(A, B, C, owners, cells, realRows, N, P) {
    const ref = new Array(M * M).fill(0);
    for (let i = 0; i < M; i++) {
      for (let k = 0; k < M; k++) {
        for (let j = 0; j < M; j++) ref[i * M + j] += A[i * M + k] * B[k * M + j];
      }
    }
    console.assert(ref.every((v, x) => v === C[x]), 'matrix explorer: shown C != A·B');
    console.assert(owners.length === M && owners.every((w) => w >= 0 && w < cells.length), 'matrix explorer: bad owner map');
    console.assert(cells.reduce((n, c) => n + c.length, 0) === M * M, 'matrix explorer: cells not covered exactly once');
    console.assert(sameRanges(realRows, cRanges(N, P, cells.length / P)),
      'matrix explorer: model rows do not map onto the real row split');
  }

  function unmount() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    if (mounted) mounted.onclick = null;
    mounted = null;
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

    // Each worker's own cells of C, row by row: one cell (one dot product) per step.
    const cells = labels.map(() => []);
    owners.forEach((w, i) => { for (let j = 0; j < M; j++) cells[w].push({ i, j }); });
    const L = Math.max(...cells.map((c) => c.length));
    const modelRows = cells.map((c) => ({ lo: c[0].i, hi: c[c.length - 1].i }));
    const realRows = realRowsOf(owners, W, N);
    selfCheck(A, B, C, owners, cells, realRows, N, P);
    const ctx = { N, W, L, P, T: W / P, labels, algo, bs: cfg.blockSize };

    let s = 0;            // position: 0 = ① Split, k = k cell-steps done by every worker
    let pos = 0;          // fractional playback position
    let playing = false;
    let last = 0;
    let focus = null;     // worker id or null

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
      const tc = m === 'b' ? '' : ` style="--tc:var(--t${owners[r]})"`;
      const v = m === 'a' ? A[x] : m === 'b' ? B[x] : '';
      return `<span class="omp-cell" data-r="${r}" data-c="${x % M}"${tc}>${v}</span>`;
    }).join('');

    // MPI / Hybrid: one box per rank with only what that rank holds (its rows of A and C, a copy of B).
    const rankCells = (r, m) => owners.map((w, i) => (Math.floor(w / ctx.T) !== r ? '' : Array.from({ length: M }, (_, j) =>
      `<span class="omp-cell" data-r="${i}" data-c="${j}" style="--tc:var(--t${w})">${m === 'a' ? A[i * M + j] : ''}</span>`).join(''))).join('');
    const ranksHtml = !distributed ? '' : `<div class="omp-ranks" style="--cols:${Math.min(P, 2)}">${Array.from({ length: P }, (_, r) => `
        <section class="omp-rank" aria-label="Rank ${r} memory"${ctx.T === 1 ? ` style="--tc:var(--t${r})"` : ''}>
          <p class="omp-rank-head"><b>R${r}</b><span>own memory &middot; rows ${realRows[r * ctx.T].lo}–${realRows[r * ctx.T + ctx.T - 1].hi}</span><span class="omp-rank-b">copy of B</span></p>
          <div class="omp-rank-mats">${['a', 'c'].map((m) => `
            <div class="omp-rank-grid" data-rm="${m}"><span class="omp-tag" style="grid-row:1 / span ${M / P}">${m.toUpperCase()}</span>${rankCells(r, m)}</div>`).join('')}
          </div>
        </section>`).join('')}</div>`;

    stage.className = 'stage omp';
    stage.innerHTML = `
      <p class="omp-model">Model: 8&times;8 sample numbers. The real run multiplies ${N}&times;${N} random doubles. One model row = ${N / M} real rows.</p>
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
      <div class="omp-transport">
        <button type="button" class="omp-btn" data-act="restart" aria-label="Restart">${ICON.restart}</button>
        <button type="button" class="omp-btn" data-act="back" aria-label="Step back">${ICON.back}</button>
        <button type="button" class="omp-btn omp-play" data-act="play" aria-label="Play"></button>
        <button type="button" class="omp-btn" data-act="forward" aria-label="Step forward">${ICON.forward}</button>
        <input type="range" class="omp-scrub" min="0" max="${L}" value="0" step="1" aria-label="Cell-steps done by each thread">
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
    const detailEl = $('.omp-detail');
    const countEl = $('.omp-count');
    const scrub = $('.omp-scrub');
    const playBtn = $('.omp-play');

    // The cell worker t computes at the current step, or null (split, or it already finished).
    const hotOf = (t) => (s >= 1 && s <= cells[t].length ? cells[t][s - 1] : null);

    function render() {
      const filled = new Uint8Array(M * M);
      cells.forEach((list, t) => { for (let n = 0; n < Math.min(s, list.length); n++) filled[list[n].i * M + list[n].j] = 1; });

      const hotC = new Uint8Array(M * M);
      const readRow = new Uint8Array(M);
      const readCol = new Uint8Array(M);
      for (let t = 0; t < W; t++) {
        const h = hotOf(t);
        if (!h || (focus !== null && focus !== t)) continue;
        hotC[h.i * M + h.j] = 1;
        readRow[h.i] = 1;
        readCol[h.j] = 1;
      }

      for (let x = 0; x < M * M; x++) {
        const r = Math.floor(x / M);
        const c = x % M;
        const dim = focus !== null && owners[r] !== focus;
        el.a[x].classList.toggle('read', !!readRow[r]);
        el.a[x].classList.toggle('dim', dim);
        el.b[x].classList.toggle('read', !!readCol[c]);
        const cc = el.c[x];
        cc.classList.toggle('filled', !!filled[x]);
        cc.classList.toggle('hot-c', !!hotC[x]);
        cc.classList.toggle('dim', dim);
        cc.textContent = filled[x] ? C[x] : '';
      }

      lanes.forEach((ln, t) => {
        const len = cells[t].length;
        const done = s >= len;
        ln.style.setProperty('--w', (Math.min(s, len) / len).toFixed(3));
        ln.setAttribute('aria-pressed', String(focus === t));
        ln.classList.toggle('dim', focus !== null && focus !== t);
        ln.classList.toggle('done', done);
        const h = hotOf(t);
        ln.querySelector('.omp-status').textContent = s === 0
          ? `${len} cells to compute`
          : s >= L
            ? 'done'
            : done && !h
              ? V.wait
              : `cell ${s}/${len} · C[${h.i}][${h.j}]`;
      });

      renderRanks(filled);
      phaseEl.textContent = s === 0 ? V.split(ctx) : s >= L ? V.join(ctx) : V.compute(ctx);

      countEl.innerHTML = `<b>${s}</b> / ${L} steps`;
      scrub.value = s;
      stage.classList.toggle('playing', playing);
      playBtn.innerHTML = playing ? ICON.pause : ICON.play;
      playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play');
      renderDetail();
    }

    function renderDetail() {
      if (focus === null) {
        detailEl.innerHTML = `<p>${V.overview(ctx)}</p>`;
        return;
      }
      const t = focus;
      const len = cells[t].length;
      const { lo, hi } = realRows[t];
      const mr = modelRows[t];
      const code = V.code(ctx, t, lo, hi, realRows[t - (t % ctx.T)].lo);
      const h = hotOf(t);
      let now;
      if (s === 0) now = `It has ${len} cells of C to compute, one per step.`;
      else if (h) now = `Step ${s}: <span class="omp-formula">C[${h.i}][${h.j}] = &Sigma;<sub>k</sub> A[${h.i}][k]&middot;B[k][${h.j}] = <b>${C[h.i * M + h.j]}</b></span> (row ${h.i} of A against column ${h.j} of B).`;
      else if (s >= L) now = `${labels[t]} ${V.joined}`;
      else now = `${labels[t]}: ${V.wait}.`;
      const rowsTxt = mr.lo === mr.hi ? `row ${mr.lo}` : `rows ${mr.lo}–${mr.hi}`;
      detailEl.innerHTML = `<p><b style="color:var(--t${t})">${labels[t]}</b> owns model ${rowsTxt} = real rows <b>${lo}–${hi}</b> of C (${hi - lo + 1} of ${N}). ${now}</p><pre>${code}</pre><p>${V.reads}</p>`;
    }

    // Rank boxes (MPI / Hybrid): their rows of C fill in step with the main C.
    function renderRanks(filled) {
      rankEl.forEach((cell) => {
        const r = Number(cell.dataset.r);
        const x = r * M + Number(cell.dataset.c);
        cell.classList.toggle('dim', focus !== null && owners[r] !== focus);
        if (cell.parentNode.dataset.rm !== 'c') return;
        cell.classList.toggle('filled', !!filled[x]);
        cell.textContent = filled[x] ? C[x] : '';
      });
    }

    function setStep(v) {
      s = Math.max(0, Math.min(L, v));
      pos = s;
      render();
    }

    function pause() {
      playing = false;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      render();
    }

    function frame(ts) {
      if (!playing) return;
      pos = Math.min(L, pos + ((ts - last) / 1000) * (speed / STEP_SECONDS));
      last = ts;
      const next = Math.floor(pos);
      if (next !== s) { s = next; render(); }
      if (pos >= L) pause();
      else raf = requestAnimationFrame(frame);
    }

    function play() {
      if (s >= L) setStep(0);
      playing = true;
      last = performance.now();
      raf = requestAnimationFrame(frame);
      render();
    }

    // onclick (not addEventListener): the stage element outlives each mount.
    stage.onclick = (e) => {
      const act = e.target.closest('[data-act]');
      if (act) {
        const a = act.dataset.act;
        if (a === 'play') { if (playing) pause(); else play(); }
        else { pause(); setStep(a === 'restart' ? 0 : s + (a === 'forward' ? 1 : -1)); }
        return;
      }
      const sp = e.target.closest('[data-speed]');
      if (sp) {
        speed = Number(sp.dataset.speed);
        stage.querySelectorAll('[data-speed]').forEach((b) => b.setAttribute('aria-pressed', String(b === sp)));
        return;
      }
      const lane = e.target.closest('.omp-lane');
      const cell = e.target.closest('.omp-grid[data-m="a"] .omp-cell, .omp-grid[data-m="c"] .omp-cell');
      const pick = lane ? Number(lane.dataset.t) : cell ? owners[Number(cell.dataset.r)] : null;
      if (pick !== null) {
        focus = focus === pick ? null : pick;
        render();
      }
    };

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
