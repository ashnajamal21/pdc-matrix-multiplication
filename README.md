# Parallel Dense Matrix Multiplication (MPI + OpenMP)

PDC course project — hybrid MPI + OpenMP dense matrix multiplication, benchmarked
against sequential, MPI-only, and OpenMP-only baselines.

## Build

```
make all
```

## Run

```
./src/sequential <N>
mpirun -n <P> ./src/mpi_only <N>
OMP_NUM_THREADS=<T> ./src/openmp_only <N> <block_size>
mpirun -n <P> ./src/hybrid <N> <block_size>
```

## Hardware used for benchmarking

- CPU: Intel Core i5-1155G7 (4 physical cores / 8 logical threads)
- RAM available inside WSL2: ~3.7 GiB (host has 8 GiB total)
- OS: Ubuntu (WSL2), gcc 15.2.0, MPICH 4.3.2

## Status

Work in progress — see `results/` for benchmark data, plots, and the final report.
