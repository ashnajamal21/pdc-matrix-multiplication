// Interactive, slowed-down model of openmp_only.c: shows which thread owns
// which rows of C, which cells it reads/writes at each step, and when the
// team reaches the barrier. It uses the exact same row split as the C code
// (base = N/T, first N%T threads get one extra row) drawn on a 16x16 grid.
// It is a model, not a measurement: the real binary runs via the Run button.
(function () {
  'use strict';

  const G = 16;               // grid is a G x G picture of the N x N matrices
  const BASE_SECONDS = 24;    // whole run lasts this long at 1x
  const SPEEDS = [0.25, 0.5, 1, 2];
  let speed = 1;
  let raf = 0;
  let controls = null;      // play controls of the currently mounted explorer

  const svg = (body, fill) =>
    `<svg viewBox="0 0 24 24" width="18" height="18" fill="${fill ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  const ICON = {
    restart: svg('<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>'),
    back: svg('<polygon points="19 20 9 12 19 4 19 20"/><line x1="5" y1="19" x2="5" y2="5"/>'),
    forward: svg('<polygon points="5 4 15 12 5 20 5 4"/><line x1="19" y1="5" x2="19" y2="19"/>'),
    play: svg('<polygon points="6 4 20 12 6 20 6 4"/>', true),
    pause: svg('<rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/>', true),
  };

  // Same formula as openmp_only.c: base = N/T, first N%T threads get one extra.
  function split(total, parts) {
    const base = Math.floor(total / parts);
    const rem = total % parts;
    const out = [];
    for (let t = 0; t < parts; t++) {
      out.push({ start: t * base + Math.min(t, rem), len: base + (t < rem ? 1 : 0) });
    }
    return out;
  }

  // One step = one unit of work shown on the grid. naive: (row, k) pair,
  // loop order i-k-j. blocked: one (ii, kk, jj) tile, loop order ii-kk-jj.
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

  function unmount() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    controls = null;
  }

  function mount(stage, cfg) {
    unmount();
    const { N, threads: T, algo } = cfg;
    const tile = algo === 'blocked'
      ? Math.max(2, Math.min(8, Math.round((cfg.blockSize * G) / N)))
      : 0;

    const bands = split(G, T);
    const realBands = split(N, T);
    const steps = bands.map((b) => buildSteps(algo, tile, b));
    const maxLen = Math.max(...steps.map((s) => s.length));
    const ownerOfRow = [];
    bands.forEach((b, t) => { for (let r = b.start; r < b.start + b.len; r++) ownerOfRow[r] = t; });

    const real = (a, b) => `${Math.floor((a * N) / G)}–${Math.floor((b * N) / G) - 1}`;
    const realBand = (t) => `${realBands[t].start}–${realBands[t].start + realBands[t].len - 1}`;

    let s = 0;            // steps completed per thread (0..maxLen)
    let pos = 0;          // fractional playback position
    let playing = false;
    let last = 0;
    let focus = null;     // thread index or null

    stage.innerHTML = '';
    stage.className = 'stage omp';

    const tagCol = () => `<div class="omp-gutter" aria-hidden="true">${bands
      .map((b, t) => `<span class="omp-tag" style="--tc:var(--t${t});flex:${b.len}">T${t}</span>`)
      .join('')}</div>`;

    stage.innerHTML = `
      <div class="omp-mats">
        <figure class="omp-mat">
          <figcaption><b>A</b> <span>read &mdash; own rows only</span></figcaption>
          <div class="omp-mat-body">${tagCol()}<div class="omp-grid" data-m="a"></div></div>
        </figure>
        <span class="omp-op" aria-hidden="true">&times;</span>
        <figure class="omp-mat">
          <figcaption><b>B</b> <span>read &mdash; shared by all</span></figcaption>
          <div class="omp-mat-body"><div class="omp-grid" data-m="b"></div></div>
        </figure>
        <span class="omp-op" aria-hidden="true">=</span>
        <figure class="omp-mat">
          <figcaption><b>C</b> <span>written &mdash; own rows only</span></figcaption>
          <div class="omp-mat-body">${tagCol()}<div class="omp-grid" data-m="c"></div></div>
        </figure>
      </div>
      <div class="omp-transport">
        <button type="button" class="omp-btn" data-act="restart" aria-label="Restart">${ICON.restart}</button>
        <button type="button" class="omp-btn" data-act="back" aria-label="Step back">${ICON.back}</button>
        <button type="button" class="omp-btn omp-play" data-act="play" aria-label="Play"></button>
        <button type="button" class="omp-btn" data-act="forward" aria-label="Step forward">${ICON.forward}</button>
        <input type="range" class="omp-scrub" min="0" max="${maxLen}" value="0" step="1" aria-label="Position in the run">
        <span class="omp-count"></span>
        <div class="omp-speed" role="group" aria-label="Playback speed">${SPEEDS
          .map((v) => `<button type="button" data-speed="${v}" aria-pressed="${v === speed}">${v}&times;</button>`)
          .join('')}</div>
      </div>
      <div class="omp-lanes" role="group" aria-label="Threads — click one to follow it"></div>
      <p class="omp-phase" role="status"></p>
      <div class="omp-detail"></div>
      <p class="omp-foot">A slowed-down model of the row split in <code>openmp_only.c</code>. The grid is a 16&times;16 picture of the ${N}&times;${N} matrices (one cell = ${N / G} rows${tile ? `, tile = ${tile}&times;${tile} cells from block_size ${cfg.blockSize}` : ''}). The real binary finishes in milliseconds &mdash; press <b>Run</b> to execute it for real.</p>`;

    const $ = (sel) => stage.querySelector(sel);
    const grids = {};
    ['a', 'b', 'c'].forEach((m) => {
      const g = $(`.omp-grid[data-m="${m}"]`);
      grids[m] = [];
      for (let r = 0; r < G; r++) {
        for (let c = 0; c < G; c++) {
          const cell = document.createElement('div');
          cell.className = 'omp-cell';
          cell.dataset.r = r;
          cell.dataset.c = c;
          if (m !== 'b') cell.style.setProperty('--tc', `var(--t${ownerOfRow[r]})`);
          g.appendChild(cell);
          grids[m].push(cell);
        }
      }
    });

    const lanesEl = $('.omp-lanes');
    lanesEl.innerHTML = bands.map((b, t) => `
      <button type="button" class="omp-lane" data-t="${t}" aria-pressed="false" style="--tc:var(--t${t})">
        <span class="omp-chip"><i></i>T${t}</span>
        <span class="omp-rows">rows ${realBand(t)}</span>
        <span class="omp-track"><i></i></span>
        <span class="omp-status"></span>
      </button>`).join('');
    const lanes = [...lanesEl.children];

    const phaseEl = $('.omp-phase');
    const detailEl = $('.omp-detail');
    const countEl = $('.omp-count');
    const scrub = $('.omp-scrub');
    const playBtn = $('.omp-play');

    function render() {
      const acc = new Float32Array(G * G);
      for (let t = 0; t < T; t++) {
        const n = Math.min(s, steps[t].length);
        for (let i = 0; i < n; i++) {
          const st = steps[t][i];
          for (let r = st.r0; r < st.r1; r++) {
            for (let c = st.c0; c < st.c1; c++) acc[r * G + c] += st.k1 - st.k0;
          }
        }
      }

      const hotA = new Uint8Array(G * G);
      const hotC = new Uint8Array(G * G);
      const readersB = new Uint8Array(G * G);
      const current = [];
      for (let t = 0; t < T; t++) {
        if (s < steps[t].length && (focus === null || focus === t)) current.push(steps[t][s]);
      }
      current.forEach((st) => {
        for (let r = st.r0; r < st.r1; r++) {
          for (let k = st.k0; k < st.k1; k++) hotA[r * G + k] = 1;
          for (let c = st.c0; c < st.c1; c++) hotC[r * G + c] = 1;
        }
        for (let k = st.k0; k < st.k1; k++) {
          for (let c = st.c0; c < st.c1; c++) readersB[k * G + c]++;
        }
      });

      for (let r = 0; r < G; r++) {
        const dim = focus !== null && ownerOfRow[r] !== focus;
        for (let c = 0; c < G; c++) {
          const i = r * G + c;
          const a = grids.a[i];
          const b = grids.b[i];
          const cc = grids.c[i];
          a.classList.toggle('hot-a', !!hotA[i]);
          a.classList.toggle('dim', dim);
          cc.classList.toggle('hot-c', !!hotC[i]);
          cc.classList.toggle('dim', dim);
          cc.style.setProperty('--p', (acc[i] / G).toFixed(3));
          const rd = readersB[i];
          b.classList.toggle('hot-b', rd > 0);
          if (rd > 0) {
            b.style.setProperty('--r', focus !== null ? 1 : Math.max(0.3, rd / T).toFixed(2));
            b.style.setProperty('--tc', focus !== null ? `var(--t${focus})` : 'var(--ink)');
          }
        }
      }

      const allDone = s >= maxLen;
      lanes.forEach((el, t) => {
        const len = steps[t].length;
        const done = s >= len;
        el.style.setProperty('--w', (Math.min(s, len) / len).toFixed(3));
        el.setAttribute('aria-pressed', String(focus === t));
        el.classList.toggle('dim', focus !== null && focus !== t);
        el.classList.toggle('done', done);
        let txt;
        if (done) txt = allDone ? 'done' : 'done · waiting at barrier';
        else if (algo === 'naive') {
          const st = steps[t][s];
          txt = `row ${st.r0 - bands[t].start + 1}/${bands[t].len} · k ${st.k0 + 1}/${G}`;
        } else txt = `tile ${s + 1}/${len}`;
        el.querySelector('.omp-status').textContent = txt;
      });

      phaseEl.textContent = T === 1 && s === 0
        ? 'Fork: with one thread there is no team to create — this is the sequential run.'
        : s === 0
          ? `Fork: the master thread creates a team of ${T} threads.`
          : allDone
            ? 'Join: every thread reached the implicit barrier at the end of the parallel region — C is complete.'
            : `Compute: all ${T} threads work on their own rows at the same time.`;

      countEl.innerHTML = `<b>${s}</b> / ${maxLen}`;
      scrub.value = s;
      stage.classList.toggle('playing', playing);
      playBtn.innerHTML = playing ? ICON.pause : ICON.play;
      playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play');
      renderDetail();
    }

    function renderDetail() {
      if (focus === null) {
        detailEl.innerHTML = `<p>The team splits the rows of C into <b>${T}</b> contiguous band${T > 1 ? 's' : ''}. Each thread multiplies its own rows of A by all of B &mdash; no two threads ever touch the same cell of C, so no locks are needed. <b>Click a thread or any cell</b> to follow one of them; hover a cell of C to see which inputs it needs.</p>`;
        return;
      }
      const t = focus;
      const band = bands[t];
      const len = steps[t].length;
      const rb = realBands[t];
      const lo = rb.start;
      const hi = rb.start + rb.len;
      const code = algo === 'naive'
        ? `#pragma omp parallel for schedule(static)\nfor (i = ${lo}; i < ${hi}; i++)       // T${t}'s rows\n  for (k = 0; k < ${N}; k++)\n    for (j = 0; j < ${N}; j++)\n      C[i][j] += A[i][k] * B[k][j];`
        : `#pragma omp parallel\nmy_rows = ${lo}..${hi - 1}                // T${t}'s slice\nmultiply_blocked(A+${lo}, B, C+${lo}, ${rb.len}, ${N}, ${cfg.blockSize});\n  // tiles: ii -> kk -> jj`;
      let now;
      if (s >= len) {
        now = s >= maxLen
          ? `T${t} is done and the team has joined.`
          : `T${t} is done and waiting at the barrier for the other threads.`;
      } else {
        const st = steps[t][s];
        now = algo === 'naive'
          ? `Right now: rows <b>${real(st.r0, st.r1)}</b> of A &times; step k = <b>${real(st.k0, st.k1)}</b> against every column of B, added into the same rows of C.`
          : `Right now: tile of A (rows <b>${real(st.r0, st.r1)}</b>, k <b>${real(st.k0, st.k1)}</b>) &times; tile of B (k <b>${real(st.k0, st.k1)}</b>, cols <b>${real(st.c0, st.c1)}</b>) &rarr; C tile (rows ${real(st.r0, st.r1)}, cols ${real(st.c0, st.c1)}).`;
      }
      detailEl.innerHTML = `<p><b style="color:var(--t${t})">T${t}</b> owns rows <b>${realBand(t)}</b> of C (${rb.len} of ${N}; ${band.len} grid rows). ${now}</p><pre>${code}</pre><p>It reads only its own rows of A plus all of B (shared, never written) and writes only its own rows of C.</p>`;
    }

    function setStep(v) {
      s = Math.max(0, Math.min(maxLen, v));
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
      // rAF's timestamp can be slightly earlier than the performance.now()
      // taken in play(), so clamp the delta: a negative pos would make s = -1
      // and render() would crash reading steps[t][-1], killing the loop.
      const dt = Math.max(0, ts - last);
      last = ts;
      pos = Math.max(0, Math.min(maxLen, pos + (dt / 1000) * (maxLen / (BASE_SECONDS / speed))));
      const next = Math.floor(pos);
      if (next !== s) { s = next; render(); }
      if (pos >= maxLen) pause();
      else raf = requestAnimationFrame(frame);
    }

    function play() {
      if (raf) cancelAnimationFrame(raf);
      if (s >= maxLen) setStep(0);
      playing = true;
      last = performance.now();
      raf = requestAnimationFrame(frame);
      render();
    }
    controls = { play, restartAndPlay: () => { pause(); setStep(0); play(); } };

    stage.addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]');
      if (act) {
        const a = act.dataset.act;
        if (a === 'play') { playing ? pause() : play(); }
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
      const pick = lane ? Number(lane.dataset.t) : cell ? ownerOfRow[Number(cell.dataset.r)] : null;
      if (pick !== null) {
        focus = focus === pick ? null : pick;
        render();
      }
    });

    scrub.addEventListener('input', () => setStep(Number(scrub.value)));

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

    render();
  }

  // Called by the Run button so the model plays while the real binary runs.
  function playFromStart() {
    if (controls) controls.restartAndPlay();
  }

  window.OmpExplorer = { mount, unmount, playFromStart };
})();
