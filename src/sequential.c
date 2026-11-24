/* Sequential dense matrix multiplication baseline.
 * Also doubles as the correctness oracle for all other variants. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <omp.h> /* only used for omp_get_wtime(), keeps timing consistent
                     across every variant in this project */
#include "common.h"

int main(int argc, char **argv) {
    if (argc < 2) {
        fprintf(stderr,
                "usage: %s <N> [seed] [dump_file] [algo=naive|blocked] [block_size]\n",
                argv[0]);
        return 1;
    }
    int N;
    if (!parse_int(argv[1], &N)) {
        fprintf(stderr, "sequential: invalid N '%s' (must be an integer)\n", argv[1]);
        return 1;
    }
    if (N <= 0) {
        fprintf(stderr, "sequential: N must be positive, got %d\n", N);
        return 1;
    }

    unsigned seed = 42u;
    if (argc >= 3) {
        int seed_val;
        if (!parse_int(argv[2], &seed_val)) {
            fprintf(stderr, "sequential: invalid seed '%s' (must be an integer)\n", argv[2]);
            return 1;
        }
        seed = (unsigned)seed_val;
    }

    const char *algo = "naive";
    if (argc >= 5 && argv[4][0] != '\0') {
        algo = argv[4];
        if (strcmp(algo, "naive") != 0 && strcmp(algo, "blocked") != 0) {
            fprintf(stderr, "sequential: invalid algo '%s' (must be 'naive' or 'blocked')\n",
                    algo);
            return 1;
        }
    }

    int block_size = 32;
    if (argc >= 6 && argv[5][0] != '\0') {
        int bs;
        if (!parse_int(argv[5], &bs)) {
            fprintf(stderr, "sequential: invalid block_size '%s' (must be an integer)\n",
                    argv[5]);
            return 1;
        }
        if (bs <= 0) {
            fprintf(stderr, "sequential: block_size must be positive, got %d\n", bs);
            return 1;
        }
        block_size = bs;
    }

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

    int is_blocked = (strcmp(algo, "blocked") == 0);

    double t0 = omp_get_wtime();
    if (is_blocked) {
        multiply_blocked(A, B, C, N, N, block_size);
    } else {
        multiply_naive(A, B, C, N);
    }
    double t1 = omp_get_wtime();

    printf("variant=sequential N=%d algo=%s block_size=%d time_total=%.6f\n", N, algo,
           is_blocked ? block_size : 0, t1 - t0);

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
