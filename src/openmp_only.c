/* OpenMP-only baseline: single process. Two selectable kernels: the naive
 * kernel parallelized with #pragma omp parallel for across rows (default,
 * kept as the baseline), or the shared blocked/tiled kernel from common.c
 * with the N rows manually split into a contiguous range per thread (so
 * the tiling loops themselves are never duplicated here -- see
 * multiply_blocked). No MPI here -- this is the pure shared-memory
 * baseline. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <omp.h>
#include "common.h"

int main(int argc, char **argv) {
    if (argc < 2) {
        fprintf(stderr,
                "usage: %s <N> [seed] [num_threads] [dump_file] [algo=naive|blocked] "
                "[block_size]\n",
                argv[0]);
        return 1;
    }
    int N;
    if (!parse_int(argv[1], &N)) {
        fprintf(stderr, "openmp_only: invalid N '%s' (must be an integer)\n", argv[1]);
        return 1;
    }
    if (N <= 0) {
        fprintf(stderr, "openmp_only: N must be positive, got %d\n", N);
        return 1;
    }

    unsigned seed = 42u;
    if (argc >= 3) {
        int seed_val;
        if (!parse_int(argv[2], &seed_val)) {
            fprintf(stderr, "openmp_only: invalid seed '%s' (must be an integer)\n", argv[2]);
            return 1;
        }
        seed = (unsigned)seed_val;
    }

    int num_threads = 0; /* 0 => leave OMP_NUM_THREADS/default alone */
    if (argc >= 4 && argv[3][0] != '\0') {
        int t;
        if (!parse_int(argv[3], &t)) {
            fprintf(stderr, "openmp_only: invalid num_threads '%s' (must be an integer)\n",
                    argv[3]);
            return 1;
        }
        if (t < 0) {
            fprintf(stderr,
                    "openmp_only: num_threads must be >= 0 (0 means use default), got %d\n", t);
            return 1;
        }
        num_threads = t;
    }

    if (num_threads > 0) {
        omp_set_num_threads(num_threads);
    }

    const char *algo = "naive";
    if (argc >= 6 && argv[5][0] != '\0') {
        algo = argv[5];
        if (strcmp(algo, "naive") != 0 && strcmp(algo, "blocked") != 0) {
            fprintf(stderr, "openmp_only: invalid algo '%s' (must be 'naive' or 'blocked')\n",
                    algo);
            return 1;
        }
    }

    int block_size = 32;
    if (argc >= 7 && argv[6][0] != '\0') {
        int bs;
        if (!parse_int(argv[6], &bs)) {
            fprintf(stderr, "openmp_only: invalid block_size '%s' (must be an integer)\n",
                    argv[6]);
            return 1;
        }
        if (bs <= 0) {
            fprintf(stderr, "openmp_only: block_size must be positive, got %d\n", bs);
            return 1;
        }
        block_size = bs;
    }

    size_t required, available;
    if (!memory_check(N, 0.7, &required, &available)) {
        fprintf(stderr,
                "openmp_only: refusing N=%d, needs ~%.2f MiB but only ~%.2f MiB "
                "available (70%% safety margin)\n",
                N, required / 1048576.0, available / 1048576.0);
        return 1;
    }

    double *A = alloc_matrix(N);
    double *B = alloc_matrix(N);
    double *C = alloc_matrix(N);

    init_matrix(A, N, seed);
    init_matrix(B, N, seed + 1);

    int is_blocked = (strcmp(algo, "blocked") == 0);

    double t0 = omp_get_wtime();

    if (is_blocked) {
        /* Split the N rows into one contiguous, disjoint range per thread
         * (same balancing idea as mpi_only.c's row distribution, just
         * computed per-thread instead of per-rank) and hand each range to
         * the shared blocked kernel -- threads never touch each other's
         * output rows, and the tiling loops themselves live only in
         * multiply_blocked, not here. */
        #pragma omp parallel
        {
            int nthreads = omp_get_num_threads();
            int tid = omp_get_thread_num();
            int base = N / nthreads;
            int rem = N % nthreads;
            int my_rows = base + (tid < rem ? 1 : 0);
            int my_start = tid * base + (tid < rem ? tid : rem);
            if (my_rows > 0) {
                multiply_blocked(A + (size_t)my_start * N, B, C + (size_t)my_start * N,
                                  my_rows, N, block_size);
            }
        }
    } else {
        #pragma omp parallel for schedule(static)
        for (int i = 0; i < N; i++) {
            for (int j = 0; j < N; j++) {
                C[(size_t)i * N + j] = 0.0;
            }
            for (int k = 0; k < N; k++) {
                double a = A[(size_t)i * N + k];
                for (int j = 0; j < N; j++) {
                    C[(size_t)i * N + j] += a * B[(size_t)k * N + j];
                }
            }
        }
    }

    double t1 = omp_get_wtime();

    int actual_threads = omp_get_max_threads();
    printf("variant=openmp_only N=%d threads=%d algo=%s block_size=%d time_total=%.6f\n", N,
           actual_threads, algo, is_blocked ? block_size : 0, t1 - t0);

    if (argc >= 5 && argv[4][0] != '\0') {
        FILE *f = fopen(argv[4], "wb");
        if (f) {
            fwrite(C, sizeof(double), (size_t)N * N, f);
            fclose(f);
        }
    }

    free_matrix(A);
    free_matrix(B);
    free_matrix(C);
    return 0;
}
