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
    int N = atoi(argv[1]);
    unsigned seed = (argc >= 3) ? (unsigned)atoi(argv[2]) : 42u;
    int num_threads = (argc >= 4) ? atoi(argv[3]) : 0; /* 0 => leave OMP_NUM_THREADS/default alone */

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
