#!/bin/bash
# Phase A verification suite: input validation, MPI aggregate memory safety,
# MPI allocation safety, and a correctness re-check against the oracle.
# Each test is unrolled with literal args (no shell loop variables) per the
# known Bash-tool -> wsl.exe $-expansion quirk.
cd ~/pdc-project
set -u
OUTDIR=/tmp/pdc_test_phaseA
mkdir -p "$OUTDIR"
PASS=0
FAIL=0

check_rc() {
    # $1 = description, $2 = expected rc, $3 = actual rc
    if [ "$2" = "$3" ]; then
        echo "PASS: $1 (rc=$3)"
        PASS=$((PASS+1))
    else
        echo "FAIL: $1 (expected rc=$2, got rc=$3)"
        FAIL=$((FAIL+1))
    fi
}

echo "=== 1. Sequential normal execution ==="
./src/sequential 256 42
check_rc "sequential N=256" 0 $?

echo "=== 2. Sequential N=0 rejection ==="
./src/sequential 0 42
check_rc "sequential N=0" 1 $?

echo "=== 3. Sequential negative N rejection ==="
./src/sequential -5 42
check_rc "sequential N=-5" 1 $?

echo "=== 3b. Sequential non-numeric N rejection ==="
./src/sequential abc 42
check_rc "sequential N=abc" 1 $?

echo "=== 3c. Sequential non-numeric seed rejection ==="
./src/sequential 64 notaseed
check_rc "sequential seed=notaseed" 1 $?

echo "=== 4. MPI normal execution (N=256, P=4) ==="
mpirun -n 4 ./src/mpi_only 256 42
check_rc "mpi_only N=256 P=4" 0 $?

echo "=== 5. MPI uneven row distribution (N=1000, P=3) ==="
mpirun -n 3 ./src/mpi_only 1000 42
check_rc "mpi_only N=1000 P=3" 0 $?

echo "=== 6. MPI more processes than matrix rows (N=3, P=8) ==="
mpirun -n 8 ./src/mpi_only 3 42
check_rc "mpi_only N=3 P=8" 0 $?

echo "=== 7. MPI oversized matrix memory rejection (N=20000, P=4) ==="
mpirun -n 4 ./src/mpi_only 20000 42
check_rc "mpi_only N=20000 P=4 (oversized)" 1 $?

echo "=== 7b. MPI N=0 rejection (all ranks must exit cleanly) ==="
timeout 15 mpirun -n 4 ./src/mpi_only 0 42
check_rc "mpi_only N=0 P=4" 1 $?

echo "=== 7c. MPI negative N rejection ==="
timeout 15 mpirun -n 4 ./src/mpi_only -7 42
check_rc "mpi_only N=-7 P=4" 1 $?

echo "=== 8. OpenMP 1/2/4/8 threads ==="
./src/openmp_only 512 42 1
check_rc "openmp_only threads=1" 0 $?
./src/openmp_only 512 42 2
check_rc "openmp_only threads=2" 0 $?
./src/openmp_only 512 42 4
check_rc "openmp_only threads=4" 0 $?
./src/openmp_only 512 42 8
check_rc "openmp_only threads=8" 0 $?

echo "=== 9. OpenMP negative thread-count rejection ==="
./src/openmp_only 512 42 -3
check_rc "openmp_only threads=-3" 1 $?

echo "=== 9b. OpenMP non-numeric thread-count rejection ==="
./src/openmp_only 512 42 fast
check_rc "openmp_only threads=fast" 1 $?

echo "=== 10. Correctness vs sequential oracle (exact-match dumps) ==="
N=300
SEED=7
./src/sequential $N $SEED "$OUTDIR/seq.bin"
./src/openmp_only $N $SEED 4 "$OUTDIR/omp.bin"
mpirun -n 5 ./src/mpi_only $N $SEED "$OUTDIR/mpi.bin"
python3 scripts/compare_dumps.py $N "$OUTDIR/seq.bin" openmp_only "$OUTDIR/omp.bin" mpi_only "$OUTDIR/mpi.bin"
check_rc "correctness compare (openmp + mpi vs oracle)" 0 $?

echo
echo "=== SUMMARY: $PASS passed, $FAIL failed ==="
exit $FAIL
