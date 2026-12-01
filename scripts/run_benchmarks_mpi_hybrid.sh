#!/bin/bash
# Kernel-parity re-run of the distributed variants.
#
# mpi_only used to be naive-only and hybrid blocked-only, so MPI-vs-hybrid
# timings mixed two effects (kernel + threading). Both binaries now accept
# either kernel; this script re-measures EVERY mpi_only and hybrid config
# with BOTH kernels in one session, so the four distributed series are
# directly comparable with each other. Same sizes/repeats/seed/correctness
# check as run_benchmarks.sh.
#
# Writes results/raw/benchmarks_mpi_hybrid.csv (same columns as
# benchmarks.csv; block_size=0 means naive), then merge_benchmarks.py swaps
# those rows into benchmarks.csv in place of the old mpi_only/hybrid rows.
# sequential/openmp_only rows are left exactly as measured.
cd ~/pdc-project
set -u

RAWDIR=results/raw
DUMPDIR="$RAWDIR/.bench_tmp_parity"
mkdir -p "$RAWDIR" "$DUMPDIR"
trap 'rm -rf "$DUMPDIR"' EXIT

OUT="$RAWDIR/benchmarks_mpi_hybrid.csv"
echo "variant,N,processes,threads,block_size,run_index,time_total,time_compute,time_comm,correctness_ok" > "$OUT"

SIZES="256 512 1024 2048 4096"
REPEATS="1 2 3"
SEED=42
BS=32

extract() {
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
    N=$1
    DUMP=$2
    if python3 scripts/compare_dumps.py $N "$DUMPDIR/oracle_$N.bin" run "$DUMP" > /dev/null 2>&1; then
        echo 1
    else
        echo 0
    fi
    rm -f "$DUMP"
}

record() {
    echo "$1,$2,$3,$4,$5,$6,$7,$8,$9,${10}" >> "$OUT"
}

# run_one <variant> <N> <P> <T> <algo> <run_index>
run_one() {
    VARIANT=$1; N=$2; P=$3; T=$4; ALGO=$5; RUN=$6
    BS_COL=0
    [ "$ALGO" = "blocked" ] && BS_COL=$BS
    DUMP=""
    [ "$RUN" = "1" ] && DUMP="$DUMPDIR/${VARIANT}_${ALGO}_${N}_${P}_${T}.bin"
    if [ "$VARIANT" = "mpi_only" ]; then
        LINE=$(mpirun -n $P ./src/mpi_only $N $SEED "$DUMP" $ALGO $BS)
    else
        LINE=$(mpirun -n $P ./src/hybrid $N $SEED $T $BS "$DUMP" $ALGO)
    fi
    RC=$?
    OK=1
    if [ $RC -ne 0 ]; then
        record $VARIANT $N $P $T $BS_COL $RUN "" "" "" 0
        return
    fi
    [ "$RUN" = "1" ] && OK=$(check_dump $N "$DUMP")
    TT=$(extract "$LINE" time_total)
    TC=$(extract "$LINE" time_compute)
    TM=$(extract "$LINE" time_comm)
    record $VARIANT $N $P $T $BS_COL $RUN "$TT" "$TC" "$TM" "$OK"
}

echo "=== kernel-parity sweep (mpi_only + hybrid, naive + blocked BS=$BS) ==="
for N in $SIZES; do
    echo "--- N=$N ---"
    gen_oracle $N
    for ALGO in naive blocked; do
        for P in 1 2 4 8; do
            for RUN in $REPEATS; do run_one mpi_only $N $P 1 $ALGO $RUN; done
        done
        for COMBO in "1 1" "2 1" "2 2" "2 4"; do
            P=$(echo $COMBO | cut -d' ' -f1)
            T=$(echo $COMBO | cut -d' ' -f2)
            for RUN in $REPEATS; do run_one hybrid $N $P $T $ALGO $RUN; done
        done
    done
    rm -f "$DUMPDIR/oracle_$N.bin"
done
echo "=== done: $OUT ==="
wc -l "$OUT"
