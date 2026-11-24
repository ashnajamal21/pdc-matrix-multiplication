#!/usr/bin/env python3
"""One-off summary of results/raw/benchmarks.csv for the Stage 7 report.
Not part of Stage 8's analyze_results.py -- just median time_total per
(variant, N, config) plus a correctness/failure count, pure stdlib."""
import csv
import statistics
from collections import defaultdict

rows = defaultdict(list)
fails = 0
total = 0
with open("results/raw/benchmarks.csv") as f:
    for r in csv.DictReader(f):
        total += 1
        if r["correctness_ok"] != "1":
            fails += 1
            print(f"NOT-OK: {r['variant']} N={r['N']} P={r['processes']} T={r['threads']} "
                  f"BS={r['block_size']} run={r['run_index']} (time_total={r['time_total']!r})")
            continue
        key = (r["variant"], int(r["N"]), int(r["processes"]), int(r["threads"]),
               int(r["block_size"]))
        rows[key].append(float(r["time_total"]))

print(f"\nTotal rows: {total}, correctness_ok=0: {fails}\n")

print(f"{'variant':12} {'N':6} {'P':3} {'T':3} {'BS':4} {'median_s':>10} {'n':>3}")
for key in sorted(rows):
    variant, N, P, T, BS = key
    times = rows[key]
    med = statistics.median(times)
    print(f"{variant:12} {N:6} {P:3} {T:3} {BS:4} {med:10.4f} {len(times):3}")
