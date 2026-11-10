import sys
def cnj(n, ano, j, tr, oooo):
    base = f"{n:07d}{ano:04d}{j}{tr:02d}{oooo:04d}"
    dd = 98 - (int(base + "00") % 97)
    return f"{n:07d}-{dd:02d}.{ano:04d}.{j}.{tr:02d}.{oooo:04d}"
print(cnj(int(sys.argv[1]), int(sys.argv[2]) if len(sys.argv)>2 else 2024, 8, 26, 100))
