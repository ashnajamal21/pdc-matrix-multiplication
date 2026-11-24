#ifndef COMMON_H
#define COMMON_H

#include <stddef.h>

/* Flat row-major NxN matrix of doubles: element (i,j) at M[i*N+j]. */
double *alloc_matrix(int N);

/* Like alloc_matrix, but returns NULL on malloc failure instead of
 * exiting -- for callers (e.g. MPI ranks) that must coordinate a clean
 * shutdown across multiple processes rather than aborting unilaterally. */
double *alloc_matrix_checked(int N);

void free_matrix(double *M);

/* Deterministic pseudo-random fill, identical for the same (N, seed) no
 * matter which process computes it -- lets every MPI rank regenerate its
 * own rows of A/B locally instead of needing them shipped over. */
void init_matrix(double *M, int N, unsigned seed);

void zero_matrix(double *M, int N);

/* Element-wise compare within absolute tolerance. Returns 1 if all elements
 * match, 0 otherwise. *max_diff_out (if non-NULL) receives the largest
 * absolute difference found, for diagnostics. */
int compare_matrices(const double *A, const double *B, int N, double tol,
                      double *max_diff_out);

/* Naive triple-loop C = A * B (NxN). Caller must zero C first (this
 * function zeroes it internally for convenience). */
void multiply_naive(const double *A, const double *B, double *C, int N);

/* Checks whether N is small enough to safely allocate 3 NxN double matrices
 * (A, B, C) without exceeding `max_fraction` of currently available system
 * RAM (read from /proc/meminfo). Returns 1 if safe, 0 if not.
 * required_bytes_out / available_bytes_out (if non-NULL) receive the raw
 * numbers for logging. */
int memory_check(int N, double max_fraction, size_t *required_bytes_out,
                  size_t *available_bytes_out);

/* Reads /proc/meminfo's MemAvailable, in bytes. Returns 0 if it couldn't
 * be determined (caller should treat that as "unknown", matching
 * memory_check's existing warn-but-don't-block fallback). */
size_t get_available_memory_bytes(void);

/* Appends one CSV data line to `path`, writing `header` first if the file
 * doesn't exist yet. Both `header` and `line` should NOT include a
 * trailing newline. */
void csv_append(const char *path, const char *header, const char *line);

/* Parses a base-10 integer from `str`. On success, writes the value to
 * *out and returns 1. On failure (NULL/empty string, non-numeric trailing
 * characters, or a value outside int range), returns 0 without printing
 * anything -- callers are responsible for context-specific error messages
 * (e.g. which argument failed and why), since the right message differs
 * by caller (single-process vs. rank-gated MPI output). */
int parse_int(const char *str, int *out);

#endif /* COMMON_H */
