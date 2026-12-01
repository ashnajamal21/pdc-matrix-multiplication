#!/usr/bin/env python3
"""Stage 8 analysis: speedup/efficiency + plots from results/raw/benchmarks.csv.

Methodology notes (documented here since they're judgment calls, not
given facts):
  - T_sequential(N), the baseline for speedup, is the SEQUENTIAL-BLOCKED
    median time at that N -- the best available single-core serial time,
    not the weaker naive baseline. Measuring speedup against the best
    known serial algorithm is the standard, honest convention (a naive
    baseline would inflate every parallel variant's apparent speedup).
  - Kernel parity: every variant now runs both kernels (the naive i-k-j
    loop and the shared multiply_blocked). The headline series all use the
    blocked kernel (BS=32) and are compared against sequential-blocked, so
    each speedup reflects the parallelisation alone, not a faster loop.
    speedup_naive_vs_workers.png repeats the comparison with every variant
    on the naive kernel against sequential-naive. (Before the parity fix,
    mpi_only was naive-only and hybrid blocked-only, which folded the
    kernel difference into the MPI-vs-hybrid comparison; the mpi_only and
    hybrid rows were re-measured for both kernels in one session by
    scripts/run_benchmarks_mpi_hybrid.sh.)
  - P_total (the strong-scaling worker count): sequential=1,
    openmp_only=threads, mpi_only=processes, hybrid=processes*threads.
  - This is strong scaling only (fixed N, increasing workers), per the
    plan; weak scaling is out of scope.
  - The N=8192 anchor point (1 run, no repeats, sequential-naive only) is
    deliberately excluded from this analysis -- no stddev is possible
    from a single sample, and it isn't part of the controlled comparison
    matrix. It's reported separately in the final write-up as a
    qualitative "why we capped at 4096" data point.
  - Median + stddev (not single point estimates) are used throughout, per
    the plan; error bars show stddev across the 3 repeats.
"""
import pandas as pd
import numpy as np
import matplotlib.pyplot as plt
from pathlib import Path

RAW = Path("results/raw/benchmarks.csv")
PLOTDIR = Path("results/plots")
PLOTDIR.mkdir(parents=True, exist_ok=True)

# Palette (dataviz skill's validated categorical slots 1-4, light mode):
# fixed hue-per-entity, never reassigned across charts.
COLOR = {
    "sequential": "#2a78d6",   # blue
    "mpi_only": "#1baf7a",     # aqua
    "openmp_only": "#eda100",  # yellow
    "hybrid": "#008300",       # green
}
IDEAL_COLOR = "#898781"  # muted ink, for reference lines (not a data series)

df = pd.read_csv(RAW)
df = df[df["N"] != 8192].copy()  # exclude the single-sample anchor point
df = df[df["correctness_ok"] == 1].copy()
df["time_total"] = pd.to_numeric(df["time_total"], errors="coerce")
df = df.dropna(subset=["time_total"])

df["P_total"] = df["processes"] * df["threads"]

grouped = (
    df.groupby(["variant", "N", "processes", "threads", "block_size", "P_total"])["time_total"]
    .agg(median="median", stddev="std", n="count")
    .reset_index()
)
grouped["stddev"] = grouped["stddev"].fillna(0.0)
grouped.to_csv(PLOTDIR / "summary_stats.csv", index=False)

def pick(variant, algo_is_blocked, N=None, P_total=None):
    """Select rows for a variant's headline algorithm (block_size>0 if
    algo_is_blocked else block_size==0), optionally filtered by N/P_total."""
    bs_mask = grouped["block_size"] > 0 if algo_is_blocked else grouped["block_size"] == 0
    sub = grouped[(grouped["variant"] == variant) & bs_mask]
    if N is not None:
        sub = sub[sub["N"] == N]
    if P_total is not None:
        sub = sub[sub["P_total"] == P_total]
    return sub.sort_values("N" if N is None else "P_total")

# Headline algorithm per variant, per the methodology note above.
HEADLINE_BLOCKED = {"sequential": True, "openmp_only": True, "mpi_only": True, "hybrid": True}

sizes = sorted(df["N"].unique())
MAX_N = max(sizes)  # 4096 -- used for the fixed-N scaling plots

seq_baseline = pick("sequential", True).set_index("N")["median"]  # T_sequential(N)

# ---------------------------------------------------------------------
# Plot 1: execution time vs N (log scale), one line per variant at its
# fullest tested worker count (W=8), plus both sequential lines (naive
# and blocked) since that comparison is a headline Stage 4 result worth
# carrying into the "all variants" picture.
# ---------------------------------------------------------------------
fig, ax = plt.subplots(figsize=(7, 5))

seq_blocked = pick("sequential", True)
seq_naive = pick("sequential", False)
ax.errorbar(seq_blocked["N"], seq_blocked["median"], yerr=seq_blocked["stddev"],
            color=COLOR["sequential"], linestyle="-", marker="o", markersize=6,
            linewidth=2, label="sequential (blocked)")
ax.errorbar(seq_naive["N"], seq_naive["median"], yerr=seq_naive["stddev"],
            color=COLOR["sequential"], linestyle="--", marker="o", markersize=6,
            linewidth=2, markerfacecolor="white", label="sequential (naive)")

omp = pick("openmp_only", True, P_total=8)
omp = omp.sort_values("N")
ax.errorbar(omp["N"], omp["median"], yerr=omp["stddev"],
            color=COLOR["openmp_only"], linestyle="-", marker="s", markersize=6,
            linewidth=2, label="openmp_only (blocked, 8 threads)")

mpi = pick("mpi_only", True, P_total=8)
mpi = mpi.sort_values("N")
ax.errorbar(mpi["N"], mpi["median"], yerr=mpi["stddev"],
            color=COLOR["mpi_only"], linestyle="-", marker="^", markersize=6,
            linewidth=2, label="mpi_only (blocked, 8 processes)")

hyb = pick("hybrid", True, P_total=8)
hyb = hyb.sort_values("N")
ax.errorbar(hyb["N"], hyb["median"], yerr=hyb["stddev"],
            color=COLOR["hybrid"], linestyle="-", marker="D", markersize=6,
            linewidth=2, label="hybrid (blocked, P=2 x T=4)")

ax.set_xscale("log", base=2)
ax.set_yscale("log")
ax.set_xlabel("Matrix size N")
ax.set_ylabel("Median time_total (s)")
ax.set_title("Execution time vs N, by variant (full worker count where applicable)")
ax.grid(True, which="both", linestyle="-", linewidth=0.5, color="#e1e0d9")
ax.set_axisbelow(True)
for spine in ("top", "right"):
    ax.spines[spine].set_visible(False)
ax.legend(frameon=False, fontsize=9)
fig.tight_layout()
fig.savefig(PLOTDIR / "time_vs_N.png", dpi=150)
plt.close(fig)

# ---------------------------------------------------------------------
# Plot 2: speedup vs workers at N=MAX_N, with an ideal-speedup reference.
# ---------------------------------------------------------------------
fig, ax = plt.subplots(figsize=(7, 5))

max_workers = 1
for variant, marker in [("openmp_only", "s"), ("mpi_only", "^"), ("hybrid", "D")]:
    sub = pick(variant, HEADLINE_BLOCKED[variant], N=MAX_N)
    sub = sub.sort_values("P_total")
    speedup = seq_baseline[MAX_N] / sub["median"]
    speedup_err = speedup * (sub["stddev"] / sub["median"])  # relative-error propagation
    ax.errorbar(sub["P_total"], speedup, yerr=speedup_err,
                color=COLOR[variant], linestyle="-", marker=marker, markersize=7,
                linewidth=2, label=variant)
    max_workers = max(max_workers, sub["P_total"].max())

ideal_x = np.array([1, max_workers])
ax.plot(ideal_x, ideal_x, color=IDEAL_COLOR, linestyle="--", linewidth=1.5,
        label="ideal (linear)")

ax.set_xlabel("Workers (P_total = processes x threads)")
ax.set_ylabel(f"Speedup vs sequential-blocked at N={MAX_N}")
ax.set_title(f"Speedup vs workers at N={MAX_N}, all blocked BS=32 (strong scaling)")
ax.grid(True, linestyle="-", linewidth=0.5, color="#e1e0d9")
ax.set_axisbelow(True)
for spine in ("top", "right"):
    ax.spines[spine].set_visible(False)
ax.legend(frameon=False, fontsize=9)
fig.tight_layout()
fig.savefig(PLOTDIR / "speedup_vs_workers.png", dpi=150)
plt.close(fig)

# ---------------------------------------------------------------------
# Plot 2b: the same strong-scaling speedup with every variant on the naive
# kernel, against sequential-naive -- same-kernel comparison for the loop
# that does not use the cache-blocked tiles.
# ---------------------------------------------------------------------
seq_naive_baseline = pick("sequential", False).set_index("N")["median"]
fig, ax = plt.subplots(figsize=(7, 5))
max_workers = 1
for variant, marker in [("openmp_only", "s"), ("mpi_only", "^"), ("hybrid", "D")]:
    sub = pick(variant, False, N=MAX_N).sort_values("P_total")
    if sub.empty:
        continue
    speedup = seq_naive_baseline[MAX_N] / sub["median"]
    speedup_err = speedup * (sub["stddev"] / sub["median"])
    ax.errorbar(sub["P_total"], speedup, yerr=speedup_err,
                color=COLOR[variant], linestyle="-", marker=marker, markersize=7,
                linewidth=2, label=variant)
    max_workers = max(max_workers, sub["P_total"].max())
ideal_x = np.array([1, max_workers])
ax.plot(ideal_x, ideal_x, color=IDEAL_COLOR, linestyle="--", linewidth=1.5,
        label="ideal (linear)")
ax.set_xlabel("Workers (P_total = processes x threads)")
ax.set_ylabel(f"Speedup vs sequential-naive at N={MAX_N}")
ax.set_title(f"Speedup vs workers at N={MAX_N}, all naive (strong scaling)")
ax.grid(True, linestyle="-", linewidth=0.5, color="#e1e0d9")
ax.set_axisbelow(True)
for spine in ("top", "right"):
    ax.spines[spine].set_visible(False)
ax.legend(frameon=False, fontsize=9)
fig.tight_layout()
fig.savefig(PLOTDIR / "speedup_naive_vs_workers.png", dpi=150)
plt.close(fig)

# ---------------------------------------------------------------------
# Plot 3: efficiency vs workers at N=MAX_N, with an ideal-efficiency (1.0)
# reference line.
# ---------------------------------------------------------------------
fig, ax = plt.subplots(figsize=(7, 5))

for variant, marker in [("openmp_only", "s"), ("mpi_only", "^"), ("hybrid", "D")]:
    sub = pick(variant, HEADLINE_BLOCKED[variant], N=MAX_N)
    sub = sub.sort_values("P_total")
    speedup = seq_baseline[MAX_N] / sub["median"]
    speedup_err = speedup * (sub["stddev"] / sub["median"])
    efficiency = speedup / sub["P_total"]
    efficiency_err = speedup_err / sub["P_total"]
    ax.errorbar(sub["P_total"], efficiency, yerr=efficiency_err,
                color=COLOR[variant], linestyle="-", marker=marker, markersize=7,
                linewidth=2, label=variant)

ax.axhline(1.0, color=IDEAL_COLOR, linestyle="--", linewidth=1.5, label="ideal (1.0)")
ax.set_xlabel("Workers (P_total = processes x threads)")
ax.set_ylabel(f"Efficiency vs sequential-blocked at N={MAX_N}")
ax.set_title(f"Efficiency vs workers at N={MAX_N}, all blocked BS=32 (strong scaling)")
ax.grid(True, linestyle="-", linewidth=0.5, color="#e1e0d9")
ax.set_axisbelow(True)
for spine in ("top", "right"):
    ax.spines[spine].set_visible(False)
ax.legend(frameon=False, fontsize=9)
fig.tight_layout()
fig.savefig(PLOTDIR / "efficiency_vs_workers.png", dpi=150)
plt.close(fig)

# ---------------------------------------------------------------------
# Plot 4: hybrid vs mpi_only vs openmp_only vs sequential at matched
# worker counts (grouped bars), N=MAX_N. Sequential has no worker axis,
# so it's a single reference line across the whole chart instead of a
# bar group.
# ---------------------------------------------------------------------
fig, ax = plt.subplots(figsize=(7.5, 5))

worker_counts = [1, 2, 4, 8]
width = 0.25
offsets = {"openmp_only": -width, "mpi_only": 0, "hybrid": width}

for variant in ("openmp_only", "mpi_only", "hybrid"):
    sub = pick(variant, HEADLINE_BLOCKED[variant], N=MAX_N)
    sub = sub.set_index("P_total")
    xs, ys, errs = [], [], []
    for w in worker_counts:
        if w in sub.index:
            xs.append(w)
            ys.append(sub.loc[w, "median"])
            errs.append(sub.loc[w, "stddev"])
    xs_pos = [worker_counts.index(w) + offsets[variant] for w in xs]
    ax.bar(xs_pos, ys, width=width, yerr=errs, color=COLOR[variant],
           label=variant, capsize=3)

ax.axhline(seq_baseline[MAX_N], color=COLOR["sequential"], linestyle="--",
           linewidth=1.5, label="sequential (blocked, reference)")

ax.set_xticks(range(len(worker_counts)))
ax.set_xticklabels([str(w) for w in worker_counts])
ax.set_xlabel("Workers (P_total)")
ax.set_ylabel(f"Median time_total (s) at N={MAX_N}")
ax.set_title(f"Matched-worker-count comparison, N={MAX_N}, all blocked BS=32")
ax.grid(True, axis="y", linestyle="-", linewidth=0.5, color="#e1e0d9")
ax.set_axisbelow(True)
for spine in ("top", "right"):
    ax.spines[spine].set_visible(False)
ax.legend(frameon=False, fontsize=9)
fig.tight_layout()
fig.savefig(PLOTDIR / "matched_core_comparison.png", dpi=150)
plt.close(fig)

# ---------------------------------------------------------------------
# Plot 5: compute-vs-communication breakdown for mpi_only and hybrid
# (the only variants with a real split), N=MAX_N, stacked bars per
# worker count.
# ---------------------------------------------------------------------
comm_df = df[(df["N"] == MAX_N) & (df["correctness_ok"] == 1)].copy()
comm_grouped = (
    comm_df.groupby(["variant", "P_total", "block_size"])[["time_compute", "time_comm"]]
    .median()
    .reset_index()
)

fig, ax = plt.subplots(figsize=(7.5, 5))
width = 0.35
offsets = {"mpi_only": -width / 2, "hybrid": width / 2}

for variant in ("mpi_only", "hybrid"):
    bs_mask = comm_grouped["block_size"] > 0 if HEADLINE_BLOCKED[variant] else comm_grouped["block_size"] == 0
    sub = comm_grouped[(comm_grouped["variant"] == variant) & bs_mask].set_index("P_total")
    xs, compute, comm = [], [], []
    for w in worker_counts:
        if w in sub.index:
            xs.append(w)
            compute.append(sub.loc[w, "time_compute"])
            comm.append(sub.loc[w, "time_comm"])
    xs_pos = [worker_counts.index(w) + offsets[variant] for w in xs]
    # Compute: solid fill. Comm: same hue, lighter/hatched, stacked on top,
    # with a 2px white gap between segments (dataviz skill's stacked-segment rule).
    ax.bar(xs_pos, compute, width=width, color=COLOR[variant], label=f"{variant}: compute")
    ax.bar(xs_pos, comm, width=width, bottom=[c + 0.0 for c in compute],
           color=COLOR[variant], alpha=0.4, hatch="//", edgecolor="white", linewidth=0.5,
           label=f"{variant}: communication")

ax.set_xticks(range(len(worker_counts)))
ax.set_xticklabels([str(w) for w in worker_counts])
ax.set_xlabel("Workers (P_total)")
ax.set_ylabel(f"Median time (s) at N={MAX_N}")
ax.set_title(f"Compute vs. communication time, N={MAX_N}, both blocked BS=32")
ax.grid(True, axis="y", linestyle="-", linewidth=0.5, color="#e1e0d9")
ax.set_axisbelow(True)
for spine in ("top", "right"):
    ax.spines[spine].set_visible(False)
ax.legend(frameon=False, fontsize=8, ncol=2)
fig.tight_layout()
fig.savefig(PLOTDIR / "compute_vs_comm.png", dpi=150)
plt.close(fig)

print("Wrote plots to", PLOTDIR)
print("Wrote summary stats to", PLOTDIR / "summary_stats.csv")
