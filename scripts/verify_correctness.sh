#!/bin/bash
# Stage 6 correctness gate: a single PASS/FAIL table covering sequential,
# MPI-only, OpenMP-only, and hybrid MPI+OpenMP, all compared against the
# sequential *naive* oracle via scripts/compare_dumps.py. This is meant to
# be run (and pass 100%) before any benchmarking begins.
#
# CLI argument order differs per binary -- confirmed from src/*.c directly,
# not assumed:
#   sequential:  <N> [seed] [dump_file] [algo=naive|blocked] [block_size]
#   mpi_only:    <N> [seed] [dump_file] [algo=naive|blocked] [block_size]
#   openmp_only: <N> [seed] [num_threads] [dump_file] [algo] [block_size]
#   hybrid:      <N> [seed] [num_threads] [block_size] [dump_file] [algo=blocked|naive]
# Every variant offers both kernels (naive i-k-j loop, shared multiply_blocked),
# so each section below checks both wherever a variant is exercised.
cd ~/pdc-project
set -u

OUTDIR=/tmp/pdc_verify_correctness
mkdir -p "$OUTDIR"
trap 'rm -rf "$OUTDIR"' EXIT

PASS=0
FAIL=0
declare -a RESULTS

check() {
    # $1 = description, $2 = expected rc, $3 = actual rc
    if [ "$2" = "$3" ]; then
        RESULTS+=("PASS|$1")
        echo "PASS: $1 (rc=$3)"
        PASS=$((PASS+1))
    else
        RESULTS+=("FAIL|$1 (expected rc=$2, got rc=$3)")
        echo "FAIL: $1 (expected rc=$2, got rc=$3)"
        FAIL=$((FAIL+1))
    fi
}

gen_oracle() {
    # $1 = N, $2 = seed -> writes $OUTDIR/oracle_<N>.bin, naive sequential
    ./src/sequential "$1" "$2" "$OUTDIR/oracle_$1.bin" naive > /dev/null
}

# ============================================================
echo "=== 1. Basic small-matrix correctness (all four variants, N=16) ==="
# ============================================================
N=16; SEED=42
gen_oracle $N $SEED
ORACLE="$OUTDIR/oracle_$N.bin"

./src/sequential $N $SEED "$OUTDIR/seq_naive.bin" naive > /dev/null
./src/sequential $N $SEED "$OUTDIR/seq_blocked.bin" blocked 32 > /dev/null
./src/openmp_only $N $SEED 4 "$OUTDIR/omp_naive.bin" naive > /dev/null
./src/openmp_only $N $SEED 4 "$OUTDIR/omp_blocked.bin" blocked 32 > /dev/null
mpirun -n 4 ./src/mpi_only $N $SEED "$OUTDIR/mpi.bin" > /dev/null
mpirun -n 4 ./src/mpi_only $N $SEED "$OUTDIR/mpi_blocked.bin" blocked 32 > /dev/null
mpirun -n 2 ./src/hybrid $N $SEED 2 32 "$OUTDIR/hybrid.bin" > /dev/null
mpirun -n 2 ./src/hybrid $N $SEED 2 32 "$OUTDIR/hybrid_naive.bin" naive > /dev/null

python3 scripts/compare_dumps.py $N "$ORACLE" \
    sequential_naive "$OUTDIR/seq_naive.bin" \
    sequential_blocked "$OUTDIR/seq_blocked.bin" \
    openmp_naive "$OUTDIR/omp_naive.bin" \
    openmp_blocked "$OUTDIR/omp_blocked.bin" \
    mpi_only "$OUTDIR/mpi.bin" \
    mpi_only_blocked "$OUTDIR/mpi_blocked.bin" \
    hybrid "$OUTDIR/hybrid.bin" \
    hybrid_naive "$OUTDIR/hybrid_naive.bin"
check "basic small-matrix correctness (N=$N, all variants, both kernels)" 0 $?

# ============================================================
echo "=== 2. N=1000/P=3 uneven MPI row distribution ==="
# ============================================================
N=1000; SEED=42
gen_oracle $N $SEED
ORACLE="$OUTDIR/oracle_$N.bin"

mpirun -n 3 ./src/mpi_only $N $SEED "$OUTDIR/mpi_uneven.bin" > /dev/null
mpirun -n 3 ./src/mpi_only $N $SEED "$OUTDIR/mpi_uneven_blocked.bin" blocked 32 > /dev/null
mpirun -n 3 ./src/hybrid $N $SEED 2 32 "$OUTDIR/hybrid_uneven.bin" > /dev/null
mpirun -n 3 ./src/hybrid $N $SEED 2 32 "$OUTDIR/hybrid_uneven_naive.bin" naive > /dev/null

python3 scripts/compare_dumps.py $N "$ORACLE" \
    mpi_only_P3 "$OUTDIR/mpi_uneven.bin" \
    mpi_only_P3_blocked "$OUTDIR/mpi_uneven_blocked.bin" \
    hybrid_P3_T2 "$OUTDIR/hybrid_uneven.bin" \
    hybrid_P3_T2_naive "$OUTDIR/hybrid_uneven_naive.bin"
check "uneven row distribution (N=$N, P=3, both kernels)" 0 $?

# ============================================================
echo "=== 3. N=3/P=8 more ranks than matrix rows ==="
# ============================================================
N=3; SEED=42
gen_oracle $N $SEED
ORACLE="$OUTDIR/oracle_$N.bin"

mpirun -n 8 ./src/mpi_only $N $SEED "$OUTDIR/mpi_morep.bin" > /dev/null
mpirun -n 8 ./src/mpi_only $N $SEED "$OUTDIR/mpi_morep_blocked.bin" blocked 32 > /dev/null
mpirun -n 8 ./src/hybrid $N $SEED 1 32 "$OUTDIR/hybrid_morep.bin" > /dev/null
mpirun -n 8 ./src/hybrid $N $SEED 2 32 "$OUTDIR/hybrid_morep_naive.bin" naive > /dev/null

python3 scripts/compare_dumps.py $N "$ORACLE" \
    mpi_only_P8 "$OUTDIR/mpi_morep.bin" \
    mpi_only_P8_blocked "$OUTDIR/mpi_morep_blocked.bin" \
    hybrid_P8_T1 "$OUTDIR/hybrid_morep.bin" \
    hybrid_P8_T2_naive "$OUTDIR/hybrid_morep_naive.bin"
check "more ranks than rows (N=$N, P=8, both kernels)" 0 $?

# ============================================================
echo "=== 4. N=257 with a ragged block size (BS=64, 257 % 64 != 0) ==="
# ============================================================
N=257; SEED=42; BS=64
gen_oracle $N $SEED
ORACLE="$OUTDIR/oracle_$N.bin"

./src/sequential $N $SEED "$OUTDIR/seq_ragged.bin" blocked $BS > /dev/null
./src/openmp_only $N $SEED 4 "$OUTDIR/omp_ragged.bin" blocked $BS > /dev/null
mpirun -n 3 ./src/mpi_only $N $SEED "$OUTDIR/mpi_ragged.bin" blocked $BS > /dev/null
mpirun -n 3 ./src/hybrid $N $SEED 2 $BS "$OUTDIR/hybrid_ragged.bin" > /dev/null

python3 scripts/compare_dumps.py $N "$ORACLE" \
    sequential_blocked_ragged "$OUTDIR/seq_ragged.bin" \
    openmp_blocked_ragged "$OUTDIR/omp_ragged.bin" \
    mpi_only_blocked_ragged "$OUTDIR/mpi_ragged.bin" \
    hybrid_ragged "$OUTDIR/hybrid_ragged.bin"
check "ragged block size (N=$N, BS=$BS)" 0 $?

# ============================================================
echo "=== 5. OpenMP correctness across thread counts (naive + blocked) ==="
# ============================================================
N=200; SEED=42
gen_oracle $N $SEED
ORACLE="$OUTDIR/oracle_$N.bin"

run_omp_threads() {
    ALGO=$1
    for THREADS in 1 2 4 8; do
        DUMP="$OUTDIR/omp_${ALGO}_t${THREADS}.bin"
        if [ "$ALGO" = "blocked" ]; then
            ./src/openmp_only $N $SEED $THREADS "$DUMP" blocked 32 > /dev/null
        else
            ./src/openmp_only $N $SEED $THREADS "$DUMP" naive > /dev/null
        fi
        python3 scripts/compare_dumps.py $N "$ORACLE" "omp_${ALGO}_t${THREADS}" "$DUMP"
        check "openmp_only $ALGO threads=$THREADS correctness" 0 $?
    done
}
run_omp_threads naive
run_omp_threads blocked

# ============================================================
echo "=== 6. Hybrid correctness across process/thread configurations ==="
# ============================================================
N=300; SEED=42; BS=32
gen_oracle $N $SEED
ORACLE="$OUTDIR/oracle_$N.bin"

run_hybrid_combo() {
    P=$1; T=$2
    for ALGO in blocked naive; do
        DUMP="$OUTDIR/hybrid_p${P}_t${T}_${ALGO}.bin"
        mpirun -n $P ./src/hybrid $N $SEED $T $BS "$DUMP" $ALGO > /dev/null
        python3 scripts/compare_dumps.py $N "$ORACLE" "hybrid_P${P}_T${T}_${ALGO}" "$DUMP"
        check "hybrid P=$P T=$T $ALGO correctness" 0 $?
    done
}
run_hybrid_combo 2 1
run_hybrid_combo 2 4
run_hybrid_combo 4 2
run_hybrid_combo 8 1

# ============================================================
echo "=== 6b. MPI-only correctness across process counts (naive + blocked) ==="
# ============================================================
for P in 1 2 4 8; do
    for ALGO in naive blocked; do
        DUMP="$OUTDIR/mpi_p${P}_${ALGO}.bin"
        mpirun -n $P ./src/mpi_only $N $SEED "$DUMP" $ALGO $BS > /dev/null
        python3 scripts/compare_dumps.py $N "$ORACLE" "mpi_only_P${P}_${ALGO}" "$DUMP"
        check "mpi_only P=$P $ALGO correctness" 0 $?
    done
done

# ============================================================
echo "=== 7. Invalid input rejection (representative set, all four binaries) ==="
# ============================================================
./src/sequential 0 42
check "sequential rejects N=0" 1 $?

./src/sequential abc 42
check "sequential rejects non-numeric N" 1 $?

./src/sequential 64 42 "" blocked -1
check "sequential rejects negative block_size" 1 $?

./src/sequential 64 42 "" bogus
check "sequential rejects invalid algo string" 1 $?

./src/openmp_only 64 42 -3
check "openmp_only rejects negative num_threads" 1 $?

./src/openmp_only 64 42 4 "" blocked fast
check "openmp_only rejects non-numeric block_size" 1 $?

timeout 15 mpirun -n 4 ./src/mpi_only 0 42
check "mpi_only rejects N=0 (all ranks exit cleanly)" 1 $?

timeout 15 mpirun -n 4 ./src/mpi_only 64 42 "" bogus
check "mpi_only rejects invalid algo string (all ranks exit cleanly)" 1 $?

timeout 15 mpirun -n 4 ./src/mpi_only 64 42 "" blocked 0
check "mpi_only rejects block_size=0 (all ranks exit cleanly)" 1 $?

timeout 15 mpirun -n 4 ./src/hybrid 64 42 2 32 "" bogus
check "hybrid rejects invalid algo string (all ranks exit cleanly)" 1 $?

timeout 15 mpirun -n 4 ./src/hybrid 64 42 -3 32
check "hybrid rejects negative num_threads (all ranks exit cleanly)" 1 $?

timeout 15 mpirun -n 4 ./src/hybrid 64 42 2 0
check "hybrid rejects block_size=0 (all ranks exit cleanly)" 1 $?

# ============================================================
echo "=== 8. Oversized matrix rejection (aggregate memory check) ==="
# ============================================================
mpirun -n 4 ./src/mpi_only 20000 42
check "mpi_only rejects oversized N=20000 P=4" 1 $?

mpirun -n 8 ./src/hybrid 7000 42 1 32
check "hybrid rejects oversized N=7000 P=8" 1 $?

# ============================================================
echo
echo "=================================================================="
printf "%-6s %s\n" "RESULT" "TEST"
echo "------------------------------------------------------------------"
for entry in "${RESULTS[@]}"; do
    status="${entry%%|*}"
    name="${entry#*|}"
    printf "%-6s %s\n" "$status" "$name"
done
echo "=================================================================="
echo "SUMMARY: $PASS passed, $FAIL failed (out of $((PASS+FAIL)) total)"
exit $FAIL
