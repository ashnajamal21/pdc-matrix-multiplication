#!/bin/bash
# Stage 4 performance comparison: sequential naive/blocked vs OpenMP
# naive/blocked at 1/2/4/8 threads. 3 repeats each, median reported.
# Uses BS=32, the winner from stage4_block_size_sweep.sh.
cd ~/pdc-project
set -u
N=1024
SEED=42
BS=32
TMPDIR=/tmp/pdc_stage4_perf
mkdir -p "$TMPDIR" results/raw
OUT=results/raw/stage4_performance.csv
rm -f "$OUT"
echo "variant,threads,algo,block_size,run_index,time_total" > "$OUT"

median3() {
    python3 -c "import statistics,sys; print(f'{statistics.median([float(x) for x in sys.argv[1:]]):.6f}')" "$@"
}

echo "=== sequential naive ==="
SEQ_NAIVE=()
for i in 1 2 3; do
    LINE=$(./src/sequential $N $SEED "" naive)
    T=$(echo "$LINE" | sed -n 's/.*time_total=\([0-9.]*\).*/\1/p')
    SEQ_NAIVE+=("$T")
    echo "sequential,0,naive,0,$i,$T" >> "$OUT"
done
echo "sequential naive runs=${SEQ_NAIVE[*]} median=$(median3 "${SEQ_NAIVE[@]}")"

echo "=== sequential blocked (BS=$BS) ==="
SEQ_BLOCKED=()
for i in 1 2 3; do
    LINE=$(./src/sequential $N $SEED "" blocked $BS)
    T=$(echo "$LINE" | sed -n 's/.*time_total=\([0-9.]*\).*/\1/p')
    SEQ_BLOCKED+=("$T")
    echo "sequential,0,blocked,$BS,$i,$T" >> "$OUT"
done
echo "sequential blocked runs=${SEQ_BLOCKED[*]} median=$(median3 "${SEQ_BLOCKED[@]}")"

for T_COUNT in 1 2 4 8; do
    echo "=== openmp naive threads=$T_COUNT ==="
    RUNS=()
    for i in 1 2 3; do
        LINE=$(./src/openmp_only $N $SEED $T_COUNT "" naive)
        T=$(echo "$LINE" | sed -n 's/.*time_total=\([0-9.]*\).*/\1/p')
        RUNS+=("$T")
        echo "openmp_only,$T_COUNT,naive,0,$i,$T" >> "$OUT"
    done
    echo "openmp naive threads=$T_COUNT runs=${RUNS[*]} median=$(median3 "${RUNS[@]}")"

    echo "=== openmp blocked threads=$T_COUNT (BS=$BS) ==="
    RUNS=()
    for i in 1 2 3; do
        LINE=$(./src/openmp_only $N $SEED $T_COUNT "" blocked $BS)
        T=$(echo "$LINE" | sed -n 's/.*time_total=\([0-9.]*\).*/\1/p')
        RUNS+=("$T")
        echo "openmp_only,$T_COUNT,blocked,$BS,$i,$T" >> "$OUT"
    done
    echo "openmp blocked threads=$T_COUNT runs=${RUNS[*]} median=$(median3 "${RUNS[@]}")"
done

echo
echo "=== CSV written to $OUT ==="
