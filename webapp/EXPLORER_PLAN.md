# Matrix explorer plan (multi-session)

One chunk per session. Start each session with:
> Read `webapp/EXPLORER_PLAN.md` and do chunk N. Tick it off here when done.

Each chunk leaves the demo working and is committed on its own.

## Goal
Viewers can't see *how* the multiplication happens. Show it slowly with real
numbers: first how workers split the rows, then one cell's dot product step by
step, then all workers filling C at once, then the join.

## Decisions (confirmed 2026-12-01)
- Depth: thread split, then zoom into one cell's dot product.
- Numbers: 8×8 matrices of digits 0–9 generated from the `seed` field
  (8 divides by 1, 2, 4, 8, so every worker count splits evenly).
- All four variants share one explorer; only the row-owner map and the memory
  picture change.
- Chapter ② auto-picks the first cell of T1 (or of T0 with one worker); the
  viewer can click any C cell to choose their own. (Default, not yet confirmed.)
- Always-visible label: "Model: 8×8 sample numbers. The real run multiplies
  N×N random doubles. One model row = N/8 real rows."
- Formula shown live: C[i][j] = Σₖ A[i][k] · B[k][j], with the indices filled in.

## Chapters (one transport, one play button)
1. **Split**: rows of A and C tint by owner. MPI: rows of A travel root → ranks,
   B is copied to each rank.
2. **Multiply one cell**: row i of A and column j of B side by side; each
   product appears, the running sum grows, the result drops into C[i][j].
3. **All at once**: every worker fills its own cells in parallel; a per-worker
   step counter (Sequential 64 cell-steps, T=4 → 16 each). Labelled "ideal model".
4. **Join**: OpenMP barrier; MPI/Hybrid gather rows of C back to root.

Blocked algo: 2×2 tiles outlined; C cells show partial sums growing tile by tile.

## Layout
```
┌ brand  [SEQ][OPENMP][MPI][HYBRID]  (one line at 1280px) ───────────────┐
│ HEADLINE                     │ N seed algo bs threads  [RUN]  result   │
├─────────────────────────────────────────────────────────────────────────┤
│ ① Split  ② Multiply one cell  ③ All at once  ④ Join        model 8×8  │
│   A (8×8 digits)     ×     B (8×8 digits)     =     C (fills in)       │
├─────────────────────────────────────────────────────────────────────────┤
│ C[2][5] = Σ A[2][k]·B[k][5]   A row / B col / products / running sum    │
├─────────────────────────────────────────────────────────────────────────┤
│ ⟲ ◀ ▶ ▶|  ━━━●━━━━  step 12/64   0.25× 0.5× 1× 2×    worker lanes     │
└─────────────────────────────────────────────────────────────────────────┘
```
Mobile: one matrix per swipe, math strip scrolls sideways, transport pinned to the bottom.

## Must stay
`/api/*` endpoints and shapes, allowed value sets, one run at a time, the
film-strip world (DESIGN.md), honest model-vs-measurement labels, differ table, run log.
Orange (Light Leak) only on the live multiply, Run, and focus.

## Chunks

- [x] **1. Layout fixes from the audit** (no explorer change) — done 2026-12-01.
  Result panel moved above the stage; `.slate-go` pinned to the last grid column;
  `.hw` tucks under the brand at ≤1360px (tabs wrap again only below ~1040px);
  new `--field-line` token (#62676b); chart empty state is `#chart-empty` HTML.
  - Result shown next to Run (or scrolled into view) for every variant.
  - Run pinned to one slate position for all variants.
  - Header stays one line at 1280px (move `.hw` out below 1360px).
  - Tabs get `aria-pressed`; field borders ≥ 3:1; chart gets correct
    `aria-label` + `role="img"`, empty state as HTML text.
  - Done when: screenshots at 1440/1280/390 show result visible after Run, header on one line at 1280.
  - Files: `templates/demo.html`, `static/style.css`, `static/demo.js`.

- [x] **2. Explorer core with real numbers (OpenMP only)** — done 2026-12-01.
  `static/matrix_explorer.js` (`window.MatrixExplorer.mount(stage, {N, seed, algo, blockSize, owners, labels})`,
  `splitRows(T)` = C split on 8 rows) replaces `openmp_explorer.js`; mulberry32 digits from `seed` (rebuilds on change),
  step 0 = ① Split, steps 1..64/T = ③ one cell per thread per step (fixed 0.45 s/step), `selfCheck` asserts C = A·B.
  - New `static/matrix_explorer.js`: seeded 8×8 digits, A × B = C with numbers
    in cells, owner map from the same split formula as the C code, chapters ①
    and ③, transport reused. Replaces `openmp_explorer.js` for OpenMP.
  - Done when: OpenMP shows digits, rows tint by thread, C fills with correct
    values (assert C = A·B in a small self-check).

- [x] **3. Chapter ②: one cell's dot product** — done 2026-12-01 (bfe857b). Timeline is `segments` + `locate(step)`; math strip `.omp-math`; roving tabindex on C; `cellText`.
  - Math strip (real text), live formula, running sum, result lands in C.
  - Click / Enter on any C cell picks it; Space play, ←/→ step; `role=status`
    announces only on pause/step.
  - Done when: stepping through a cell shows each product and the sum matching C.

- [x] **4. Chapter bar, Join, and blocked tiles** — done 2026-12-01 (62a1930). `.omp-chapters` nav; ④ Join (MPI/Hybrid: root C fills only at Gatherv); blocked = one (ii,kk,jj) tile per step with partial sums.
  - Clickable chapter bar ①–④; chapter ④ barrier/join.
  - `algo=blocked`: 2×2 tiles outlined, partial sums grow tile by tile.

- [x] **5. Sequential, MPI, Hybrid on the shared explorer** — done 2026-12-01 (0fc5c4b). `VARIANT_COPY`, `splitRanks`, rank-memory boxes; lane model deleted. NOTE: modelled on the pre-5aa41ae C code (MPI naive-only, Hybrid blocked-only).
  - Owner maps per variant; MPI root + rank boxes with their own A rows and a
    copy of B; scatter / broadcast / gather in chapters ① and ④; Hybrid ranks
    with thread-tinted rows. Delete the old lane model in `demo.js`.

- [x] **6. Mobile, reduced motion, quieter orange, lamp perf** — done 2026-12-01 (a20e2da). Play/scrub/② rings sepia at rest; 2-row phone transport; phone chart.
  - Swipe layout + sticky transport at 390px; reduced motion = no autoplay,
    instant steps; Play button and pointer lamp off orange; lamp
    pointermove cached/throttled.
  - [x] **6a (done 2026-12-01, in parallel with chunk 2):** lamp rect cached +
    rAF-coalesced and tinted emulsion (not orange); chart colours read from CSS
    tokens (`VARIANT_TOKEN`, new `--grid`); run-log empty-state row; right-edge
    scroll fade on both tables on phones (`setupScrollHints`).
  - Still open: sticky transport covers the model label at 390px; Play button
    still orange at rest; reduced motion; cramped speedup chart at 390px.

- [ ] **7. Finish**
  - Blocker first: `origin/main` has a teammate's work (1f4957d, 217a5da, 5aa41ae) not in this branch:
    its own all-variant explorer, plus MPI/Hybrid kernel choice in src/, app.py and the form.
    Decide with the user how to merge before finishing; chunk 5's copy/config must follow 5aa41ae.
  - DESIGN.md is stale: Play/scrub orange only while playing, ② pair ring, chart latest-run ring is ink,
    16×16 grid → 8×8 digits, lane model gone. PRODUCT.md and webapp/README.md also mention the old explorer.
  - Known nits: sticky phone transport covers the model label at the top; end-of-② hint and the
    Sequential "row by row" wording are off for blocked.
  - Polish pass, finish review, update DESIGN.md, re-run `/impeccable audit`.
