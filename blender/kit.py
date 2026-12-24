"""내부 모델링 도구: 둥근 모서리 상자, 회전체, 배선, 볼트, 애자, 인쇄면과 자주 쓰는 전기 부품.
단위 m, Z가 위, 정면은 -Y. 법선을 직접 계산해 적은 면으로도 모서리가 둥글게 보인다."""
import bpy, math, os, json, contextlib
import numpy as np
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ATLAS = json.load(open(os.path.join(HERE, "decals.json"), encoding="utf-8"))
MAT, OBJ = {}, []
def material(name, rgb, metal=0.0, rough=0.6, emit=0.0):
    m = bpy.data.materials.new("ST_" + name); m.use_nodes = True
    b = next(x for x in m.node_tree.nodes if x.type == "BSDF_PRINCIPLED")
    lin = [((c / 255 + 0.055) / 1.055) ** 2.4 if c > 10 else c / 255 / 12.92 for c in rgb]
    b.inputs["Base Color"].default_value = (*lin, 1); b.inputs["Metallic"].default_value = metal; b.inputs["Roughness"].default_value = rough
    if emit: b.inputs["Emission Color"].default_value = (*lin, 1); b.inputs["Emission Strength"].default_value = emit
    m.diffuse_color = (*lin, 1); MAT[name] = m
for a in """white 214 216 210 0 .5|grey 168 174 176 .1 .5|dark 52 58 62 .2 .5|vent 88 96 100 .3 .55|steel 150 152 150 .75 .45|galv 172 176 176 .65 .5|alu 190 193 194 .8 .38
concrete 150 148 141 0 .92|copper 200 112 66 .95 .3|tin 196 198 196 .9 .35|brass 196 158 84 .9 .35|insul 128 44 30 0 .28|epoxy 112 38 30 0 .38|epoxytan 176 140 96 0 .45|ceramic 232 226 212 0 .22
beige 206 196 174 0 .85|pcb 24 84 54 0 .45|black 28 30 32 .05 .45|rubber 22 23 24 0 .8|orange 236 104 20 0 .42|red 184 26 24 0 .38|yellow 236 184 28 0 .45|blue 38 84 164 0 .42|green 40 128 70 0 .45
silver 204 208 210 .9 .28|clear 190 215 225 0 .05|eva 225 232 236 0 .2|coreA 104 108 116 .7 .4|coreB 66 70 78 .7 .45|winding 176 92 44 .55 .4|paper 202 176 128 0 .8|press 218 198 156 0 .85
floor 128 134 136 0 .7|wood 158 124 88 0 .55|cut 222 74 34 0 .5|trafo 128 146 142 .1 .42|cellblue 40 92 170 .1 .35|back 226 230 232 0 .6|fabric 52 62 74 0 .95|led 60 220 130 0 .4 2.5|ledr 230 50 40 0 .4 1.5|lamp 255 250 236 0 .4 1.8
decal 255 255 255 0 .5|glow 255 255 255 0 .4|pvcell 255 255 255 .1 .22""".replace("\n", "|").split("|"):
    n, *v = a.split(); v = [float(x) for x in v]; material(n, v[:3], *v[3:])

# 상자 틀: 면마다 꼭짓점 4개(자기 면의 법선), 모서리 띠 12개, 귀퉁이 8개
_S, _A, _ix = [], [], {}
for a in range(3):
    for s in (-1, 1):
        for p in (-1, 1):
            for q in (-1, 1):
                v = [0, 0, 0]; v[a] = s; v[(a + 1) % 3] = p; v[(a + 2) % 3] = q; _ix[(a, *v)] = len(_S); _S.append(v); _A.append(a)
_S = np.array(_S, float); _A = np.array(_A); _N = np.zeros((24, 3)); _N[np.arange(24), _A] = _S[np.arange(24), _A]
_T0 = []
for a in range(3):
    for s in (-1, 1):
        f = [k for k in range(24) if _A[k] == a and _S[k][a] == s]; _T0 += [(f[0], f[1], f[3]), (f[0], f[3], f[2])]
_T1 = list(_T0)
for a in range(3):
    for b in range(a + 1, 3):
        c = 3 - a - b
        for s in (-1, 1):
            for t in (-1, 1):
                def g(ax, k): v = [0, 0, 0]; v[a] = s; v[b] = t; v[c] = k; return _ix[(ax, *v)]
                q = (g(a, -1), g(a, 1), g(b, 1), g(b, -1)); _T1 += [(q[0], q[1], q[2]), (q[0], q[2], q[3])]
for x in (-1, 1):
    for y in (-1, 1):
        for z in (-1, 1): _T1.append(tuple(_ix[(a, x, y, z)] for a in range(3)))
_T0, _T1 = np.array(_T0), np.array(_T1)

def _basis(d):
    d = np.array(d, float); d /= np.linalg.norm(d); u = np.array((0, 0, 1.0)) if abs(d[2]) < 0.9 else np.array((1.0, 0, 0))
    x = np.cross(u, d); x /= np.linalg.norm(x); return np.stack([x, np.cross(d, x), d], 1)

class P:
    """부품 1개. 상자·회전체 등을 모아 메시 하나로 만든다"""
    bv = 0.004
    def __init__(s, eq, part, anchor=None):
        s.name, s.anchor = f"{eq}__{part}", anchor; s.V, s.N, s.U, s.F, s.K, s.mats, s.n, s.T = [], [], [], [], [], [], 0, np.eye(4)
    @contextlib.contextmanager
    def at(s, p=(0, 0, 0), rz=0, rx=0, ry=0, k=1):
        o = s.T; s.T = o @ np.array(Matrix.Translation(p) @ Matrix.Rotation(math.radians(rz), 4, "Z") @ Matrix.Rotation(math.radians(ry), 4, "Y") @ Matrix.Rotation(math.radians(rx), 4, "X") @ Matrix.Scale(k, 4))
        try: yield s
        finally: s.T = o
    def add(s, V, N, F, m, U=None):
        R = s.T[:3, :3]; V = V @ R.T + s.T[:3, 3]; N = N @ R.T; N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9)
        a, b, c = V[F[:, 0]], V[F[:, 1]], V[F[:, 2]]; G = np.cross(b - a, c - a); ok = np.einsum("ij,ij->i", G, G) > 1e-18
        F, G = F[ok], G[ok]; fl = np.einsum("ij,ij->i", G, N[F].sum(1)) < 0; F = F.copy(); F[fl] = F[fl][:, ::-1]
        if m not in s.mats: s.mats.append(m)
        s.V.append(V); s.N.append(N); s.U.append(np.zeros((len(V), 2)) if U is None else U); s.F.append(F + s.n); s.K.append(np.full(len(F), s.mats.index(m))); s.n += len(V)
    # ── 기본 형태
    def box(s, c, d, m, bv=None, rot=None):
        d = np.array(d, float); h = d / 2; b = min(s.bv, d.min() * 0.22) if bv is None else min(bv, d.min() * 0.49)
        V = _S * h
        if b > 0.0004:
            I = np.ones((24, 3)); I[np.arange(24), _A] = 0; V = V - _S * I * b
        N = _N
        if rot is not None: r = np.array(rot.to_3x3()); V, N = V @ r.T, N @ r.T
        s.add(V + np.array(c, float), N, _T1 if b > 0.0004 else _T0, m)
    def plate(s, x0, x1, y0, y1, z0, z1, m, bv=None): s.box(((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), (abs(x1 - x0), abs(y1 - y0), abs(z1 - z0)), m, bv)
    def between(s, a, b, w, t, m, up=(0, 0, 1), ext=0.0):
        """a에서 b까지 폭 w, 두께 t인 막대 (up이 두께 방향)"""
        a, b = np.array(a, float), np.array(b, float); d = b - a; L = np.linalg.norm(d); d /= L; u = np.array(up, float); x = np.cross(d, u)
        if np.linalg.norm(x) < 1e-3: x = np.cross(d, (1, 0, 0) if abs(d[0]) < .9 else (0, 1, 0))
        x /= np.linalg.norm(x); u = np.cross(x, d); s.box((a + b) / 2, (w, L + ext, t), m, None, Matrix(np.stack([x, d, u], 1).tolist()))
    def bar(s, pts, w, t, m="copper", up=(0, 0, 1)):
        for a, b in zip(pts, pts[1:]):
            dd = np.array(b, float) - np.array(a, float); dd /= np.linalg.norm(dd); u = up if abs(np.dot(dd, up)) < 0.9 else ((1, 0, 0) if abs(up[2]) > .5 else (0, 0, 1)); s.between(a, b, w, t, m, u, t)
    def lathe(s, o, ax, pf, m, seg=24, a0=0, a1=360, smooth=False, nm=None):
        """pf: (반지름, 높이) 목록을 축 둘레로 돌린다. 바닥 중심 → 바깥 → 위 순서면 법선이 바깥을 향한다"""
        pf = np.array(pf, float); rows = []
        if nm is not None: rows = [(p, q) for p, q in zip(pf, nm)]; pairs = [(i, i + 1) for i in range(len(pf) - 1)]
        else:
            d = np.diff(pf, axis=0); l = np.linalg.norm(d, axis=1); d = d[l > 1e-7]; keep = [0] + [i + 1 for i in range(len(l)) if l[i] > 1e-7]; pf = pf[keep]
            sn = np.stack([d[:, 1], -d[:, 0]], 1); sn /= np.linalg.norm(sn, axis=1, keepdims=True); pairs = []
            for i in range(len(sn)):
                n0 = n1 = sn[i]
                if smooth:
                    if i and np.dot(sn[i - 1], sn[i]) > 0.2: n0 = sn[i - 1] + sn[i]
                    if i < len(sn) - 1 and np.dot(sn[i + 1], sn[i]) > 0.2: n1 = sn[i + 1] + sn[i]
                pairs.append((len(rows), len(rows) + 1)); rows += [(pf[i], n0), (pf[i + 1], n1)]
        full = a1 - a0 >= 359.9; k = max(3, int(round(seg * (a1 - a0) / 360))); t = np.radians(np.linspace(a0, a1, k + 1)); C, S = np.cos(t), np.sin(t); M = _basis(ax) if tuple(ax) != (0, 0, 1) else np.eye(3); o = np.array(o, float)
        P0 = np.array([r[0] for r in rows]); N0 = np.array([r[1] for r in rows], float); q = k + 1
        V = np.stack([np.outer(P0[:, 0], C), np.outer(P0[:, 0], S), np.repeat(P0[:, 1:2], q, 1)], 2).reshape(-1, 3); N = np.stack([np.outer(N0[:, 0], C), np.outer(N0[:, 0], S), np.repeat(N0[:, 1:2], q, 1)], 2).reshape(-1, 3)
        F = []; j = np.arange(k)
        for a, b in pairs: F += [np.stack([a * q + j, a * q + j + 1, b * q + j + 1], 1), np.stack([a * q + j, b * q + j + 1, b * q + j], 1)]
        s.add(V @ M.T + o, N @ M.T, np.concatenate(F), m)
        if not full:  # 잘린 면
            for a, sg in ((t[0], 1), (t[-1], -1)):
                c = pf.mean(0); pp = np.concatenate([[c], pf]); W = np.stack([pp[:, 0] * math.cos(a), pp[:, 0] * math.sin(a), pp[:, 1]], 1); nn = np.tile((math.sin(a) * sg, -math.cos(a) * sg, 0), (len(pp), 1)); i = np.arange(1, len(pf)); s.add(W @ M.T + o, nn @ M.T, np.stack([np.zeros_like(i), i, i + 1], 1), m)
    def cyl(s, a, b, r, m, seg=18, r2=None, ch=None):
        a, b = np.array(a, float), np.array(b, float); h = np.linalg.norm(b - a); r2 = r if r2 is None else r2; c = min(0.003, r * .2, h * .2) if ch is None else ch; q = (r - r2) / h
        s.lathe(a, (b - a) / h, [(0, 0), (r - c, 0), (r, c), (r2, h - c), (max(r2 - c, 0), h), (0, h)], m, seg, nm=[(0, -1), (0, -1), (1, q), (1, q), (0, 1), (0, 1)])
    def ring(s, o, ax, r0, r1, h, m, seg=28, a0=0, a1=360):
        c = min(0.004, (r1 - r0) * .2, h * .2); s.lathe(o, ax, [(r0, 0), (r1 - c, 0), (r1, c), (r1, h - c), (r1 - c, h), (r0, h), (r0, 0)], m, seg, a0, a1)
    def torus(s, o, ax, R, r, m, seg=28, k=8):
        t = [2 * math.pi * i / k for i in range(k + 1)]; s.lathe(o, ax, [(R + r * math.cos(x), r * math.sin(x)) for x in t], m, seg, nm=[(math.cos(x), math.sin(x)) for x in t])
    def tube(s, pts, r, m, seg=8, n=6, smooth=True):
        """점들을 지나는 매끈한 관 (배선, 배관)"""
        p = np.array(pts, float)
        if smooth and len(p) > 2:
            q = np.vstack([2 * p[0] - p[1], p, 2 * p[-1] - p[-2]]); o = []
            for i in range(1, len(q) - 2):
                for u in np.arange(n) / n: o.append(.5 * (2 * q[i] + (q[i + 1] - q[i - 1]) * u + (2 * q[i - 1] - 5 * q[i] + 4 * q[i + 1] - q[i + 2]) * u * u + (3 * q[i] - q[i - 1] - 3 * q[i + 1] + q[i + 2]) * u ** 3))
            p = np.array(o + [p[-1]])
        d = np.gradient(p, axis=0); d /= np.maximum(np.linalg.norm(d, axis=1, keepdims=True), 1e-9); x = _basis(d[0])[:, 0]; V, N = [], []; a = np.linspace(0, 2 * math.pi, seg + 1); C, S = np.cos(a)[:, None], np.sin(a)[:, None]
        for i in range(len(p)):
            x = x - d[i] * np.dot(x, d[i]); x /= np.linalg.norm(x); y = np.cross(d[i], x); e = C * x + S * y; N.append(e); V.append(p[i] + e * r)
        q = seg + 1; j = np.arange(seg); F = []
        for i in range(len(p) - 1): F += [np.stack([i * q + j, i * q + j + 1, (i + 1) * q + j + 1], 1), np.stack([i * q + j, (i + 1) * q + j + 1, (i + 1) * q + j], 1)]
        s.add(np.vstack(V), np.vstack(N), np.concatenate(F), m)
        for i, sg in ((0, -1), (-1, 1)): s.add(np.vstack([[p[i]], V[i]]), np.tile(d[i] * sg, (q + 1, 1)), np.stack([np.zeros(seg, int), j + 1, j + 2], 1), m)
    def coil(s, a, b, R, r, turns, m, seg=8, k=16):
        """나선 (스프링, 권선)"""
        a, b = np.array(a, float), np.array(b, float); M = _basis(b - a); L = np.linalg.norm(b - a); n = int(turns * k); t = np.arange(n + 1) / k * 2 * math.pi
        s.tube((np.stack([R * np.cos(t), R * np.sin(t), L * np.arange(n + 1) / n], 1) @ M.T) + a, r, m, seg, smooth=False)
    def decal(s, name, c, w, h=None, f="-y", m="decal", rot=0):
        """인쇄면. f: 바라보는 방향"""
        u, v, uw, vh = ATLAS[name]; h = h or w * vh / uw; n, x = {"-y": ((0, -1, 0), (1, 0, 0)), "+y": ((0, 1, 0), (-1, 0, 0)), "-x": ((-1, 0, 0), (0, -1, 0)), "+x": ((1, 0, 0), (0, 1, 0)), "+z": ((0, 0, 1), (1, 0, 0))}[f]
        n, x = np.array(n, float), np.array(x, float); y = np.cross(n, x); V = np.array([np.array(c) + x * a * w / 2 + y * b * h / 2 + n * 0.0012 for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))])
        # glTF는 v가 아래로 자라고 Blender 내보내기가 1-v로 바꾸므로 여기서는 위가 1
        U = np.array([(u, 1 - v - vh), (u + uw, 1 - v - vh), (u + uw, 1 - v), (u, 1 - v)]); s.add(V, np.tile(n, (4, 1)), np.array([(0, 1, 2), (0, 2, 3)]), m, U)
    # ── 작은 부품
    def bolt(s, p, d=(0, -1, 0), r=0.008, m="silver"):
        p, d = np.array(p, float), np.array(d, float); s.lathe(p, d, [(r * 1.5, 0), (r * 1.5, r * .3), (r * .8, r * .3)], m, 10); s.lathe(p + d * r * .3, d, [(r, 0), (r, r * .8), (r * .85, r * 1), (0, r * 1)], m, 6)
    def bolts(s, c, w, h, f="-y", nx=2, nz=2, r=0.006, m="silver"):
        """사각 판 둘레의 볼트"""
        n = {"-y": (0, -1, 0), "+y": (0, 1, 0), "-x": (-1, 0, 0), "+x": (1, 0, 0), "+z": (0, 0, 1)}[f]
        for i in range(nx):
            for j in range(nz):
                if 0 < i < nx - 1 and 0 < j < nz - 1: continue
                a, b = (i / (nx - 1) - .5) * w, (j / (nz - 1) - .5) * h; o = (a, 0, b) if f[1] == "y" else (0, a, b) if f[1] == "x" else (a, b, 0); s.bolt(np.array(c) + o, n, r, m)
    def boltring(s, c, ax, R, n, r=0.01, m="silver", a0=0, a1=360):
        M = _basis(ax) if tuple(ax) != (0, 0, 1) else np.eye(3)
        for i in range(n): t = math.radians(a0 + (a1 - a0) * (i + .5) / n); s.bolt(np.array(c) + M @ np.array((math.cos(t) * R, math.sin(t) * R, 0)), ax, r, m)
    def fan(s, c, R, d=0.05, ax=-1):
        """정면(-Y)을 보는 축류팬: 틀, 날개, 보호망"""
        with s.at(c, rz=0 if ax < 0 else 180):
            for i in range(4):
                a = math.radians(45 + 90 * i); s.box((math.cos(a) * R * 1.22, d / 2, math.sin(a) * R * 1.22), (R * .42, d, R * .42), "black", 0.002); s.bolt((math.cos(a) * R * 1.3, 0, math.sin(a) * R * 1.3), r=R * .05)
            s.ring((0, d, 0), (0, -1, 0), R * 1.02, R * 1.1, d, "black", 32); s.cyl((0, d * .9, 0), (0, d * .1, 0), R * .3, "dark", 20)
            for i in range(7): t = 2 * math.pi * i / 7; s.box((math.cos(t) * R * .63, d * .5, math.sin(t) * R * .63), (R * .7, R * .035, R * .42), "grey", None, Matrix.Rotation(-t, 4, "Y") @ Matrix.Rotation(.6, 4, "X"))
            for q in (.35, .6, .85, 1.05): s.torus((0, -.002, 0), (0, -1, 0), R * q, R * .014 + .0006, "silver", 28, 5)
            for i in range(3): t = math.pi * i / 3; e = (math.cos(t) * R * 1.06, .001, math.sin(t) * R * 1.06); s.cyl(e, (-e[0], e[1], -e[2]), R * .014 + .0006, "silver", 5)
    def louver(s, c, w, h, n, f="-y", m="grey"):
        with s.at(c, rz={"-y": 0, "-x": -90, "+x": 90, "+y": 180}[f]):
            s.box((0, .004, 0), (w, .008, h), "dark"); [s.box((0, -.006, -h / 2 + (i + .5) * h / n), (w * .97, .004, h / n * .95), m, None, Matrix.Rotation(-.7, 4, "X")) for i in range(n)]
            for a in (-1, 1): s.box((a * w / 2, -.004, 0), (.014, .02, h + .014), m); s.box((0, -.004, a * h / 2), (w, .02, .014), m)
    def handle(s, c, f="-y", L=0.16):
        with s.at(c, rz={"-y": 0, "-x": -90, "+x": 90, "+y": 180}[f]): s.box((0, -.006, 0), (.036, .012, L * 1.25), "black"); s.box((.004, -.024, .01), (.018, .024, L), "steel"); s.cyl((0, -.012, -L * .48), (0, -.02, -L * .48), .009, "silver", 12)
    def hinge(s, p, L=0.07, r=.008): s.cyl((p[0], p[1], p[2] - L / 2), (p[0], p[1], p[2] + L / 2), r, "steel", 10); s.cyl((p[0], p[1], p[2] - .002), (p[0], p[1], p[2] + .002), r * 1.15, "dark", 10)
    def lamp(s, c, m, f="-y", r=.011):
        d = {"-y": (0, -1, 0), "-x": (-1, 0, 0), "+x": (1, 0, 0)}[f]; c = np.array(c, float); s.cyl(c, c + np.array(d) * .006, r * 1.35, "silver", 16); s.lathe(c + np.array(d) * .006, d, [(r, 0), (r, r * .5), (r * .7, r), (0, r * 1.15)], m, 14, smooth=True)
    def knob(s, c, f="-y", r=.014):
        d = np.array({"-y": (0, -1, 0), "-x": (-1, 0, 0)}[f]); c = np.array(c, float); s.cyl(c, c + d * .008, r * 1.4, "silver", 18); s.cyl(c + d * .008, c + d * .02, r, "black", 18); s.box(c + d * .024, (.006, .012, r * 2) if f == "-y" else (.012, .006, r * 2), "black"); s.box(c + d * .031 + (0, 0, r * .6), (.002, .002, r * .6), "white", 0)
    def meter(s, c, name, r=.045, f="-y"):
        d = np.array({"-y": (0, -1, 0), "-x": (-1, 0, 0), "+x": (1, 0, 0)}[f], float); c = np.array(c, float); s.cyl(c, c + d * .018, r * 1.12, "black", 28); s.ring(c + d * .016, d, r, r * 1.12, .01, "silver", 28); s.decal(name, c + d * .02, r * 2, r * 2, f)
    def din(s, c, n, w=.018, h=.085, lit=None):
        """DIN 레일 위 소형 차단기 n개"""
        x0 = c[0] - n * w / 2; s.box((c[0], c[1] + .006, c[2]), (n * w + .05, .005, .035), "galv")
        for i in range(n):
            x = x0 + (i + .5) * w; s.box((x, c[1] - .022, c[2]), (w * .95, .045, h), "white", .0015); s.box((x, c[1] - .048, c[2]), (w * .95, .014, h * .52), "white", .0015); s.decal("mcb", (x, c[1] - .055, c[2]), w * .82, h * .5); s.box((x, c[1] - .062, c[2] + .004), (w * .4, .014, .012), "blue" if i % 4 else "red", .001)
    def terms(s, c, n, w=.008, h=.05, wires=None, m="grey", r=.0022):
        """단자대 n극과 아래로 내려가는 배선"""
        x0 = c[0] - n * w / 2; s.box((c[0], c[1] + .004, c[2]), (n * w + .03, .004, .03), "galv")
        for i in range(n):
            x = x0 + (i + .5) * w; s.box((x, c[1] - .018, c[2]), (w * .9, .036, h), "yellow" if i % 9 == 8 else ("blue" if i % 5 == 4 else m), .001); [s.cyl((x, c[1] - .034, c[2] + a * h * .28), (x, c[1] - .038, c[2] + a * h * .28), w * .3, "silver", 8) for a in (-1, 1)]
            if wires: k = (i * 7) % 5; s.tube([(x, c[1] - .03, c[2] - h * .45), (x, c[1] - .036, c[2] - h * .5 - wires * .4), (x + (c[0] - x) * .25, c[1] - .012, c[2] - h * .5 - wires)], r, ("black", "red", "blue", "yellow", "green")[k], 6, 4)
    def duct(s, a, b, w=.04, d=.045, m="grey"):
        """홈이 파인 배선 덕트 (정면 -Y)"""
        a, b = np.array(a, float), np.array(b, float); v = b - a; L = np.linalg.norm(v); v /= L; up = abs(v[2]) > .5; n = int(L / .018); c = (a + b) / 2
        s.box((c[0], c[1] - d, c[2]), (w * 1.05, .003, L) if up else (L, .003, w * 1.05), m); s.box((c[0], c[1] - .001, c[2]), (w, .003, L) if up else (L, .003, w), m)
        for i in range(n):
            q = a + v * (i + .5) * L / n
            for e in (-1, 1): s.box((q[0] + e * w / 2, q[1] - d / 2, q[2]) if up else (q[0], q[1] - d / 2, q[2] + e * w / 2), (.002, d, .01) if up else (.01, d, .002), m, 0)
    def mccb(s, c, w=.21, h=.33, d=.14, tails=True):
        x, y, z = c; s.box((x, y - d * .4, z), (w, d * .8, h), "black", .005); s.box((x, y - d * .87, z), (w * .98, d * .16, h * .62), "black", .004); s.decal("mccb", (x, y - d * .95, z), w * .9, h * .6)
        s.box((x, y - d * 1.0, z - h * .02), (w * .22, d * .14, h * .1), "dark", .003); s.box((x, y - d * 1.1, z + h * .015), (w * .14, d * .2, h * .05), "black", .003)
        for i in (-1, 0, 1):
            for e in (-1, 1):
                X = x + i * w * .31; s.box((X, y - d * .5, z + e * h * .53), (w * .17, .008, h * .14), "copper"); s.bolt((X, y - d * .5 - .004, z + e * h * .55), r=w * .032)
            if tails: s.box((x + (i - .5) * w * .31, y - d * .5, z + h * .5), (.004, d * .5, h * .14), "red", 0) if i > -1 else None
    def lug(s, p, d, r, m="tin"):
        """압착 단자: p에서 d 방향으로 케이블이 이어진다"""
        p, d = np.array(p, float), np.array(d, float); s.cyl(p + d * r * 1.6, p + d * r * 5, r * 1.12, m, 14); s.between(p - d * r * 1.6, p + d * r * 2, r * 2.4, r * .5, m, (0, 1, 0) if abs(d[1]) < .5 else (0, 0, 1))
    def bushing(s, p, h, r=.07, m="insul", d=(0, 0, 1), seg=28, stud=True, pitch=.05, flange=True, taper=.12):
        """크고 작은 갓이 번갈아 나오는 애자"""
        p, d = np.array(p, float), np.array(d, float); d /= np.linalg.norm(d); n = max(3, int(h / pitch)); q = h / n; pf = [(0, 0), (r * .62, 0)]
        for i in range(n):
            k = 1 - taper * i / n; R = r * (1 if i % 2 == 0 else .82) * k; z = i * q; b = r * .58 * k; pf += [(b, z + q * .12), (R * .97, z + q * .34), (R, z + q * .42), (R * .95, z + q * .5), (b * 1.08, z + q * .82), (b, z + q)]
        pf += [(0, h)]; s.lathe(p, d, pf, m, seg, smooth=True)
        if flange: s.cyl(p - d * r * .12, p + d * r * .22, r * 1.12, "steel", seg); s.boltring(p + d * r * .22, d, r * .95, 8, r * .07)
        if stud: s.cyl(p + d * h, p + d * (h + r * .3), r * .5, "tin", 18); s.cyl(p + d * (h + r * .3), p + d * (h + r * 1.6), r * .2, "copper", 14); [s.cyl(p + d * (h + r * k), p + d * (h + r * (k + .2)), r * .34, "tin", 6) for k in (.5, .85)]
    def done(s):
        V, N, U, F, K = (np.concatenate(a) for a in (s.V, s.N, s.U, s.F, s.K)); me = bpy.data.meshes.new(s.name); me.vertices.add(len(V)); me.vertices.foreach_set("co", V.astype(np.float32).ravel()); me.loops.add(F.size); me.loops.foreach_set("vertex_index", F.astype(np.int32).ravel())
        me.polygons.add(len(F)); me.polygons.foreach_set("loop_start", np.arange(len(F), dtype=np.int32) * 3); me.polygons.foreach_set("material_index", K.astype(np.int32)); me.polygons.foreach_set("use_smooth", np.ones(len(F), bool))
        if any(m in s.mats for m in ("decal", "glow", "pvcell")): me.uv_layers.new(name="UVMap").data.foreach_set("uv", U[F.ravel()].astype(np.float32).ravel())
        me.update(); me.normals_split_custom_set_from_vertices(N.astype(np.float32).tolist())
        for m in s.mats: me.materials.append(MAT[m])
        o = bpy.data.objects.new(s.name, me); bpy.context.scene.collection.objects.link(o); OBJ.append((o, len(F)))
        if s.anchor: o["a"] = [float(s.anchor[0]), float(s.anchor[2]), float(-s.anchor[1])]   # 웹 좌표 (y 위)
        return o
