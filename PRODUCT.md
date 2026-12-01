# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Existing: Flask backend (`webapp/app.py`) serving a Jinja template with plain CSS and vanilla JS, no build step. User confirmed: keep it, and re-create ideas from react-bits.dev in plain JS rather than porting to React.

## Users

Course audience for a PDC (Parallel and Distributed Computing) project: the presenter's instructor and classmates. Confirmed: viewers run the demo themselves on a laptop. Their exact level of parallel-computing knowledge is not confirmed (assumed: they know the vocabulary of threads and processes, not the details of this implementation).

## Product Purpose

A live demo for a hybrid MPI + OpenMP dense matrix multiplication project, benchmarked against sequential, OpenMP-only, MPI-only and hybrid variants. It lets viewers run the real compiled binaries through the browser and see real timings. Confirmed takeaways, all three: how threads divide the work, the real speedup as threads increase, and how the four variants differ.

## Positioning

Nothing is simulated in the numbers: every Run executes the real binary and shows exactly what it printed. The animations are a labelled model of the execution strategy, built from the same row split as the C code.

## Operating Context

Runs locally (Flask on 127.0.0.1:5000, binaries built in WSL2 Ubuntu). Benchmark hardware: Intel Core i5-1155G7, 4 physical cores / 8 logical threads, about 3.7 GiB RAM inside WSL2, gcc, MPICH. One benchmark executes at a time (a second request gets 409). Allowed values: threads/processes in {1,2,4,8}; hybrid (P,T) in {(1,1),(2,1),(2,2),(2,4)}; N 1-20000.

## Capabilities and Constraints

Endpoints `/api/sequential`, `/api/openmp`, `/api/mpi`, `/api/hybrid`; page at `/demo`. Frontend must keep calling those endpoints unchanged. History and chart are client-side and in-memory. All four variants use the same execution explorer (`matrix_explorer.js`): seeded 8×8 digits, chapters ① Split, ② one cell's dot product, ③ all workers at once, ④ Join (MPI/Hybrid: Scatterv / Bcast / Gatherv with per-rank memory boxes), naive or blocked kernel as chosen in the form; it self-checks C = A·B. `scripts/test_explorer_models.js` still checks the row-split formulas in `explorer_models.js` against the C sources in Node.

## Brand Commitments

None. The user rejects the current colors and any look that reads as AI-generated, and named react-bits.dev as a reference for interaction ideas. These are direction constraints, not a chosen world.

## Evidence on Hand

Real benchmark data and plots in `results/plots/` (speedup, efficiency, time vs N, compute vs communication, summary_stats.csv). Absent: any logo, brand name, or house style.

## Product Principles

- Real numbers, honest model: never present the animation as measurement.
- Interaction teaches: the viewer should be able to poke at the mechanism, not just watch it.
- One thing running at a time: the page must make the single-run constraint feel natural, not like an error.
- Show the speedup the hardware really gave, including where it stops scaling.

## Accessibility & Inclusion

Not specified by the user. Keyboard operation of controls and reduced-motion respect are kept as baseline.
