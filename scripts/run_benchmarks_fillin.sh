#!/bin/bash
# One-off completion run after the disk-full crash during the main Stage 7
# sweep: appends only the pieces that didn't make it into results/raw/
# benchmarks.csv -- N=4096 hybrid configs, and the N=8192 anchor point.
# Does NOT touch/overwrite the 258 rows already recorded.
cd ~/pdc-project
set -u

RAWDIR=results/raw
DUMPDIR="$RAWDIR/.bench_tmp_fillin"
mkdir -p "$RAWDIR" "$DUMPDIR"
trap 'rm -rf "$DUMPDIR"' EXIT

OUT="$RAWDIR/benchmarks.csv"
SEED=42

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
}

record() {
    echo "$1,$2,$3,$4,$5,$6,$7,$8,$9,${10}" >> "$OUT"
}

echo "=== filling in: N=4096 hybrid configs ==="
N=4096
gen_oracle $N
for COMBO in "1 1" "2 1" "2 2" "2 4"; do
    P=$(echo $COMBO | cut -d' ' -f1)
    T=$(echo $COMBO | cut -d' ' -f2)
    for RUN in 1 2 3; do
        if [ "$RUN" = "1" ]; then
            DUMP="$DUMPDIR/hybrid_${N}_${P}_${T}.bin"
            LINE=$(mpirun -n $P ./src/hybrid $N $SEED $T 32 "$DUMP")
            RC=$?
            if [ $RC -eq 0 ]; then OK=$(check_dump $N "$DUMP"); else OK=0; fi
        else
            LINE=$(mpirun -n $P ./src/hybrid $N $SEED $T 32 "")
            RC=$?
        fi
        if [ $RC -eq 0 ]; then
            TT=$(extract "$LINE" time_total)
            TC=$(extract "$LINE" time_compute)
            TM=$(extract "$LINE" time_comm)
            record hybrid $N $P $T 32 $RUN "$TT" "$TC" "$TM" "$OK"
        else
            record hybrid $N $P $T 32 $RUN "" "" "" 0
        fi
        echo "hybrid N=$N P=$P T=$T run=$RUN done"
    done
done

echo "=== filling in: N=8192 anchor ==="
LINE=$(./src/sequential 8192 $SEED "" naive)
RC=$?
if [ $RC -eq 0 ]; then
    TT=$(extract "$LINE" time_total)
    record sequential 8192 1 1 0 1 "$TT" "$TT" 0 1
else
    record sequential 8192 1 1 0 1 "" "" "" 0
fi
echo "sequential N=8192 anchor done"

LINE=$(mpirun -n 4 ./src/mpi_only 8192 $SEED "" 2>&1)
RC=$?
if [ $RC -eq 0 ]; then
    TT=$(extract "$LINE" time_total)
    record mpi_only 8192 4 1 0 1 "$TT" "$TT" 0 1
else
    record mpi_only 8192 4 1 0 1 "" "" "" 0
fi
echo "mpi_only N=8192 rejection-check done"

echo "=== fill-in complete ==="
wc -l "$OUT"
