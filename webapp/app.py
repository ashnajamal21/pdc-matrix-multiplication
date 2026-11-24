#!/usr/bin/env python3
"""Minimal Flask backend for the PDC benchmark project.

Executes the EXISTING compiled sequential binary (src/sequential) and
returns its real stdout/stderr/exit code/time_total. This file never
modifies, re-implements, or simulates the benchmark -- the binary is the
only source of truth. See webapp/README.md for how to run and test it.

Scope (deliberately minimal, first increment): sequential variant only.
OpenMP/MPI/hybrid, animation, dashboards, and CSV history are NOT part of
this file -- they come later, after this backend is verified.
"""
import subprocess
import threading
from pathlib import Path

from flask import Flask, jsonify, request

app = Flask(__name__)

# Fixed, non-user-controllable path: derived from this file's own location
# (webapp/app.py -> project root is one directory up), never from request
# data. This is the one and only binary this backend is allowed to execute.
PROJECT_ROOT = Path(__file__).resolve().parent.parent
SEQUENTIAL_BINARY = PROJECT_ROOT / "src" / "sequential"

EXECUTION_TIMEOUT_SECONDS = 120  # comfortably covers N=4096-naive (~53s measured)

MIN_N, MAX_N = 1, 20000
MIN_BLOCK_SIZE, MAX_BLOCK_SIZE = 1, 4096
VALID_ALGOS = {"naive", "blocked"}

# Serializes execution so only one benchmark subprocess ever runs at a time.
execution_lock = threading.Lock()


def error_response(message, status_code=400, params=None):
    body = {"status": "error", "variant": "sequential", "error": message}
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


@app.route("/", methods=["GET"])
def index():
    return jsonify({
        "status": "ok",
        "message": "PDC benchmark Flask backend is running.",
        "endpoints": {"POST /api/sequential": "run the sequential benchmark"},
    })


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


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=False, threaded=True)
