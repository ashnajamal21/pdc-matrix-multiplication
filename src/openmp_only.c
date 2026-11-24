/* OpenMP-only baseline: single process, naive kernel parallelized with
 * #pragma omp parallel for across rows. No MPI here -- this is the pure
 * shared-memory baseline. (Blocked kernel is added in Stage 4 and reused
 * here behind a flag, not in this initial version.) */
#include <stdio.h>
#include <stdlib.h>
#include <omp.h>
#include "common.h"

int main(int argc, char **argv) {
    if (argc < 2) {
        fprintf(stderr, "usage: %s <N> [seed] [num_threads] [dump_file]\n", argv[0]);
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

    double t0 = omp_get_wtime();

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

    double t1 = omp_get_wtime();

    int actual_threads = omp_get_max_threads();
    printf("variant=openmp_only N=%d threads=%d time_total=%.6f\n", N, actual_threads,
           t1 - t0);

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
