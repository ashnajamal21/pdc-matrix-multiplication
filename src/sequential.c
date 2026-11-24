/* Sequential dense matrix multiplication baseline.
 * Also doubles as the correctness oracle for all other variants. */
#include <stdio.h>
#include <stdlib.h>
#include <omp.h> /* only used for omp_get_wtime(), keeps timing consistent
                     across every variant in this project */
#include "common.h"

int main(int argc, char **argv) {
    if (argc < 2) {
        fprintf(stderr, "usage: %s <N> [seed] [dump_file]\n", argv[0]);
        return 1;
    }
    int N = atoi(argv[1]);
    unsigned seed = (argc >= 3) ? (unsigned)atoi(argv[2]) : 42u;

    size_t required, available;
    if (!memory_check(N, 0.7, &required, &available)) {
        fprintf(stderr,
                "sequential: refusing N=%d, needs ~%.2f MiB but only ~%.2f MiB "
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
    multiply_naive(A, B, C, N);
    double t1 = omp_get_wtime();

    printf("variant=sequential N=%d time_total=%.6f\n", N, t1 - t0);

    if (argc >= 4 && argv[3][0] != '\0') {
        /* optional: dump C to a file for correctness comparison */
        FILE *f = fopen(argv[3], "wb");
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
