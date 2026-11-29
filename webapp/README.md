# PDC benchmark web backend (sequential + openmp_only + mpi_only + hybrid)

A thin Flask API that executes the **real, existing** compiled binaries
and returns their actual stdout/stderr/exit code/time_total. It does
not simulate, re-implement, or modify the benchmark in any way.

## Scope

All four variants are implemented: **sequential** (increment 1),
**openmp_only** (increment 2), **mpi_only** (increment 3), and
**hybrid** (increment 4). **Increment 5** adds a visual frontend at
`GET /demo`: per-variant tabs, a CSS-animated model of each execution
strategy (single-worker sweep for sequential, parallel lanes for
OpenMP, scatter/compute/gather with rank boxes for MPI, nested
rank+thread lanes for hybrid), a canvas comparison chart, and a
client-side (in-memory, this-session-only) request history table. The
animation is deliberately decoupled from real timing -- it loops at a
fixed pace and freezes to reveal the real numbers the instant the
fetch to the real endpoint resolves, since the binaries print no
mid-run progress signal. There is still only one code path: the
frontend calls the same four `/api/*` endpoints documented below.

## Start it

From inside WSL:

```bash
cd ~/pdc-project
pip3 install --user --break-system-packages -r webapp/requirements.txt
python3 webapp/app.py
```

It listens on `127.0.0.1:5000` inside WSL. WSL2 auto-forwards `localhost`
to Windows, so from a normal Windows browser or `curl`/Postman, use:

```
http://localhost:5000/
```

For the visual demo (tabs, animations, chart, history), open:

```
http://localhost:5000/demo
```

## Endpoints

### `GET /`
Health check. Returns a small JSON status object.

### `GET /demo`
Renders the visual frontend (`templates/demo.html`, `static/style.css`,
`static/demo.js`). Pure server-side template render, no request body.

### `POST /api/sequential`
Runs `src/sequential` once with the given parameters.

**Request body (JSON):**

| field | type | required | notes |
|---|---|---|---|
| `N` | int | yes | 1-20000 |
| `seed` | int | no | default 42 |
| `algo` | string | no | `"naive"` (default) or `"blocked"` |
| `block_size` | int | only if `algo="blocked"` | 1-4096, default 32 |

**Example request:**

```bash
curl -s -X POST http://localhost:5000/api/sequential \
  -H "Content-Type: application/json" \
  -d '{"N": 512, "algo": "blocked", "block_size": 32}'
```

**Example response:**

```json
{
  "status": "ok",
  "variant": "sequential",
  "params": {"N": 512, "seed": 42, "algo": "blocked", "block_size": 32},
  "time_total": 0.097633,
  "raw_stdout": "variant=sequential N=512 algo=blocked block_size=32 time_total=0.097633\n",
  "raw_stderr": "",
  "exit_code": 0,
  "error": null
}
```

If the binary fails (bad input, memory-safety rejection, etc.), `status`
is `"error"`, `time_total` is `null` (never fabricated), and the real
`raw_stderr` message is preserved.

### `POST /api/openmp`
Runs `src/openmp_only` once with the given parameters.

**Request body (JSON):**

| field | type | required | notes |
|---|---|---|---|
| `N` | int | yes | 1-20000 |
| `seed` | int | no | default 42 |
| `threads` | int | **yes** | must be one of 1, 2, 4, 8 |
| `algo` | string | no | `"naive"` (default) or `"blocked"` |
| `block_size` | int | only if `algo="blocked"` | 1-4096, default 32 |

**Example request:**

```bash
curl -s -X POST http://localhost:5000/api/openmp \
  -H "Content-Type: application/json" \
  -d '{"N": 512, "threads": 4, "algo": "blocked", "block_size": 32}'
```

**Example response:**

```json
{
  "status": "ok",
  "variant": "openmp_only",
  "params": {"N": 512, "seed": 42, "threads": 4, "algo": "blocked", "block_size": 32},
  "time_total": 0.043833,
  "raw_stdout": "variant=openmp_only N=512 threads=4 algo=blocked block_size=32 time_total=0.043833\n",
  "raw_stderr": "",
  "exit_code": 0,
  "error": null
}
```

### `POST /api/mpi`
Runs `mpirun -n <processes> src/mpi_only <N> <seed> "" <algo> [<block_size>]`
once. `algo` / `block_size` work exactly as for `/api/sequential` (same
default, `naive`), so an MPI run can use the same kernel as the run it is
compared with.

**Request body (JSON):**

| field | type | required | notes |
|---|---|---|---|
| `N` | int | yes | 1-20000 |
| `seed` | int | no | default 42 |
| `processes` | int | **yes** | must be one of 1, 2, 4, 8 (matches `run_benchmarks.sh`'s own canonical sweep) |
| `algo` | string | no | `"naive"` (default) or `"blocked"` |
| `block_size` | int | no | 1-4096, default 32; only used when `algo` is `"blocked"` |

**Example request:**

```bash
curl -s -X POST http://localhost:5000/api/mpi \
  -H "Content-Type: application/json" \
  -d '{"N": 512, "processes": 4}'
```

**Example response:**

```json
{
  "status": "ok",
  "variant": "mpi_only",
  "params": {"N": 512, "seed": 42, "processes": 4, "algo": "naive", "block_size": null},
  "time_total": 0.044911,
  "time_compute": 0.039752,
  "time_comm": 0.009925,
  "raw_stdout": "variant=mpi_only N=512 processes=4 algo=naive block_size=0 time_total=0.044911 time_compute=0.039752 time_comm=0.009925\n",
  "raw_stderr": "",
  "exit_code": 0,
  "error": null
}
```

`mpirun` is launched in its own process group (`start_new_session=True`)
specifically so that a timeout can kill the **entire** MPI job -- `mpirun`
and every rank process it spawned -- via `os.killpg(...)`, rather than
only killing the `mpirun` process itself and risking orphaned ranks.

### `POST /api/hybrid`
Runs `mpirun -n <processes> src/hybrid <N> <seed> <threads> <block_size> "" <algo>`
once. `algo` defaults to `"blocked"` (the binary's original behaviour);
`"naive"` runs openmp_only's naive loop inside each rank, so hybrid can be
compared kernel-for-kernel with every other variant.

**Request body (JSON):**

| field | type | required | notes |
|---|---|---|---|
| `N` | int | yes | 1-20000 |
| `seed` | int | no | default 42 |
| `processes` | int | **yes** | part of a combo, see below |
| `threads` | int | **yes** | part of a combo, see below |
| `algo` | string | no | `"blocked"` (default) or `"naive"` |
| `block_size` | int | no | 1-4096, default 32; only used when `algo` is `"blocked"` |

`(processes, threads)` must be one of these four combinations -- the
exact set `run_benchmarks.sh`'s own canonical sweep uses, not an
invented cross-product:

```
(1, 1), (2, 1), (2, 2), (2, 4)
```

**Example request:**

```bash
curl -s -X POST http://localhost:5000/api/hybrid \
  -H "Content-Type: application/json" \
  -d '{"N": 512, "processes": 2, "threads": 2, "block_size": 32}'
```

**Example response:**

```json
{
  "status": "ok",
  "variant": "hybrid",
  "params": {"N": 512, "seed": 42, "processes": 2, "threads": 2, "algo": "blocked", "block_size": 32},
  "time_total": 0.038249,
  "time_compute": 0.034774,
  "time_comm": 0.003475,
  "raw_stdout": "variant=hybrid N=512 processes=2 threads=2 block_size=32 time_total=0.038249 time_compute=0.034774 time_comm=0.003475\n",
  "raw_stderr": "",
  "exit_code": 0,
  "error": null
}
```

If `processes x threads` exceeds this machine's logical core count, the
real binary prints an oversubscription warning to stderr (preserved
verbatim in `raw_stderr`) but still completes -- none of the four
whitelisted combos trigger this, since all stay at or under 8 workers.

All four endpoints (`/api/sequential`, `/api/openmp`, `/api/mpi`,
`/api/hybrid`) share the same execution lock, so a request to any one of
them blocks a concurrent request to any other -- only one benchmark
subprocess (or MPI job) ever runs at a time, system-wide. `/api/mpi` and
`/api/hybrid` additionally launch their `mpirun` process in its own
process group (`start_new_session=True`), so a timeout kills the
**entire** job -- `mpirun` and every rank process it spawned -- via
`os.killpg(...)`, not just the `mpirun` process itself.

## Known limitations

- All four variants (sequential, openmp_only, mpi_only, hybrid) are
  implemented, with a visual frontend at `/demo`.
- OpenMP thread count and MPI process count are each restricted to
  {1, 2, 4, 8}; hybrid is restricted to the 4 combos listed above (the
  `/demo` frontend's dropdowns mirror these same whitelists).
- Only one execution runs at a time, across all endpoints (a second
  concurrent request gets an immediate 409, not a queue); the `/demo`
  page disables its Run button while a request is in flight but does
  not queue retries.
- Request history and the comparison chart on `/demo` are client-side
  and in-memory only -- they reset on page reload and are not persisted
  server-side or written to disk.
