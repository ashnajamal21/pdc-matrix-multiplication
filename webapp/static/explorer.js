// Interactive, slowed-down model of each variant's execution strategy, drawn
// from the pure data in explorer_models.js. Shows which worker owns which rows
// of C, which cells it reads and writes at each step, and, for MPI and hybrid,
// how rows of A are scattered, B is broadcast and C is gathered between
// separate address spaces. It is a model, not a measurement: the real binary
// runs via the Run button. (The omp-* class names are kept from the original
// OpenMP-only explorer; they are now shared by all four variants.)
(function () {
  'use strict';

  const Models = window.ExplorerModels;
  const SPEEDS = [0.25, 0.5, 1, 2];
  let speed = 1;
  let current = null;   // controls of the mounted explorer

  const svg = (body, fill) =>
    `<svg viewBox="0 0 24 24" width="18" height="18" fill="${fill ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  const ICON = {
    restart: svg('<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>'),
    back: svg('<polygon points="19 20 9 12 19 4 19 20"/><line x1="5" y1="19" x2="5" y2="5"/>'),
    forward: svg('<polygon points="5 4 15 12 5 20 5 4"/><line x1="19" y1="5" x2="19" y2="19"/>'),
    play: svg('<polygon points="6 4 20 12 6 20 6 4"/>', true),
    pause: svg('<rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/>', true),
  };

  const CAPTIONS = {
    sequential: ['read row by row', 'read in full', 'written row by row'],
    openmp: ['read &mdash; own rows only', 'read &mdash; shared by all', 'written &mdash; own rows only'],
    mpi: ['on root &mdash; scattered by rows', 'on root &mdash; broadcast to all', 'on root &mdash; filled by Gatherv'],
    hybrid: ['on root &mdash; scattered by rows', 'on root &mdash; broadcast to all', 'on root &mdash; filled by Gatherv'],
  };

  const mib = (bytes) => (bytes / 1048576).toFixed(bytes < 10485760 ? 1 : 0);

  function unmount() {
    if (current) current.destroy();
    current = null;
  }

  function mount(stage, model) {
    unmount();
    const { G, N, variant, algo, tile } = model;
    const W = model.workers;
    const R = model.ranks;
    const P = R.length;
    const T = model.threads;
    const distributed = P > 0;
    const phases = model.phases;
    const byKey = Object.fromEntries(phases.map((p) => [p.key, p]));

    const real = (a, b) => `${Math.floor((a * N) / G)}–${Math.floor((b * N) / G) - 1}`;
    const span = (rb) => `${rb.start}–${rb.start + rb.len - 1}`;

    let g = 0;            // global steps completed (0..model.total)
    let t = 0;            // playback time in model seconds (0..model.seconds)
    let playing = false;
    let last = 0;
    let raf = 0;
    let focus = null;     // null | { kind: 'worker' | 'rank', id }

    // ---- timeline: global step <-> phase-local step <-> time ----
    function phaseIndexAt(gv) {
      for (let i = 0; i < phases.length; i++) if (gv < phases[i].offset + phases[i].steps) return i;
      return -1;   // past the end
    }
    function localOf(key, gv) {
      const p = byKey[key];
      if (!p) return null;
      return Math.max(0, Math.min(p.steps, gv - p.offset));
    }
    function timeForStep(gv) {
      const i = phaseIndexAt(gv);
      if (i < 0) return model.seconds;
      const p = phases[i];
      return p.start + ((gv - p.offset) / p.steps) * p.seconds;
    }
    function stepForTime(tv) {
      if (tv >= model.seconds) return model.total;
      for (const p of phases) {
        if (tv < p.start + p.seconds) {
          const local = Math.floor(((tv - p.start) / p.seconds) * p.steps);
          return p.offset + Math.min(p.steps - 1, Math.max(0, local));
        }
      }
      return model.total;
    }

    function focusSet() {
      if (!focus) return null;
      if (focus.kind === 'worker') return new Set([focus.id]);
      return new Set(R[focus.id].workers);
    }

    // ---- DOM ----
    stage.innerHTML = '';
    stage.className = 'stage omp';
    stage.dataset.model = variant;

    const tagCol = () => `<div class="omp-gutter" aria-hidden="true">${W
      .map((w) => `<span class="omp-tag" style="--tc:var(--t${w.hue});flex:${w.band.len}">${w.tag}</span>`)
      .join('')}</div>`;
    const cap = CAPTIONS[variant];

    const laneHtml = (w) => `
      <button type="button" class="omp-lane" data-w="${w.id}" aria-pressed="false" style="--tc:var(--t${w.hue})">
        <span class="omp-chip"><i></i>${w.label}</span>
        <span class="omp-rows">rows ${span(w.real)}</span>
        <span class="omp-track"><i></i></span>
        <span class="omp-status"></span>
      </button>`;

    const miniGrid = (m, rk) => `<div class="xp-mini" data-m="${m}" data-r="${rk.id}" style="--rows:${rk.band.len}"></div>`;
    const rankHtml = (rk) => `
      <section class="xp-rank" data-r="${rk.id}">
        <button type="button" class="xp-rank-head" data-rank="${rk.id}" aria-pressed="false">
          <span class="xp-rank-name">Rank ${rk.id}${rk.id === 0 ? ' <em>root</em>' : ''}</span>
          <span class="omp-rows">rows ${span(rk.real)} &middot; ${rk.real.len * N} doubles</span>
          <span class="xp-rank-status"></span>
        </button>
        <div class="xp-mem" aria-label="Rank ${rk.id} private memory">
          <figure><figcaption>A_local</figcaption>${miniGrid('al', rk)}</figure>
          <figure><figcaption>B copy</figcaption><div class="xp-bcopy" data-r="${rk.id}"><span>${N}&times;${N}</span></div></figure>
          <figure><figcaption>C_local</figcaption>${miniGrid('cl', rk)}</figure>
        </div>
        <div class="omp-lanes xp-rank-lanes">${rk.workers.map((id) => laneHtml(W[id])).join('')}</div>
      </section>`;

    const phasebarHtml = phases.length > 1 ? `
      <div class="xp-phasebar" aria-hidden="true">
        ${phases.map((p) => `<span class="xp-seg" data-k="${p.key}" style="flex:${p.seconds}"><i></i><b>${p.label}</b></span>`).join('')}
      </div>
      <p class="xp-timing"></p>` : '';

    stage.innerHTML = `
      <div class="omp-mats">
        <figure class="omp-mat">
          <figcaption><b>A</b> <span>${cap[0]}</span></figcaption>
          <div class="omp-mat-body">${tagCol()}<div class="omp-grid" data-m="a"></div></div>
        </figure>
        <span class="omp-op" aria-hidden="true">&times;</span>
        <figure class="omp-mat">
          <figcaption><b>B</b> <span>${cap[1]}</span></figcaption>
          <div class="omp-mat-body"><div class="omp-grid" data-m="b"></div></div>
        </figure>
        <span class="omp-op" aria-hidden="true">=</span>
        <figure class="omp-mat">
          <figcaption><b>C</b> <span>${cap[2]}</span></figcaption>
          <div class="omp-mat-body">${tagCol()}<div class="omp-grid" data-m="c"></div></div>
        </figure>
      </div>
      ${phasebarHtml}
      <div class="omp-transport">
        <button type="button" class="omp-btn" data-act="restart" aria-label="Restart">${ICON.restart}</button>
        <button type="button" class="omp-btn" data-act="back" aria-label="Step back">${ICON.back}</button>
        <button type="button" class="omp-btn omp-play" data-act="play" aria-label="Play"></button>
        <button type="button" class="omp-btn" data-act="forward" aria-label="Step forward">${ICON.forward}</button>
        <input type="range" class="omp-scrub" min="0" max="${model.total}" value="0" step="1" aria-label="Position in the run">
        <span class="omp-count"></span>
        <div class="omp-speed" role="group" aria-label="Playback speed">${SPEEDS
          .map((v) => `<button type="button" data-speed="${v}" aria-pressed="${v === speed}">${v}&times;</button>`)
          .join('')}</div>
      </div>
      ${distributed
        ? `<div class="xp-ranks" role="group" aria-label="Ranks — click a rank or a worker to follow it">${R.map(rankHtml).join('')}</div>`
        : `<div class="omp-lanes" role="group" aria-label="Threads — click one to follow it">${W.map(laneHtml).join('')}</div>`}
      <p class="omp-phase" role="status"></p>
      <div class="omp-detail"></div>
      <p class="omp-foot">${footText()}</p>`;

    const $ = (sel) => stage.querySelector(sel);
    const grids = {};
    ['a', 'b', 'c'].forEach((m) => {
      const el = $(`.omp-grid[data-m="${m}"]`);
      grids[m] = [];
      for (let r = 0; r < G; r++) {
        for (let c = 0; c < G; c++) {
          const cell = document.createElement('div');
          cell.className = 'omp-cell';
          cell.dataset.r = r;
          cell.dataset.c = c;
          if (m !== 'b') cell.style.setProperty('--tc', `var(--t${W[model.ownerOfRow[r]].hue})`);
          el.appendChild(cell);
          grids[m].push(cell);
        }
      }
    });

    // per-rank private memory: A_local and C_local strips, one cell per grid cell
    const mini = { al: [], cl: [] };
    const bcopy = [];
    R.forEach((rk) => {
      ['al', 'cl'].forEach((m) => {
        const el = $(`.xp-mini[data-m="${m}"][data-r="${rk.id}"]`);
        const cells = [];
        for (let r = rk.band.start; r < rk.band.start + rk.band.len; r++) {
          for (let c = 0; c < G; c++) {
            const cell = document.createElement('div');
            cell.className = 'omp-cell';
            cell.style.setProperty('--tc', `var(--t${W[model.ownerOfRow[r]].hue})`);
            el.appendChild(cell);
            cells.push(cell);
          }
        }
        mini[m][rk.id] = cells;
      });
      bcopy[rk.id] = $(`.xp-bcopy[data-r="${rk.id}"]`);
    });

    const lanes = W.map((w) => $(`.omp-lane[data-w="${w.id}"]`));
    const rankEls = R.map((rk) => $(`.xp-rank[data-r="${rk.id}"]`));
    const segs = phases.length > 1 ? phases.map((p) => $(`.xp-seg[data-k="${p.key}"]`)) : [];
    const timingEl = $('.xp-timing');
    const phaseEl = $('.omp-phase');
    const detailEl = $('.omp-detail');
    const countEl = $('.omp-count');
    const scrub = $('.omp-scrub');
    const playBtn = $('.omp-play');

    // ---- rendering ----
    function render() {
      const pi = phaseIndexAt(g);
      const cur = pi < 0 ? 'end' : phases[pi].key;
      const s = localOf('compute', g);                 // compute steps done per worker
      const sc = distributed ? localOf('scatter', g) : 0;   // ranks that have their rows of A
      const bc = distributed ? localOf('bcast', g) : 0;     // 1 once every rank has B
      const ga = distributed ? localOf('gather', g) : 0;    // ranks whose C is back on root
      const fs = focusSet();
      const inFocus = (wid) => !fs || fs.has(wid);

      const acc = new Float32Array(G * G);
      W.forEach((w) => {
        const n = Math.min(s, w.steps.length);
        for (let i = 0; i < n; i++) {
          const st = w.steps[i];
          for (let r = st.r0; r < st.r1; r++) {
            for (let c = st.c0; c < st.c1; c++) acc[r * G + c] += st.k1 - st.k0;
          }
        }
      });

      // the step each worker is on right now, if it is computing (bounds-checked here,
      // not only by the playback clamp)
      const stepNow = (w) => (cur === 'compute' && s >= 0 && s < w.steps.length ? w.steps[s] : null);

      const hotA = new Uint8Array(G * G);
      const hotC = new Uint8Array(G * G);
      const readersB = new Uint8Array(G * G);
      W.forEach((w) => {
        const st = stepNow(w);
        if (!st || !inFocus(w.id)) return;
        for (let r = st.r0; r < st.r1; r++) {
          for (let k = st.k0; k < st.k1; k++) hotA[r * G + k] = 1;
          for (let c = st.c0; c < st.c1; c++) hotC[r * G + c] = 1;
        }
        for (let k = st.k0; k < st.k1; k++) {
          for (let c = st.c0; c < st.c1; c++) readersB[k * G + c]++;
        }
      });
      // messages in flight light the root's copy of what is being sent
      const sending = cur === 'scatter' ? sc : cur === 'gather' ? ga : -1;
      const bcastLive = cur === 'bcast';
      if (sending >= 0) {
        const rb = R[sending].band;
        for (let r = rb.start; r < rb.start + rb.len; r++) {
          for (let c = 0; c < G; c++) (cur === 'scatter' ? hotA : hotC)[r * G + c] = 1;
        }
      }

      for (let r = 0; r < G; r++) {
        const wid = model.ownerOfRow[r];
        const dim = !inFocus(wid);
        const rank = distributed ? model.rankOfRow[r] : -1;
        const remote = distributed && ga <= rank;   // computed on a rank, not yet on root
        for (let c = 0; c < G; c++) {
          const i = r * G + c;
          const a = grids.a[i];
          const b = grids.b[i];
          const cc = grids.c[i];
          a.classList.toggle('hot-a', !!hotA[i]);
          a.classList.toggle('dim', dim);
          cc.classList.toggle('hot-c', !!hotC[i]);
          cc.classList.toggle('dim', dim);
          cc.classList.toggle('remote', remote);
          cc.style.setProperty('--p', (acc[i] / G).toFixed(3));
          const rd = readersB[i];
          const hot = rd > 0 || bcastLive;
          b.classList.toggle('hot-b', hot);
          if (rd > 0) {
            const single = fs && fs.size === 1;
            b.style.setProperty('--r', single ? 1 : Math.max(0.3, rd / W.length).toFixed(2));
            b.style.setProperty('--tc', single ? `var(--t${W[[...fs][0]].hue})` : 'var(--ink)');
          } else if (bcastLive) {
            b.style.setProperty('--r', 0.6);
            b.style.setProperty('--tc', 'var(--ink)');
          }
        }
      }

      // private memory of each rank
      R.forEach((rk) => {
        const hasA = sc > rk.id;
        const aLive = cur === 'scatter' && sc === rk.id;
        const cLive = cur === 'gather' && ga === rk.id;
        const dim = fs && !rk.workers.some((id) => fs.has(id));
        rankEls[rk.id].classList.toggle('dim', !!dim);
        rankEls[rk.id].classList.toggle('live', aLive || cLive || bcastLive);
        let idx = 0;
        for (let r = rk.band.start; r < rk.band.start + rk.band.len; r++) {
          for (let c = 0; c < G; c++) {
            const al = mini.al[rk.id][idx];
            const cl = mini.cl[rk.id][idx];
            al.classList.toggle('empty', !hasA && !aLive);
            al.classList.toggle('hot-a', aLive || !!hotA[r * G + c]);
            cl.style.setProperty('--p', (acc[r * G + c] / G).toFixed(3));
            cl.classList.toggle('hot-c', cLive || !!hotC[r * G + c]);
            idx++;
          }
        }
        const bEl = bcopy[rk.id];
        bEl.classList.toggle('got', bc >= 1);
        bEl.classList.toggle('live', bcastLive);
        rankEls[rk.id].querySelector('.xp-rank-head').setAttribute('aria-pressed', String(!!focus && focus.kind === 'rank' && focus.id === rk.id));
        if (variant === 'hybrid') rankEls[rk.id].querySelector('.xp-rank-status').textContent = rankStatus(rk, cur, s, sc, bc, ga);
      });

      lanes.forEach((el, i) => {
        const w = W[i];
        const len = w.steps.length;
        el.style.setProperty('--w', (Math.min(s, len) / len).toFixed(3));
        el.setAttribute('aria-pressed', String(!!focus && focus.kind === 'worker' && focus.id === w.id));
        el.classList.toggle('dim', !inFocus(w.id));
        el.classList.toggle('done', s >= len);
        el.querySelector('.omp-status').textContent = laneStatus(w, cur, s, sc, bc, ga);
      });

      segs.forEach((el, i) => {
        const p = phases[i];
        const done = Math.max(0, Math.min(p.steps, g - p.offset)) / p.steps;
        el.style.setProperty('--f', done.toFixed(3));
        el.classList.toggle('cur', i === pi);
      });

      phaseEl.innerHTML = phaseText(cur, s, sc, ga);
      countEl.innerHTML = `<b>${g}</b> / ${model.total}`;
      scrub.value = g;
      stage.classList.toggle('playing', playing);
      playBtn.innerHTML = playing ? ICON.pause : ICON.play;
      playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play');
      renderDetail(cur, s);
    }

    function computeText(w, s) {
      const st = w.steps[s];
      if (algo === 'naive') return `row ${st.r0 - w.band.start + 1}/${w.band.len} · k ${st.k0 + 1}/${G}`;
      return `tile ${s + 1}/${w.steps.length}`;
    }

    function laneStatus(w, cur, s, sc, bc, ga) {
      const len = w.steps.length;
      if (!distributed) {
        if (s >= len) return s >= model.computeLen ? 'done' : 'done · waiting at barrier';
        return computeText(w, s);
      }
      const r = w.rank;
      const rk = R[r];
      if (cur === 'scatter') {
        if (sc > r) return 'has its rows of A';
        if (sc === r) return r === 0 ? 'copying own rows (root)' : 'receiving rows (Scatterv)';
        return 'waiting for its rows';
      }
      if (cur === 'bcast') return 'receiving B (Bcast)';
      if (cur === 'compute') {
        if (s < len) return computeText(w, s);
        const rankLen = Math.max(...rk.workers.map((id) => W[id].steps.length));
        if (T > 1 && s < rankLen) return 'done · waiting at barrier';
        return 'done · waiting at Gatherv';
      }
      if (cur === 'gather') {
        if (ga > r) return 'C sent to root';
        if (ga === r) return r === 0 ? 'copying own C (root)' : 'sending C (Gatherv)';
        return 'waiting at Gatherv';
      }
      return 'done';
    }

    function rankStatus(rk, cur, s, sc, bc, ga) {
      const r = rk.id;
      if (cur === 'scatter') return sc > r ? 'has A_local' : sc === r ? 'Scatterv…' : 'waiting';
      if (cur === 'bcast') return 'Bcast…';
      if (cur === 'compute') {
        const rankLen = Math.max(...rk.workers.map((id) => W[id].steps.length));
        return s < rankLen ? `#pragma omp parallel · ${T} threads` : 'joined · at Gatherv';
      }
      if (cur === 'gather') return ga > r ? 'C_local sent' : ga === r ? 'Gatherv…' : 'at Gatherv';
      return 'done';
    }

    function phaseText(cur, s, sc, ga) {
      if (variant === 'sequential') {
        if (cur === 'end') return 'Done: one thread computed every row of C. Its time is the baseline every speedup is measured against.';
        if (s === 0) return 'One thread, no team: there is no fork, no barrier and no data movement, just the loop.';
        return 'Compute: the single thread works through every row of C in order.';
      }
      if (variant === 'openmp') {
        if (T === 1 && s === 0) return 'Fork: with one thread there is no team to create — this is the sequential run.';
        if (s === 0) return `Fork: the master thread creates a team of ${T} threads.`;
        if (cur === 'end') return 'Join: every thread reached the implicit barrier at the end of the parallel region — C is complete.';
        return `Compute: all ${T} threads work on their own rows at the same time.`;
      }
      const bytes = Models.commBytes(model);
      if (cur === 'scatter') {
        const rk = R[sc];
        return rk.id === 0
          ? `<b>Scatterv</b>: root keeps its own ${rk.real.len} rows of A (a local copy, no message).`
          : `<b>Scatterv</b>: root sends rank ${rk.id} its ${rk.real.len} rows of A — counts[${rk.id}] = ${rk.counts} doubles, displs[${rk.id}] = ${rk.displs}.`;
      }
      if (cur === 'bcast') {
        return `<b>Bcast</b>: every rank gets its own full copy of B — ${P} copies in memory, ${mib(bytes.bcast)} MiB sent to the ${P - 1} other rank${P === 2 ? '' : 's'}.`;
      }
      if (cur === 'compute') {
        const kern = algo === 'naive' ? 'the naive i-k-j loop' : `<code>multiply_blocked</code> (BS=${model.blockSize})`;
        return variant === 'mpi'
          ? `<b>Compute</b>: ${P} rank${P > 1 ? 's' : ''} multiply their own rows with ${kern}, in separate memory. No rank can see another's data.`
          : P === 1 && T === 1
            ? `<b>Compute</b>: one rank with a single OpenMP thread runs ${kern} on all the rows; the MPI and OpenMP machinery is there, but nothing is split.`
            : `<b>Compute</b>: inside ${P > 1 ? `each of the ${P} ranks` : 'the one rank'}, ${T > 1 ? `${T} OpenMP threads run` : 'a single OpenMP thread runs'} ${kern} on ${T > 1 ? 'their own slice' : 'all'} of the rank's rows.`;
      }
      if (cur === 'gather') {
        const rk = R[ga];
        return rk.id === 0
          ? `<b>Gatherv</b>: root copies its own ${rk.real.len} rows of C into place.`
          : `<b>Gatherv</b>: rank ${rk.id} sends its ${rk.real.len} rows of C back to root.`;
      }
      return `Done: root holds all of C. The result's <code>time_comm</code> covers Scatterv + Bcast + Gatherv; <code>time_compute</code> is the slowest rank's compute.`;
    }

    function codeFor(w) {
      const lo = w.real.start;
      const hi = w.real.start + w.real.len;
      if (variant === 'sequential') {
        return algo === 'naive'
          ? `multiply_naive(A, B, C, ${N});\nfor (i = 0; i < ${N}; i++)\n  for (k = 0; k < ${N}; k++)\n    for (j = 0; j < ${N}; j++)\n      C[i][j] += A[i][k] * B[k][j];`
          : `multiply_blocked(A, B, C, ${N}, ${N}, ${model.blockSize});\n  // tiles: ii -> kk -> jj, block ${model.blockSize}x${model.blockSize}`;
      }
      if (variant === 'openmp') {
        return algo === 'naive'
          ? `#pragma omp parallel for schedule(static)\nfor (i = ${lo}; i < ${hi}; i++)       // ${w.label}'s rows\n  for (k = 0; k < ${N}; k++)\n    for (j = 0; j < ${N}; j++)\n      C[i][j] += A[i][k] * B[k][j];`
          : `#pragma omp parallel\nmy_rows = ${lo}..${hi - 1}                // ${w.label}'s slice\nmultiply_blocked(A+${lo}, B, C+${lo}, ${w.real.len}, ${N}, ${model.blockSize});\n  // tiles: ii -> kk -> jj`;
      }
      const rk = R[w.rank];
      const comm = `// rank ${rk.id}: counts[${rk.id}] = ${rk.counts}, displs[${rk.id}] = ${rk.displs}\nMPI_Scatterv(A, counts, displs, MPI_DOUBLE, A_local, ${rk.counts}, MPI_DOUBLE, 0, comm);\nMPI_Bcast(B, ${N}*${N}, MPI_DOUBLE, 0, comm);   // full copy on every rank\n`;
      const gather = `\nMPI_Gatherv(C_local, ${rk.counts}, MPI_DOUBLE, C, counts, displs, MPI_DOUBLE, 0, comm);`;
      if (variant === 'mpi') {
        return algo === 'naive'
          ? `${comm}for (i = 0; i < ${rk.real.len}; i++)          // local rows ${lo}..${hi - 1} of C\n  for (k = 0; k < ${N}; k++)\n    for (j = 0; j < ${N}; j++)\n      C_local[i][j] += A_local[i][k] * B[k][j];${gather}`
          : `${comm}multiply_blocked(A_local, B, C_local, ${rk.real.len}, ${N}, ${model.blockSize});   // local rows ${lo}..${hi - 1} of C\n  // tiles: ii -> kk -> jj${gather}`;
      }
      const ts = w.real.start - rk.real.start;
      return algo === 'naive'
        ? `${comm}#pragma omp parallel for schedule(static)   // tid = ${w.tid} of ${T}\nfor (i = ${ts}; i < ${ts + w.real.len}; i++)        // global rows ${lo}..${hi - 1}\n  for (k = 0; k < ${N}; k++)\n    for (j = 0; j < ${N}; j++)\n      C_local[i][j] += A_local[i][k] * B[k][j];${gather}`
        : `${comm}#pragma omp parallel                 // tid = ${w.tid} of ${T}\n  thread_start = ${ts}, thread_rows = ${w.real.len};   // global rows ${lo}..${hi - 1}\n  multiply_blocked(A_local+${ts}*${N}, B, C_local+${ts}*${N}, ${w.real.len}, ${N}, ${model.blockSize});${gather}`;
    }

    function renderDetail(cur, s) {
      if (!focus) {
        const intro = {
          sequential: `One thread owns all <b>${N}</b> rows of C and computes them in order. The OpenMP tab with T=1 runs exactly this work; every other variant splits it. <b>Click the thread or any cell</b> to see its code; hover a cell of C to see which inputs it needs.`,
          openmp: `The team splits the rows of C into <b>${T}</b> contiguous band${T > 1 ? 's' : ''}. Each thread multiplies its own rows of A by all of B &mdash; no two threads ever touch the same cell of C, so no locks are needed. <b>Click a thread or any cell</b> to follow one of them; hover a cell of C to see which inputs it needs.`,
          mpi: `<b>${P}</b> separate process${P > 1 ? 'es' : ''}, each with its own memory (the cards below). Root scatters a band of A rows to each rank, broadcasts all of B, every rank computes its band with the ${algo === 'naive' ? 'naive' : 'blocked'} kernel (the same one the other variants use), and root gathers C. <b>Click a rank</b> to see its exact MPI calls.`,
          hybrid: `<b>${P}</b> MPI rank${P > 1 ? 's' : ''} &times; <b>${T}</b> OpenMP thread${T > 1 ? 's' : ''}. Rows are split between ranks first (Scatterv), then each rank splits its own rows between its threads, which share that rank's memory. <b>Click a rank or a thread</b> to follow it.`,
        }[variant];
        detailEl.innerHTML = `<p>${intro}</p>`;
        return;
      }
      if (focus.kind === 'rank') {
        const rk = R[focus.id];
        const parts = rk.workers.map((id) => W[id]).map((w) => `<b style="color:var(--t${w.hue})">${w.label}</b> rows ${span(w.real)}`).join(', ');
        detailEl.innerHTML = `<p><b>Rank ${rk.id}</b>${rk.id === 0 ? ' (root)' : ''} owns rows <b>${span(rk.real)}</b> of C (${rk.real.len} of ${N}). Its private memory holds A_local (${rk.real.len}&times;${N}), a full copy of B (${N}&times;${N}) and C_local (${rk.real.len}&times;${N}). Threads: ${parts}.</p><pre>${codeFor(W[rk.workers[0]])}</pre>`;
        return;
      }
      const w = W[focus.id];
      const len = w.steps.length;
      let now = '';
      if (cur === 'compute' || !distributed) {
        if (s >= len) {
          now = s >= model.computeLen
            ? `${w.label} is done${variant === 'openmp' ? ' and the team has joined.' : '.'}`
            : `${w.label} is done and waiting ${T > 1 && (!distributed || s < Math.max(...R[w.rank].workers.map((id) => W[id].steps.length))) ? 'at the barrier' : 'at Gatherv'} for the others.`;
        } else {
          const st = w.steps[s];
          const a = distributed ? 'A_local' : 'A';
          const c = distributed ? 'C_local' : 'C';
          now = algo === 'naive'
            ? `Right now: rows <b>${real(st.r0, st.r1)}</b> of ${a} &times; step k = <b>${real(st.k0, st.k1)}</b> against every column of B, added into the same rows of ${c}.`
            : `Right now: tile of ${a} (rows <b>${real(st.r0, st.r1)}</b>, k <b>${real(st.k0, st.k1)}</b>) &times; tile of B (k <b>${real(st.k0, st.k1)}</b>, cols <b>${real(st.c0, st.c1)}</b>) &rarr; ${c} tile (rows ${real(st.r0, st.r1)}, cols ${real(st.c0, st.c1)}).`;
        }
      } else {
        now = `Right now: ${laneStatus(w, cur, s, localOf('scatter', g), localOf('bcast', g), localOf('gather', g))}.`;
      }
      const reads = {
        sequential: 'It reads every row of A and all of B, and writes every row of C.',
        openmp: 'It reads only its own rows of A plus all of B (shared, never written) and writes only its own rows of C.',
        mpi: 'It reads only its own A_local and its private copy of B, and writes only its C_local; root assembles C at the end.',
        hybrid: "It shares its rank's A_local, B copy and C_local with the rank's other threads, but writes only its own rows of C_local.",
      }[variant];
      detailEl.innerHTML = `<p><b style="color:var(--t${w.hue})">${w.label}</b> owns rows <b>${span(w.real)}</b> of C (${w.real.len} of ${N}; ${w.band.len} grid rows). ${now}</p><pre>${codeFor(w)}</pre><p>${reads}</p>`;
    }

    function footText() {
      const cell = `The grid is a 16&times;16 picture of the ${N}&times;${N} matrices (one cell = ${N / G} rows${tile ? `, tile = ${tile}&times;${tile} cells from block_size ${model.blockSize}` : ''})`;
      const src = { sequential: 'sequential.c', openmp: 'openmp_only.c', mpi: 'mpi_only.c', hybrid: 'hybrid.c' }[variant];
      return `A slowed-down model of the row split in <code>${src}</code>. ${cell}. The real binary finishes in milliseconds to seconds &mdash; press <b>Run</b> to execute it for real.`;
    }

    function renderTiming() {
      if (!timingEl) return;
      segs.forEach((el, i) => { el.style.flex = String(phases[i].seconds); });
      const m = model.measured;
      timingEl.innerHTML = m
        ? `Phase lengths <b>from your run</b>: communication ${(m.commShare * 100).toFixed(1)}% (time_comm ${m.time_comm.toFixed(4)} s), compute ${(100 - m.commShare * 100).toFixed(1)}% (time_compute ${m.time_compute.toFixed(4)} s). The binary reports only total comm, so it is split across Scatterv, Bcast and Gatherv by bytes moved (an estimate).`
        : 'Phase lengths are a <b>model</b>, not a measurement. Press Run and they resize to the communication / compute split your run actually measured.';
    }

    // ---- playback ----
    function setStep(v) {
      g = Math.max(0, Math.min(model.total, v));
      t = timeForStep(g);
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
      // rAF's timestamp can be earlier than the performance.now() taken in play();
      // clamp so playback never runs backwards.
      const dt = Math.max(0, ts - last);
      last = ts;
      t = Math.max(0, Math.min(model.seconds, t + (dt / 1000) * speed));
      const next = stepForTime(t);
      if (next !== g) { g = next; render(); }
      if (t >= model.seconds) pause();
      else raf = requestAnimationFrame(frame);
    }

    function play() {
      if (raf) cancelAnimationFrame(raf);
      if (g >= model.total) setStep(0);
      playing = true;
      last = performance.now();
      raf = requestAnimationFrame(frame);
      render();
    }

    // ---- input ----
    // The stage element outlives each explorer (it is re-mounted on every
    // config change), so its listeners are removed on destroy; otherwise old
    // explorers keep reacting with their stale models.
    const listeners = new AbortController();
    stage.addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]');
      if (act) {
        const a = act.dataset.act;
        if (a === 'play') { if (playing) pause(); else play(); }
        else { pause(); setStep(a === 'restart' ? 0 : g + (a === 'forward' ? 1 : -1)); }
        return;
      }
      const sp = e.target.closest('[data-speed]');
      if (sp) {
        speed = Number(sp.dataset.speed);
        stage.querySelectorAll('[data-speed]').forEach((b) => b.setAttribute('aria-pressed', String(b === sp)));
        return;
      }
      const head = e.target.closest('.xp-rank-head');
      const lane = e.target.closest('.omp-lane');
      const cell = e.target.closest('.omp-grid[data-m="a"] .omp-cell, .omp-grid[data-m="c"] .omp-cell');
      let pick = null;
      if (head) pick = { kind: 'rank', id: Number(head.dataset.rank) };
      else if (lane) pick = { kind: 'worker', id: Number(lane.dataset.w) };
      else if (cell) pick = { kind: 'worker', id: model.ownerOfRow[Number(cell.dataset.r)] };
      if (pick) {
        focus = focus && focus.kind === pick.kind && focus.id === pick.id ? null : pick;
        render();
      }
    }, { signal: listeners.signal });

    // read the value before pause(), whose render() writes the old step back into the slider
    scrub.addEventListener('input', () => { const v = Number(scrub.value); pause(); setStep(v); });

    // Hover a cell of C: light up the row of A and the column of B it needs.
    let probed = [];
    const clearProbe = () => { probed.forEach((el) => el.classList.remove('probe')); probed = []; };
    const gridC = $('.omp-grid[data-m="c"]');
    gridC.addEventListener('mouseover', (e) => {
      const cell = e.target.closest('.omp-cell');
      if (!cell) return;
      clearProbe();
      const r = Number(cell.dataset.r);
      const c = Number(cell.dataset.c);
      for (let k = 0; k < G; k++) probed.push(grids.a[r * G + k], grids.b[k * G + c]);
      probed.push(cell);
      probed.forEach((el) => el.classList.add('probe'));
    });
    gridC.addEventListener('mouseleave', clearProbe);

    current = {
      key: model.key,
      destroy() { playing = false; if (raf) cancelAnimationFrame(raf); raf = 0; listeners.abort(); },
      restartAndPlay() { pause(); setStep(0); play(); },
      applyMeasured(measured) {
        Models.setTiming(model, measured);
        t = timeForStep(g);
        renderTiming();
      },
    };

    renderTiming();
    render();
  }

  // Called by the Run button so the model plays while the real binary runs.
  function playFromStart() {
    if (current) current.restartAndPlay();
  }

  // Resize the phases to a real run's comm/compute split, but only if the
  // explorer still shows the configuration that was run.
  function applyMeasured(key, measured) {
    if (current && current.key === key) current.applyMeasured(measured);
  }

  function currentKey() {
    return current ? current.key : null;
  }

  window.Explorer = { mount, unmount, playFromStart, applyMeasured, currentKey };
})();
