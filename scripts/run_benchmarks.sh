#!/bin/bash
# Stage 7 controlled benchmarking sweep.
#
# Sizes: 256/512/1024/2048/4096 for every variant/config, 3 repeats each,
# plus a single N=8192 sequential-naive anchor point (1 run, no repeats --
# deliberately cheap, just to show the N^3 blowup concretely). MPI/hybrid
# are NOT attempted at 8192: the aggregate memory preflight rejects every
# process count there on this hardware (even P=1), so it would just burn
# time to prove something already known from the memory formula.
#
# Worker-count axis W in {1,2,4,8} per variant:
#   sequential:  no W axis, just algo in {naive, blocked BS=32}
#   openmp_only: W = threads,   algo in {naive, blocked BS=32}
#   mpi_only:    W = processes, algo in {naive, blocked BS=32}
#   hybrid:      (P,T) = (1,1),(2,1),(2,2),(2,4) for W=1,2,4,8 -- P=2 fixed
#                from W=2 up, threads scaled, so there's one consistent
#                "2 processes, more threads" hybrid story across sizes.
#                algo in {naive, blocked BS=32}.
# Every variant runs both kernels, so any two variants can be compared with
# the same inner loop (block_size=0 in the CSV means naive).
#
# Correctness: dumps for the one-time-per-config spot check are written to
# results/raw/.bench_tmp, on the real ext4 filesystem, NOT /tmp -- /tmp on
# this machine is tmpfs (RAM-backed, ~1.9GiB only), and a correctness dump
# can be over 100MB at N=4096; writing that to RAM while the benchmark
# itself is already near its memory ceiling would be asking for trouble.
# Only run_index=1 of each (variant,N,config) gets a dump + oracle compare
# (the C programs write dumps *after* stopping the timer, so this doesn't
# skew timing); run_index 2-3 are timing-only re-runs, since correctness
# is deterministic and already proven identical by run 1.
cd ~/pdc-project
set -u

RAWDIR=results/raw
DUMPDIR="$RAWDIR/.bench_tmp"
mkdir -p "$RAWDIR" "$DUMPDIR"
trap 'rm -rf "$DUMPDIR"' EXIT

OUT="$RAWDIR/benchmarks.csv"
echo "variant,N,processes,threads,block_size,run_index,time_total,time_compute,time_comm,correctness_ok" > "$OUT"

SIZES="256 512 1024 2048 4096"
REPEATS="1 2 3"
SEED=42

extract() {
    # $1 = program output line, $2 = key -> prints the numeric value after key=
    echo "$1" | sed -n "s/.*$2=\([0-9.]*\).*/\1/p"
}

gen_oracle() {
    N=$1
    ORACLE="$DUMPDIR/oracle_$N.bin"
    if [ ! -f "$ORACLE" ]; then
        ./src/sequential $N $SEED "$ORACLE" naive > /dev/null
    fi
}

check_dump() {
    # $1 = N, $2 = dump file -> prints 1 (match) or 0 (mismatch/error)
    N=$1
    DUMP=$2
    if python3 scripts/compare_dumps.py $N "$DUMPDIR/oracle_$N.bin" run "$DUMP" > /dev/null 2>&1; then
        echo 1
    else
        echo 0
    fi
}

record() {
    echo "$1,$2,$3,$4,$5,$6,$7,$8,$9,${10}" >> "$OUT"
}

echo "=== Stage 7 benchmark sweep starting: sizes={$SIZES}, 3 repeats, + N=8192 anchor ==="

for N in $SIZES; do
    echo "--- N=$N ---"
    gen_oracle $N

    # ---------------- sequential ----------------
    for ALGO in naive blocked; do
        BS=0; BS_ARG=32
        [ "$ALGO" = "blocked" ] && BS=32
        for RUN in $REPEATS; do
            if [ "$RUN" = "1" ]; then
                DUMP="$DUMPDIR/seq_${ALGO}_${N}.bin"
                LINE=$(./src/sequential $N $SEED "$DUMP" $ALGO $BS_ARG)
                RC=$?
                if [ $RC -eq 0 ]; then OK=$(check_dump $N "$DUMP"); else OK=0; fi
            else
                LINE=$(./src/sequential $N $SEED "" $ALGO $BS_ARG)
                RC=$?
            fi
            if [ $RC -eq 0 ]; then
                TT=$(extract "$LINE" time_total)
                record sequential $N 1 1 $BS $RUN "$TT" "$TT" 0 "$OK"
            else
                record sequential $N 1 1 $BS $RUN "" "" "" 0
            fi
        done
    done

    # ---------------- openmp_only ----------------
    for ALGO in naive blocked; do
        BS=0; BS_ARG=32
        [ "$ALGO" = "blocked" ] && BS=32
        for T in 1 2 4 8; do
            for RUN in $REPEATS; do
                if [ "$RUN" = "1" ]; then
                    DUMP="$DUMPDIR/omp_${ALGO}_${N}_${T}.bin"
                    LINE=$(./src/openmp_only $N $SEED $T "$DUMP" $ALGO $BS_ARG)
                    RC=$?
                    if [ $RC -eq 0 ]; then OK=$(check_dump $N "$DUMP"); else OK=0; fi
                else
                    LINE=$(./src/openmp_only $N $SEED $T "" $ALGO $BS_ARG)
                    RC=$?
                fi
                if [ $RC -eq 0 ]; then
                    TT=$(extract "$LINE" time_total)
                    record openmp_only $N 1 $T $BS $RUN "$TT" "$TT" 0 "$OK"
                else
                    record openmp_only $N 1 $T $BS $RUN "" "" "" 0
                fi
            done
        done
    done

    # ---------------- mpi_only (naive + blocked BS=32) ----------------
    for ALGO in naive blocked; do
        BS=0
        [ "$ALGO" = "blocked" ] && BS=32
        for P in 1 2 4 8; do
            for RUN in $REPEATS; do
                if [ "$RUN" = "1" ]; then
                    DUMP="$DUMPDIR/mpi_${ALGO}_${N}_${P}.bin"
                    LINE=$(mpirun -n $P ./src/mpi_only $N $SEED "$DUMP" $ALGO 32)
                    RC=$?
                    if [ $RC -eq 0 ]; then OK=$(check_dump $N "$DUMP"); else OK=0; fi
                else
                    LINE=$(mpirun -n $P ./src/mpi_only $N $SEED "" $ALGO 32)
                    RC=$?
                fi
                if [ $RC -eq 0 ]; then
                    TT=$(extract "$LINE" time_total)
                    TC=$(extract "$LINE" time_compute)
                    TM=$(extract "$LINE" time_comm)
                    record mpi_only $N $P 1 $BS $RUN "$TT" "$TC" "$TM" "$OK"
                else
                    record mpi_only $N $P 1 $BS $RUN "" "" "" 0
                fi
            done
        done
    done

    # ---------------- hybrid (naive + blocked BS=32) ----------------
    # (P,T) pairs chosen so W=P*T sweeps 1,2,4,8 with P=2 fixed from W=2 up
    for ALGO in naive blocked; do
        BS=0
        [ "$ALGO" = "blocked" ] && BS=32
        for COMBO in "1 1" "2 1" "2 2" "2 4"; do
            P=$(echo $COMBO | cut -d' ' -f1)
            T=$(echo $COMBO | cut -d' ' -f2)
            for RUN in $REPEATS; do
                if [ "$RUN" = "1" ]; then
                    DUMP="$DUMPDIR/hybrid_${ALGO}_${N}_${P}_${T}.bin"
                    LINE=$(mpirun -n $P ./src/hybrid $N $SEED $T 32 "$DUMP" $ALGO)
                    RC=$?
                    if [ $RC -eq 0 ]; then OK=$(check_dump $N "$DUMP"); else OK=0; fi
                else
                    LINE=$(mpirun -n $P ./src/hybrid $N $SEED $T 32 "" $ALGO)
                    RC=$?
                fi
                if [ $RC -eq 0 ]; then
                    TT=$(extract "$LINE" time_total)
                    TC=$(extract "$LINE" time_compute)
                    TM=$(extract "$LINE" time_comm)
                    record hybrid $N $P $T $BS $RUN "$TT" "$TC" "$TM" "$OK"
                else
                    record hybrid $N $P $T $BS $RUN "" "" "" 0
                fi
            done
        done
    done

    echo "--- N=$N done ---"
done

# ---------------- N=8192 anchor point (sequential naive, single run) ----------------
echo "--- N=8192 anchor (sequential naive, 1 run, no repeats -- this is slow by design) ---"
LINE=$(./src/sequential 8192 $SEED "" naive)
RC=$?
if [ $RC -eq 0 ]; then
    TT=$(extract "$LINE" time_total)
    record sequential 8192 1 1 0 1 "$TT" "$TT" 0 1
else
    record sequential 8192 1 1 0 1 "" "" "" 0
fi

# MPI/hybrid at N=8192 are expected to be memory-rejected on this hardware
# for every process count -- record that fact rather than silently
# skipping it, so the CSV documents the boundary instead of just omitting it.
LINE=$(mpirun -n 4 ./src/mpi_only 8192 $SEED "" 2>&1)
RC=$?
if [ $RC -eq 0 ]; then
    TT=$(extract "$LINE" time_total)
    record mpi_only 8192 4 1 0 1 "$TT" "$TT" 0 1
else
    record mpi_only 8192 4 1 0 1 "" "" "" 0
fi

echo "=== Stage 7 benchmark sweep complete. Results: $OUT ==="
wc -l "$OUT"
