#!/usr/bin/env python3
"""Minimal Flask backend for the PDC benchmark project.

Executes the EXISTING compiled binaries (src/sequential, src/openmp_only)
and returns their real stdout/stderr/exit code/time_total. This file
never modifies, re-implements, or simulates the benchmark -- the binary
is the only source of truth. See webapp/README.md for how to run and
test it.

Scope so far: sequential (increment 1), openmp_only (increment 2),
mpi_only (increment 3), hybrid (increment 4) -- all four variants are
covered -- and a visual frontend at GET /demo (increment 5) with
per-variant animation, a running comparison chart, and client-side
request history. The frontend templates/JS still only ever call these
same four real endpoints; there is no separate simulated code path.
"""
import os
import signal
import subprocess
import threading
from pathlib import Path

from flask import Flask, jsonify, render_template, request

app = Flask(__name__)

# Fixed, non-user-controllable path: derived from this file's own location
# (webapp/app.py -> project root is one directory up), never from request
# data. This is the one and only binary this backend is allowed to execute.
PROJECT_ROOT = Path(__file__).resolve().parent.parent
SEQUENTIAL_BINARY = PROJECT_ROOT / "src" / "sequential"
OPENMP_BINARY = PROJECT_ROOT / "src" / "openmp_only"
MPI_BINARY = PROJECT_ROOT / "src" / "mpi_only"
HYBRID_BINARY = PROJECT_ROOT / "src" / "hybrid"
MPIRUN_PATH = Path("/usr/bin/mpirun")  # fixed, resolved via `which`/`readlink -f`, not looked up per-request

EXECUTION_TIMEOUT_SECONDS = 120  # comfortably covers N=4096-naive (~53s measured)

MIN_N, MAX_N = 1, 20000
MIN_BLOCK_SIZE, MAX_BLOCK_SIZE = 1, 4096
VALID_ALGOS = {"naive", "blocked"}
VALID_THREAD_COUNTS = {1, 2, 4, 8}  # initial whitelist, per Phase 2 scope
# Matches run_benchmarks.sh's own canonical sweep ("for P in 1 2 4 8") --
# the project's existing standard, not an invented configuration.
VALID_PROCESS_COUNTS = {1, 2, 4, 8}
# The exact (processes, threads) pairs run_benchmarks.sh's hybrid sweep
# uses (its own comment: "W=P*T sweeps 1,2,4,8 with P=2 fixed from W=2
# up") -- a curated set, not a free cross-product of process/thread
# whitelists, since e.g. (8,8) was never run or validated by the project.
VALID_HYBRID_COMBOS = {(1, 1), (2, 1), (2, 2), (2, 4)}

# Serializes execution so only one benchmark subprocess ever runs at a time.
execution_lock = threading.Lock()


def error_response(message, status_code=400, params=None, variant="sequential"):
    body = {"status": "error", "variant": variant, "error": message}
    if params is not None:
        body["params"] = params
    return jsonify(body), status_code


def parse_validated_int(raw_value, name, minimum, maximum):
    """raw_value must not be None/missing -- callers check that first.
    Returns (int_value, None) on success or (None, error_message) on failure."""
    try:
        ivalue = int(raw_value)
    except (TypeError, ValueError):
        return None, f"{name} must be an integer, got {raw_value!r}"
    if not (minimum <= ivalue <= maximum):
        return None, f"{name} must be between {minimum} and {maximum}, got {ivalue}"
    return ivalue, None


def parse_time_total(stdout_text):
    """Extract time_total=<float> from the binary's real stdout. Returns
    None (never a fabricated number) if the token isn't present/parseable."""
    for token in stdout_text.split():
        if token.startswith("time_total="):
            try:
                return float(token.split("=", 1)[1])
            except ValueError:
                return None
    return None


def parse_float_token(stdout_text, key):
    """Extract key=<float> from the binary's real stdout (e.g. mpi_only's
    time_compute/time_comm, which sequential/openmp_only don't report).
    Returns None, never a fabricated number, if absent/unparseable."""
    prefix = f"{key}="
    for token in stdout_text.split():
        if token.startswith(prefix):
            try:
                return float(token[len(prefix):])
            except ValueError:
                return None
    return None


@app.route("/", methods=["GET"])
def index():
    return jsonify({
        "status": "ok",
        "message": "PDC benchmark Flask backend is running.",
        "endpoints": {
            "GET /demo": "visual demo frontend",
            "POST /api/sequential": "run the sequential benchmark",
            "POST /api/openmp": "run the openmp_only benchmark",
            "POST /api/mpi": "run the mpi_only benchmark",
            "POST /api/hybrid": "run the hybrid MPI+OpenMP benchmark",
        },
    })


@app.route("/demo", methods=["GET"])
def demo():
    return render_template("demo.html")


@app.route("/api/sequential", methods=["POST"])
def run_sequential():
    if not SEQUENTIAL_BINARY.is_file():
        return error_response(
            f"sequential binary not found at {SEQUENTIAL_BINARY} -- run 'make sequential' first",
            status_code=500,
        )

    body = request.get_json(silent=True) or {}

    if "N" not in body or body["N"] is None:
        return error_response("N is required")
    n_value, n_error = parse_validated_int(body["N"], "N", MIN_N, MAX_N)
    if n_error:
        return error_response(n_error)

    seed_value, seed_error = parse_validated_int(body.get("seed", 42), "seed",
                                                  -2_147_483_648, 2_147_483_647)
    if seed_error:
        return error_response(seed_error)

    algo_value = body.get("algo", "naive")
    if not isinstance(algo_value, str) or algo_value not in VALID_ALGOS:
        return error_response(f"algo must be one of {sorted(VALID_ALGOS)}, got {algo_value!r}")

    block_size_value = None
    if algo_value == "blocked":
        block_size_value, bs_error = parse_validated_int(
            body.get("block_size", 32), "block_size", MIN_BLOCK_SIZE, MAX_BLOCK_SIZE)
        if bs_error:
            return error_response(bs_error)

    params = {"N": n_value, "seed": seed_value, "algo": algo_value, "block_size": block_size_value}

    # Exact argv the binary expects: <N> <seed> <dump_file> <algo> [<block_size>].
    # dump_file is always "" (skip) -- never exposed to the caller, by design.
    args = [str(SEQUENTIAL_BINARY), str(n_value), str(seed_value), "", algo_value]
    if algo_value == "blocked":
        args.append(str(block_size_value))

    if not execution_lock.acquire(blocking=False):
        return error_response(
            "another benchmark execution is already running; try again shortly",
            status_code=409, params=params,
        )

    try:
        try:
            completed = subprocess.run(
                args,
                cwd=PROJECT_ROOT,
                capture_output=True,
                text=True,
                timeout=EXECUTION_TIMEOUT_SECONDS,
                shell=False,
            )
        except subprocess.TimeoutExpired:
            return error_response(
                f"execution exceeded the {EXECUTION_TIMEOUT_SECONDS}s timeout and was terminated",
                status_code=504, params=params,
            )
    finally:
        execution_lock.release()

    return jsonify({
        "status": "ok" if completed.returncode == 0 else "error",
        "variant": "sequential",
        "params": params,
        "time_total": parse_time_total(completed.stdout),
        "raw_stdout": completed.stdout,
        "raw_stderr": completed.stderr,
        "exit_code": completed.returncode,
        "error": None if completed.returncode == 0
                 else "binary exited with a non-zero status; see raw_stderr",
    })


@app.route("/api/openmp", methods=["POST"])
def run_openmp():
    if not OPENMP_BINARY.is_file():
        return error_response(
            f"openmp_only binary not found at {OPENMP_BINARY} -- run 'make openmp_only' first",
            status_code=500, variant="openmp_only",
        )

    body = request.get_json(silent=True) or {}

    if "N" not in body or body["N"] is None:
        return error_response("N is required", variant="openmp_only")
    n_value, n_error = parse_validated_int(body["N"], "N", MIN_N, MAX_N)
    if n_error:
        return error_response(n_error, variant="openmp_only")

    seed_value, seed_error = parse_validated_int(body.get("seed", 42), "seed",
                                                  -2_147_483_648, 2_147_483_647)
    if seed_error:
        return error_response(seed_error, variant="openmp_only")

    if "threads" not in body or body["threads"] is None:
        return error_response("threads is required", variant="openmp_only")
    try:
        threads_value = int(body["threads"])
    except (TypeError, ValueError):
        return error_response(f"threads must be an integer, got {body['threads']!r}",
                               variant="openmp_only")
    if threads_value not in VALID_THREAD_COUNTS:
        return error_response(
            f"threads must be one of {sorted(VALID_THREAD_COUNTS)}, got {threads_value}",
            variant="openmp_only",
        )

    algo_value = body.get("algo", "naive")
    if not isinstance(algo_value, str) or algo_value not in VALID_ALGOS:
        return error_response(f"algo must be one of {sorted(VALID_ALGOS)}, got {algo_value!r}",
                               variant="openmp_only")

    block_size_value = None
    if algo_value == "blocked":
        block_size_value, bs_error = parse_validated_int(
            body.get("block_size", 32), "block_size", MIN_BLOCK_SIZE, MAX_BLOCK_SIZE)
        if bs_error:
            return error_response(bs_error, variant="openmp_only")

    params = {"N": n_value, "seed": seed_value, "threads": threads_value,
              "algo": algo_value, "block_size": block_size_value}

    # Exact argv the binary expects: <N> <seed> <num_threads> <dump_file> <algo> [<block_size>].
    # Note the order: num_threads comes BEFORE dump_file here, unlike sequential.
    # dump_file is always "" (skip) -- never exposed to the caller, by design.
    args = [str(OPENMP_BINARY), str(n_value), str(seed_value), str(threads_value), "", algo_value]
    if algo_value == "blocked":
        args.append(str(block_size_value))

    if not execution_lock.acquire(blocking=False):
        return error_response(
            "another benchmark execution is already running; try again shortly",
            status_code=409, params=params, variant="openmp_only",
        )

    try:
        try:
            completed = subprocess.run(
                args,
                cwd=PROJECT_ROOT,
                capture_output=True,
                text=True,
                timeout=EXECUTION_TIMEOUT_SECONDS,
                shell=False,
            )
        except subprocess.TimeoutExpired:
            return error_response(
                f"execution exceeded the {EXECUTION_TIMEOUT_SECONDS}s timeout and was terminated",
                status_code=504, params=params, variant="openmp_only",
            )
    finally:
        execution_lock.release()

    return jsonify({
        "status": "ok" if completed.returncode == 0 else "error",
        "variant": "openmp_only",
        "params": params,
        "time_total": parse_time_total(completed.stdout),
        "raw_stdout": completed.stdout,
        "raw_stderr": completed.stderr,
        "exit_code": completed.returncode,
        "error": None if completed.returncode == 0
                 else "binary exited with a non-zero status; see raw_stderr",
    })


@app.route("/api/mpi", methods=["POST"])
def run_mpi():
    if not MPI_BINARY.is_file():
        return error_response(
            f"mpi_only binary not found at {MPI_BINARY} -- run 'make mpi_only' first",
            status_code=500, variant="mpi_only",
        )
    if not MPIRUN_PATH.is_file():
        return error_response(
            f"mpirun not found at {MPIRUN_PATH}", status_code=500, variant="mpi_only",
        )

    body = request.get_json(silent=True) or {}

    if "N" not in body or body["N"] is None:
        return error_response("N is required", variant="mpi_only")
    n_value, n_error = parse_validated_int(body["N"], "N", MIN_N, MAX_N)
    if n_error:
        return error_response(n_error, variant="mpi_only")

    seed_value, seed_error = parse_validated_int(body.get("seed", 42), "seed",
                                                  -2_147_483_648, 2_147_483_647)
    if seed_error:
        return error_response(seed_error, variant="mpi_only")

    if "processes" not in body or body["processes"] is None:
        return error_response("processes is required", variant="mpi_only")
    try:
        processes_value = int(body["processes"])
    except (TypeError, ValueError):
        return error_response(f"processes must be an integer, got {body['processes']!r}",
                               variant="mpi_only")
    if processes_value not in VALID_PROCESS_COUNTS:
        return error_response(
            f"processes must be one of {sorted(VALID_PROCESS_COUNTS)}, got {processes_value}",
            variant="mpi_only",
        )

    # mpi_only.c takes the same algo/block_size as sequential.c (same
    # argument positions, same default: naive), so the kernel can be matched
    # to whichever variant it is compared against.
    algo_value = body.get("algo", "naive")
    if not isinstance(algo_value, str) or algo_value not in VALID_ALGOS:
        return error_response(f"algo must be one of {sorted(VALID_ALGOS)}, got {algo_value!r}",
                               variant="mpi_only")

    block_size_value = None
    if algo_value == "blocked":
        block_size_value, bs_error = parse_validated_int(
            body.get("block_size", 32), "block_size", MIN_BLOCK_SIZE, MAX_BLOCK_SIZE)
        if bs_error:
            return error_response(bs_error, variant="mpi_only")

    params = {"N": n_value, "seed": seed_value, "processes": processes_value,
              "algo": algo_value, "block_size": block_size_value}

    # Exact argv: mpirun -n <P> <mpi_only> <N> <seed> <dump_file> <algo> [<block_size>].
    # dump_file is always "" (skip) -- never exposed to the caller, by design.
    args = [str(MPIRUN_PATH), "-n", str(processes_value), str(MPI_BINARY),
            str(n_value), str(seed_value), "", algo_value]
    if algo_value == "blocked":
        args.append(str(block_size_value))

    if not execution_lock.acquire(blocking=False):
        return error_response(
            "another benchmark execution is already running; try again shortly",
            status_code=409, params=params, variant="mpi_only",
        )

    try:
        proc = subprocess.Popen(
            args,
            cwd=PROJECT_ROOT,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            start_new_session=True,  # own process group: mpirun + every
                                     # rank it spawns can be killed together
        )
        try:
            stdout_text, stderr_text = proc.communicate(timeout=EXECUTION_TIMEOUT_SECONDS)
            returncode = proc.returncode
        except subprocess.TimeoutExpired:
            # A plain proc.kill() only SIGKILLs mpirun itself; since
            # SIGKILL can't be caught, a dying mpirun gets no chance to
            # forward it to the rank processes it spawned via Hydra, which
            # could leave them running. Kill the whole process group instead.
            try:
                os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
            except ProcessLookupError:
                pass
            proc.wait()
            return error_response(
                f"execution exceeded the {EXECUTION_TIMEOUT_SECONDS}s timeout and was terminated",
                status_code=504, params=params, variant="mpi_only",
            )
    finally:
        execution_lock.release()

    return jsonify({
        "status": "ok" if returncode == 0 else "error",
        "variant": "mpi_only",
        "params": params,
        "time_total": parse_time_total(stdout_text),
        "time_compute": parse_float_token(stdout_text, "time_compute"),
        "time_comm": parse_float_token(stdout_text, "time_comm"),
        "raw_stdout": stdout_text,
        "raw_stderr": stderr_text,
        "exit_code": returncode,
        "error": None if returncode == 0
                 else "binary exited with a non-zero status; see raw_stderr",
    })


@app.route("/api/hybrid", methods=["POST"])
def run_hybrid():
    if not HYBRID_BINARY.is_file():
        return error_response(
            f"hybrid binary not found at {HYBRID_BINARY} -- run 'make hybrid' first",
            status_code=500, variant="hybrid",
        )
    if not MPIRUN_PATH.is_file():
        return error_response(
            f"mpirun not found at {MPIRUN_PATH}", status_code=500, variant="hybrid",
        )

    body = request.get_json(silent=True) or {}

    if "N" not in body or body["N"] is None:
        return error_response("N is required", variant="hybrid")
    n_value, n_error = parse_validated_int(body["N"], "N", MIN_N, MAX_N)
    if n_error:
        return error_response(n_error, variant="hybrid")

    seed_value, seed_error = parse_validated_int(body.get("seed", 42), "seed",
                                                  -2_147_483_648, 2_147_483_647)
    if seed_error:
        return error_response(seed_error, variant="hybrid")

    if "processes" not in body or body["processes"] is None:
        return error_response("processes is required", variant="hybrid")
    try:
        processes_value = int(body["processes"])
    except (TypeError, ValueError):
        return error_response(f"processes must be an integer, got {body['processes']!r}",
                               variant="hybrid")

    if "threads" not in body or body["threads"] is None:
        return error_response("threads is required", variant="hybrid")
    try:
        threads_value = int(body["threads"])
    except (TypeError, ValueError):
        return error_response(f"threads must be an integer, got {body['threads']!r}",
                               variant="hybrid")

    if (processes_value, threads_value) not in VALID_HYBRID_COMBOS:
        return error_response(
            f"(processes, threads)={(processes_value, threads_value)} is not a supported "
            f"combination; supported combinations are {sorted(VALID_HYBRID_COMBOS)}",
            variant="hybrid",
        )

    # hybrid.c defaults to the blocked kernel (its original behaviour) and
    # also accepts algo=naive, so callers that omit algo get exactly what
    # they got before.
    algo_value = body.get("algo", "blocked")
    if not isinstance(algo_value, str) or algo_value not in VALID_ALGOS:
        return error_response(f"algo must be one of {sorted(VALID_ALGOS)}, got {algo_value!r}",
                               variant="hybrid")

    block_size_value = None
    if algo_value == "blocked":
        block_size_value, bs_error = parse_validated_int(
            body.get("block_size", 32), "block_size", MIN_BLOCK_SIZE, MAX_BLOCK_SIZE)
        if bs_error:
            return error_response(bs_error, variant="hybrid")

    params = {"N": n_value, "seed": seed_value, "processes": processes_value,
              "threads": threads_value, "algo": algo_value, "block_size": block_size_value}

    # Exact argv:
    # mpirun -n <P> <hybrid> <N> <seed> <num_threads> <block_size> <dump_file> <algo>.
    # Note block_size comes BEFORE dump_file here, unlike sequential/openmp;
    # it is ignored by the binary when algo=naive (32 is passed as a filler).
    # dump_file is always "" (skip) -- never exposed to the caller, by design.
    args = [str(MPIRUN_PATH), "-n", str(processes_value), str(HYBRID_BINARY),
            str(n_value), str(seed_value), str(threads_value),
            str(block_size_value if block_size_value is not None else 32), "", algo_value]

    if not execution_lock.acquire(blocking=False):
        return error_response(
            "another benchmark execution is already running; try again shortly",
            status_code=409, params=params, variant="hybrid",
        )

    try:
        proc = subprocess.Popen(
            args,
            cwd=PROJECT_ROOT,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            start_new_session=True,  # own process group, same reason as
                                     # /api/mpi: mpirun + every rank it
                                     # spawns must be killable together
        )
        try:
            stdout_text, stderr_text = proc.communicate(timeout=EXECUTION_TIMEOUT_SECONDS)
            returncode = proc.returncode
        except subprocess.TimeoutExpired:
            try:
                os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
            except ProcessLookupError:
                pass
            proc.wait()
            return error_response(
                f"execution exceeded the {EXECUTION_TIMEOUT_SECONDS}s timeout and was terminated",
                status_code=504, params=params, variant="hybrid",
            )
    finally:
        execution_lock.release()

    return jsonify({
        "status": "ok" if returncode == 0 else "error",
        "variant": "hybrid",
        "params": params,
        "time_total": parse_time_total(stdout_text),
        "time_compute": parse_float_token(stdout_text, "time_compute"),
        "time_comm": parse_float_token(stdout_text, "time_comm"),
        "raw_stdout": stdout_text,
        "raw_stderr": stderr_text,
        "exit_code": returncode,
        "error": None if returncode == 0
                 else "binary exited with a non-zero status; see raw_stderr",
    })


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=False, threaded=True)
