"""Rebuilds kitlab/src-tauri/src/pes6/pes6_uv_mesh.bin.z (PES 6 all.png <-> Comet UV mesh).

Usage:  python pes6_uv_mesh.py <uv_table.txt> <real all.png> [<real all.png> ...]

<uv_table.txt>: PES 6 <-> PES 2021 correspondence, one vertex per line "x y u v" (x, y = PES 6 texture 0..1,
y up; u, v = PES 2021 / Comet texture 0..1, v up), every 3 lines a triangle. The 0.2.6 mesh was measured with
the "PES 6" table of PES Master's kit converter (pesmaster.com/kit-creator/converter, the same table PES 6
Stealer's "Get PES Master mapping" downloads); that table is NOT in this repository.
<real all.png>: Kitserver 6 kits that look right in game (alpha mask = majority of them).

Output: 8 px cells over the 1024x1024 all.png; each cell belongs to one island (front/back body, collar, shorts
legs, sleeves, socks...) and each island stores the Comet texel at its grid nodes (i16, 1/8 px).
"""
import struct, sys, zlib
from collections import defaultdict
import numpy as np
from PIL import Image

CS = 8
N = 1024


def load_table(path):
    rows = []
    for line in open(path, encoding="utf-8"):
        p = line.split()
        if len(p) == 4:
            rows.append([float(v) for v in p])
    a = np.array(rows)
    return a[: len(a) - len(a) % 3]


def main(table, kits, out):
    a = load_table(table)
    n = len(a) // 3
    P = np.c_[a[:, 0] * N, (1 - a[:, 1]) * N]
    C = np.c_[a[:, 2] * 2048, (1 - a[:, 3]) * 2048]

    # islands = triangles sharing a vertex with the same place on both textures
    par = list(range(n))

    def find(x):
        while par[x] != x:
            par[x] = par[par[x]]
            x = par[x]
        return x

    shared = defaultdict(list)
    for i in range(len(P)):
        shared[(round(P[i, 0], 1), round(P[i, 1], 1), round(C[i, 0]), round(C[i, 1]))].append(i // 3)
    for ts in shared.values():
        for t in ts[1:]:
            par[find(t)] = find(ts[0])
    roots = sorted({find(t) for t in range(n)})
    tri_isl = np.array([roots.index(find(t)) for t in range(n)])

    # which triangle covers each PES 6 pixel
    T = np.full((N, N), -1)
    for t in range(n):
        px, py = P[3 * t:3 * t + 3, 0], P[3 * t:3 * t + 3, 1]
        x0, x1 = int(max(0, np.floor(px.min()))), int(min(N - 1, np.ceil(px.max())))
        y0, y1 = int(max(0, np.floor(py.min()))), int(min(N - 1, np.ceil(py.max())))
        xs, ys = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
        d = (py[1] - py[2]) * (px[0] - px[2]) + (px[2] - px[1]) * (py[0] - py[2])
        if abs(d) < 1e-9:
            continue
        l0 = ((py[1] - py[2]) * (xs - px[2]) + (px[2] - px[1]) * (ys - py[2])) / d
        l1 = ((py[2] - py[0]) * (xs - px[2]) + (px[0] - px[2]) * (ys - py[2])) / d
        m = (l0 >= -1e-6) & (l1 >= -1e-6) & (1 - l0 - l1 >= -1e-6)
        T[y0:y1 + 1, x0:x1 + 1][m] = t
    pix_isl = np.where(T >= 0, tri_isl[np.maximum(T, 0)], 255)

    alpha = np.mean([np.asarray(Image.open(k).convert("RGBA").resize((N, N)))[..., 3] > 0 for k in kits], axis=0) >= 0.5

    G = N // CS
    cell = np.full((G, G), 255, np.uint8)
    for cy in range(G):
        for cx in range(G):
            blk = pix_isl[cy * CS:(cy + 1) * CS, cx * CS:(cx + 1) * CS].ravel()
            blk = blk[blk != 255]
            if len(blk):
                cell[cy, cx] = np.bincount(blk).argmax()
    # cells real kits paint but the table leaves empty take a neighbour's island
    alcell = alpha.reshape(G, CS, G, CS).any(axis=(1, 3))
    for _ in range(3):
        new = cell.copy()
        for cy in range(G):
            for cx in range(G):
                if cell[cy, cx] == 255 and alcell[cy, cx]:
                    nb = [cell[y, x] for y, x in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1))
                          if 0 <= y < G and 0 <= x < G and cell[y, x] != 255]
                    if nb:
                        new[cy, cx] = max(set(nb), key=nb.count)
        cell = new

    def affine(t):
        try:
            return np.linalg.solve(np.c_[P[3 * t:3 * t + 3], np.ones(3)], C[3 * t:3 * t + 3])
        except np.linalg.LinAlgError:
            return None

    aff = [affine(t) for t in range(n)]
    cent = np.array([P[3 * t:3 * t + 3].mean(0) for t in range(n)])

    def dist(t, x, y):
        p = P[3 * t:3 * t + 3]
        q = np.array([x, y])
        try:
            l = np.linalg.solve(np.c_[p, np.ones(3)].T, np.array([x, y, 1.0]))
            if (l >= -1e-6).all():
                return 0.0
        except np.linalg.LinAlgError:
            pass
        best = 1e9
        for i in range(3):
            a0, b0 = p[i], p[(i + 1) % 3]
            ab = b0 - a0
            L = ab @ ab
            s = 0 if L == 0 else np.clip(((q - a0) @ ab) / L, 0, 1)
            best = min(best, np.hypot(*(a0 + s * ab - q)))
        return best

    out_isl = []
    for i in range(len(roots)):
        ys, xs = np.where(cell == i)
        if not len(ys):
            continue
        cx0, cx1, cy0, cy1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
        tris = np.where(tri_isl == i)[0]
        nodes = np.zeros((cy1 - cy0 + 1, cx1 - cx0 + 1, 2))
        for ny in range(cy0, cy1 + 1):
            for nx in range(cx0, cx1 + 1):
                x, y = nx * CS, ny * CS
                cand = tris[np.argsort(np.hypot(cent[tris, 0] - x, cent[tris, 1] - y))[:12]]
                t = min((dist(t, x, y), t) for t in cand if aff[t] is not None)[1]
                nodes[ny - cy0, nx - cx0] = np.array([x, y, 1.0]) @ aff[t]  # extrapolates past the island edge
        out_isl.append((i, cx0, cy0, cx1 - cx0, cy1 - cy0, nodes))

    order = {o[0]: k for k, o in enumerate(out_isl)}
    cmap = np.vectorize(lambda v: order.get(int(v), 255))(cell).astype(np.uint8)
    b = bytearray(b"P6UV") + struct.pack("<HHH", 1, CS, len(out_isl)) + cmap.tobytes()
    for _, cx0, cy0, cw, ch, nodes in out_isl:
        b += struct.pack("<HHHH", cx0, cy0, cw, ch)
        b += np.clip(np.round(nodes * 8), -32768, 32767).astype("<i2").tobytes()
    b += np.packbits(alpha.astype(np.uint8), axis=1).tobytes()
    open(out, "wb").write(zlib.compress(bytes(b), 9))
    print("%d islands, %d transparent texels -> %s" % (len(out_isl), (~alpha).sum(), out))


if __name__ == "__main__":
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2:], "pes6_uv_mesh.bin.z")
