#!/bin/bash
# Stage 4 correctness suite: blocked kernel (sequential + OpenMP) vs the
# sequential naive oracle, across block sizes and non-divisible dimensions,
# plus invalid block-size rejection.
cd ~/pdc-project
set -u
OUTDIR=/tmp/pdc_stage4_correctness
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

run_case() {
    N=$1
    BS=$2
    SEED=42
    ORACLE="$OUTDIR/oracle_${N}.bin"
    ./src/sequential $N $SEED "$ORACLE" naive > /dev/null
    ./src/sequential $N $SEED "$OUTDIR/seq_blocked_${N}_${BS}.bin" blocked $BS
    ./src/openmp_only $N $SEED 4 "$OUTDIR/omp_blocked_${N}_${BS}.bin" blocked $BS
    python3 scripts/compare_dumps.py $N "$ORACLE" \
        seq_blocked "$OUTDIR/seq_blocked_${N}_${BS}.bin" \
        omp_blocked "$OUTDIR/omp_blocked_${N}_${BS}.bin"
    check "N=$N BS=$BS blocked correctness (seq + omp vs oracle)" 0 $?
}

echo "=== N=256, BS in {16,32,64,128} ==="
run_case 256 16
run_case 256 32
run_case 256 64
run_case 256 128

echo "=== non-divisible dimensions ==="
run_case 250 32
run_case 257 64

echo "=== larger N ==="
run_case 1000 128

echo "=== invalid block sizes (sequential) ==="
./src/sequential 128 42 "" blocked 0
check "sequential BS=0 rejection" 1 $?
./src/sequential 128 42 "" blocked -5
check "sequential BS=-5 rejection" 1 $?
./src/sequential 128 42 "" blocked fast
check "sequential BS=fast rejection" 1 $?

echo "=== invalid block sizes (openmp_only) ==="
./src/openmp_only 128 42 4 "" blocked 0
check "openmp_only BS=0 rejection" 1 $?
./src/openmp_only 128 42 4 "" blocked -5
check "openmp_only BS=-5 rejection" 1 $?
./src/openmp_only 128 42 4 "" blocked fast
check "openmp_only BS=fast rejection" 1 $?

echo "=== invalid algo string ==="
./src/sequential 128 42 "" bogus
check "sequential algo=bogus rejection" 1 $?

echo
echo "=== SUMMARY: $PASS passed, $FAIL failed ==="
exit $FAIL
