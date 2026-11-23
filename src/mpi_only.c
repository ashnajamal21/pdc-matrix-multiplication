/* MPI-only baseline: row-wise distribution of A via MPI_Scatterv, full B
 * via MPI_Bcast, single-threaded local compute, MPI_Gatherv of C. No
 * OpenMP here -- this is the pure distributed-memory baseline. */
#include <stdio.h>
#include <stdlib.h>
#include <mpi.h>
#include <omp.h> /* omp_get_wtime() only, for timing consistency */
#include "common.h"

/* Computes how many rows each of `size` ranks gets for an NxN matrix,
 * balancing remainder rows one-per-rank starting from rank 0, and fills
 * counts[]/displs[] in *elements* (not rows) for Scatterv/Gatherv of a
 * row-major matrix where each row is N contiguous doubles. */
static void compute_row_distribution(int N, int size, int *counts, int *displs) {
    int base = N / size;
    int rem = N % size;
    int offset_rows = 0;
    for (int r = 0; r < size; r++) {
        int rows = base + (r < rem ? 1 : 0);
        counts[r] = rows * N;
        displs[r] = offset_rows * N;
        offset_rows += rows;
    }
}

int main(int argc, char **argv) {
    MPI_Init(&argc, &argv);
    int rank, size;
    MPI_Comm_rank(MPI_COMM_WORLD, &rank);
    MPI_Comm_size(MPI_COMM_WORLD, &size);

    if (argc < 2) {
        if (rank == 0) fprintf(stderr, "usage: %s <N> [seed]\n", argv[0]);
        MPI_Finalize();
        return 1;
    }
    int N = atoi(argv[1]);
    unsigned seed = (argc >= 3) ? (unsigned)atoi(argv[2]) : 42u;

    if (!memory_check(N, 0.7, NULL, NULL)) {
        if (rank == 0) {
            size_t req, avail;
            memory_check(N, 0.7, &req, &avail);
            fprintf(stderr,
                    "mpi_only: refusing N=%d, needs ~%.2f MiB but only ~%.2f MiB "
                    "available (70%% safety margin)\n",
                    N, req / 1048576.0, avail / 1048576.0);
        }
        MPI_Finalize();
        return 1;
    }

    int *counts = (int *)malloc(size * sizeof(int));
    int *displs = (int *)malloc(size * sizeof(int));
    compute_row_distribution(N, size, counts, displs);
    int my_rows = counts[rank] / N;

    double *A = NULL, *C = NULL;
    double *B = alloc_matrix(N); /* every rank needs the full B */
    size_t local_rows_alloc = (size_t)(my_rows > 0 ? my_rows : 1);
    double *A_local = (double *)malloc(local_rows_alloc * N * sizeof(double));
    double *C_local = (double *)malloc(local_rows_alloc * N * sizeof(double));

    if (rank == 0) {
        A = alloc_matrix(N);
        C = alloc_matrix(N);
        init_matrix(A, N, seed);
        init_matrix(B, N, seed + 1);
    }

    MPI_Barrier(MPI_COMM_WORLD);
    double t_start = MPI_Wtime();

    MPI_Scatterv(A, counts, displs, MPI_DOUBLE, A_local, my_rows * N, MPI_DOUBLE,
                 0, MPI_COMM_WORLD);
    MPI_Bcast(B, N * N, MPI_DOUBLE, 0, MPI_COMM_WORLD);

    double t_after_scatter = MPI_Wtime();

    for (int i = 0; i < my_rows; i++) {
        for (int j = 0; j < N; j++) {
            C_local[(size_t)i * N + j] = 0.0;
        }
        for (int k = 0; k < N; k++) {
            double a = A_local[(size_t)i * N + k];
            for (int j = 0; j < N; j++) {
                C_local[(size_t)i * N + j] += a * B[(size_t)k * N + j];
            }
        }
    }

    double t_after_compute = MPI_Wtime();

    MPI_Gatherv(C_local, my_rows * N, MPI_DOUBLE, C, counts, displs, MPI_DOUBLE,
                0, MPI_COMM_WORLD);

    double t_end = MPI_Wtime();

    double local_comm = (t_after_scatter - t_start) + (t_end - t_after_compute);
    double local_compute = t_after_compute - t_after_scatter;
    double local_total = t_end - t_start;

    double max_comm, max_compute, max_total;
    MPI_Reduce(&local_comm, &max_comm, 1, MPI_DOUBLE, MPI_MAX, 0, MPI_COMM_WORLD);
    MPI_Reduce(&local_compute, &max_compute, 1, MPI_DOUBLE, MPI_MAX, 0, MPI_COMM_WORLD);
    MPI_Reduce(&local_total, &max_total, 1, MPI_DOUBLE, MPI_MAX, 0, MPI_COMM_WORLD);

    if (rank == 0) {
        printf("variant=mpi_only N=%d processes=%d time_total=%.6f time_compute=%.6f "
               "time_comm=%.6f\n",
               N, size, max_total, max_compute, max_comm);

        if (argc >= 4 && argv[3][0] != '\0') {
            /* optional: dump C to a file for correctness comparison */
            FILE *f = fopen(argv[3], "wb");
            if (f) {
                fwrite(C, sizeof(double), (size_t)N * N, f);
                fclose(f);
            }
        }
    }

    if (A) free_matrix(A);
    if (C) free_matrix(C);
    free_matrix(B);
    free(A_local);
    free(C_local);
    free(counts);
    free(displs);

    MPI_Finalize();
    return 0;
}
