#!/bin/bash
set -e
cd ~/pdc-project
make sequential openmp_only

N=256
SEED=42
OUTDIR=/tmp/pdc_test
mkdir -p "$OUTDIR"

echo "--- sequential (oracle) ---"
./src/sequential $N $SEED "$OUTDIR/seq.bin"

echo "--- openmp_only thread sweep ---"
for T in 1 2 4 8; do
    ./src/openmp_only $N $SEED $T "$OUTDIR/omp_t${T}.bin"
done

echo "--- correctness compare (vs sequential oracle) ---"
python3 "$HOME/pdc-project/scripts/compare_dumps.py" "$N" "$OUTDIR/seq.bin" 1 "$OUTDIR/omp_t1.bin" 2 "$OUTDIR/omp_t2.bin" 4 "$OUTDIR/omp_t4.bin" 8 "$OUTDIR/omp_t8.bin"
