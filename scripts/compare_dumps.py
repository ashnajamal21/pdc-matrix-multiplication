#!/usr/bin/env python3
"""Compare one or more binary double-dump files against a sequential oracle
dump, element-wise, within an absolute tolerance. Pure stdlib (no numpy
dependency) since numpy isn't installed in this environment yet.

Usage: compare_dumps.py N oracle.bin label1 dump1.bin [label2 dump2.bin ...]
"""
import sys
import array

TOL = 1e-9


def load(path, n):
    with open(path, "rb") as f:
        data = array.array("d")
        data.frombytes(f.read())
    expected = n * n
    if len(data) != expected:
        print(f"ERROR: {path} has {len(data)} doubles, expected {expected}")
        sys.exit(2)
    return data


def main():
    n = int(sys.argv[1])
    oracle_path = sys.argv[2]
    rest = sys.argv[3:]
    if len(rest) % 2 != 0:
        print("usage: compare_dumps.py N oracle.bin label1 dump1.bin ...")
        sys.exit(1)

    oracle = load(oracle_path, n)
    all_pass = True
    for i in range(0, len(rest), 2):
        label, path = rest[i], rest[i + 1]
        data = load(path, n)
        max_diff = max(abs(a - b) for a, b in zip(oracle, data))
        status = "PASS" if max_diff <= TOL else "FAIL"
        if status == "FAIL":
            all_pass = False
        print(f"{label}: max_diff={max_diff:.3e} {status}")

    sys.exit(0 if all_pass else 1)


if __name__ == "__main__":
    main()
