CC      = gcc
MPICC   = mpicc
CFLAGS  = -O2 -Wall -fopenmp
SRC     = src

.PHONY: all clean sequential mpi_only openmp_only hybrid

all: sequential mpi_only openmp_only hybrid

sequential: $(SRC)/sequential $(SRC)/common.o

mpi_only: $(SRC)/mpi_only $(SRC)/common.o

openmp_only: $(SRC)/openmp_only $(SRC)/common.o

hybrid: $(SRC)/hybrid $(SRC)/common.o

$(SRC)/sequential: $(SRC)/sequential.c $(SRC)/common.o $(SRC)/common.h
	$(CC) $(CFLAGS) -o $(SRC)/sequential $(SRC)/sequential.c $(SRC)/common.o -lm

$(SRC)/mpi_only: $(SRC)/mpi_only.c $(SRC)/common.o $(SRC)/common.h
	$(MPICC) $(CFLAGS) -o $(SRC)/mpi_only $(SRC)/mpi_only.c $(SRC)/common.o -lm

$(SRC)/openmp_only: $(SRC)/openmp_only.c $(SRC)/common.o $(SRC)/common.h
	$(CC) $(CFLAGS) -o $(SRC)/openmp_only $(SRC)/openmp_only.c $(SRC)/common.o -lm

$(SRC)/hybrid: $(SRC)/hybrid.c $(SRC)/common.o $(SRC)/common.h
	$(MPICC) $(CFLAGS) -o $(SRC)/hybrid $(SRC)/hybrid.c $(SRC)/common.o -lm

$(SRC)/common.o: $(SRC)/common.c $(SRC)/common.h
	$(CC) $(CFLAGS) -c -o $(SRC)/common.o $(SRC)/common.c

clean:
	rm -f $(SRC)/*.o $(SRC)/sequential $(SRC)/mpi_only $(SRC)/openmp_only $(SRC)/hybrid
