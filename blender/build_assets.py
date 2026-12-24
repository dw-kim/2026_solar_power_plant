"""태양광발전소 설비 에셋 생성 → public/models/solar-assets.glb
Blender 안에서 실행: exec(open(r"<경로>/blender/build_assets.py", encoding="utf-8").read())
또는 blender -b -P blender/build_assets.py
단위 m, Z가 위, 정면(문)은 -Y(남쪽), 원점은 바닥 중심."""
import bpy, bmesh, math, os
from mathutils import Vector, Matrix
import numpy as np

ROOT = globals().get("SOLAR_ROOT") or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCENE = "SolarTwin"

# 이전 실행 결과만 정리 (다른 씬은 건드리지 않음)
if SCENE in bpy.data.scenes:
    old = bpy.data.scenes[SCENE]
    for o in list(old.objects):
        d = o.data
        bpy.data.objects.remove(o)
        if d and d.users == 0 and isinstance(d, bpy.types.Mesh):
            bpy.data.meshes.remove(d)
    scene = old
else:
    scene = bpy.data.scenes.new(SCENE)

MAT = {}
def material(name, rgb, metal=0.0, rough=0.6, emit=0.0):
    n = "ST_" + name
    m = bpy.data.materials.get(n) or bpy.data.materials.new(n)
    m.use_nodes = True
    b = next(x for x in m.node_tree.nodes if x.type == "BSDF_PRINCIPLED")
    lin = [((c / 255 + 0.055) / 1.055) ** 2.4 if c > 10 else c / 255 / 12.92 for c in rgb]
    b.inputs["Base Color"].default_value = (*lin, 1)
    b.inputs["Metallic"].default_value = metal
    b.inputs["Roughness"].default_value = rough
    if emit:
        b.inputs["Emission Color"].default_value = (*lin, 1)
        b.inputs["Emission Strength"].default_value = emit
    m.diffuse_color = (*lin, 1)
    MAT[name] = m
    return m

material("white", (218, 219, 212), 0.0, 0.6)
material("grey", (186, 192, 194), 0.1, 0.5)
material("dark", (58, 64, 68), 0.2, 0.55)
material("vent", (96, 104, 108), 0.3, 0.6)
material("steel", (142, 140, 134), 0.55, 0.62)  # 몇 해 쓴 아연도금
material("alu", (168, 170, 168), 0.6, 0.55)  # 산화된 프레임
material("concrete", (172, 170, 162), 0.0, 0.9)
material("insul", (142, 48, 34), 0.0, 0.3)
material("bus", (36, 84, 190), 0.1, 0.4)
material("copper", (196, 120, 62), 0.8, 0.35)
material("glass", (52, 92, 118), 0.4, 0.1)
material("beige", (214, 202, 178), 0.0, 0.8)
material("warn", (250, 196, 22), 0.0, 0.5)
material("led", (60, 220, 130), 0.0, 0.4, 2.5)
material("float", (70, 98, 120), 0.0, 0.6)
material("leaf", (74, 104, 48), 0.0, 0.95)
material("bark", (92, 72, 52), 0.0, 0.95)
material("back", (208, 212, 214), 0.0, 0.7)

# 모듈 셀 텍스처: 21열 x 2행 모듈, 모듈당 6 x 12 셀(하프컷)
def pv_texture():
    W, H = 2016, 384
    img = bpy.data.images.get("ST_pv_cells") or bpy.data.images.new("ST_pv_cells", W, H)
    a = np.zeros((H, W, 4), np.float32); a[..., 3] = 1
    mw, mh = W // 21, H // 2
    rng = np.random.default_rng(7)
    a[..., :3] = (0.085, 0.115, 0.205)
    for r in range(2):
        for c in range(21):
            a[r*mh:(r+1)*mh, c*mw:(c+1)*mw, :3] *= 0.93 + 0.14 * rng.random()
    cw, ch = mw // 6, mh // 12
    line = np.array((0.27, 0.30, 0.37), np.float32)
    a[:, ::cw, :3] = line
    a[::ch, :, :3] = line
    fr = np.array((0.60, 0.61, 0.60), np.float32)
    for k in range(22):
        x = k * mw; a[:, max(0, x-2):x+2, :3] = fr
    for k in range(3):
        y = k * mh; a[max(0, y-3):y+3, :, :3] = fr
    img.pixels.foreach_set(a.ravel()); img.update(); img.pack()
    return img

pv = material("pv", (30, 50, 110), 0.35, 0.16)
nt = pv.node_tree
bsdf = next(x for x in nt.nodes if x.type == "BSDF_PRINCIPLED")
tex = next((x for x in nt.nodes if x.type == "TEX_IMAGE"), None) or nt.nodes.new("ShaderNodeTexImage")
tex.image = pv_texture()
nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])


class B:
    """여러 재질의 부품을 하나의 메시로 모으는 빌더"""
    def __init__(s, name):
        s.name, s.bm, s.mats = name, bmesh.new(), []
        s.uv = s.bm.loops.layers.uv.new("UVMap")
    def mi(s, m):
        if m not in s.mats: s.mats.append(m)
        return s.mats.index(m)
    def box(s, c, d, m, bevel=0.0, rot=None):
        """c: 중심, d: 크기"""
        vs = bmesh.ops.create_cube(s.bm, size=1)["verts"]
        M = Matrix.Translation(c) @ (rot or Matrix()) @ Matrix.Diagonal((*d, 1))
        bmesh.ops.transform(s.bm, matrix=M, verts=vs)
        fs = {f for v in vs for f in v.link_faces}
        k = s.mi(m)
        for f in fs: f.material_index = k
        if bevel:
            es = list({e for f in fs for e in f.edges})
            for f in bmesh.ops.bevel(s.bm, geom=es, offset=bevel, segments=1, affect="EDGES", profile=0.5)["faces"]:
                f.material_index = k
        return s
    def base(s, c, d, m, bevel=0.0):
        """c: 바닥 중심"""
        return s.box((c[0], c[1], c[2] + d[2] / 2), d, m, bevel)
    def cyl(s, a, b, r, m, seg=12, r2=None):
        a, b = Vector(a), Vector(b); L = (b - a).length
        g = bmesh.ops.create_cone(s.bm, cap_ends=True, segments=seg, radius1=r, radius2=r if r2 is None else r2, depth=L)
        q = (b - a).to_track_quat("Z", "Y").to_matrix().to_4x4()
        bmesh.ops.transform(s.bm, matrix=Matrix.Translation((a + b) / 2) @ q, verts=g["verts"])
        k = s.mi(m)
        for f in {f for v in g["verts"] for f in v.link_faces}:
            f.material_index = k
            if len(f.verts) == 4 and seg > 4: f.smooth = True
            else:
                for e in f.edges: e.smooth = False
        return s
    def beam(s, a, b, t, m):
        return s.cyl(a, b, t * 0.707, m, 4)
    def bushing(s, p, h, m="insul", r=0.11, d=(0, 0, 1)):
        """주름진 애자"""
        p, d = Vector(p), Vector(d).normalized()
        n = max(3, int(h / 0.17))
        s.cyl(p, p + d * h, r * 0.55, m, 8)
        for i in range(n):
            q = p + d * (h * (i + 0.35) / n)
            s.cyl(q, q + d * 0.06, r, m, 10, r * 0.6)
        s.cyl(p + d * h, p + d * (h + 0.16), r * 0.35, "copper", 6)
        return s
    def louver(s, x, y, z, w, h, n=6, side=-1):
        s.box((x, y, z), (w, 0.03, h), "vent")
        for i in range(n):
            s.box((x, y + side * 0.03, z - h / 2 + (i + 0.5) * h / n), (w * 0.94, 0.05, h / n * 0.4), "grey")
    def sign(s, x, y, z, k=0.26):
        """경고 삼각 표지"""
        v = [s.bm.verts.new(p) for p in ((x - k / 2, y, z), (x + k / 2, y, z), (x, y, z + k * 0.87))]
        f = s.bm.faces.new(v); f.material_index = s.mi("warn")
    def door(s, x, y, z, w, h, m="white"):
        s.box((x, y, z + h / 2), (w, 0.05, h), m, 0.012)
        s.box((x + w * 0.38, y - 0.045, z + h * 0.5), (0.04, 0.05, 0.24), "dark")
    def done(s):
        me = bpy.data.meshes.new(s.name)
        s.bm.normal_update(); s.bm.to_mesh(me); s.bm.free()
        for m in s.mats: me.materials.append(MAT[m])
        o = bpy.data.objects.new(s.name, me)
        scene.collection.objects.link(o)
        return o

def cabinet(b, x, y, w, d, h, doors=2, m="white", z=0.0):
    b.base((x, y, z), (w + 0.3, d + 0.3, 0.2), "concrete")
    b.base((x, y, z + 0.2), (w, d, h), m, 0.03)
    b.base((x, y, z + 0.2 + h), (w + 0.12, d + 0.14, 0.08), "grey", 0.02)
    dw = w / doors
    for i in range(doors):
        cx = x - w / 2 + dw * (i + 0.5)
        b.door(cx, y - d / 2 - 0.02, z + 0.32, dw * 0.9, h - 0.25, m)
        b.louver(cx, y - d / 2 - 0.05, z + 0.62, dw * 0.55, 0.34, 4)
        b.sign(cx, y - d / 2 - 0.055, z + 0.2 + h * 0.68)

OBJ = []
# ───────── 1. 태양광 어레이 (21 x 2 모듈) ─────────
def pv_table(name, tilt, low, floating):
    b = B(name); W, L = 23.8, 4.2; t = math.radians(tilt)
    c, s_ = math.cos(t), math.sin(t)
    P = lambda x, u, n=0.0: Vector((x, u * c - n * s_, low + (u + L / 2) * s_ + n * c))
    R = Matrix.Rotation(t, 4, "X")
    b.box(P(0, 0, -0.03), (W, L, 0.04), "back", 0, R)
    q = [b.bm.verts.new(P(x, u, 0.0)) for x, u in ((-W/2, -L/2), (W/2, -L/2), (W/2, L/2), (-W/2, L/2))]
    f = b.bm.faces.new(q); f.material_index = b.mi("pv")
    for l, uv in zip(f.loops, ((0, 0), (1, 0), (1, 1), (0, 1))): l[b.uv].uv = uv
    for u in (-L/2, L/2): b.box(P(0, u, -0.01), (W, 0.045, 0.06), "alu", 0, R)
    for u in (-1.25, 1.25): b.box(P(0, u, -0.12), (W, 0.08, 0.12), "steel", 0, R)
    for i in range(5):
        x = -W/2 + 1.9 + i * (W - 3.8) / 4
        b.box(P(x, 0, -0.24), (0.09, L * 0.86, 0.12), "steel", 0, R)
        if floating:
            for u in (-1.3, 1.3):
                p = P(x, u, -0.3); b.beam((x, p.y, 0.3), p, 0.08, "steel")
        else:
            for u in (-1.25, 1.25):
                p = P(x, u, -0.28); b.beam((x, p.y, -0.3), p, 0.13, "steel")
            b.beam((x, P(x, -1.25).y, 0.25), P(x, 1.0, -0.3), 0.06, "steel")
    if floating:
        for u in (-1.6, 1.6):
            for i in range(8):
                b.base((-W/2 + 1.5 + i * 2.97, u, -0.12), (2.7, 0.9, 0.46), "float", 0.08)
        b.base((0, -2.75, -0.05), (W, 0.6, 0.32), "alu")
    else:
        b.base((W/2 - 0.9, 1.45, 0.9), (0.6, 0.24, 0.75), "grey", 0.02)  # 접속함
    OBJ.append(b.done())
pv_table("pv_table", 20, 0.8, False)
pv_table("pv_float", 12, 0.62, True)

# 단축 추적식: 회전부(원점 = 회전축, X 방향)와 고정 기둥을 나눠 만든다
def pv_tracker():
    b = B("pv_tracker"); W, L = 23.8, 2.9
    b.box((0, 0, 0.12), (W, L, 0.04), "back")
    q = [b.bm.verts.new((x, y, 0.15)) for x, y in ((-W/2, -L/2), (W/2, -L/2), (W/2, L/2), (-W/2, L/2))]
    f = b.bm.faces.new(q); f.material_index = b.mi("pv")
    for l, uv in zip(f.loops, ((0, 0), (1, 0), (1, 1), (0, 1))): l[b.uv].uv = uv
    for y in (-L/2, L/2): b.box((0, y, 0.14), (W, 0.045, 0.06), "alu")
    b.box((0, 0, 0), (W, 0.13, 0.13), "steel")
    for i in range(9): b.box((-W/2 + 0.6 + i * (W - 1.2) / 8, 0, 0.07), (0.07, L * 0.8, 0.07), "steel")
    OBJ.append(b.done())
    b = B("pv_tracker_post")
    for i in range(4):
        x = -W/2 + 1.6 + i * (W - 3.2) / 3
        b.beam((x, 0, -1.9), (x, 0, -0.1), 0.16, "steel"); b.box((x, 0, -0.06), (0.16, 0.3, 0.26), "steel")
    b.base((0, 0.22, -0.75), (0.5, 0.3, 0.6), "grey", 0.02)  # 구동 제어함
    OBJ.append(b.done())
pv_tracker()

# ───────── 2. 스트링 인버터 ─────────
b = B("string_inverter")
for sx in (-0.42, 0.42): b.beam((sx, 0, 0.1), (sx, 0, 1.0), 0.08, "steel")
b.base((0, 0, 0), (1.5, 1.0, 0.16), "concrete")
b.base((0, 0, 0.62), (1.15, 0.55, 1.35), "white", 0.05)
b.base((0, 0, 1.99), (1.35, 0.8, 0.06), "grey", 0.02)
b.door(0, -0.29, 0.98, 0.95, 0.9)
b.louver(0, -0.3, 0.8, 0.8, 0.22, 4)
b.box((-0.25, -0.33, 1.72), (0.3, 0.03, 0.14), "dark"); b.box((0.1, -0.335, 1.72), (0.09, 0.03, 0.05), "led")
b.sign(-0.2, -0.335, 1.25, 0.2)
for i in range(8): b.box((-0.45 + i * 0.13, 0.33, 1.25), (0.03, 0.14, 0.9), "alu")
for i in range(6): b.cyl((-0.4 + i * 0.16, -0.05, 0.12), (-0.4 + i * 0.16, -0.05, 0.64), 0.025, "dark", 6)
OBJ.append(b.done())

# ───────── 3. 유닛 변압기 ─────────
b = B("unit_transformer")
b.base((0, 0, 0), (7.0, 3.4, 0.25), "concrete")
b.base((-0.4, 0, 0.25), (5.4, 2.5, 2.5), "white", 0.05)
b.base((-0.4, 0, 2.75), (5.7, 2.8, 0.12), "grey", 0.03)
for i, x in enumerate((-2.45, -1.25)): b.door(x, -1.27, 0.4, 1.1, 2.1)
b.louver(0.55, -1.27, 1.5, 1.9, 1.7, 11); b.sign(-1.35, -1.31, 1.75, 0.36); b.sign(-2.5, -1.31, 1.75, 0.36)
for i in range(12): b.box((2.42 + 0.0, -1.05 + i * 0.19, 1.35), (0.6, 0.05, 1.7), "grey")
b.louver(-0.4, 1.27, 1.5, 3.2, 1.6, 9, 1)
for x in (-2.9, 2.1):
    b.cyl((x, 1.0, 2.87), (x, 1.0, 3.02), 0.12, "steel", 8)
OBJ.append(b.done())

# ───────── 4. 인입반 / 모선 / 배전반 ─────────
b = B("incoming_cabinet"); cabinet(b, -1.15, 0, 2.1, 1.7, 2.5); cabinet(b, 1.15, 0, 2.1, 1.7, 2.5)
b.box((0, 0, 2.9), (3.4, 0.5, 0.25), "bus", 0.03); OBJ.append(b.done())
b = B("busbar"); b.base((0, 0, 0), (9, 3, 0.15), "concrete")
for x in (-3, 0, 3):
    for y in (-0.8, 0, 0.8):
        b.bushing((x, y, 1.05), 0.75, "bus", 0.14)
    b.beam((x, -1.1, 1.0), (x, 1.1, 1.0), 0.14, "steel"); b.beam((x, 0, 0.1), (x, 0, 1.0), 0.2, "bus")
    b.base((x, 0, 0.15), (0.5, 0.5, 0.1), "bus")
for y in (-0.8, 0, 0.8): b.cyl((-4.4, y, 1.98), (4.4, y, 1.98), 0.07, "bus", 10)
OBJ.append(b.done())
b = B("switchboard"); cabinet(b, 0, 0, 4.2, 2.0, 2.6, 4); OBJ.append(b.done())

# ───────── 5. 주변압기 ─────────
b = B("main_transformer")
b.base((0, 0, 0), (11, 7.5, 0.3), "concrete")
for y in (-1.0, 1.0): b.base((0, y, 0.3), (6.6, 0.3, 0.25), "dark")
b.base((0, 0, 0.55), (6.0, 2.8, 3.2), "grey", 0.08)
b.base((0, 0, 3.75), (6.3, 3.1, 0.16), "grey", 0.03)
for i in range(7): b.box((-2.7 + i * 0.9, -1.45, 2.1), (0.1, 0.12, 2.9), "grey")
for side in (-1, 1):                                   # 방열기
    for g in range(2):
        cx = -1.55 + g * 3.1
        for i in range(13): b.box((cx - 1.2 + i * 0.2, side * 2.25, 2.1), (0.06, 1.25, 2.6), "vent")
        for z in (1.0, 3.2): b.cyl((cx - 1.3, side * 2.25, z), (cx + 1.3, side * 2.25, z), 0.1, "grey", 8)
        for z in (1.0, 3.2): b.cyl((cx, side * 1.35, z), (cx, side * 2.3, z), 0.1, "grey", 8)
        for x in (-0.65, 0.65): b.cyl((cx + x, side * 2.92, 1.4), (cx + x, side * 3.02, 1.4), 0.42, "dark", 14)
for x in (-1.8, -0.4, 1.0):                             # 154kV 부싱
    b.cyl((x, 0.5, 3.9), (x, 0.5, 4.3), 0.24, "grey", 10); b.bushing((x, 0.5, 4.3), 1.9, "insul", 0.21)
for x in (-1.8, -1.1, -0.4): b.bushing((x, -0.8, 3.9), 0.7, "insul", 0.12)
b.cyl((1.9, -1.3, 5.2), (1.9, 1.9, 5.2), 0.55, "white", 18)  # 콘서베이터
for y in (-0.8, 1.3): b.beam((1.9, y, 3.9), (1.9, y, 4.8), 0.14, "steel")
b.cyl((1.9, 0.2, 3.9), (1.9, 0.2, 4.8), 0.06, "grey", 8)
b.base((-3.45, -0.6, 1.0), (0.5, 1.0, 1.5), "white", 0.03); b.sign(-1.2, -1.53, 2.4, 0.42)
OBJ.append(b.done())

# ───────── 6. 고압 개폐·보호·계량 (154kV 베이) ─────────
b = B("hv_switchgear")
b.base((0, 0, 0), (30, 13, 0.12), "concrete")
def lattice(b, x, y, h, w=0.7, t=0.09, m="steel", z0=0.1):
    c = [(x - w/2, y - w/2), (x + w/2, y - w/2), (x + w/2, y + w/2), (x - w/2, y + w/2)]
    for p in c: b.beam((*p, z0), (*p, h), t, m)
    n = int((h - z0) / 1.3)
    for i in range(n):
        a, e = z0 + (h - z0) * i / n, z0 + (h - z0) * (i + 1) / n
        for k in range(4):
            p, q = c[k], c[(k + 1) % 4]
            if i % 2: p, q = q, p
            b.beam((*p, a), (*q, e), t * 0.55, m)
for x in (-12, 0, 12):
    for y in (-5, 5): lattice(b, x, y, 9.5)
    for dz in (8.8, 9.5):
        for dy in (-0.3, 0.3): b.beam((x, -5, dz), (x, 5, dz), 0.09, "steel") if dy > 0 else None
    for i in range(8): b.beam((x, -5 + i * 1.25, 8.8 if i % 2 else 9.5), (x, -3.75 + i * 1.25, 9.5 if i % 2 else 8.8), 0.05, "steel")
for y in (-3, 0, 3):
    b.cyl((-12, y, 7.6), (12, y, 7.6), 0.06, "alu", 8)
    for x in (-12, 0, 12): b.bushing((x, y, 8.75), 0.95, "insul", 0.13, (0, 0, -1))
    for x in (-9, 9):                                    # 단로기
        for dx in (-0.9, 0.9):
            b.beam((x + dx, y, 0.1), (x + dx, y, 2.4), 0.16, "steel"); b.bushing((x + dx, y, 2.4), 1.3, "insul", 0.15)
        b.cyl((x - 1.1, y, 3.85), (x + 1.1, y, 3.85), 0.05, "copper", 6)
        b.cyl((x, y, 3.85), (x, y, 7.6), 0.025, "alu", 5)
    b.base((-4.5, y, 0.1), (1.0, 1.0, 1.8), "grey", 0.05)   # 차단기
    b.cyl((-4.5, y, 1.9), (-4.5, y, 2.6), 0.32, "grey", 12); b.bushing((-4.5, y, 2.6), 2.3, "insul", 0.22)
    b.cyl((-4.5, y, 5.0), (-4.5, y, 7.6), 0.025, "alu", 5)
    b.beam((3.6, y, 0.1), (3.6, y, 2.1), 0.24, "steel"); b.bushing((3.6, y, 2.1), 1.7, "insul", 0.2)  # 계기용 변성기
    b.cyl((3.6, y, 3.95), (3.6, y, 4.4), 0.28, "grey", 12); b.cyl((3.6, y, 4.4), (3.6, y, 7.6), 0.025, "alu", 5)
cabinet(b, 6.2, -4.6, 1.6, 0.9, 1.9, 2, "white", 0.1)
OBJ.append(b.done())

# ───────── 7. BESS 컨테이너 / MV 스키드 ─────────
b = B("bess_container")
for x in (-5.6, 5.6): b.base((x, 0, 0), (0.7, 2.7, 0.3), "concrete")
b.base((0, 0, 0), (0.7, 2.7, 0.3), "concrete")
b.base((0, 0, 0.3), (12.2, 2.44, 2.7), "white", 0.02)
for i in range(38):
    x = -5.85 + i * 0.316
    b.box((x, 1.235, 1.65), (0.14, 0.05, 2.4), "white")
    if i % 2 == 0: b.box((x, 0, 3.0), (0.14, 2.3, 0.05), "white")
for x in (-6.08, 6.08):
    for y in (-1.2, 1.2): b.base((x, y, 0.3), (0.14, 0.12, 2.75), "grey")
for i in range(6):
    x = -5.0 + i * 1.7; b.door(x, -1.24, 0.42, 1.56, 2.4)
for i in (0, 2, 4): b.sign(-5.2 + i * 1.7, -1.29, 1.9, 0.34)
for i in range(4): b.louver(-5.0 + (i * 1.7) + 0.85, -1.27, 0.75, 0.7, 0.4, 4)
b.box((3.0, -1.285, 1.3), (3.6, 0.02, 0.07), "led")
for x in (-4, 4):                                       # 지붕 공조기
    b.base((x, 0, 3.02), (1.9, 1.7, 0.55), "grey", 0.04)
    for dx in (-0.45, 0.45): b.cyl((x + dx, 0, 3.57), (x + dx, 0, 3.62), 0.36, "dark", 16)
OBJ.append(b.done())
b = B("mv_skid")
b.base((0, 0, 0), (7.4, 3.0, 0.25), "concrete"); b.base((0, 0, 0.25), (6.6, 2.5, 0.2), "dark")
b.base((-2.45, 0, 0.45), (1.6, 2.3, 2.4), "white", 0.04); b.door(-2.45, -1.17, 0.55, 1.3, 2.1); b.sign(-2.55, -1.22, 1.8, 0.34)
b.base((2.5, 0, 0.45), (1.5, 2.3, 2.4), "white", 0.04); b.door(2.5, -1.17, 0.55, 1.25, 2.1); b.sign(2.4, -1.22, 1.8, 0.34)
b.base((0.05, 0.2, 0.45), (2.8, 1.6, 2.0), "grey", 0.05)
for i in range(16): b.box((-1.2 + i * 0.165, -0.85, 1.45), (0.05, 0.5, 1.7), "vent")
for x in (-0.6, 0.05, 0.7): b.bushing((x, 0.4, 2.45), 0.45, "white", 0.12)
OBJ.append(b.done())

# ───────── 8. 관제동(SCADA) ─────────
b = B("control_room")
b.base((0, 0, 0), (27, 14, 0.25), "concrete")
b.base((0, 0, 0.25), (24, 10.5, 4.4), "beige", 0.03)
b.base((0, 0, 4.65), (25, 11.5, 0.45), "white", 0.04); b.base((0, 0, 5.1), (24.2, 10.7, 0.08), "vent")
b.box((2.6, -5.28, 2.5), (16.5, 0.12, 2.7), "glass")
for i in range(9): b.box((-5.65 + i * 2.0625, -5.37, 2.5), (0.12, 0.12, 2.8), "dark")
for z in (1.1, 2.5, 3.9): b.box((2.6, -5.37, z), (16.6, 0.1, 0.1), "dark")
b.door(-8.0, -5.28, 0.28, 1.5, 2.5, "dark"); b.base((-8, -6.2, 3.1), (3.2, 2.0, 0.14), "white")
for x in (-9.4, -6.6): b.beam((x, -7.0, 0.25), (x, -7.0, 3.1), 0.12, "steel")
for y in (-2.5, 0.5, 3.2): b.box((12.03, y, 2.7), (0.08, 1.5, 1.4), "glass"); b.box((-12.03, y, 2.7), (0.08, 1.5, 1.4), "glass")
for x in (4, 7.2):
    b.base((x, 1.5, 5.15), (2.2, 1.6, 1.0), "grey", 0.05); b.cyl((x, 1.5, 6.15), (x, 1.5, 6.22), 0.55, "dark", 16)
b.cyl((-8, 2, 5.1), (-8, 2, 9.6), 0.07, "steel", 8); b.cyl((-8, 1.55, 6.6), (-8, 1.8, 6.75), 0.75, "white", 18, 0.15)
OBJ.append(b.done())

# ───────── 9. 154kV 철탑 ─────────
b = B("pylon")
def tw(z):  # 높이별 몸체 폭
    return 7.6 + (2.0 - 7.6) * z / 24 if z < 24 else 2.0 + (0.9 - 2.0) * (z - 24) / 18
zs = [0, 5, 9.5, 13.5, 17, 20.5, 24, 27, 30, 33, 36, 39, 42]
cor = lambda z: [(sx * tw(z) / 2, sy * tw(z) / 2, z) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
for x, y, _ in cor(0): b.base((x, y, -0.1), (1.3, 1.3, 0.6), "concrete")
for z0, z1 in zip(zs, zs[1:]):
    A, C = cor(z0), cor(z1)
    for k in range(4):
        n = (k + 1) % 4
        b.beam(A[k], C[k], 0.26 if z0 < 24 else 0.18, "steel")
        b.beam(A[k], C[n], 0.11, "steel"); b.beam(A[n], C[k], 0.11, "steel"); b.beam(C[k], C[n], 0.12, "steel")
b.cyl((0, 0, 42), (0, 0, 45), 0.09, "steel", 5)
for z, w in ((27, 6.4), (32.5, 5.6), (38, 4.8)):       # 완철(전선은 X축 방향으로 걸린다 → 완철은 Y축)
    for s in (-1, 1):
        h = tw(z) / 2; tip = (0, s * w, z)
        for x in (-h, h):
            b.beam((x, s * h, z), tip, 0.13, "steel"); b.beam((x, s * h, z + 1.7), tip, 0.1, "steel")
        for q in (0.33, 0.66):
            p = Vector((h, s * h, z)).lerp(Vector(tip), q); r = Vector((h, s * h, z + 1.7)).lerp(Vector(tip), q)
            b.beam(p, r, 0.07, "steel"); b.beam((-p.x, p.y, p.z), p, 0.07, "steel")
        b.bushing((0, s * w, z), 1.7, "insul", 0.17, (0, 0, -1))
OBJ.append(b.done())

# ───────── 10. 기상관측 / 조명·CCTV / 펜스 / 나무 ─────────
b = B("weather_station")
b.base((0, 0, 0), (2.4, 2.4, 0.2), "concrete"); b.cyl((0, 0, 0.2), (0, 0, 6.0), 0.07, "alu", 10)
b.beam((-1.1, 0, 5.5), (1.1, 0, 5.5), 0.06, "alu")
b.cyl((-1.05, 0, 5.5), (-1.05, 0, 5.95), 0.03, "dark", 6)     # 풍속계
for a in range(3):
    q = a * 2.094; p = (-1.05 + 0.28 * math.cos(q), 0.28 * math.sin(q), 5.95)
    b.beam((-1.05, 0, 5.95), p, 0.025, "dark"); b.cyl(p, (p[0], p[1], p[2] + 0.1), 0.08, "dark", 8)
b.box((1.05, 0.1, 5.85), (0.06, 0.8, 0.2), "dark"); b.cyl((1.05, 0, 5.5), (1.05, 0, 5.85), 0.03, "dark", 6)
b.beam((0, 0, 2.6), (0, -1.3, 2.6), 0.06, "alu")               # 일사계
b.cyl((0, -1.3, 2.62), (0, -1.3, 2.72), 0.17, "white", 14); b.cyl((0, -1.3, 2.72), (0, -1.3, 2.82), 0.1, "glass", 12, 0.04)
for i in range(6): b.cyl((0.45, 0, 1.9 + i * 0.09), (0.45, 0, 1.94 + i * 0.09), 0.17, "white", 12)  # 백엽
b.base((0, 0.2, 1.0), (0.5, 0.25, 0.65), "grey", 0.02)
b.box((-0.75, -0.3, 1.5), (0.9, 0.04, 0.6), "glass", 0, Matrix.Rotation(math.radians(35), 4, "X")); b.beam((0, 0, 1.5), (-0.75, -0.3, 1.48), 0.05, "alu")
OBJ.append(b.done())
b = B("light_pole")
b.cyl((0, 0, 0), (0, 0, 8), 0.09, "steel", 8, 0.06); b.base((0, 0, -0.1), (0.7, 0.7, 0.4), "concrete")
b.beam((-0.6, 0, 7.9), (0.6, 0, 7.9), 0.07, "steel")
for x in (-0.55, 0.55): b.box((x, -0.2, 7.95), (0.5, 0.35, 0.16), "dark")
b.box((0, -0.3, 6.4), (0.16, 0.45, 0.16), "white"); OBJ.append(b.done())
b = B("fence")                                          # 6m 1경간, X 방향
for x in (-3, 0): b.beam((x, 0, -0.1), (x, 0, 2.2), 0.08, "steel")
for z in (0.15, 1.1, 2.1): b.beam((-3, 0, z), (3, 0, z), 0.045, "steel")
for i in range(24): b.beam((-2.9 + i * 0.25, 0, 0.1), (-2.9 + i * 0.25, 0, 2.15), 0.022, "steel")
OBJ.append(b.done())
b = B("tree")
import random; rr = random.Random(3)
b.cyl((0, 0, -0.2), (0, 0, 2.2), 0.16, "bark", 6, 0.1)
for i in range(6):
    a = i * 1.05; r = 0.0 if i == 0 else 0.85
    g = bmesh.ops.create_icosphere(b.bm, subdivisions=2, radius=1.25 if i == 0 else 0.95)
    for v in g["verts"]:
        v.co *= rr.uniform(0.82, 1.14); v.co += Vector((r * math.cos(a), r * math.sin(a), 3.4 if i == 0 else rr.uniform(2.1, 3.0)))
    k = b.mi("leaf")
    for f in {f for v in g["verts"] for f in v.link_faces}: f.material_index = k
OBJ.append(b.done())

# 내보내기 (원점 기준), 이후 씬에서는 전시용으로 벌려 놓는다
prev = bpy.context.window.scene if bpy.context.window else None
if bpy.context.window: bpy.context.window.scene = scene
for o in OBJ: o.location = (0, 0, 0)
os.makedirs(os.path.join(ROOT, "public", "models"), exist_ok=True)
glb = os.path.join(ROOT, "public", "models", "solar-assets.glb")
bpy.ops.export_scene.gltf(filepath=glb, export_format="GLB", use_active_scene=True, export_apply=True, export_yup=True, export_animations=False)
x = 0
for o in OBJ:
    w = max(o.dimensions.x, 2); o.location.x = x + w / 2; x += w + 5
tri = {o.name: sum(len(p.vertices) - 2 for p in o.data.polygons) for o in OBJ}
print(tri, os.path.getsize(glb))
