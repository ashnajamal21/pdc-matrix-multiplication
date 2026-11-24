#!/bin/bash
# Stage 5 hybrid MPI+OpenMP test suite: normal execution, uneven row
# distribution, more ranks than rows, oversized-memory rejection,
# oversubscription warning, and correctness vs the sequential oracle
# across several process x thread x block-size combos.
cd ~/pdc-project
set -u
OUTDIR=/tmp/pdc_stage5
mkdir -p "$OUTDIR"
PASS=0
FAIL=0

check() {
    if [ "$2" = "$3" ]; then
        echo "PASS: $1 (rc=$3)"
        PASS=$((PASS+1))
    else
        echo "FAIL: $1 (expected rc=$2, got rc=$3)"
        FAIL=$((FAIL+1))
    fi
}

echo "=== 1. hybrid normal execution (N=256, P=2, T=4, BS=32) ==="
mpirun -n 2 ./src/hybrid 256 42 4 32
check "hybrid N=256 P=2 T=4" 0 $?

echo "=== 2. hybrid uneven row distribution (N=1000, P=3, T=2) ==="
mpirun -n 3 ./src/hybrid 1000 42 2 32
check "hybrid N=1000 P=3 T=2" 0 $?

echo "=== 3. hybrid more processes than rows (N=3, P=8, T=1) ==="
mpirun -n 8 ./src/hybrid 3 42 1 32
check "hybrid N=3 P=8 T=1" 0 $?

echo "=== 4. hybrid oversized matrix rejection (N=7000, P=8, T=1) ==="
mpirun -n 8 ./src/hybrid 7000 42 1 32
check "hybrid N=7000 P=8 (oversized aggregate)" 1 $?

echo "=== 5. hybrid N<=0 / invalid-arg rejection, all ranks exit cleanly ==="
timeout 15 mpirun -n 4 ./src/hybrid 0 42 2 32
check "hybrid N=0" 1 $?
timeout 15 mpirun -n 4 ./src/hybrid 256 42 2 -5
check "hybrid block_size=-5" 1 $?
timeout 15 mpirun -n 4 ./src/hybrid 256 42 -3 32
check "hybrid num_threads=-3" 1 $?

echo "=== 6. oversubscription warning (P=4, T=4 = 16 workers > 8 logical cores) ==="
mpirun -n 4 ./src/hybrid 128 42 4 32 2>&1 | grep -i "oversubscribed" > /dev/null
check "hybrid oversubscription warning printed" 0 $?

echo "=== 7. correctness vs sequential oracle across P x T x BS combos ==="
N=600
SEED=11
ORACLE="$OUTDIR/oracle.bin"
./src/sequential $N $SEED "$ORACLE" naive > /dev/null

run_combo() {
    P=$1
    T=$2
    BS=$3
    DUMP="$OUTDIR/hybrid_${P}_${T}_${BS}.bin"
    mpirun -n $P ./src/hybrid $N $SEED $T $BS "$DUMP"
    python3 scripts/compare_dumps.py $N "$ORACLE" "hybrid_P${P}_T${T}_BS${BS}" "$DUMP"
    check "hybrid correctness P=$P T=$T BS=$BS" 0 $?
}

run_combo 2 1 16
run_combo 3 2 32
run_combo 4 4 64
run_combo 8 1 128

echo
echo "=== SUMMARY: $PASS passed, $FAIL failed ==="
exit $FAIL
