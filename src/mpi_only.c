/* MPI-only baseline: row-wise distribution of A via MPI_Scatterv, full B
 * via MPI_Bcast, single-threaded local compute, MPI_Gatherv of C. No
 * OpenMP here -- this is the pure distributed-memory baseline.
 *
 * The local compute uses the same two kernels as every other variant, so
 * comparisons isolate the parallelisation strategy rather than the loop:
 *   naive   -- the i-k-j triple loop (identical to sequential/openmp naive)
 *   blocked -- multiply_blocked() from common.c, on this rank's rows only
 *              (the exact kernel sequential, openmp_only and hybrid call). */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <mpi.h>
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
        if (rank == 0) {
            fprintf(stderr,
                    "usage: %s <N> [seed] [dump_file] [algo=naive|blocked] [block_size]\n",
                    argv[0]);
        }
        MPI_Finalize();
        return 1;
    }

    int N;
    int n_ok = parse_int(argv[1], &N);
    if (!n_ok || N <= 0) {
        if (rank == 0) {
            if (!n_ok) {
                fprintf(stderr, "mpi_only: invalid N '%s' (must be an integer)\n", argv[1]);
            } else {
                fprintf(stderr, "mpi_only: N must be positive, got %d\n", N);
            }
        }
        MPI_Finalize();
        return 1;
    }

    unsigned seed = 42u;
    if (argc >= 3) {
        int seed_val;
        if (!parse_int(argv[2], &seed_val)) {
            if (rank == 0) {
                fprintf(stderr, "mpi_only: invalid seed '%s' (must be an integer)\n", argv[2]);
            }
            MPI_Finalize();
            return 1;
        }
        seed = (unsigned)seed_val;
    }

    /* Same argument positions and defaults as sequential.c. */
    const char *algo = "naive";
    if (argc >= 5 && argv[4][0] != '\0') {
        algo = argv[4];
        if (strcmp(algo, "naive") != 0 && strcmp(algo, "blocked") != 0) {
            if (rank == 0) {
                fprintf(stderr, "mpi_only: invalid algo '%s' (must be 'naive' or 'blocked')\n",
                        algo);
            }
            MPI_Finalize();
            return 1;
        }
    }

    int block_size = 32;
    if (argc >= 6 && argv[5][0] != '\0') {
        int bs;
        if (!parse_int(argv[5], &bs)) {
            if (rank == 0) {
                fprintf(stderr, "mpi_only: invalid block_size '%s' (must be an integer)\n",
                        argv[5]);
            }
            MPI_Finalize();
            return 1;
        }
        if (bs <= 0) {
            if (rank == 0) {
                fprintf(stderr, "mpi_only: block_size must be positive, got %d\n", bs);
            }
            MPI_Finalize();
            return 1;
        }
        block_size = bs;
    }
    int is_blocked = (strcmp(algo, "blocked") == 0);

    /* Coordinated aggregate memory preflight, sized from what each rank
     * actually allocates rather than a flat single-process estimate times
     * the rank count: rank 0 holds A+C (N*N each); every rank (including
     * rank 0) holds one full copy of B (N*N); and the local row buffers
     * A_local/C_local, summed across *all* ranks, total exactly 2*N*N
     * elements regardless of how unevenly the rows split (every row is
     * accounted for exactly once). counts[]/displs[] (2*size ints) are
     * included as the communication bookkeeping buffers; MPI's own internal
     * staging buffers for the collectives are implementation-internal and
     * not counted. */
    size_t required = (size_t)N * (size_t)N * (size_t)(size + 4) * sizeof(double)
                     + 2ULL * (size_t)size * sizeof(int);

    unsigned long long local_avail_ull = (unsigned long long)get_available_memory_bytes();
    unsigned long long min_avail_ull;
    MPI_Allreduce(&local_avail_ull, &min_avail_ull, 1, MPI_UNSIGNED_LONG_LONG, MPI_MIN,
                  MPI_COMM_WORLD);
    size_t min_available = (size_t)min_avail_ull;

    int approved = 0;
    if (rank == 0) {
        if (min_available == 0) {
            fprintf(stderr,
                    "mpi_only: warning, could not determine available RAM on all ranks\n");
            approved = 1;
        } else {
            approved = ((double)required <= 0.7 * (double)min_available);
            if (!approved) {
                fprintf(stderr,
                        "mpi_only: refusing N=%d with %d ranks, aggregate needs ~%.2f MiB "
                        "but only ~%.2f MiB available on the tightest rank (70%% safety "
                        "margin)\n",
                        N, size, required / 1048576.0, min_available / 1048576.0);
            }
        }
    }
    MPI_Bcast(&approved, 1, MPI_INT, 0, MPI_COMM_WORLD);

    if (!approved) {
        MPI_Finalize();
        return 1;
    }

    int *counts = (int *)malloc((size_t)size * sizeof(int));
    int *displs = (int *)malloc((size_t)size * sizeof(int));
    int local_alloc_ok = (counts != NULL && displs != NULL);

    int my_rows = 0;
    if (local_alloc_ok) {
        compute_row_distribution(N, size, counts, displs);
        my_rows = counts[rank] / N;
    }

    double *B = alloc_matrix_checked(N); /* every rank needs the full B */
    if (!B) local_alloc_ok = 0;

    size_t local_rows_alloc = (size_t)(my_rows > 0 ? my_rows : 1);
    double *A_local = (double *)malloc(local_rows_alloc * N * sizeof(double));
    double *C_local = (double *)malloc(local_rows_alloc * N * sizeof(double));
    if (!A_local || !C_local) local_alloc_ok = 0;

    double *A = NULL, *C = NULL;
    if (rank == 0) {
        A = alloc_matrix_checked(N);
        C = alloc_matrix_checked(N);
        if (!A || !C) local_alloc_ok = 0;
    }

    /* Coordinate allocation failures the same way as the memory preflight:
     * every rank must agree before any rank enters Scatterv/Bcast/Gatherv,
     * otherwise a rank that failed would never show up to the collective
     * and the surviving ranks would hang forever waiting for it. */
    int global_alloc_ok;
    MPI_Allreduce(&local_alloc_ok, &global_alloc_ok, 1, MPI_INT, MPI_LAND, MPI_COMM_WORLD);

    if (!global_alloc_ok) {
        if (rank == 0) {
            fprintf(stderr, "mpi_only: memory allocation failed on at least one rank, "
                            "aborting\n");
        }
        if (A) free_matrix(A);
        if (C) free_matrix(C);
        if (B) free_matrix(B);
        free(A_local);
        free(C_local);
        free(counts);
        free(displs);
        MPI_Finalize();
        return 1;
    }

    if (rank == 0) {
        init_matrix(A, N, seed);
        init_matrix(B, N, seed + 1);
    }

    MPI_Barrier(MPI_COMM_WORLD);
    double t_start = MPI_Wtime();

    MPI_Scatterv(A, counts, displs, MPI_DOUBLE, A_local, my_rows * N, MPI_DOUBLE,
                 0, MPI_COMM_WORLD);
    MPI_Bcast(B, N * N, MPI_DOUBLE, 0, MPI_COMM_WORLD);

    double t_after_scatter = MPI_Wtime();

    if (is_blocked) {
        if (my_rows > 0) {
            multiply_blocked(A_local, B, C_local, my_rows, N, block_size);
        }
    } else {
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
        printf("variant=mpi_only N=%d processes=%d algo=%s block_size=%d time_total=%.6f "
               "time_compute=%.6f time_comm=%.6f\n",
               N, size, algo, is_blocked ? block_size : 0, max_total, max_compute, max_comm);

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
