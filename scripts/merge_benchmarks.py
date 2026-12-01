#!/usr/bin/env python3
"""Swap the kernel-parity re-run into results/raw/benchmarks.csv.

Replaces every mpi_only / hybrid row for N in the parity sweep with the
rows from results/raw/benchmarks_mpi_hybrid.csv (both kernels, one
session). sequential / openmp_only rows and the N=8192 boundary rows are
kept exactly as measured. The pre-merge file is kept alongside as
benchmarks.before_kernel_parity.csv by the caller.
Run from the project root: python3 scripts/merge_benchmarks.py
"""
import csv
from pathlib import Path

MAIN = Path("results/raw/benchmarks.csv")
PARITY = Path("results/raw/benchmarks_mpi_hybrid.csv")

with MAIN.open() as f:
    reader = csv.DictReader(f)
    header = reader.fieldnames
    main_rows = list(reader)
with PARITY.open() as f:
    parity_rows = list(csv.DictReader(f))

sizes = {r["N"] for r in parity_rows}
replaced = [r for r in main_rows if r["variant"] in ("mpi_only", "hybrid") and r["N"] in sizes]
kept = [r for r in main_rows if r not in replaced]

with MAIN.open("w", newline="") as f:
    w = csv.DictWriter(f, fieldnames=header)
    w.writeheader()
    w.writerows(kept + parity_rows)

print(f"kept {len(kept)} rows, replaced {len(replaced)} mpi_only/hybrid rows "
      f"with {len(parity_rows)} parity rows -> {MAIN}")
bad = [r for r in parity_rows if r["correctness_ok"] != "1"]
print(f"parity rows failing correctness or not run: {len(bad)}")
