#!/bin/bash
# Stage 4 block-size experiment: BS in {16,32,64,128} at a fixed N, 3
# repeated measurements each, correctness checked every run. Does NOT
# auto-select a "winner" -- just records the data for a human to read.
cd ~/pdc-project
set -u
N=1024
SEED=42
REPEATS=3
TMPDIR=/tmp/pdc_stage4_sweep
mkdir -p "$TMPDIR" results/raw
OUT=results/raw/stage4_block_size_sweep.csv
rm -f "$OUT"
echo "N,block_size,run_index,time_total,correctness_ok" > "$OUT"

ORACLE="$TMPDIR/oracle_${N}.bin"
./src/sequential $N $SEED "$ORACLE" naive > /dev/null

for BS in 16 32 64 128; do
    for i in 1 2 3; do
        DUMP="$TMPDIR/seq_${BS}_${i}.bin"
        LINE=$(./src/sequential $N $SEED "$DUMP" blocked $BS)
        TIME=$(echo "$LINE" | sed -n 's/.*time_total=\([0-9.]*\).*/\1/p')
        python3 scripts/compare_dumps.py $N "$ORACLE" run "$DUMP" > "$TMPDIR/cmp.txt"
        CMPRC=$?
        OK=0
        if [ $CMPRC -eq 0 ]; then OK=1; fi
        echo "$N,$BS,$i,$TIME,$OK" >> "$OUT"
        echo "N=$N BS=$BS run=$i time=$TIME correctness_ok=$OK"
    done
done

echo
echo "=== median time per block size ==="
python3 - "$OUT" <<'PYEOF'
import csv, sys, statistics
path = sys.argv[1]
by_bs = {}
with open(path) as f:
    for row in csv.DictReader(f):
        by_bs.setdefault(int(row["block_size"]), []).append(float(row["time_total"]))
for bs in sorted(by_bs):
    times = sorted(by_bs[bs])
    med = statistics.median(times)
    print(f"BS={bs:4d}  runs={times}  median={med:.6f}s")
PYEOF
