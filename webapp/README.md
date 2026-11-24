# PDC benchmark web backend (sequential + openmp_only + mpi_only)

A thin Flask API that executes the **real, existing** compiled binaries
and returns their actual stdout/stderr/exit code/time_total. It does
not simulate, re-implement, or modify the benchmark in any way.

## Scope

Implemented so far: **sequential** (increment 1), **openmp_only**
(increment 2), and **mpi_only** (increment 3). Hybrid, animation, a
visual dashboard, and result history are not implemented yet.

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

## Endpoints

### `GET /`
Health check. Returns a small JSON status object.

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
Runs `mpirun -n <processes> src/mpi_only <N> <seed> ""` once. Note:
`mpi_only.c` has no algorithm/block-size concept at all (naive-only by
design) -- `algo` always reports `"naive"` and `block_size` is always
`null` in the response, since that's the truth, not a limitation of this
API.

**Request body (JSON):**

| field | type | required | notes |
|---|---|---|---|
| `N` | int | yes | 1-20000 |
| `seed` | int | no | default 42 |
| `processes` | int | **yes** | must be one of 1, 2, 4, 8 (matches `run_benchmarks.sh`'s own canonical sweep) |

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
  "raw_stdout": "variant=mpi_only N=512 processes=4 time_total=0.044911 time_compute=0.039752 time_comm=0.009925\n",
  "raw_stderr": "",
  "exit_code": 0,
  "error": null
}
```

`mpirun` is launched in its own process group (`start_new_session=True`)
specifically so that a timeout can kill the **entire** MPI job -- `mpirun`
and every rank process it spawned -- via `os.killpg(...)`, rather than
only killing the `mpirun` process itself and risking orphaned ranks.

All three endpoints (`/api/sequential`, `/api/openmp`, `/api/mpi`) share
the same execution lock, so a request to any one of them blocks a
concurrent request to any other -- only one benchmark subprocess (or MPI
job) ever runs at a time, system-wide.

## Known limitations

- Sequential, openmp_only, and mpi_only are implemented. Hybrid is not
  yet (it has its own CLI argument order, already mapped out for a
  future increment).
- OpenMP thread count and MPI process count are each restricted to
  {1, 2, 4, 8} for now.
- Only one execution runs at a time, across all endpoints (a second
  concurrent request gets an immediate 409, not a queue).
- No request history, no charts, no animation -- this is a pure
  execute-and-return backend for now.
