CC      = gcc
MPICC   = mpicc
CFLAGS  = -O2 -Wall -fopenmp
SRC     = src

.PHONY: all clean sequential mpi_only openmp_only hybrid

all: sequential

sequential: $(SRC)/sequential $(SRC)/common.o

$(SRC)/sequential: $(SRC)/sequential.c $(SRC)/common.o $(SRC)/common.h
	$(CC) $(CFLAGS) -o $(SRC)/sequential $(SRC)/sequential.c $(SRC)/common.o -lm

$(SRC)/common.o: $(SRC)/common.c $(SRC)/common.h
	$(CC) $(CFLAGS) -c -o $(SRC)/common.o $(SRC)/common.c

clean:
	rm -f $(SRC)/*.o $(SRC)/sequential $(SRC)/mpi_only $(SRC)/openmp_only $(SRC)/hybrid
