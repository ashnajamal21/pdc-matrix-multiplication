#!/bin/bash
cd ~/pdc-project
python3 -c "print('old single-process estimate (3*N*N*8) for N=7000:', 3*7000*7000*8/1048576, 'MiB -- old formula called this SAFE')"
python3 -c "print('new aggregate estimate ((P+4)*N*N*8) for N=7000, P=8:', 12*7000*7000*8/1048576, 'MiB')"
echo "--- actual run: mpirun -n 8 ./src/mpi_only 7000 42 ---"
mpirun -n 8 ./src/mpi_only 7000 42
echo "exit code: $?"
