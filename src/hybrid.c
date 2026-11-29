/* Hybrid MPI + OpenMP: same row-wise Scatterv/Bcast/Gatherv skeleton as
 * mpi_only.c, but each rank's local row-block is split across that rank's
 * OpenMP threads by contiguous row range and multiplied with one of the
 * same two kernels every variant uses:
 *   blocked (default) -- the shared cache-blocked kernel from common.c,
 *                        per-thread row range (as openmp_only.c's blocked path)
 *   naive             -- the i-k-j loop under `omp parallel for
 *                        schedule(static)` (as openmp_only.c's naive path)
 * -- no tiling loops are duplicated here,
 * and no new row-distribution logic either (compute_row_distribution is
 * the same idea as mpi_only.c's, just local to this file as that one's
 * static helper is not shared via common.h). */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <mpi.h>
#include <omp.h>
#include "common.h"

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
                    "usage: %s <N> [seed] [num_threads] [block_size] [dump_file] "
                    "[algo=blocked|naive]\n",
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
                fprintf(stderr, "hybrid: invalid N '%s' (must be an integer)\n", argv[1]);
            } else {
                fprintf(stderr, "hybrid: N must be positive, got %d\n", N);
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
                fprintf(stderr, "hybrid: invalid seed '%s' (must be an integer)\n", argv[2]);
            }
            MPI_Finalize();
            return 1;
        }
        seed = (unsigned)seed_val;
    }

    int num_threads = 0; /* 0 => leave OMP_NUM_THREADS/default alone */
    if (argc >= 4 && argv[3][0] != '\0') {
        int t;
        if (!parse_int(argv[3], &t)) {
            if (rank == 0) {
                fprintf(stderr, "hybrid: invalid num_threads '%s' (must be an integer)\n",
                        argv[3]);
            }
            MPI_Finalize();
            return 1;
        }
        if (t < 0) {
            if (rank == 0) {
                fprintf(stderr,
                        "hybrid: num_threads must be >= 0 (0 means use default), got %d\n", t);
            }
            MPI_Finalize();
            return 1;
        }
        num_threads = t;
    }
    if (num_threads > 0) {
        omp_set_num_threads(num_threads);
    }

    int block_size = 32;
    if (argc >= 5 && argv[4][0] != '\0') {
        int bs;
        if (!parse_int(argv[4], &bs)) {
            if (rank == 0) {
                fprintf(stderr, "hybrid: invalid block_size '%s' (must be an integer)\n",
                        argv[4]);
            }
            MPI_Finalize();
            return 1;
        }
        if (bs <= 0) {
            if (rank == 0) {
                fprintf(stderr, "hybrid: block_size must be positive, got %d\n", bs);
            }
            MPI_Finalize();
            return 1;
        }
        block_size = bs;
    }

    /* algo is appended after dump_file so every existing command line keeps
     * meaning exactly what it did (default stays blocked). */
    const char *algo = "blocked";
    if (argc >= 7 && argv[6][0] != '\0') {
        algo = argv[6];
        if (strcmp(algo, "naive") != 0 && strcmp(algo, "blocked") != 0) {
            if (rank == 0) {
                fprintf(stderr, "hybrid: invalid algo '%s' (must be 'naive' or 'blocked')\n",
                        algo);
            }
            MPI_Finalize();
            return 1;
        }
    }
    int is_blocked = (strcmp(algo, "blocked") == 0);

    /* Thread-oversubscription guard (Stage 5 plan item): warn, don't block,
     * if MPI_processes x OMP_threads exceeds the logical core count --
     * such a run can still be used deliberately as a labeled stress test,
     * it just shouldn't be mistaken for a normal "fair comparison" data
     * point. actual_threads mirrors what openmp_only.c reports. */
    int actual_threads = omp_get_max_threads();
    if (rank == 0) {
        long logical_cores = sysconf(_SC_NPROCESSORS_ONLN);
        long total_workers = (long)size * (long)actual_threads;
        if (logical_cores > 0 && total_workers > logical_cores) {
            fprintf(stderr,
                    "hybrid: WARNING oversubscribed -- %d processes x %d threads = %ld "
                    "workers > %ld logical cores. Treat this run as a stress test, not a "
                    "fair-comparison data point.\n",
                    size, actual_threads, total_workers, logical_cores);
        }
    }

    /* Coordinated aggregate memory preflight -- identical formula to
     * mpi_only.c's: rank 0 holds A+C (N*N each), every rank holds one full
     * copy of B (N*N), and the local row buffers A_local/C_local summed
     * across all ranks total exactly 2*N*N elements. OpenMP threads share
     * their rank's heap, so thread count doesn't add to this estimate. */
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
            fprintf(stderr, "hybrid: warning, could not determine available RAM on all ranks\n");
            approved = 1;
        } else {
            approved = ((double)required <= 0.7 * (double)min_available);
            if (!approved) {
                fprintf(stderr,
                        "hybrid: refusing N=%d with %d ranks, aggregate needs ~%.2f MiB "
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

    /* Coordinate allocation failures before any rank enters Scatterv/Bcast/
     * Gatherv, so a NULL on one rank can't leave the others blocked
     * forever in a collective nobody else joins. */
    int global_alloc_ok;
    MPI_Allreduce(&local_alloc_ok, &global_alloc_ok, 1, MPI_INT, MPI_LAND, MPI_COMM_WORLD);

    if (!global_alloc_ok) {
        if (rank == 0) {
            fprintf(stderr, "hybrid: memory allocation failed on at least one rank, "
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
        /* Split this rank's my_rows rows into one contiguous range per OpenMP
         * thread (same balancing idea as compute_row_distribution, just
         * per-thread) and hand each range to the shared blocked kernel. */
        #pragma omp parallel
        {
            int nthreads = omp_get_num_threads();
            int tid = omp_get_thread_num();
            int base = my_rows / nthreads;
            int rem = my_rows % nthreads;
            int thread_rows = base + (tid < rem ? 1 : 0);
            int thread_start = tid * base + (tid < rem ? tid : rem);
            if (thread_rows > 0) {
                multiply_blocked(A_local + (size_t)thread_start * N, B,
                                  C_local + (size_t)thread_start * N, thread_rows, N,
                                  block_size);
            }
        }
    } else {
        /* Naive: openmp_only.c's naive loop, over this rank's rows. With no
         * chunk size, schedule(static) gives each thread the same contiguous
         * base/rem row range as the blocked split above. */
        #pragma omp parallel for schedule(static)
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
        printf("variant=hybrid N=%d processes=%d threads=%d algo=%s block_size=%d "
               "time_total=%.6f time_compute=%.6f time_comm=%.6f\n",
               N, size, actual_threads, algo, is_blocked ? block_size : 0, max_total,
               max_compute, max_comm);

        if (argc >= 6 && argv[5][0] != '\0') {
            FILE *f = fopen(argv[5], "wb");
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
