# PDC benchmark web backend (minimal, sequential-only)

A thin Flask API that executes the **real, existing** `src/sequential`
binary and returns its actual stdout/stderr/exit code/time_total. It does
not simulate, re-implement, or modify the benchmark in any way.

## Scope

This is the first increment: **sequential only**. OpenMP, MPI, hybrid,
animation, a visual dashboard, and result history are not implemented
yet.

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

## Known limitations

- Only the sequential variant is implemented.
- Only one execution runs at a time (a second concurrent request gets an
  immediate 409, not a queue).
- No request history, no charts, no animation -- this is a pure
  execute-and-return backend for now.
