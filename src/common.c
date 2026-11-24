#include "common.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <unistd.h>
#include <errno.h>
#include <limits.h>

double *alloc_matrix(int N) {
    double *M = (double *)malloc((size_t)N * (size_t)N * sizeof(double));
    if (!M) {
        fprintf(stderr, "alloc_matrix: failed to allocate %dx%d matrix\n", N, N);
        exit(1);
    }
    return M;
}

double *alloc_matrix_checked(int N) {
    return (double *)malloc((size_t)N * (size_t)N * sizeof(double));
}

void free_matrix(double *M) {
    free(M);
}

void zero_matrix(double *M, int N) {
    memset(M, 0, (size_t)N * (size_t)N * sizeof(double));
}

void init_matrix(double *M, int N, unsigned seed) {
    for (int i = 0; i < N; i++) {
        for (int j = 0; j < N; j++) {
            unsigned h = (unsigned)i * 1315423911u + (unsigned)j * 2654435761u + seed;
            M[(size_t)i * N + j] = (double)(h % 1000) / 100.0 - 5.0;
        }
    }
}

int compare_matrices(const double *A, const double *B, int N, double tol,
                      double *max_diff_out) {
    double max_diff = 0.0;
    int ok = 1;
    size_t total = (size_t)N * (size_t)N;
    for (size_t idx = 0; idx < total; idx++) {
        double diff = fabs(A[idx] - B[idx]);
        if (diff > max_diff) max_diff = diff;
        if (diff > tol) ok = 0;
    }
    if (max_diff_out) *max_diff_out = max_diff;
    return ok;
}

void multiply_naive(const double *A, const double *B, double *C, int N) {
    zero_matrix(C, N);
    for (int i = 0; i < N; i++) {
        for (int k = 0; k < N; k++) {
            double a = A[(size_t)i * N + k];
            for (int j = 0; j < N; j++) {
                C[(size_t)i * N + j] += a * B[(size_t)k * N + j];
            }
        }
    }
}

void multiply_blocked(const double *A_rows, const double *B, double *C_rows,
                       int num_rows, int N, int block_size) {
    memset(C_rows, 0, (size_t)num_rows * (size_t)N * sizeof(double));

    for (int ii = 0; ii < num_rows; ii += block_size) {
        int i_max = (ii + block_size < num_rows) ? ii + block_size : num_rows;
        for (int kk = 0; kk < N; kk += block_size) {
            int k_max = (kk + block_size < N) ? kk + block_size : N;
            for (int jj = 0; jj < N; jj += block_size) {
                int j_max = (jj + block_size < N) ? jj + block_size : N;
                for (int i = ii; i < i_max; i++) {
                    for (int k = kk; k < k_max; k++) {
                        double a = A_rows[(size_t)i * N + k];
                        for (int j = jj; j < j_max; j++) {
                            C_rows[(size_t)i * N + j] += a * B[(size_t)k * N + j];
                        }
                    }
                }
            }
        }
    }
}

size_t get_available_memory_bytes(void) {
    size_t available = 0;

    FILE *f = fopen("/proc/meminfo", "r");
    if (f) {
        char line[256];
        while (fgets(line, sizeof(line), f)) {
            unsigned long kb;
            if (sscanf(line, "MemAvailable: %lu kB", &kb) == 1) {
                available = (size_t)kb * 1024ULL;
                break;
            }
        }
        fclose(f);
    }

    return available;
}

int memory_check(int N, double max_fraction, size_t *required_bytes_out,
                  size_t *available_bytes_out) {
    size_t required = 3ULL * (size_t)N * (size_t)N * sizeof(double);
    size_t available = get_available_memory_bytes();

    if (required_bytes_out) *required_bytes_out = required;
    if (available_bytes_out) *available_bytes_out = available;

    if (available == 0) {
        /* Couldn't read /proc/meminfo (non-Linux?) -- don't block, just warn. */
        fprintf(stderr, "memory_check: warning, could not determine available RAM\n");
        return 1;
    }

    return (double)required <= max_fraction * (double)available;
}

void csv_append(const char *path, const char *header, const char *line) {
    int exists = (access(path, F_OK) == 0);
    FILE *f = fopen(path, "a");
    if (!f) {
        fprintf(stderr, "csv_append: failed to open %s\n", path);
        return;
    }
    if (!exists) {
        fprintf(f, "%s\n", header);
    }
    fprintf(f, "%s\n", line);
    fclose(f);
}

int parse_int(const char *str, int *out) {
    if (str == NULL || str[0] == '\0') {
        return 0;
    }
    errno = 0;
    char *endptr = NULL;
    long val = strtol(str, &endptr, 10);
    if (*endptr != '\0') {
        return 0; /* trailing non-numeric characters */
    }
    if (errno == ERANGE || val > INT_MAX || val < INT_MIN) {
        return 0;
    }
    *out = (int)val;
    return 1;
}
